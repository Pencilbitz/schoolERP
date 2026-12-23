'use server';

import { revalidatePath, updateTag } from 'next/cache';
import { after } from 'next/server';
import { z } from 'zod';

import { createCrudActions } from '@/lib/actions/crud';
import { fail, failed, invalid, ok, type ActionResult } from '@/lib/actions/result';
import { isAdminRole } from '@/lib/auth/permissions';
import { requirePage, requireTenant } from '@/lib/auth/session';
import {
  getMessageApprovalSettings,
  messageNeedsApproval,
} from '@/features/communication/approval-settings';
import {
  audienceFor,
  deliverCampaign,
  deliverSegmented,
} from '@/features/communication/deliver';
import { reachNote, sendCounts } from '@/features/communication/campaign-outcome';
import { isFcmConfigured, sendFcm } from '@/lib/messaging/fcm';
import { channelReadiness, unsendableReason } from '@/lib/messaging/send';
import { selectAllIn } from '@/lib/supabase/select-all';
import { createAdminClient, createClient } from '@/lib/supabase/server';
import { describeGuardians, identifyRecipients } from '@/features/communication/recipients';

/**
 * The log's word for a hat, and the identifier's word for a person.
 *
 * `message_log.recipient_kind` is the SENDER's vocabulary — it says `guardian`
 * because that is the table the address came out of. `RecipientIdentity.kind`
 * is the READER's — it says `parent`, because that is what a school calls them
 * on a screen. `applicant` and `other` map to nothing on purpose: neither has a
 * record in the three tables the identifier indexes, so naming a kind for them
 * would only suppress the guess that might still recognise the address.
 */
const IDENTITY_KIND: Record<string, 'student' | 'parent' | 'staff'> = {
  staff: 'staff',
  guardian: 'parent',
  student: 'student',
};

import { titleCase } from '@/lib/format';

import {
  COMMUNICATION_CHANNEL_LABELS,
  communicationSchema,
  communicationTemplateSchema,
  composeSchema,
  effectiveChannels,
  isOfferedChannel,
  segmentSchema,
  SEGMENT_KINDS,
  audienceForSegments,
  templateChannels,
} from '@/features/communication/schema';
import {
  pushableProfiles,
  reachOf,
  resolveSegments,
  type AudienceReach,
} from '@/features/communication/audience';
import { readAttachments } from '@/features/communication/attachments';
import { countDltBlanks } from '@/features/communication/blanks';
import { noticeBoardCacheTag } from '@/features/communication/portal-notices-cache';
import { pushNotice } from '@/features/communication/notice-push';

const PATHS = ['/communication', '/dashboard'];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
}

/**
 * A notice has gone on the board, so the board has changed.
 *
 * ── Why this is separate from `refresh()` ─────────────────────────────────
 * `refresh()` clears the staff screens. This clears the CACHED portal board —
 * `features/communication/portal-notices-cache.ts`, one entry per classroom,
 * shared across every instance. Without it a school would publish a closure,
 * see it on its own notices screen, and every family's board would keep
 * showing yesterday's for up to a minute. It corrects itself when the TTL
 * lapses, which is exactly the shape of bug that gets reported as "sometimes
 * the notices are late" and never reproduced.
 *
 * `updateTag` rather than `revalidateTag`: the latter keeps serving the stale
 * copy while it refreshes, so the person who just pressed Send would reload
 * and not see their own notice. It may only be called from a Server Action,
 * which every caller here is.
 */
async function refreshNoticeBoard(schoolId: string) {
  revalidatePath('/parent/notices');
  revalidatePath('/my/notices');
  updateTag(noticeBoardCacheTag(schoolId));
}

export async function createCommunication(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  const parsed = communicationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  if (parsed.data.audience === 'class' && !parsed.data.class_name) {
    return fail('Pick the class this message is for.', { class_name: ['Pick a class'] });
  }

  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase
      .from('communications')
      .insert({
        school_id: session.schoolId,
        title: parsed.data.title,
        body: parsed.data.body,
        channel: parsed.data.channel,
        audience: parsed.data.audience,
        class_name: parsed.data.class_name || null,
        section: parsed.data.section || null,
        status: 'draft',
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'createCommunication' });

    refresh();
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'createCommunication' });
  }
}

export async function updateCommunication(
  id: string,
  input: unknown,
): Promise<ActionResult<null>> {
  const parsed = communicationSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data: existing } = await supabase
      .from('communications')
      .select('status')
      .eq('id', id)
      .maybeSingle();

    if (existing?.status === 'sent') {
      return fail('This message has already been sent and can no longer be edited.');
    }

    const { error } = await supabase
      .from('communications')
      .update({
        title: parsed.data.title,
        body: parsed.data.body,
        channel: parsed.data.channel,
        audience: parsed.data.audience,
        class_name: parsed.data.class_name || null,
        section: parsed.data.section || null,
      })
      .eq('id', id);

    if (error) return failed(error, { action: 'updateCommunication' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'updateCommunication' });
  }
}

/**
 * Delete a campaign.
 *
 * ── Why authorship is checked here and in the database ────────────────────
 * A campaign is something a named colleague wrote and sent under their own
 * name, so since 0306 only that person — or an administrator — may remove it.
 * The RLS policy is the rule; this check exists because PostgREST reports a
 * delete that matched no row as a SUCCESS, so without it the screen would say
 * "Message deleted" about a message still sitting in the list.
 *
 * The admin override is not a courtesy: `created_by` is `on delete set null`,
 * and a campaign written by somebody who has left the school has no author to
 * be.
 */
export async function deleteCommunication(id: string): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data: existing } = await supabase
      .from('communications')
      .select('created_by, channel, status, sent_at')
      .eq('id', id)
      .maybeSingle();

    if (!existing) return fail('That message no longer exists.');

    const admin = isAdminRole(session.role);
    if (existing.created_by !== session.userId && !admin) {
      return fail('Only the colleague who wrote this message can delete it.');
    }

    // A notice that is up may be taken down by its author on the day it went
    // up, and not after (0653). The policy enforces it; this says so in words,
    // because a refused delete otherwise reports as a success that changed nothing.
    const publishedNotice = existing.channel === 'notice' && existing.status === 'sent';
    if (publishedNotice && !admin && !isSchoolToday(existing.sent_at)) {
      return fail('A notice can only be deleted on the day it was put up.');
    }

    const { data: gone, error } = await supabase
      .from('communications')
      .delete()
      .eq('id', id)
      .select('id');
    if (error) return failed(error, { action: 'deleteCommunication' });
    if (!gone || gone.length === 0) {
      return fail('That message could not be deleted under this login.');
    }

    refresh();
    if (publishedNotice) await refreshNoticeBoard(session.schoolId);
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'deleteCommunication' });
  }
}

/** Whether an instant falls on today's date on the school's clock (Asia/Kolkata). */
function isSchoolToday(at: string | null): boolean {
  if (!at) return false;
  const day = (instant: Date) => instant.toLocaleDateString('en-CA', { timeZone: 'Asia/Kolkata' });
  return day(new Date(at)) === day(new Date());
}

/**
 * Change the words of a notice that is up — its author, on the day it went up
 * (0653's `edit_my_notice`, which is the rule; this is the way to it).
 *
 * Who it is for and when it went up are not editable: they are what was
 * published. No new push either — the people it was for were already told,
 * and they read the corrected text when they open it.
 */
export async function editNotice(
  id: string,
  input: { title: string; body: string },
): Promise<ActionResult<{ editedAt: string }>> {
  const parsed = z
    .object({
      title: z.string().trim().min(1, 'Give the notice a title.').max(200),
      body: z.string().trim().min(1, 'Write something in the notice.'),
    })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('edit_my_notice', {
      p_id: id,
      p_title: parsed.data.title,
      p_body: parsed.data.body,
    });
    if (error) {
      // The function's own sentences are written for the person reading them.
      if (error.code === '42501' || error.code === '22023' || error.code === 'P0002') {
        return fail(error.message);
      }
      return failed(error, { action: 'editNotice' });
    }

    refresh();
    await refreshNoticeBoard(session.schoolId);
    return ok({ editedAt: data });
  } catch (error) {
    return failed(error, { action: 'editNotice' });
  }
}

/**
 * The sentence a school reads when its campaign reached nobody.
 *
 * Asked only on the failure path -- a campaign that queued something never pays
 * for this query -- and asked once, because the row and the toast want the same
 * sentence and an administrator comparing the two should not find them
 * disagreeing.
 */
async function unsendableCause(schoolId: string): Promise<string> {
  return unsendableReason(await channelReadiness(schoolId));
}

/**
 * Send a campaign.
 *
 * ── Why this stopped being one call to one edge function ──────────────────
 * It used to invoke `send-notification` for every channel. That function is
 * Firebase Cloud Messaging and nothing else — it reads `channel` only to copy
 * it into the push payload. So an email campaign became a push to whoever had
 * the app open, and no email was sent; nothing reported a problem, because
 * from the sender's side nothing had gone wrong.
 *
 * Now each channel goes to a transport that can carry it: push to the edge
 * function, email through `lib/messaging` (the seam the fee reminders and
 * admission credentials already use), and a notice nowhere at all, because a
 * notice is a board the portal reads.
 *
 * ── Why a partial send is still a send ────────────────────────────────────
 * A campaign of four hundred where nine numbers are missing has told three
 * hundred and ninety-one families. Marking that failed would be the application
 * choosing the less useful of two truths, so it is `sent`, the counts say what
 * happened, and `message_log` says to whom — which is the question the school
 * gets asked a week later.
 */
export async function sendCommunication(
  id: string,
): Promise<
  /**
   * `outgoing` is how many messages were written down, not delivered — nothing
   * here calls a provider any more (OI-10). It is NOT called `queued`: that field
   * is a boolean and already means "held for approval, nothing attempted", which
   * the composer branches on.
   *
   * `inApp` is how many people have it in the app and were not emailed.
   */
  ActionResult<{
    outgoing: number;
    failed: number;
    skipped: number;
    inApp?: number;
    queued?: boolean;
  }>
> {
  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const { data: message } = await supabase
      .from('communications')
      .select('*')
      .eq('id', id)
      .maybeSingle();

    if (!message) return fail('That message no longer exists.');
    if (message.status === 'sent') return fail('This message has already been sent.');

    /* ---- A template's blanks, still blank ------------------------------- */
    //
    // Older wording written for SMS still carries `{#var#}` blanks, and sent
    // as it is the families simply read the braces. The composer keeps Send
    // off until they are replaced; this is the same refusal for a draft saved
    // with them and sent later from the mailbox.
    const blanksLeft = countDltBlanks(message.title, message.body);
    if (blanksLeft > 0) {
      return fail(
        blanksLeft === 1
          ? 'This message still has a {#var#} variable to replace. Fill it in before sending.'
          : `This message still has ${blanksLeft} {#var#} variables to replace. Fill them in before sending.`,
      );
    }

    /* ---- Does this school read it before it goes? (0303) ----------------- */
    //
    // Ahead of every branch below, because each of them is a door out of the
    // building: putting the check inside one of them would leave the other two
    // open. The database refuses the same thing again in `guard_communication_
    // send`, and this exists so the refusal arrives as a sentence rather than
    // as a Postgres exception.
    if (message.approval_status === 'pending') {
      return fail('This message is waiting for approval and cannot be sent yet.');
    }
    if (message.approval_status === 'rejected') {
      return fail(
        message.approval_note
          ? `This message was sent back: “${message.approval_note}” Edit it and submit it again.`
          : 'This message was sent back by its approver. Edit it and submit it again.',
      );
    }

    if (message.approval_status !== 'approved') {
      const approval = await getMessageApprovalSettings(supabase, session.schoolId);
      // The channels the campaign ACTUALLY uses. `channel` alone holds only the
      // first of a segment campaign's cascade (0143), so reading it would let a
      // three-channel message out on the strength of its cheapest one.
      const carrying = message.channels?.length ? message.channels : [message.channel];

      if (
        messageNeedsApproval({
          settings: approval.settings,
          channels: carrying,
          authorIsAdmin: isAdminRole(session.role),
        })
      ) {
        const { error: queueError } = await supabase
          .from('communications')
          .update({
            approval_status: 'pending',
            submitted_at: new Date().toISOString(),
            submitted_by: session.userId,
            approval_note: null,
            approval_by: null,
            approval_at: null,
          })
          .eq('id', id);

        if (queueError) return failed(queueError, { action: 'sendCommunication' });

        await supabase.from('communication_approval_events').insert({
          school_id: session.schoolId,
          communication_id: id,
          action: 'submitted',
          title: message.title,
          body: message.body,
          actor_id: session.userId,
        });

        refresh();
        revalidatePath('/communication/approvals');
        // `ok`, not `fail`: nothing went wrong. The message did what this
        // school asks of it, and the caller reads `queued` to say so rather
        // than reporting a delivery that has not happened.
        return ok({ outgoing: 0, failed: 0, skipped: 0, queued: true });
      }
    }

    /* ---- Composed under the segment model (0143) ------------------------- */
    //
    // Taken before the channel branches below, because those read the single
    // `channel` column — which for a segment campaign is only the first of
    // several and would send one channel's worth of a message meant for three.
    const segments = Array.isArray(message.segments) ? message.segments : [];

    if (segments.length > 0) {
      const [people, pushable] = await Promise.all([
        resolveSegments(segments),
        pushableProfiles(),
      ]);

      if (people.length === 0) {
        await supabase
          .from('communications')
          .update({ status: 'failed', error: 'Nobody matched these groups.' })
          .eq('id', id);
        refresh();
        return fail('Nobody matched these groups. Check the filters still name something.');
      }

      /* ---- A board is published, not delivered -------------------------- */
      //
      // `deliverSegmented` strips 'notice' out of its carriers on purpose — a
      // notice reaches nobody through a gateway — so a notice-ONLY campaign
      // queues nothing, `handed` is nought, and the arithmetic below would
      // have filed a perfectly published notice as "Nobody could be reached:
      // 0 of 240 have no usable address", with the board cache left stale so
      // no family saw it for a minute either.
      //
      // Nothing had gone wrong. The sweeper reached the same conclusion first
      // (/api/communication/dispatch) because the phone has always routed its
      // notices through it; this is the hand-pressed half of that, and it
      // became reachable the moment the web composer got a notice tick of its
      // own. The legacy `channel === 'notice'` branch below says the same
      // thing and cannot be reached by a campaign composed since 0143.
      const carrying: string[] = Array.isArray(message.channels) ? message.channels : [];
      if (carrying.length > 0 && carrying.every((channel) => channel === 'notice')) {
        await supabase
          .from('communications')
          .update({
            status: 'sent',
            sent_at: new Date().toISOString(),
            // Nobody is unreachable on a board: anyone who can open the
            // portal can read it, and the audience resolved above is who it
            // is FOR, not who it was handed to.
            delivered_count: 0,
            unreachable_count: 0,
            failed_count: 0,
            error: null,
          })
          .eq('id', id);
        refresh();
        await refreshNoticeBoard(session.schoolId);
        // Ring the app and the browser of everyone it is for — after the
        // response, so pressing Send does not wait on Firebase.
        const schoolId = session.schoolId;
        const senderId = session.userId;
        const profileIds = people.map((person) => person.profileId);
        after(() => pushNotice({ communicationId: id, schoolId, profileIds, senderId }));
        return ok({ outgoing: 0, failed: 0, skipped: 0 });
      }

      const tally = await deliverSegmented({
        schoolId: session.schoolId,
        actorId: session.userId,
        communicationId: id,
        mode: message.mode,
        channels: message.channels,
        title: message.title,
        body: message.body,
        recipients: people,
        pushable,
        schoolName: session.school?.name ?? 'your school',
        attachments: readAttachments(message.attachments),
      });

      // Push is the edge function's to send — it holds the Firebase credential.
      // Invoked only when the cascade actually routed somebody to it, because
      // an empty invocation would mark the campaign sent before email had been
      // counted.
      let pushed = 0;
      if (tally.pushProfileIds.length > 0) {
        const { data: pushResult } = await supabase.functions.invoke<{
          delivered: number;
          failed: number;
        }>('send-notification', {
          body: { communicationId: id, schoolId: session.schoolId, profileIds: tally.pushProfileIds },
        });
        pushed = pushResult?.delivered ?? 0;
      }

      const handed = tally.queued + pushed;
      const counts = sendCounts(tally);

      await supabase
        .from('communications')
        .update({
          status: 'sent',
          sent_at: new Date().toISOString(),
          // The copies in the app are there already. Emails are drained within
          // thirty seconds, and `refresh_campaign_delivery` (0481, 0727) adds
          // them as they go out.
          ...counts,
          delivered_count: Math.max(counts.delivered_count, pushed),
          // A campaign that reached nobody is still `sent` — it was attempted —
          // but the reason is recorded, so the school is not left reading a
          // nought with no explanation.
          error: reachNote(tally),
        })
        .eq('id', id);

      refresh();
      return ok({
        outgoing: handed,
        failed: tally.failed,
        skipped: tally.skipped,
        inApp: tally.inApp,
      });
    }

    /* ---- A notice is not delivered anywhere; it is read ------------------ */
    if (message.channel === 'notice') {
      await supabase
        .from('communications')
        .update({ status: 'sent', sent_at: new Date().toISOString(), error: null })
        .eq('id', id);
      refresh();
      // The board is cached per classroom now. Publishing is the one moment it
      // has to change, and the only moment anybody notices if it does not.
      await refreshNoticeBoard(session.schoolId);
      {
        const schoolId = session.schoolId;
        const senderId = session.userId;
        after(() => pushNotice({ communicationId: id, schoolId, senderId }));
      }
      return ok({ outgoing: 0, failed: 0, skipped: 0 });
    }

    /* ---- Push still belongs to the edge function ------------------------- */
    if (message.channel === 'push') {
      const { data, error } = await supabase.functions.invoke<{
        delivered: number;
        failed: number;
      }>('send-notification', {
        body: { communicationId: id, schoolId: session.schoolId },
      });

      if (error) {
        await supabase
          .from('communications')
          .update({ status: 'failed', error: error.message })
          .eq('id', id);
        refresh();
        return fail(
          `Delivery failed: ${error.message}. Check that the send-notification edge function is deployed.`,
        );
      }

      refresh();
      // Push only: the edge function reports what it actually delivered.
      return ok({ outgoing: data?.delivered ?? 0, failed: data?.failed ?? 0, skipped: 0 });
    }

    /* ---- Email, to the people it was addressed to ------------------------ */
    const recipients = await audienceFor(message);

    if (recipients.length === 0) {
      await supabase
        .from('communications')
        .update({ status: 'failed', error: 'Nobody matched this audience.' })
        .eq('id', id);
      refresh();
      return fail(
        message.audience === 'class'
          ? 'Nobody matched that class. Check the class is still named the same.'
          : 'Nobody matched this audience.',
      );
    }

    // A draft saved on SMS or WhatsApp before they were withdrawn.
    if (!isOfferedChannel(message.channel)) {
      return fail(
        'SMS and WhatsApp are no longer offered. Edit the message, choose the app or email, and send it again.',
      );
    }

    const tally = await deliverCampaign({
      schoolId: session.schoolId,
      actorId: session.userId,
      communicationId: id,
      channel: message.channel,
      title: message.title,
      body: message.body,
      recipients,
    });

    await supabase
      .from('communications')
      .update({
        // Nothing QUEUED at all is a setup gap worth surfacing as a failure; one
        // message written down is a campaign that went out. The difference from
        // before is only when the count arrives, not what it counts.
        status: tally.queued > 0 ? 'sent' : 'failed',
        sent_at: new Date().toISOString(),
        // Filled in by the drain through `refresh_campaign_delivery` (0481) as
        // the gateway accepts each message. Nothing is accepted yet.
        delivered_count: 0,
        unreachable_count: tally.skipped + tally.failed,
        failed_count: tally.skipped + tally.failed,
        error: tally.queued > 0 ? null : await unsendableCause(session.schoolId),
      })
      .eq('id', id);

    refresh();

    if (tally.queued === 0) {
      return fail(await unsendableCause(session.schoolId));
    }

    return ok({ outgoing: tally.queued, failed: tally.failed, skipped: tally.skipped });
  } catch (error) {
    return failed(error, { action: 'sendCommunication' });
  }
}

/**
 * Register (or refresh) this browser's FCM token for the signed-in user.
 *
 * ── Why the conflict target is `(profile_id, token)` and not `token` ──────
 * It used to be `token`, matching the `unique (token)` key 0008 gave the table
 * on the assumption that one device meant one login. It does not: the app's
 * account switcher signs several accounts in on one install, and FCM hands
 * every one of them the SAME registration token — and a browser does the same
 * thing when two members of a family use one profile.
 *
 * With the old target the second login's upsert resolved to an UPDATE of the
 * first login's row, which `device_tokens_update` (`profile_id = auth.uid()`)
 * then filtered out. That is a successful statement which changes no rows, so
 * this function returned ok() and the second account never received a single
 * push. 0613 re-keys the table on `(profile_id, token)` so the row is the thing
 * the policies were always written about.
 *
 * ── Why this straddles two schemas ───────────────────────────────────────────
 * This target needs 0613's `(profile_id, token)` key, and 0613 is NOT applied
 * on every database that runs this code — it is not applied on the development
 * project today. Against the old `(token)` key PostgREST raises 42P10 ("no
 * unique or exclusion constraint matching the ON CONFLICT specification").
 *
 * That was once described here as a deliberate trade — a loud failure beating a
 * silent one. It was not a trade, because nothing was listening: the only
 * callers are `syncPushRegistration`, which swallows every failure by design,
 * and a settings button almost nobody presses. The visible result was that
 * `device_tokens` held ten Android rows and NOT ONE web row, and no browser had
 * ever received a push.
 *
 * So the write tries the correct target and, only on 42P10, repeats it against
 * the pre-0613 key. One extra round trip on an un-migrated database buys web
 * push working there, and the day 0613 lands the first attempt simply succeeds
 * and the fallback goes cold on its own.
 */
export async function registerDeviceToken(
  token: string,
  platform: 'web' | 'ios' | 'android' = 'web',
): Promise<ActionResult<null>> {
  const parsed = z.object({ token: z.string().min(20).max(500) }).safeParse({ token });
  if (!parsed.success) return fail('Invalid device token.');

  try {
    const session = await requireTenant();
    const supabase = await createClient();

    const row = {
      school_id: session.schoolId,
      profile_id: session.userId,
      token: parsed.data.token,
      platform,
      audience: session.role === 'parent' ? 'parents' : 'staff',
      last_seen: new Date().toISOString(),
    };

    let { error } = await supabase
      .from('device_tokens')
      .upsert(row, { onConflict: 'profile_id,token' });

    // 42P10 means this database has not had 0613 applied, nothing else.
    if (error?.code === '42P10') {
      ({ error } = await supabase.from('device_tokens').upsert(row, { onConflict: 'token' }));
    }

    if (error) return failed(error, { action: 'registerDeviceToken' });
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'registerDeviceToken' });
  }
}

/** What Firebase said about a test sent to one browser. */
export interface PushTestOutcome {
  /** Firebase accepted it for this browser. Not the same as it being shown. */
  accepted: boolean;
  /** Firebase's refusal code, or `not-configured` / `auth` from the adapter. */
  code: string | null;
  error: string | null;
  /** The registration was dead and its row has been deleted. */
  removed: boolean;
}

/**
 * Send a test notification to the browser that asked, and say what Firebase
 * answered.
 *
 * ── Why it exists ─────────────────────────────────────────────────────────
 * With permission granted, the opt-in panel could only say "this device is set
 * up". Registration failures are logged to the console and nowhere else, and a
 * push Firebase refuses is recorded only in `message_log`, which the reader
 * cannot see. So "notifications don't work" had a dozen causes and no way
 * to tell them apart from the browser. This sends one push to this browser only
 * and returns Firebase's answer, and the page then watches for it to arrive.
 *
 * Only to a token the caller owns in this school, read through the caller's own
 * client so RLS checks it, which keeps this from being used to push text to
 * somebody else's browser.
 *
 * Not written to `message_log`. A school is billed from that table, and this
 * test is not a message from the school.
 */
export async function sendTestPush(token: string): Promise<ActionResult<PushTestOutcome>> {
  const parsed = z.object({ token: z.string().min(20).max(500) }).safeParse({ token });
  if (!parsed.success) return fail('Invalid device token.');

  try {
    const session = await requireTenant();

    if (!isFcmConfigured()) {
      return ok({
        accepted: false,
        code: 'not-configured',
        error: 'FIREBASE_SERVICE_ACCOUNT is not set on this deployment.',
        removed: false,
      });
    }

    const supabase = await createClient();
    const { data: row, error } = await supabase
      .from('device_tokens')
      .select('token')
      .eq('profile_id', session.userId)
      .eq('school_id', session.schoolId)
      .eq('token', parsed.data.token)
      .maybeSingle();

    if (error) return failed(error, { action: 'sendTestPush' });
    if (!row) {
      return fail('This browser is not registered for this school yet. Reload the page and try again.');
    }

    const result = await sendFcm(parsed.data.token, {
      title: 'Test notification',
      body: 'Notifications are working on this device.',
      data: {
        purpose: 'push.test',
        profile_id: session.userId,
        school_id: session.schoolId,
      },
    });

    // The same pruning the real senders do, so the next sign-in registers afresh.
    if (result.permanent) {
      await supabase
        .from('device_tokens')
        .delete()
        .eq('profile_id', session.userId)
        .eq('token', parsed.data.token);
    }

    return ok({
      accepted: result.ok,
      code: result.code ?? null,
      error: result.error,
      removed: result.permanent,
    });
  } catch (error) {
    return failed(error, { action: 'sendTestPush' });
  }
}

/* -------------------------------------------------------------------------- */
/* Stopping a send (0530)                                                     */
/* -------------------------------------------------------------------------- */

export interface CancelOutcome {
  /** Messages this call prevented. */
  stopped: number;
  /** Messages it was too late for. NOT recalled — see below. */
  alreadyGone: number;
}

/**
 * Stop a campaign that has not finished going out.
 *
 * ── What this can and cannot do ───────────────────────────────────────────
 * It stops what is still queued. It cannot unsend. A row a worker is already
 * holding is left exactly alone — it may be mid-request to a gateway, and
 * marking it cancelled here would leave the queue saying one thing about a
 * message the parent has in their hand.
 *
 * So the two numbers are returned separately and must stay separate on any
 * screen that shows them. "Cancelled" over a total that includes four hundred
 * delivered messages is the single most misleading thing this feature could
 * say, and a school acts on it — they stop chasing the mistake.
 *
 * ── Why the campaign row is marked too ────────────────────────────────────
 * A scheduled campaign that has not swept yet is `draft` with a
 * `scheduled_for`, and the sweeper reads `status = 'draft'`. Clearing the date
 * would turn it back into an ordinary draft and lose the fact that somebody
 * stopped it; `cancelled` keeps the record and takes it out of the sweep.
 */
export async function cancelCommunication(id: unknown): Promise<ActionResult<CancelOutcome>> {
  const parsed = z.string().uuid().safeParse(id);
  if (!parsed.success) return fail('Unknown message.');

  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    /*
     * Read through the CALLER's client, so RLS decides whether this campaign is
     * theirs to stop. Everything after this point uses the service role — the
     * queue is not a tenant's table — and this read is what authorises it.
     */
    const { data: campaign } = await supabase
      .from('communications')
      .select('id, status, title')
      .eq('id', parsed.data)
      .maybeSingle();

    if (!campaign) return fail('That message does not exist, or is not yours to stop.');
    if (campaign.status === 'cancelled') return fail('That message was already stopped.');

    const admin = createAdminClient();

    const { data: result, error } = await admin.rpc('cancel_queued_messages', {
      p_school: session.schoolId,
      p_entity_type: 'communications',
      p_entity_id: campaign.id,
    });
    if (error) return failed(error, { action: 'cancelCommunication' });

    const row = Array.isArray(result) ? result[0] : result;
    const stopped = row?.stopped ?? 0;
    const alreadyGone = row?.already_gone ?? 0;

    /*
     * The campaign is only marked cancelled if NOTHING went out. A campaign
     * that reached four hundred families and was stopped at the four hundred
     * and first is a campaign that was SENT, and filing it as cancelled would
     * hide it from every report that counts what this school sent.
     */
    await admin
      .from('communications')
      .update({
        status: alreadyGone > 0 ? 'sent' : 'cancelled',
        error:
          alreadyGone > 0
            ? `Stopped partway: ${stopped} were not sent, ${alreadyGone} had already gone.`
            : 'Stopped before anything was sent.',
      })
      .eq('id', campaign.id)
      .eq('school_id', session.schoolId);

    refresh();
    return ok({ stopped, alreadyGone });
  } catch (error) {
    return failed(error, { action: 'cancelCommunication' });
  }
}

/* -------------------------------------------------------------------------- */
/* Templates                                                                  */
/* -------------------------------------------------------------------------- */

const templates = createCrudActions({
  table: 'communication_templates',
  page: 'communication',
  schema: communicationTemplateSchema,
  revalidate: ['/communication', '/communication/templates'],
  label: 'template',
});

/**
 * An alert has one set of words per channel. The database refuses a second
 * (0298, 0728); this says which template already holds them.
 */
async function alertWordsHeld(
  input: unknown,
  exceptId?: string,
): Promise<ActionResult<never> | null> {
  await requirePage('communication', 'edit');

  const parsed = communicationTemplateSchema.safeParse(input);
  if (!parsed.success || !parsed.data.event_key) return null;
  const wanted: readonly string[] = parsed.data.channels;

  const supabase = await createClient();
  const { data } = await supabase
    .from('communication_templates')
    .select('*')
    .eq('event_key', parsed.data.event_key);

  for (const row of data ?? []) {
    if (row.id === exceptId) continue;
    const shared = templateChannels(row).filter((channel) => wanted.includes(channel));
    if (shared.length === 0) continue;
    const named = shared.map((channel) => COMMUNICATION_CHANNEL_LABELS[channel]).join(' and ');
    const message = `“${row.name}” already holds this alert's words for ${named}. Edit that template, or choose another channel.`;
    return fail(message, { channels: [message] });
  }
  return null;
}

export async function createCommunicationTemplate(
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  return (await alertWordsHeld(input)) ?? templates.create(input);
}

export async function updateCommunicationTemplate(
  id: string,
  input: unknown,
): Promise<ActionResult<null>> {
  return (await alertWordsHeld(input, id)) ?? templates.update(id, input);
}

export const deleteCommunicationTemplate = templates.remove;

/* -------------------------------------------------------------------------- */
/* The composer (0143)                                                        */
/* -------------------------------------------------------------------------- */

/**
 * How many people the chosen groups come to, and who each channel can reach.
 *
 * Called as the composer is being filled in, before anything is created, so it
 * takes the segments rather than a campaign id. Read-only and idempotent: it
 * sends nothing and writes nothing, which is what lets the UI call it on every
 * change to a group without a school wondering what it just did.
 */
export async function previewAudience(
  input: unknown,
): Promise<ActionResult<AudienceReach>> {
  const parsed = z.array(segmentSchema).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication');

    // No groups is not an error — it is the composer's opening state, and
    // returning zeroes lets the reach cards render before anything is picked.
    if (parsed.data.length === 0) {
      return ok({
        total: 0,
        push: { reachable: 0, missing: 0, invalid: 0 },
        devices: 0,
        email: { reachable: 0, missing: 0, invalid: 0 },
        unreachable: 0,
        combos: {},
        cascade: { push: 0, email: 0, unreachable: 0 },
      });
    }

    const [people, pushable] = await Promise.all([
      resolveSegments(parsed.data),
      pushableProfiles(),
    ]);

    return ok(reachOf(people, pushable));
  } catch (error) {
    return failed(error, { action: 'previewAudience' });
  }
}

/**
 * Save a campaign composed under the segment model.
 *
 * `channel` and `audience` are still written, because they are NOT NULL and
 * because every list, filter and report predating 0143 reads them. `channel`
 * takes the first of the cascade; `audience` is `audienceForSegments`, which is
 * 'all' only where the segments genuinely span more than one of the old five
 * words.
 *
 * It used to be the literal 'all' always, on the reasoning that a campaign to
 * "8B parents and the transport staff" cannot be said in five words. True, and
 * it put every staff notice on every parent's board: the notice board is read
 * off that column, and `notice_visible_to_me` has a correct `when 'staff' then
 * false` arm that nothing could ever reach. See 0589.
 */
export async function composeCommunication(
  input: unknown,
): Promise<
  /**
   * `queued` means the same thing it means on `sendCommunication`: held for
   * approval, nothing attempted. The composer branches on it so that it never
   * announces "Scheduled" about a campaign that is actually waiting on a
   * signature.
   */
  ActionResult<{ id: string; queued?: boolean }>
> {
  const parsed = composeSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('communication', 'edit');
    const supabase = await createClient();

    const channels = effectiveChannels(parsed.data.mode, parsed.data.channels);
    const scheduledFor = parsed.data.scheduled_for || null;

    // A date is a send: the sweeper puts it out on the minute, past the check
    // `sendCommunication` makes. An undated draft may keep its blanks.
    if (scheduledFor && countDltBlanks(parsed.data.title, parsed.data.body) > 0) {
      return fail('Replace the template’s {#var#} variables before scheduling it.');
    }

    /* ---- A DATE is a send, so it meets the approval policy too (0303) ---- */
    //
    // ── The hole this closes ──────────────────────────────────────────────
    // `messageNeedsApproval` was consulted in exactly one place:
    // `sendCommunication`. But the composer only CALLS that on the
    // press-it-now branch — give the campaign a time, or save a dated draft,
    // and it returned here and stopped. The row went in as a plain `draft`
    // carrying `scheduled_for`, `approval_status` defaulted to
    // `not_required`, `claim_due_campaigns` (0511) has no approval predicate,
    // and the sweeper put the whole thing out on the minute. The approvals
    // queue never saw it, and the screen said "Scheduled" rather than
    // "waiting for approval". A school with approval ON could get an
    // unapproved campaign out simply by dating it.
    //
    // `guard_communication_send` does not catch it either: that trigger fires
    // when a row is moved to `sent` while already `pending`/`rejected`, and a
    // row that was never submitted is invisible to it — and by the time the
    // sweep writes `sent` the messages are already in the outbox anyway.
    //
    // So the question is asked at the door that DATES the row, which is the
    // only other way out of the building. An undated draft is left alone on
    // purpose: a draft is not a send, nothing will pick it up, and the send
    // path asks the same question when somebody finally presses the button.
    // The phone draws the line in the same place (`Comms.save`:
    // `sendNow || sendAt != null`).
    let queued = false;
    if (scheduledFor) {
      const approval = await getMessageApprovalSettings(supabase, session.schoolId);
      queued = messageNeedsApproval({
        settings: approval.settings,
        channels,
        authorIsAdmin: isAdminRole(session.role),
      });
    }

    const { data, error } = await supabase
      .from('communications')
      .insert({
        school_id: session.schoolId,
        title: parsed.data.title,
        body: parsed.data.body,
        channel: channels[0] ?? 'notice',
        audience: audienceForSegments(parsed.data.segments),
        mode: parsed.data.mode,
        channels,
        segments: parsed.data.segments,
        priority: parsed.data.priority,
        tag: parsed.data.tag || null,
        template_id: parsed.data.template_id || null,
        /*
         * The date is KEPT on a campaign that has to wait.
         *
         * The phone's answer to the same problem is to write no date at all,
         * which is safe and loses the minute the school chose. It does not
         * have to be lost: the sweep refuses a row that is `pending` or
         * `rejected` (see /api/communication/dispatch), and `approveMessage`
         * releases the claim, so a signed-off campaign goes out at its own
         * time — or immediately, if the signature came after it.
         */
        scheduled_for: scheduledFor,
        attachments: parsed.data.attachments,
        status: 'draft',
        // `not_required` is the column's own default and is stated rather
        // than left out, so that one line carries the whole decision and
        // there is no second shape of this insert to keep in step.
        approval_status: queued ? 'pending' : 'not_required',
        submitted_at: queued ? new Date().toISOString() : null,
        submitted_by: queued ? session.userId : null,
        created_by: session.userId,
      })
      .select('id')
      .single();

    if (error) return failed(error, { action: 'composeCommunication' });

    if (queued) {
      // The trail, same entry `sendCommunication` and `submitForApproval`
      // write — the approvals screen reads this, not the row, for "who sent
      // it up and what did it say at the time".
      await supabase.from('communication_approval_events').insert({
        school_id: session.schoolId,
        communication_id: data.id,
        action: 'submitted',
        title: parsed.data.title,
        body: parsed.data.body,
        actor_id: session.userId,
      });
      revalidatePath('/communication/approvals');
    }

    refresh();
    return ok({ id: data.id, queued });
  } catch (error) {
    return failed(error, { action: 'composeCommunication' });
  }
}

/* -------------------------------------------------------------------------- */
/* Picking people by name                                                     */
/* -------------------------------------------------------------------------- */

export interface PersonHit {
  id: string;
  name: string;
  detail: string | null;
}

/**
 * Find people to name individually.
 *
 * ── Why this is a search and not a list ───────────────────────────────────
 * A school has a hundred and thirty-eight students. Sending all of them to the
 * browser so a dropdown can filter them is a payload nobody reads and a leak of
 * the whole roll into a page that only needed five names. The query runs where
 * the rows are, RLS applies, and at most `LIMIT` come back.
 */
export async function searchPeople(
  kind: unknown,
  query: unknown,
): Promise<ActionResult<PersonHit[]>> {
  const parsed = z
    .object({ kind: z.enum(SEGMENT_KINDS), query: z.string().trim().max(80) })
    .safeParse({ kind, query });
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('communication');
    const supabase = await createClient();
    const needle = parsed.data.query;
    const LIMIT = 25;

    // Blank is allowed: it is what the picker opens with, and showing the first
    // few names is friendlier than an empty box that gives no hint of shape.
    const like = needle === '' ? '%' : `%${needle}%`;

    switch (parsed.data.kind) {
      case 'parents': {
        /*
         * A school knows a family by the child (0656): a teacher looking for
         * Nitya's father types "Nitya", not "Rajesh". So a parent is found by
         * their own name OR their child's, and is listed as
         * "Nitya Agarwal · Father (Rajesh Agarwal)".
         */
        const childNeedle = needle.replace(/[,()*%\\]/g, ' ').trim();
        const [{ data: byName }, { data: kids }] = await Promise.all([
          supabase
            .from('guardians')
            .select('id, full_name, phone, relation')
            .eq('is_active', true)
            .ilike('full_name', like)
            .order('full_name')
            .limit(LIMIT),
          childNeedle
            ? supabase
                .from('students')
                .select('id')
                .eq('status', 'active')
                .or(`first_name.ilike.%${childNeedle}%,last_name.ilike.%${childNeedle}%`)
                .limit(LIMIT)
            : Promise.resolve({ data: [] as { id: string }[] }),
        ]);
        const kidIds = (kids ?? []).map((row) => row.id);
        const { data: links } = kidIds.length
          ? await supabase.from('guardian_students').select('guardian_id').in('student_id', kidIds)
          : { data: [] as { guardian_id: string }[] };
        const known = new Set((byName ?? []).map((row) => row.id));
        const viaChild = [...new Set((links ?? []).map((row) => row.guardian_id))].filter(
          (id) => !known.has(id),
        );
        const { data: byChild } = viaChild.length
          ? await supabase
              .from('guardians')
              .select('id, full_name, phone, relation')
              .eq('is_active', true)
              .in('id', viaChild.slice(0, LIMIT))
          : { data: [] as NonNullable<typeof byName> };

        const guardians = [...(byChild ?? []), ...(byName ?? [])].slice(0, LIMIT);
        const described = await describeGuardians(supabase, guardians);
        return ok(
          guardians
            .map((row) => ({
              id: row.id,
              name: described.get(row.id)?.name ?? row.full_name,
              detail:
                described.get(row.id)?.detail ??
                ([titleCase(row.relation), row.phone].filter(Boolean).join(' · ') || null),
            }))
            .sort((a, b) => a.name.localeCompare(b.name)),
        );
      }
      case 'staff': {
        const { data } = await supabase
          .from('staff')
          .select('id, first_name, last_name, department, phone')
          .eq('status', 'active')
          .ilike('first_name', like)
          .order('first_name')
          .limit(LIMIT);
        return ok(
          (data ?? []).map((row) => ({
            id: row.id,
            name: [row.first_name, row.last_name].filter(Boolean).join(' '),
            detail: [row.department, row.phone].filter(Boolean).join(' · ') || null,
          })),
        );
      }
      case 'students': {
        const { data } = await supabase
          .from('students')
          .select('id, first_name, last_name, class_name, admission_no')
          .eq('status', 'active')
          .ilike('first_name', like)
          .order('class_name', { nullsFirst: false })
          .order('section', { nullsFirst: false })
          .order('roll_no', { nullsFirst: false })
          .order('first_name', { nullsFirst: false })
          .limit(LIMIT);
        return ok(
          (data ?? []).map((row) => ({
            id: row.id,
            name: [row.first_name, row.last_name].filter(Boolean).join(' '),
            detail: [row.class_name, row.admission_no].filter(Boolean).join(' · ') || null,
          })),
        );
      }
      case 'applicants': {
        const { data } = await supabase
          .from('admission_enquiries')
          .select('id, student_name, parent_name, class_applied')
          .ilike('student_name', like)
          .order('student_name')
          .limit(LIMIT);
        return ok(
          (data ?? []).map((row) => ({
            id: row.id,
            name: row.student_name,
            detail: [row.parent_name, row.class_applied].filter(Boolean).join(' · ') || null,
          })),
        );
      }
      case 'others': {
        const { data } = await supabase
          .from('inventory_suppliers')
          .select('id, company_name, display_name, contact_person')
          .eq('status', true)
          .ilike('company_name', like)
          .order('company_name')
          .limit(LIMIT);
        return ok(
          (data ?? []).map((row) => ({
            id: row.id,
            name: row.display_name ?? row.company_name,
            detail: row.contact_person,
          })),
        );
      }
    }
  } catch (error) {
    return failed(error, { action: 'searchPeople' });
  }
}

/* -------------------------------------------------------------------------- */
/* What actually happened to a campaign                                       */
/* -------------------------------------------------------------------------- */

export interface DeliveryAttempt {
  id: string;
  recipient: string;
  channel: string;
  status: string;
  provider: string | null;
  providerRef: string | null;
  error: string | null;
  at: string;
  /**
   * Who that address belongs to (resolved, never stored).
   *
   * A list of four hundred phone numbers cannot be checked by anybody, and the
   * question asked of this screen is always "which family is that?". Null when
   * the address matches nobody on the roll — a number since reassigned, a
   * one-off address typed into the composer — which is itself worth seeing.
   */
  identity: {
    name: string;
    kind: 'student' | 'parent' | 'staff';
    detail: string | null;
    reference: string | null;
  } | null;
}

export interface ReadReceipt {
  name: string;
  readAt: string;
}

/** One person's copy in the app, and when they opened it. */
export interface AppCopy {
  id: string;
  name: string;
  at: string;
  readAt: string | null;
}

export interface DeliveryHistory {
  attempts: DeliveryAttempt[];
  inApp: AppCopy[];
  reads: ReadReceipt[];
  /** Why it did not go everywhere it was meant to. Null when it did. */
  note: string | null;
}

/**
 * Who has this campaign in the app and who has read it there, with the note
 * saved when it was sent.
 *
 * A person may read only their own notifications, so this needs the service
 * role. It is asked for a campaign the caller's own session can see, in the
 * caller's own school, and returns names and times — nothing else of theirs.
 */
async function appDelivery(
  supabase: Awaited<ReturnType<typeof createClient>>,
  communicationId: string,
  schoolId: string,
): Promise<{ note: string | null; copies: AppCopy[] }> {
  const { data: campaign } = await supabase
    .from('communications')
    .select('error')
    .eq('id', communicationId)
    .maybeSingle();
  if (!campaign) return { note: null, copies: [] };

  const admin = createAdminClient();
  const { data: copies } = await admin
    .from('notifications')
    .select('id, user_id, created_at, read_at')
    .eq('school_id', schoolId)
    .eq('entity_type', 'communications')
    .eq('entity_id', communicationId)
    .order('created_at', { ascending: false })
    .limit(1000);
  if (!copies?.length) return { note: campaign.error, copies: [] };

  const people = await selectAllIn<{ id: string; full_name: string | null }>(
    [...new Set(copies.map((row) => row.user_id))],
    (chunk) => admin.from('profiles').select('id, full_name').in('id', chunk),
    { label: 'profiles/app-copies' },
  );
  const names = new Map(people.map((row) => [row.id, row.full_name]));

  return {
    note: campaign.error,
    copies: copies.map((row) => ({
      id: row.id,
      name: names.get(row.user_id) ?? 'Someone',
      at: row.created_at,
      readAt: row.read_at,
    })),
  };
}

/**
 * Every attempt this campaign made, and every portal open it produced.
 *
 * ── Why two lists and not one joined one ──────────────────────────────────
 * They key on different things and CANNOT be joined honestly. `message_log`
 * records an ADDRESS — a phone number, an email — because that is what was
 * dialled, and the same person may appear twice on two channels.
 * `communication_reads` records a PROFILE, because opening a notice in the
 * portal is something a login does. Matching one to the other would mean
 * guessing that the number on a log row belongs to the profile that read it,
 * and a wrong guess here answers "was my child told?" incorrectly — which is
 * the one question this screen exists to answer.
 *
 * So: what was sent, and separately, what was opened. Both timestamped.
 */
export async function deliveryHistory(
  communicationId: unknown,
): Promise<ActionResult<DeliveryHistory>> {
  const parsed = z.uuid().safeParse(communicationId);
  if (!parsed.success) return invalid(parsed.error);

  try {
    const session = await requirePage('communication');
    const supabase = await createClient();

    const [{ data: log }, { data: reads }, app] = await Promise.all([
      supabase
        .from('message_log')
        .select('id, recipient, recipient_kind, channel, status, provider, provider_ref, error, created_at')
        .eq('entity_type', 'communications')
        .eq('entity_id', parsed.data)
        .order('created_at', { ascending: false })
        .limit(1000),
      supabase
        .from('communication_reads')
        .select('profile_id, read_at')
        .eq('communication_id', parsed.data)
        .order('read_at', { ascending: false })
        .limit(1000),
      appDelivery(supabase, parsed.data, session.schoolId),
    ]);

    // Names for the reads, resolved separately: `communication_reads` points at
    // `profiles`, and that join is refused by RLS for a non-admin — the list
    // would silently lose its names for exactly the people most likely reading.
    const profileIds = [...new Set((reads ?? []).map((row) => row.profile_id))];
    const { data: people } = profileIds.length
      ? await supabase.from('profiles').select('id, full_name').in('id', profileIds)
      : { data: [] };
    const names = new Map((people ?? []).map((row) => [row.id, row.full_name ?? 'Someone']));

    // One pass over the roll answers every address at once — see
    // `identifyRecipients` for why this is not four hundred lookups.
    //
    // The hats go with it (0517). Without them a campaign sent to STAFF was
    // listed as having gone to a child, because the identifier reads the
    // children's table first and one address here belongs to a staff member
    // and two students at once.
    const hats = new Map<string, 'student' | 'parent' | 'staff'>();
    for (const row of log ?? []) {
      const hat = row.recipient_kind ? IDENTITY_KIND[row.recipient_kind] : undefined;
      if (hat) hats.set(row.recipient, hat);
    }

    const identities = await identifyRecipients(
      [...new Set((log ?? []).map((row) => row.recipient))],
      supabase,
      hats,
    );

    return ok({
      attempts: (log ?? []).map((row) => ({
        id: row.id,
        recipient: row.recipient,
        channel: row.channel,
        status: row.status,
        provider: row.provider,
        providerRef: row.provider_ref,
        error: row.error,
        at: row.created_at,
        identity: identities.get(row.recipient) ?? null,
      })),
      inApp: app.copies,
      note: app.note,
      reads: (reads ?? []).map((row) => ({
        name: names.get(row.profile_id) ?? 'Someone',
        readAt: row.read_at,
      })),
    });
  } catch (error) {
    return failed(error, { action: 'deliveryHistory' });
  }
}
