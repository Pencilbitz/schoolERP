import { createHmac, timingSafeEqual } from 'node:crypto';
import { NextResponse } from 'next/server';

import { closeIdleWhatsappChats } from '@/lib/messaging/whatsapp-routing';
import { closeIdleDeskChats } from '@/lib/messaging/whatsapp-desk';
import { schoolWhatsappVoice } from '@/lib/messaging/whatsapp-school-voice';

import {
  audienceFor,
  deliverCampaign,
  deliverSegmented,
  registrationFor,
} from '@/features/communication/deliver';
import {
  pushableProfiles,
  resolveSegments,
} from '@/features/communication/audience';
import { channelReadiness, unsendableReason } from '@/lib/messaging/send';
import { readAttachments } from '@/features/communication/attachments';
import { pushNotice } from '@/features/communication/notice-push';
import { createAdminClient } from '@/lib/supabase/server';
import { sweepResultNotifications } from '@/features/exams/publish-sweep';
import {
  pollSpringEdgeDelivery,
  type DeliveryPollResult,
} from '@/lib/messaging/springedge-poll';

/**
 * The sweeper for scheduled campaigns — CM-2.
 *
 * `communications.scheduled_for` has recorded intent since 0115 and nothing
 * read it, which meant a school could set a send time and watch nothing happen.
 * This is the thing that reads it.
 *
 * ── Why a route and not pg_cron ───────────────────────────────────────────
 * Sending an SMS means calling Kaleyra, and Postgres cannot. The transports
 * live in the Node process (`lib/messaging`), so the sweep has to run there.
 * What calls this is a scheduler outside the app — Supabase's own cron, a
 * platform scheduler, or `curl` from anywhere — and the only thing that matters
 * is that a stranger cannot.
 *
 * ── Why a signature and not a bearer token in a query string ──────────────
 * A query string ends up in access logs, browser history and error reports. The
 * caller signs the current minute with a shared secret; a leaked log line is
 * then worth nothing sixty seconds later. Same reasoning as the payments
 * webhook, which is the other endpoint here that a machine calls.
 *
 *   COMMUNICATION_DISPATCH_SECRET=…            (server env, never NEXT_PUBLIC_)
 *   X-Dispatch-Timestamp: <unix seconds>
 *   X-Dispatch-Signature: hex hmac-sha256 of the timestamp
 *
 * Without the secret set, the endpoint refuses everything — an unconfigured
 * sweeper that quietly accepted anonymous requests would be worse than one that
 * does not run.
 */

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';
/**
 * A sweep takes up to MAX_PER_SWEEP campaigns and, for each, resolves an
 * audience across the whole school and calls a provider per recipient. The
 * platform default cuts that off partway, and a campaign killed mid-audience
 * has messaged some of the school and not the rest — with nothing recording
 * where it stopped. Five minutes is the ceiling the platform allows.
 */
export const maxDuration = 300;

/** How far out of step a caller's clock may be. */
const TOLERANCE_SECONDS = 300;

/** A single sweep will not send more than this, so a runaway cannot empty a wallet. */
const MAX_PER_SWEEP = 25;

export async function POST(request: Request) {
  const secret = process.env.COMMUNICATION_DISPATCH_SECRET;
  if (!secret) {
    return NextResponse.json(
      { error: 'Scheduled sending is not configured.' },
      { status: 503 },
    );
  }

  const timestamp = request.headers.get('x-dispatch-timestamp');
  const signature = request.headers.get('x-dispatch-signature');
  if (!timestamp || !signature) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  // A replayed signature is only good for five minutes.
  const age = Math.abs(Math.floor(Date.now() / 1000) - Number(timestamp));
  if (!Number.isFinite(age) || age > TOLERANCE_SECONDS) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  const expected = createHmac('sha256', secret).update(timestamp).digest('hex');
  const given = Buffer.from(signature, 'utf8');
  const want = Buffer.from(expected, 'utf8');
  // Length-check first: `timingSafeEqual` throws on a mismatch, and throwing is
  // itself a signal about the secret's length.
  if (given.length !== want.length || !timingSafeEqual(given, want)) {
    return NextResponse.json({ error: 'unauthorised' }, { status: 401 });
  }

  /**
   * The service role, because this request carries no session — there is no
   * user behind a scheduler. Every campaign it touches names its own school and
   * was composed by somebody who held the grant at the time; the sweep does not
   * decide who may send, only when.
   */
  const admin = createAdminClient();

  /**
   * Claimed, not merely read — 0511.
   *
   * This used to be a plain `select ... where status = 'draft'`, which was safe
   * only because the sweep ran hourly and could never meet itself. It runs every
   * minute now, so that it can honour the minute a school actually chose, and a
   * campaign's status is not written until its whole audience has been
   * delivered — up to five minutes later. A second sweep reading the same
   * `draft` row halfway through the first one's run would message the entire
   * school twice.
   *
   * `claim_due_campaigns` takes them with `for update skip locked` and stamps
   * `dispatch_claimed_at` in the same statement, so overlapping sweeps step over
   * each other's work the way the outbox drain has since 0431. What comes back
   * is this sweep's alone.
   */
  const { data: due, error } = await admin.rpc('claim_due_campaigns', {
    p_limit: MAX_PER_SWEEP,
  });

  if (error) {
    return NextResponse.json({ error: error.message }, { status: 500 });
  }

  /**
 * `queued`, not `sent`. The sweep writes messages down (OI-10) and the drain
 * sends them; a field called `sent` here would be the claim this conversion
 * exists to stop making, and this JSON is what the scheduler's log shows.
 */
const results: { id: string; channel: string; queued: number; failed: number; skipped: number }[] = [];

  /**
   * The three lookups this sweep used to repeat per campaign.
   *
   * The loop below is deliberately sequential — each campaign is its own send,
   * and running them at once multiplies the gateway pressure the outbox exists
   * to pace — but three of the reads inside it do not belong to the campaign at
   * all:
   *
   *   the school's NAME          one row per school, and a sweep of 25
   *                              campaigns is very often one school's morning
   *   the template REGISTRATION  one row per template, read twice on the
   *                              segment path and once on the legacy one
   *   `channelReadiness`         three reads per call, and it is asked only to
   *                              compose the sentence explaining a zero
   *
   * Names are fetched up front in one read — bounded by `MAX_PER_SWEEP`, so
   * the `.in(…)` list is 25 ids at worst and needs no chunking. The other two
   * are memoised on first use rather than prefetched, because most sweeps
   * never reach either: a campaign with a template is the exception and a
   * campaign that queued nothing is the failure case.
   *
   * Nothing here changes what is sent. Each helper returns what the call it
   * replaces returned, for the same id, and a school or template that is
   * missing still resolves to the same fallback it did before.
   */
  const schoolIds = [
    ...new Set((due ?? []).map((message) => message.school_id as string).filter(Boolean)),
  ];
  const schoolNames = new Map<string, string>();
  if (schoolIds.length > 0) {
    const { data: schools } = await admin.from('schools').select('id, name').in('id', schoolIds);
    for (const school of schools ?? []) schoolNames.set(school.id, school.name);
  }

  const registrations = new Map<string, Awaited<ReturnType<typeof registrationFor>>>();
  const registrationOf = async (templateId: string | null) => {
    // `registrationFor(null)` answers without reading; keep that the no-key case
    // rather than memoising an answer under a key that means "no template".
    if (!templateId) return registrationFor(null, admin);
    const held = registrations.get(templateId);
    if (held) return held;
    const fresh = await registrationFor(templateId, admin);
    registrations.set(templateId, fresh);
    return fresh;
  };

  const readiness = new Map<string, Awaited<ReturnType<typeof channelReadiness>>>();
  const readinessOf = async (schoolId: string) => {
    const held = readiness.get(schoolId);
    if (held) return held;
    const fresh = await channelReadiness(schoolId);
    readiness.set(schoolId, fresh);
    return fresh;
  };

  for (const message of due ?? []) {
    /**
     * ── Nothing goes out on a timer that a person has not signed off ─────
     *
     * FIRST, ahead of every branch below, because each of them is a door out
     * of the building — the same reason `sendCommunication` asks before its
     * own branches.
     *
     * The sweep used to mention approval nowhere at all, and
     * `claim_due_campaigns` (0511) has no `approval_status` predicate, so a
     * campaign held for a signature went out at its dated minute regardless.
     * `guard_communication_send` (0303) does refuse the `status = 'sent'`
     * write at the end of this loop — but by then `deliverSegmented` has
     * already put every message in the outbox, the drain has sent them, and
     * the only visible trace is a campaign stuck on `draft`. The guard
     * protects the column, not the family's phone.
     *
     * This does NOT re-decide whether the campaign needed approval. That is
     * settled once, by whichever door dated the row — `composeCommunication`
     * for the web composer, `Comms.save` on the phone — and re-deciding it
     * here with no session (so no role, so no `exempt_admins`) could only
     * disagree with the decision already recorded. `approval_status` is that
     * record, and a `pending` or `rejected` row is one nobody has cleared.
     *
     * The claim is deliberately NOT released. A row carrying an `error` keeps
     * its claim and drops out of the sweep (0511's lease), so this sentence
     * is written once rather than re-written every minute for as long as the
     * approver takes. `approveMessage` clears both, which is what puts the
     * campaign back in front of the sweep.
     */
    if (message.approval_status === 'pending' || message.approval_status === 'rejected') {
      await admin
        .from('communications')
        .update({
          error:
            message.approval_status === 'pending'
              ? 'Its send time passed while it was waiting for approval. It goes out as soon as somebody signs it off.'
              : 'This was sent back by its approver, so the schedule was not honoured. Edit it and submit it again.',
        })
        .eq('id', message.id);
      results.push({
        id: message.id,
        channel: message.channel,
        queued: 0,
        failed: 0,
        skipped: 0,
      });
      continue;
    }

    /**
     * ── Composed under the segment model (0143) ──────────────────────────
     *
     * Taken FIRST, before the channel branches below. Those read the single
     * `channel` column, and for a segment campaign that is only the first of
     * several — worse, `audienceFor` would then read `audience`, which
     * `composeCommunication` writes as 'all' because the old vocabulary cannot
     * express "these five departments". A campaign meant for five departments
     * would have been swept to the entire school, on a timer, with nobody
     * watching. That is the whole reason this branch exists.
     */
    const segments = Array.isArray(message.segments) ? message.segments : [];

    if (segments.length > 0) {
      const elevated = { client: admin, schoolId: message.school_id };

      const [people, pushable] = await Promise.all([
        resolveSegments(segments, elevated),
        pushableProfiles(elevated),
      ]);

      if (people.length === 0) {
        await admin
          .from('communications')
          .update({ status: 'failed', error: 'Nobody matched these groups.' })
          .eq('id', message.id);
        results.push({ id: message.id, channel: 'segments', queued: 0, failed: 0, skipped: 0 });
        continue;
      }

      /**
       * ── Push is sendable on a schedule now ───────────────────────────────
       *
       * This used to strip 'push' from the list, because the only sender was the
       * `send-notification` edge function and that authenticates its caller with
       * `auth.getUser(jwt)` — a sweep has no user, so it genuinely could not
       * invoke it. Everyone with the app was therefore pushed down the cascade
       * onto email or SMS, and the school paid for it.
       *
       * Push is an outbox channel now: `deliverSegmented` queues it and the
       * drain sends it with the service role, no session anywhere. So nothing is
       * dropped, and a scheduled campaign reaches the app exactly as a
       * hand-pressed one does — which also means smart mode stops spending SMS
       * on families who had installed it.
       */
      const sendable = message.channels ?? [];

      /**
       * ── A notice board is published, not delivered ───────────────────────
       *
       * `deliverSegmented` strips 'notice' out of its carriers on purpose — a
       * notice reaches nobody through a gateway, it is a board the portal
       * reads — so a notice-ONLY campaign queues nothing, `tally.queued` is
       * nought, and the line at the end of this branch therefore marked it
       * `failed` with "Nothing could be sent."
       *
       * Nothing had gone wrong. The notice was published and every family
       * could read it; the only thing that failed was this route's arithmetic.
       * A school scheduling the term-dates notice for Monday morning found it
       * red on Monday afternoon.
       *
       * The legacy branch forty lines below has always said the right thing
       * about this ("A notice is a board, not a delivery. Publishing it IS the
       * send.") and was simply unreachable for a segment campaign, because the
       * segment branch comes first and every campaign composed since 0143
       * carries segments. So the same conclusion is reached here.
       *
       * Found by the phone composer (`mobile/lib/comms_data.dart`), which
       * routes every send through this sweep and so meets the case on its
       * commonest channel rather than its rarest.
       */
      if (sendable.length > 0 && sendable.every((channel) => channel === 'notice')) {
        await admin
          .from('communications')
          .update({
            status: 'sent',
            sent_at: new Date().toISOString(),
            // Nobody is unreachable on a board: anyone who can open the portal
            // can read it, and the audience resolved above is who it is FOR,
            // not who it was handed to.
            delivered_count: 0,
            unreachable_count: 0,
            failed_count: 0,
            error: null,
          })
          .eq('id', message.id);
        // App and web push to everyone it is for. Never throws.
        await pushNotice({
          communicationId: message.id,
          schoolId: message.school_id,
          profileIds: people.map((person) => person.profileId),
          senderId: message.created_by ?? null,
        });
        results.push({ id: message.id, channel: 'notice', queued: 0, failed: 0, skipped: 0 });
        continue;
      }

      if (sendable.length === 0) {
        await admin
          .from('communications')
          .update({
            error:
              'Scheduled push is not sent automatically — open Communication and press Send.',
          })
          .eq('id', message.id);
        results.push({ id: message.id, channel: 'push', queued: 0, failed: 0, skipped: 0 });
        continue;
      }

      // Read once: the row's own channel decides which half is filled, so the
      // SMS registration and the WhatsApp template name never cross over.
      const registration = await registrationOf(message.template_id);

      const tally = await deliverSegmented({
        schoolId: message.school_id,
        actorId: null,
        communicationId: message.id,
        mode: message.mode,
        channels: sendable,
        title: message.title,
        body: message.body,
        recipients: people,
        pushable,
        dltTemplateId: message.dlt_template_id ?? registration.sms,
        whatsappTemplate: registration.whatsapp,
        // The same fallback the per-campaign read had: a school with no row,
        // and a row with no name, both come out as "your school".
        schoolName: schoolNames.get(message.school_id) ?? 'your school',
        attachments: readAttachments(message.attachments),
      });

      const notes: string[] = [];
      if (tally.queued === 0) {
        notes.push(unsendableReason(await readinessOf(message.school_id)));
      } else if (tally.unreachable > 0) {
        notes.push(`${tally.unreachable} of ${tally.recipients} had no usable address.`);
      }

      /*
        The MIXED campaign — a notice carried alongside a real delivery.

        The branch above settles a notice-ONLY campaign, and reaches the right
        conclusion for exactly the reason it gives: publishing a board IS the
        send, so `tally.queued === 0` is not a failure. But a campaign carrying
        'notice' AND 'sms' falls through to here, where the only question asked
        was whether the gateway leg queued anything — so a school whose SMS
        channel is off, or which has no sender identity yet, had the whole row
        marked `failed`. Every board reader requires `status = 'sent'`, so the
        notice copy it was also carrying vanished: the half that genuinely
        succeeded was discarded because the half that could not run did not.

        A notice is therefore enough on its own to call the row sent, and the
        reason the other leg went nowhere belongs in `error` — which is read
        and shown beside the campaign — rather than in a status that deletes
        the notice from the board.

        The mobile composer is what surfaced this: `Comms.save` names the board
        on a mixed campaign, so the phone meets this case on its commonest
        channel rather than its rarest.
      */
      const carriesNotice = sendable.includes('notice');

      await admin
        .from('communications')
        .update({
          status: tally.queued > 0 || carriesNotice ? 'sent' : 'failed',
          sent_at: new Date().toISOString(),
          // The drain fills this in as the gateway accepts each message
          // (`refresh_campaign_delivery`, 0481). Nothing is accepted yet.
          delivered_count: 0,
          unreachable_count: tally.skipped + tally.failed,
          failed_count: tally.skipped + tally.failed,
          error: notes.length > 0 ? notes.join(' ') : null,
        })
        .eq('id', message.id);

      results.push({
        id: message.id,
        channel: sendable.join('+'),
        // `queued`, because that is what happened. A sweep report that said
        // `sent` would be the same claim this conversion exists to stop making.
        queued: tally.queued,
        failed: tally.failed,
        skipped: tally.skipped,
      });
      continue;
    }

    // A notice is a board, not a delivery. Publishing it IS the send.
    if (message.channel === 'notice') {
      await admin
        .from('communications')
        .update({ status: 'sent', sent_at: new Date().toISOString(), error: null })
        .eq('id', message.id);
      await pushNotice({
        communicationId: message.id,
        schoolId: message.school_id,
        senderId: message.created_by ?? null,
      });
      results.push({ id: message.id, channel: 'notice', queued: 0, failed: 0, skipped: 0 });
      continue;
    }

    /**
     * A push campaign with no segments cannot be addressed.
     *
     * Not a limit of the schedule any more — push IS sendable on a timer now —
     * but of this legacy path. `deliverCampaign` resolves an audience into
     * `Recipient`, which carries a name, a phone and an email and NO profile id,
     * and a push needs the account to find the device. Only the segment model
     * (0143) resolves people as accounts, so a row reaching here naming push was
     * written before that or by hand.
     */
    if (message.channel === 'push') {
      await admin
        .from('communications')
        .update({
          error:
            'An app-notification campaign must be composed in the message wizard, which resolves accounts rather than phone numbers.',
        })
        .eq('id', message.id);
      results.push({ id: message.id, channel: 'push', queued: 0, failed: 0, skipped: 0 });
      continue;
    }

    /**
     * WhatsApp has no legacy form.
     *
     * It arrived in 0144, after the segment model, so every WhatsApp campaign
     * carries segments and was handled above. A row reaching here naming it was
     * written by hand — `deliverCampaign` has no WhatsApp branch and would send
     * nothing while reporting success, so it is refused with a reason instead.
     */
    if (message.channel === 'whatsapp') {
      await admin
        .from('communications')
        .update({
          error: 'A WhatsApp campaign must be composed in the message wizard.',
        })
        .eq('id', message.id);
      results.push({ id: message.id, channel: 'whatsapp', queued: 0, failed: 0, skipped: 0 });
      continue;
    }

    const recipients = await audienceFor(message, {
      client: admin,
      schoolId: message.school_id,
    });
    if (recipients.length === 0) {
      await admin
        .from('communications')
        .update({ status: 'failed', error: 'Nobody matched this audience.' })
        .eq('id', message.id);
      results.push({ id: message.id, channel: message.channel, queued: 0, failed: 0, skipped: 0 });
      continue;
    }

    const tally = await deliverCampaign({
      schoolId: message.school_id,
      actorId: null,
      communicationId: message.id,
      channel: message.channel,
      title: message.title,
      body: message.body,
      recipients,
      dltTemplateId: (await registrationOf(message.template_id)).sms,
    });

    await admin
      .from('communications')
      .update({
        status: tally.queued > 0 ? 'sent' : 'failed',
        sent_at: new Date().toISOString(),
        delivered_count: 0,
        unreachable_count: tally.skipped + tally.failed,
        failed_count: tally.skipped + tally.failed,
        error:
          tally.queued > 0 ? null : unsendableReason(await readinessOf(message.school_id)),
      })
      .eq('id', message.id);

    results.push({
      id: message.id,
      channel: message.channel,
      queued: tally.queued,
      failed: tally.failed,
      skipped: tally.skipped,
    });
  }

  /**
   * ── The other queue ───────────────────────────────────────────────────────
   * Result announcements a school scheduled for a later moment (0140). They ride
   * this sweep rather than getting a scheduler of their own: a school that has
   * arranged for one signed endpoint to be called every few minutes should not
   * have to arrange a second, and a queue whose drainer was never wired up is
   * the failure the schedule was supposed to prevent.
   *
   * It is deliberately last and deliberately isolated — a campaign sweep that
   * worked must still report that it worked even if this throws.
   */
  let examResults: Awaited<ReturnType<typeof sweepResultNotifications>> = [];
  try {
    const forwarded = request.headers.get('x-forwarded-host') ?? request.headers.get('host');
    const scheme = request.headers.get('x-forwarded-proto') ?? 'https';
    examResults = await sweepResultNotifications(
      admin,
      forwarded ? `${scheme}://${forwarded}` : null,
      MAX_PER_SWEEP,
    );
  } catch (error) {
    examResults = [
      {
        id: 'exam-sweep',
        status: 'failed',
        families: 0,
        sent: 0,
        failed: 0,
        skipped: 0,
        error: error instanceof Error ? error.message : String(error),
      },
    ];
  }

  /**
   * ── What became of the SMS already sent ─────────────────────────────────
   * Spring Edge never calls back with its delivery reports, so this sweep asks
   * it (`springedge-poll.ts`): an OTP that failed at the operator is marked
   * failed within a couple of minutes instead of reading `sent` for ever.
   * Last and isolated, for the same reason as the exam sweep above.
   */
  let smsDelivery: DeliveryPollResult | { error: string };
  try {
    smsDelivery = await pollSpringEdgeDelivery(admin);
  } catch (error) {
    smsDelivery = { error: error instanceof Error ? error.message : String(error) };
  }

  /*
    The same for WhatsApp sent through Spring Edge. Its webhook settles most
    rows first; this catches any whose webhook never came.
  */
  let whatsappDelivery: DeliveryPollResult | { error: string };
  try {
    whatsappDelivery = await pollSpringEdgeDelivery(admin, { channel: 'whatsapp' });
  } catch (error) {
    whatsappDelivery = { error: error instanceof Error ? error.message : String(error) };
  }

  /*
    A parent who stopped answering the "which school?" questions is told the
    chat is closed (whatsapp-routing.ts), so a half-finished exchange does not
    hang on for a day.
  */
  let whatsappChats: { closed: number; error?: string };
  try {
    whatsappChats = await closeIdleWhatsappChats(admin);
    const desk = await closeIdleDeskChats(admin, new Date(), (schoolId, to) => schoolWhatsappVoice(schoolId, to));
    whatsappChats = {
      closed: whatsappChats.closed + desk.closed,
      ...(whatsappChats.error || desk.error ? { error: whatsappChats.error ?? desk.error } : {}),
    };
  } catch (error) {
    whatsappChats = { closed: 0, error: error instanceof Error ? error.message : String(error) };
  }

  return NextResponse.json({
    swept: results.length + examResults.length,
    results,
    examResults,
    smsDelivery,
    whatsappDelivery,
    whatsappChats,
  });
}
