import 'server-only';

import { configuredChannels } from '@/lib/messaging/send';
import { enqueue, type OutboxMessage } from '@/features/communication/outbox';
import {
  isDialable,
  isMailable,
  type Recipient as SegmentRecipient,
  RECIPIENT_KIND,
} from '@/features/communication/audience';
import {
  linkFor,
  type Attachment,
} from '@/features/communication/attachments';
import { loadClassDues } from '@/features/fees/student-fee-data';
import { renderEmailHtml, renderPlainText } from '@/features/communication/markup';
import { mapWithLimit } from '@/lib/db/map-with-limit';
import { selectAll } from '@/lib/supabase/select-all';
import { createAdminClient, createClient } from '@/lib/supabase/server';

/**
 * The shape both clients share, narrowed to what this file uses.
 *
 * The RLS-bound client and the service-role one are different generic
 * instantiations, and widening to `any` to hold both is how a typo in a column
 * name reaches production. This is the smallest surface that fits.
 */
type SupabaseLike = Awaited<ReturnType<typeof createClient>>;

/**
 * Sending a campaign to the people it was addressed to.
 *
 * ── What was wrong before ─────────────────────────────────────────────────
 * `communications.channel` offers push, sms, email and notice, and every one of
 * them was handed to `supabase/functions/send-notification` — which is Firebase
 * Cloud Messaging and nothing else. A school composing an SMS to four hundred
 * parents got a push to whoever had the app open and no SMS at all, and nothing
 * reported a problem, because from the sender's side nothing went wrong.
 *
 * `lib/messaging` has sent real SMS and email since 0051; the fee reminders and
 * the admission credentials both use it. This module is the seam that knows a
 * campaign has an audience, and that each channel has a transport that can
 * carry it.
 *
 * ── Why nothing here throws ───────────────────────────────────────────────
 * Same rule as `lib/messaging`: a campaign of four hundred where the ninth
 * number is malformed must send the other three hundred and ninety-nine. Every
 * attempt returns an outcome and every outcome is written to `message_log`
 * against the campaign, so "which parents were not told" is a query rather
 * than a shrug.
 */



/**
 * The bell, for everyone the campaign was addressed to who has a login.
 *
 * ── Why a campaign needs this at all ──────────────────────────────────────
 * Every channel this module sends on leaves the building — an SMS, an email, a
 * push to a registered device. All three can miss: a phone with no signal, a
 * spam folder, and above all a browser that has never been granted notification
 * permission, which on this estate is every browser (`device_tokens` is empty
 * in all eight schools). A person who opens the app and looks has, until now,
 * found nothing, because a campaign wrote `message_log` and never a
 * `notifications` row. The bell has never once rung for a campaign.
 *
 * So the in-app copy is written unconditionally, for every recipient holding a
 * profile, whatever channels the campaign bought. It is free, it cannot bounce,
 * and it is the only delivery here that survives the reader not being reachable
 * at all.
 *
 * ── Why NOT `notify_users` ───────────────────────────────────────────────
 * That RPC resolves the school from `current_school_id()` — the CALLER's
 * session. A campaign sent by hand has one; a campaign swept off the schedule
 * has only the service role, and the RPC would silently write nothing. The
 * library dispatcher documents the same trap. An insert that names its own
 * `school_id` behaves identically down both paths, which is the whole point.
 *
 * ── Why this cannot fail the send ────────────────────────────────────────
 * The messages are already queued by the time this runs. A bell entry that
 * could turn a delivered campaign into a failed one would be a worse bug than
 * the one it fixes, so a refusal is reported to the server log and swallowed.
 */
async function ringTheBell(input: {
  schoolId: string;
  communicationId: string;
  title: string;
  body: string;
  recipients: SegmentRecipient[];
}): Promise<number> {
  const profileIds = [
    ...new Set(
      input.recipients
        .map((person) => person.profileId)
        .filter((id): id is string => id !== null),
    ),
  ];
  if (profileIds.length === 0) return 0;

  // The service role, and `school_id` stated rather than inferred — see above.
  const admin = createAdminClient();

  const rows = profileIds.map((userId) => ({
    school_id: input.schoolId,
    user_id: userId,
    title: input.title,
    // The plain reading. A bell item is one line in a popover, not a document.
    body: renderPlainText(input.body).slice(0, 500),
    kind: 'info' as const,
    category: 'communication',
    // Where tapping it lands: the campaign itself, which is the only place the
    // whole message exists.
    link: `/communication/message/campaign/${input.communicationId}`,
    entity_type: 'communications',
    entity_id: input.communicationId,
  }));

  const { error } = await admin.from('notifications').insert(rows);
  if (error) {
    console.error('notifications insert failed', error.message);
    return 0;
  }
  return rows.length;
}

export interface Recipient {
  id: string;
  name: string;
  phone: string | null;
  email: string | null;
}

export interface DeliveryTally {
  recipients: number;
  /**
   * Written down, not delivered (OI-10).
   *
   * This was `sent`, counted from what a provider had just accepted inside the
   * request. Nothing here calls a provider any more: the messages go into
   * `message_outbox` and the drain sends them within thirty seconds, so what
   * this function can honestly report is how many were committed to the queue.
   * The field was RENAMED rather than reinterpreted — a caller that still meant
   * "sent" should fail to compile, not quietly show the wrong number.
   *
   * `communications.delivered_count` is filled in afterwards by the drain
   * through `refresh_campaign_delivery` (0481).
   */
  queued: number;
  /** Could not even be written down — the queue refused the insert. */
  failed: number;
  /**
   * Never attempted: no number, no address, or the channel is switched off for
   * this school. Exactly what `lib/messaging` used to return as `skipped`.
   */
  skipped: number;
}

/**
 * Who a campaign is addressed to.
 *
 * ── Why the class comes from the id and not the name ──────────────────────
 * `class_name` is free text, and a school that renames Grade 5 to Class V would
 * otherwise have every past and future campaign to it address nobody —
 * silently, because "no recipients" is not an error. 0115 added the ids; this
 * reads them, and falls back to the name only for campaigns composed before
 * that migration whose name still matches something.
 */
export async function audienceFor(
  message: {
    audience: string;
    class_id: string | null;
    section_id: string | null;
    class_name: string | null;
  },
  /**
   * How to read the roll, for a caller with no session.
   *
   * ── Why the school id is not optional here ────────────────────────────────
   * The composer passes nothing and gets the caller's own RLS-bound client, and
   * RLS is what keeps it to one school. The scheduled sweeper has no session —
   * there is no user behind a cron — so it must use the service role, and the
   * service role BYPASSES RLS. Reading the roll with it and no filter would
   * return every student in every tenant, and a campaign for one school would
   * be sent to all of them.
   *
   * So the two travel together: supplying a client obliges you to supply the
   * school it is scoped to, and the query below filters on it explicitly.
   */
  elevated?: { client: SupabaseLike; schoolId: string },
): Promise<Recipient[]> {
  const supabase = elevated?.client ?? (await createClient());
  const wantsStudents =
    message.audience === 'all' ||
    message.audience === 'students' ||
    message.audience === 'parents' ||
    message.audience === 'class';
  const wantsStaff = message.audience === 'all' || message.audience === 'staff';

  const people: Recipient[] = [];

  if (wantsStudents) {
    /*
     * ── Paged, because this one addresses the school ──────────────────────
     *
     * It was a single `await roll`, and PostgREST answers with at most
     * `db_max_rows` — 1,000 on this project — with no error, no warning and
     * no flag on the response. A school of 1,400 therefore sent its
     * whole-school SMS to the first thousand students the planner happened to
     * return, marked the campaign `sent`, and reported a tally of 1,000 out
     * of 1,000: a truncated read is indistinguishable from a complete one,
     * and nothing downstream could possibly know the other 400 families were
     * never addressed. "Was my child told" answers no, with the delivery
     * report insisting everybody was.
     *
     * The segment model (0143) has read its people through `selectAll` all
     * along (`audience.ts`); this is the legacy `audience` column's path,
     * which the scheduled sweeper still uses for any campaign composed before
     * it and for the hand-written rows a migration leaves behind.
     *
     * A fresh builder per page, because a PostgREST query is thenable and may
     * only be awaited once — hence the factory rather than the query.
     */
    const build = () => {
      let roll = supabase
        .from('students')
        .select('id, first_name, last_name, phone, guardian_phone, email, class_id, class_name')
        .eq('status', 'active');

      // Explicit, because the elevated client has no RLS to do it.
      if (elevated) roll = roll.eq('school_id', elevated.schoolId);

      if (message.audience === 'class') {
        if (message.class_id) roll = roll.eq('class_id', message.class_id);
        else if (message.class_name) roll = roll.eq('class_name', message.class_name);
        if (message.section_id) roll = roll.eq('section_id', message.section_id);
      }
      return roll;
    };

    // A class campaign that can identify no class addresses nobody, and says
    // so, rather than quietly becoming a campaign to the whole school. Asked
    // before the read rather than inside the page builder, where a `return`
    // would only have ended the builder.
    if (message.audience === 'class' && !message.class_id && !message.class_name) return [];

    const data = await selectAll<{
      id: string;
      first_name: string | null;
      last_name: string | null;
      phone: string | null;
      guardian_phone: string | null;
      email: string | null;
      class_id: string | null;
      class_name: string | null;
    }>(build, { label: 'students (campaign audience)' });

    for (const student of data ?? []) {
      people.push({
        id: student.id,
        name: [student.first_name, student.last_name].filter(Boolean).join(' '),
        // The guardian's number first: it is the one a school dials, and a
        // child's own phone is often the child's.
        phone: student.guardian_phone ?? student.phone,
        email: student.email,
      });
    }
  }

  if (wantsStaff) {
    // Paged for the same reason as the roll above — a staff list is smaller
    // and the truncation is just as silent.
    const data = await selectAll<{
      id: string;
      first_name: string | null;
      last_name: string | null;
      phone: string | null;
      email: string | null;
    }>(
      () => {
        let team = supabase
          .from('staff')
          .select('id, first_name, last_name, phone, email')
          .eq('status', 'active');

        if (elevated) team = team.eq('school_id', elevated.schoolId);
        return team;
      },
      { label: 'staff (campaign audience)' },
    );

    for (const member of data ?? []) {
      people.push({
        id: member.id,
        name: [member.first_name, member.last_name].filter(Boolean).join(' '),
        phone: member.phone,
        email: member.email,
      });
    }
  }

  return people;
}

/**
 * Send one campaign over the transport its channel names.
 *
 * `notice` sends nothing: it is a board a family reads in the portal, and
 * pretending otherwise is what produced the bug this module exists to fix.
 */
export async function deliverCampaign(input: {
  schoolId: string;
  actorId: string | null;
  communicationId: string;
  channel: 'sms' | 'email' | 'push' | 'notice';
  title: string;
  body: string;
  recipients: Recipient[];
  /** The template's DLT registration, when the campaign came from one. */
  dltTemplateId?: string | null;
}): Promise<DeliveryTally> {
  const tally: DeliveryTally = {
    recipients: input.recipients.length,
    queued: 0,
    failed: 0,
    skipped: 0,
  };

  if (input.channel === 'notice' || input.channel === 'push') return tally;

  /**
   * Asked once, and asked at all for one reason: parity.
   *
   * `sendSms` and `sendEmail` each returned `skipped` when the school could not
   * use that channel, and the caller turns a campaign that skipped everybody
   * into a sentence naming why — see `unsendableReason`, which distinguishes a
   * channel switched off from one never set up from one with no sender identity.
   * Queue the rows without checking and that sentence disappears: the clerk is
   * told twelve hundred messages are on their way, the drain skips every one of
   * them, and nothing on the screen ever says why.
   */
  const channelsOn = await configuredChannels(input.schoolId);

  const messages: OutboxMessage[] = [];

  for (const person of input.recipients) {
    const common = {
      schoolId: input.schoolId,
      purpose: 'communication.send',
      entityType: 'communications',
      entityId: input.communicationId,
      createdBy: input.actorId,
    } as const;

    if (input.channel === 'sms') {
      if (!person.phone || !channelsOn.sms) {
        tally.skipped += 1;
        continue;
      }
      /**
       * ── The DLT key, when there is one ──────────────────────────────────
       * An Indian gateway carries only text that matches a registration, word
       * for word. A campaign typed into the box has none and is sent without
       * one — the carrier decides, and the log records what it decided. A
       * campaign composed from a template sends the template's registration,
       * which is the difference between a message that arrives and one the
       * gateway accepts and silently drops.
       *
       * It travels ON the queued row, so the worker sends under the same
       * registration the composer chose rather than re-deciding later.
       */
      messages.push({
        ...common,
        channel: 'sms',
        recipient: person.phone,
        body: input.body,
        dltId: input.dltTemplateId ?? null,
      });
    } else {
      if (!person.email || !channelsOn.email) {
        tally.skipped += 1;
        continue;
      }
      messages.push({
        ...common,
        channel: 'email',
        recipient: person.email,
        subject: input.title,
        body: input.body,
        html: `<p>${escapeHtml(input.body).replace(/\n/g, '<br />')}</p>`,
      });
    }
  }

  if (messages.length === 0) return tally;

  const { queued, error } = await enqueue(messages);
  tally.queued = queued;
  // A message that could not even be written down. `enqueue` never throws and
  // reports a count, so the difference is what was lost.
  tally.failed = messages.length - queued;
  if (tally.failed > 0) {
    console.error(`campaign ${input.communicationId}: ${tally.failed} message(s) not queued`, error);
  }

  return tally;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * The DLT registration a campaign was composed under, if any.
 *
 * Read from the template rather than copied onto the campaign, because a school
 * that re-registers a template with the carrier changes one row and every
 * future send follows. The BODY is copied at compose time and the registration
 * is not, which is the right way round: the text is what was sent and must not
 * move, the registration is how to send it and may.
 */
export interface TemplateRegistration {
  /** The DLT id an SMS must carry, when the template holds one. */
  sms: string | null;
  /**
   * The approved WhatsApp template's name.
   *
   * Only populated when the template IS a WhatsApp one. The two channels clear
   * their text at different portals and get different artifacts back — DLT
   * returns a numeric id, Meta approves a NAME — and `dlt_template_id` holds
   * whichever the row's own channel called for. Handing an SMS registration to
   * Meta as a template name would be refused as a template that does not
   * exist, so the channel decides which half of this record is filled.
   */
  whatsapp: string | null;
}

export async function registrationFor(
  templateId: string | null,
  client?: SupabaseLike,
): Promise<TemplateRegistration> {
  if (!templateId) return { sms: null, whatsapp: null };
  const supabase = client ?? (await createClient());

  const { data } = await supabase
    .from('communication_templates')
    .select('channel, dlt_template_id')
    .eq('id', templateId)
    .maybeSingle();

  const registration = data?.dlt_template_id ?? null;
  if (!registration) return { sms: null, whatsapp: null };

  return data?.channel === 'whatsapp'
    ? { sms: null, whatsapp: registration }
    : { sms: registration, whatsapp: null };
}

/* -------------------------------------------------------------------------- */
/* The cascade (0143)                                                         */
/* -------------------------------------------------------------------------- */

/**
 * Which channel each person should be told on.
 *
 * ── Why routing is decided by reachability, not by failure ─────────────────
 * "Send via notification first, then fall back to email or SMS for those
 * without app access" is a statement about who CAN receive what, and it is
 * answerable before anything is sent. Deciding it by failure instead would mean
 * attempting a push to four hundred people to discover that three hundred of
 * them never installed the app — four hundred wasted calls to learn a fact the
 * `device_tokens` table already holds.
 *
 * So each person is routed once, to the first channel in the cascade that can
 * carry a message to them, and everyone the cascade cannot place at all is
 * returned as `unreachable` rather than silently dropped. A campaign that
 * reaches nobody must say so; that is the failure mode this whole module exists
 * to prevent.
 */
export function routeCascade(
  people: SegmentRecipient[],
  channels: ('sms' | 'email' | 'push' | 'whatsapp')[],
  pushable: Set<string>,
): { byChannel: Map<'sms' | 'email' | 'push' | 'whatsapp', SegmentRecipient[]>; unreachable: SegmentRecipient[] } {
  const byChannel = new Map<'sms' | 'email' | 'push' | 'whatsapp', SegmentRecipient[]>();
  const unreachable: SegmentRecipient[] = [];

  const canCarry = (
    channel: 'sms' | 'email' | 'push' | 'whatsapp',
    person: SegmentRecipient,
  ): boolean => {
    /**
     * A DEVICE here, not merely an account — unlike `routeBroadcast`.
     *
     * The cascade's question is not "may this person be notified" but "will
     * this channel ARRIVE, so the next one need not be paid for". An in-app
     * copy is there when somebody opens the app, which is not the same as
     * arriving: counting it would let smart mode stop buying the email or SMS
     * that is still the only thing reaching a parent who does not open the app
     * that day. Cheaper, and quietly less delivered.
     *
     * A push to a registered device does arrive while the app is closed, so a
     * device — and only a device — lets the cascade stop here.
     */
    if (channel === 'push') return person.profileId !== null && pushable.has(person.profileId);
    if (channel === 'email') return isMailable(person.email);
    // WhatsApp and SMS share a test, and it is the honest one available: this
    // system knows a mobile number, and cannot know whether WhatsApp is
    // installed on it. Meta refuses the ones that are not, explicitly, and the
    // log records that — which is better than a reach figure invented here.
    return isDialable(person.phone);
  };

  for (const person of people) {
    const carrier = channels.find((channel) => canCarry(channel, person));
    if (!carrier) {
      unreachable.push(person);
      continue;
    }
    const bucket = byChannel.get(carrier) ?? [];
    bucket.push(person);
    byChannel.set(carrier, bucket);
  }

  return { byChannel, unreachable };
}

/**
 * Everyone on a channel who can actually be reached on it.
 *
 * `normal` mode's counterpart to `routeCascade`: a school that ticked SMS and
 * email means both, to everyone, and accepts paying for both. The filter still
 * applies — sending an SMS to a blank number is a guaranteed failed row in the
 * log and a wasted call to the gateway.
 */
export function routeBroadcast(
  people: SegmentRecipient[],
  channels: ('sms' | 'email' | 'push' | 'whatsapp')[],
): Map<'sms' | 'email' | 'push' | 'whatsapp', SegmentRecipient[]> {
  const byChannel = new Map<'sms' | 'email' | 'push' | 'whatsapp', SegmentRecipient[]>();

  for (const channel of channels) {
    const able = people.filter((person) => {
      /**
       * ── An ACCOUNT is enough here, a device is not required ────────────
       *
       * This is the branch for a school that ticked "the school app" on
       * purpose, and it used to require a registered device — so a school
       * whose every member holds a login was told it could notify nobody, and
       * the channel it had deliberately chosen queued nothing at all.
       *
       * A notification is two things and only one of them needs a device. The
       * in-app copy is written for everybody with a login, so they open the
       * app and it is there; the PUSH is the ping that arrives while the app
       * or the browser is closed, and that is what a registered device buys.
       * Ticking the channel should reach everyone eligible, and the ones with
       * a device should additionally be pinged — which is exactly what
       * happens, because `sendPush` skips a person with no token and the bell
       * has already been rung for them.
       *
       * `routeCascade` deliberately keeps the stricter test — see there.
       */
      if (channel === 'push') return person.profileId !== null;
      if (channel === 'email') return isMailable(person.email);
      return isDialable(person.phone);
    });
    if (able.length > 0) byChannel.set(channel, able);
  }

  return byChannel;
}

/**
 * Resolve the placeholders the composer offers.
 *
 * ── Why this is not a general template engine ─────────────────────────────
 * Three tokens, substituted literally. A campaign body is typed by a school
 * secretary and sent to four hundred families; anything that can evaluate an
 * expression is a way for a typo to become an exception mid-send, halfway
 * through a list, with no record of where it stopped. The composer offers
 * exactly these three and this resolves exactly these three, so an unknown
 * placeholder survives as visible text rather than becoming an error — a
 * parent seeing `{{nmae}}` tells the school something a silent blank does not.
 */
/**
 * What one recipient's tokens resolve to.
 *
 * Money is passed in rather than looked up here: the fee figures cost a
 * per-class query and most campaigns never mention them, so the caller loads
 * them only when the text actually asks (see `feeFactsFor`).
 */
export interface PersonalFacts {
  outstanding?: number;
  paid?: number;
  payable?: number;
  overdue?: number;
}

/** Rupees, the way a parent reads them on a receipt. */
function rupees(amount: number | undefined): string {
  if (amount === undefined) return '';
  return `₹${Math.round(amount).toLocaleString('en-IN')}`;
}

/**
 * Substitute the placeholders a school wrote into the body.
 *
 * ── A KNOWN token with no value is blanked; an UNKNOWN one is left alone ──
 * They are different mistakes and deserve different answers. `{{class}}` in a
 * message to vendors is a token this system understands and cannot fill for
 * that person — it renders as nothing, because a sentence with a gap still
 * reads. `{{clss}}` is a typo, and blanking it would hide the typo: it
 * survives into the preview, where the sender can see what they typed wrong
 * before four hundred families do.
 *
 * The cost of surviving is real — braces are characters an SMS is billed by —
 * which is exactly why it must be visible in the preview rather than quietly
 * swallowed here.
 *
 * ── Why fee figures may still be blank ────────────────────────────────────
 * A guardian whose child could not be resolved, a vendor, a staff member —
 * none of them has a fee card. `{{fee_due}}` in a message to staff is a
 * mistake nobody should be told about at send time by a crash, so it renders
 * as nothing.
 */
export function personalise(
  text: string,
  person: SegmentRecipient,
  schoolName: string,
  facts?: PersonalFacts,
): string {
  const who = person.facts;
  const now = new Date();

  const values: Record<string, string> = {
    // Who it is going to.
    name: person.name,
    first_name: person.name.split(' ')[0] ?? person.name,
    phone: person.phone ?? '',
    email: person.email ?? '',

    // Who it is about. For a guardian these are the CHILD's, which is what a
    // parent reading "your ward in {{class}}" expects.
    student: who?.studentName ?? (person.kind === 'students' ? person.name : ''),
    class: who?.className ?? '',
    section: who?.section ?? '',
    class_section:
      who?.className && who?.section
        ? `${who.className} · ${who.section}`
        : (who?.className ?? ''),
    admission_no: who?.admissionNo ?? '',
    roll_no: who?.rollNo ?? '',

    // Money.
    fee_due: rupees(facts?.outstanding),
    fee_paid: rupees(facts?.paid),
    fee_total: rupees(facts?.payable),
    fee_overdue: rupees(facts?.overdue),

    // The school and the day.
    school: schoolName,
    date: now.toLocaleDateString('en-IN'),
    year: String(now.getFullYear()),
  };

  return text.replace(/\{\{\s*([a-z_]+)\s*\}\}/gi, (whole, token: string) => {
    const key = token.toLowerCase();
    return key in values ? values[key] : whole;
  });
}

/**
 * What every student in the audience owes, keyed by student id.
 *
 * Batched by CLASS. `loadClassDues` already fetches a whole class's
 * structures, concessions and receipts in one pass — calling it once per
 * student would be the forty-lookups mistake its own header warns about — so
 * the audience is grouped by class and each class is loaded once.
 *
 * A student whose class cannot be determined is simply absent from the map,
 * and their fee tokens render blank. That is the honest outcome: this cannot
 * price a child it cannot place.
 */
async function feeFactsFor(
  schoolId: string,
  byChannel: Map<string, SegmentRecipient[]>,
): Promise<Map<string, PersonalFacts>> {
  const facts = new Map<string, PersonalFacts>();

  // One entry per student, however many channels they were routed to.
  const classOf = new Map<string, string>();
  for (const people of byChannel.values()) {
    for (const person of people) {
      const studentId = person.facts?.studentId;
      const classId = person.facts?.classId;
      if (studentId && classId) classOf.set(studentId, classId);
    }
  }
  if (classOf.size === 0) return facts;

  /*
   * A few classes at a time, because a whole-school fee campaign is every class
   * in the school and `loadClassDues` is nine reads each — forty classes was
   * forty rounds of nine, one after another, before the first message went out.
   * They are independent of each other, and the results are keyed by student,
   * so the order they arrive in does not matter (SCALE-PLAN.md SESSION I).
   */
  const priced = await mapWithLimit([...new Set(classOf.values())], async (classId) => {
    try {
      return await loadClassDues(classId);
    } catch {
      // A class the fee module cannot price is a class whose families get a
      // blank figure — never a campaign that fails to send. Money is the one
      // thing worth being silent about rather than wrong about.
      void schoolId;
      return null;
    }
  });

  for (const dues of priced) {
    if (dues) {
      for (const row of dues.rows) {
        facts.set(row.studentId, {
          outstanding: row.outstanding,
          paid: row.received,
          payable: row.payable,
          overdue: row.overdue,
        });
      }
    }
  }

  return facts;
}

export interface CascadeTally extends DeliveryTally {
  /** What each channel actually carried, for the sentence shown to the sender. */
  perChannel: Record<string, number>;
  /** Routed nowhere: no device, no address, no dialable number. */
  unreachable: number;
  /** Profiles the push channel should target, for the edge function. */
  pushProfileIds: string[];
}

/**
 * Send a segment-composed campaign.
 *
 * Push is not sent from here. It belongs to the edge function, which holds the
 * Firebase credential — this returns the profile ids it should target and the
 * caller invokes it, because that call needs the caller's own session and this
 * module has none.
 */
export async function deliverSegmented(input: {
  schoolId: string;
  actorId: string | null;
  communicationId: string;
  mode: 'smart' | 'normal';
  channels: ('sms' | 'email' | 'push' | 'whatsapp' | 'notice')[];
  title: string;
  body: string;
  recipients: SegmentRecipient[];
  pushable: Set<string>;
  dltTemplateId?: string | null;
  /**
   * The approved WhatsApp template this campaign goes out as.
   *
   * Blank falls back to the school's default on the integrations screen. See
   * `WhatsappTemplate` — outside a 24-hour window the parent opened, a campaign
   * without one is refused by Meta rather than delivered.
   */
  whatsappTemplate?: string | null;
  /** For `{{school}}`. The school's own name, not this product's. */
  schoolName?: string;
  /** The files this campaign carries, as stored on it. */
  attachments?: Attachment[];
}): Promise<CascadeTally> {
  // A notice is a board the portal reads; it carries nobody and must not take
  // a place in the cascade, or everyone who reads notices would be counted as
  // told and never get the SMS.
  const carriers = input.channels.filter(
    (channel): channel is 'sms' | 'email' | 'push' | 'whatsapp' => channel !== 'notice',
  );

  const routed =
    input.mode === 'smart'
      ? routeCascade(input.recipients, carriers, input.pushable)
      : {
          // No `pushable` here, unlike the cascade: normal mode asks only for a
          // login, because the in-app copy reaches anybody who can sign in and
          // a registered device is the extra that wakes a closed browser.
          byChannel: routeBroadcast(input.recipients, carriers),
          unreachable: [],
        };

  const tally: CascadeTally = {
    recipients: input.recipients.length,
    queued: 0,
    failed: 0,
    skipped: 0,
    perChannel: {},
    unreachable: 'unreachable' in routed ? routed.unreachable.length : 0,
    pushProfileIds: [],
  };

  /**
   * The link, once for the whole campaign — and NOT the bytes any more.
   *
   * Downloading the files here would be pointless work in the request that can
   * least afford it: what goes onto an email row is the storage PATH (0480), and
   * the drain downloads each set once per pass. One signed URL is still built
   * here, because every non-email channel gets it appended to its body and the
   * text has to be settled before it is queued.
   */
  const files = input.attachments?.length ?? 0;
  const link = files > 0 ? await linkFor(input.attachments ?? []) : '';

  /**
   * Parity, the same reason `deliverCampaign` asks: `lib/messaging` answered
   * `skipped` for a channel a school has switched off, and the sentence the
   * sender is shown depends on that. Queue the rows regardless and the clerk is
   * told the campaign is on its way while the drain skips every message.
   */
  const channelsOn = await configuredChannels(input.schoolId);

  /** Every channel's messages, queued together in one statement at the end. */
  const messages: OutboxMessage[] = [];

  /**
   * The fee figures, but only if the message asks for them.
   *
   * `feeFactsFor` costs one query per class in the audience, so a campaign
   * that never says `{{fee_due}}` must not pay for it — which is nearly all
   * of them. The check is on the raw text, before substitution, because after
   * it there is nothing left to look for.
   */
  const wantsMoney = /\{\{\s*fee_(due|paid|total|overdue)\s*\}\}/i.test(
    `${input.title} ${input.body}`,
  );
  const money = wantsMoney
    ? await feeFactsFor(input.schoolId, routed.byChannel)
    : new Map<string, PersonalFacts>();

  for (const [channel, people] of routed.byChannel) {
    /**
     * ── Push is queued now, not handed back ────────────────────────────────
     *
     * This branch used to collect `pushProfileIds`, `continue`, and leave the
     * sending to a caller that would invoke the `send-notification` edge
     * function. That function is not deployed, and could not have served a
     * schedule if it were: it authenticates its caller with `auth.getUser(jwt)`
     * and a cron has no user. So push was routed, counted, and never sent —
     * and because the cascade had already placed those people on it, the ones
     * who had the app received NOTHING while the report looked healthy.
     *
     * It now falls through into the same loop as the other three and lands in
     * `message_outbox`, which is what makes it schedulable, retryable and
     * recorded per recipient. `pushProfileIds` is still filled, because the
     * caller's own signature promises it, but nothing acts on it any more.
     */
    if (channel === 'push') {
      tally.pushProfileIds = people
        .map((person) => person.profileId)
        .filter((id): id is string => id !== null);
    }

    let carried = 0;

    for (const person of people) {
      // Resolved per person, not once for the campaign — `{{name}}` is the
      // whole reason the tokens exist.
      const facts = person.facts?.studentId
        ? money.get(person.facts.studentId)
        : undefined;
      const text = personalise(input.body, person, input.schoolName ?? 'your school', facts);
      const subject = personalise(input.title, person, input.schoolName ?? 'your school', facts);

      /**
       * The same body, twice, because the two are genuinely different.
       *
       * Email renders the markers — a bulleted list arrives as a list. A phone
       * gets them STRIPPED: `**Sports Day**` costs four characters of a
       * 160-character SMS to say what the plain word already says, and those
       * four are what push a message into a second part the school pays for.
       *
       * A channel that cannot carry a file gets the link appended. It is part
       * of the BODY, so `message_log.preview` records what the parent actually
       * received rather than the text before it was amended.
       */
      const plain = renderPlainText(text) + (channel === 'email' ? '' : link);

      /**
       * A recipient the cascade placed on a channel that cannot carry them —
       * no number, no address, or the school has it switched off. `lib/messaging`
       * answered `skipped` for each of these and it is counted the same way.
       *
       * The routing itself is left exactly as it was: an unconfigured channel
       * still takes its place in the cascade rather than handing its people to
       * the next one. Changing that would mean somebody who got nothing before
       * now gets an SMS the school pays for — a real improvement, and OI-14's to
       * make deliberately, not a conversion's to smuggle in.
       */
      if (!channelsOn[channel]) {
        tally.skipped += 1;
        continue;
      }
      /**
       * What counts as "addressable" differs by channel, and push differs most:
       * it needs no number and no address, only an account with a device
       * registered against it. `routeSegmented` has already checked the device
       * (that is what `pushable` is), so the only thing left to require is the
       * profile id the token will be resolved from.
       */
      const addressable =
        channel === 'push'
          ? Boolean(person.profileId)
          : channel === 'email'
            ? Boolean(person.email)
            : Boolean(person.phone);
      if (!addressable) {
        tally.skipped += 1;
        continue;
      }

      const common = {
        schoolId: input.schoolId,
        purpose: 'communication.send',
        entityType: 'communications',
        entityId: input.communicationId,
        createdBy: input.actorId,
        /**
         * Who this row is for — 0517.
         *
         * The person is in scope right here and was being dropped one line
         * later: the queue kept the phone number and forgot whose it was, so
         * the Inbox had nothing to match on but an address, and on this
         * database one address belongs to a staff member, a guardian and a
         * student at once.
         */
        recipientProfileId: person.profileId,
        recipientKind: RECIPIENT_KIND[person.kind],
      } as const;

      if (channel === 'push') {
        messages.push({
          ...common,
          channel: 'push',
          /**
           * A PROFILE ID, where the other three put an address.
           *
           * Deliberate, and the drain relies on it: a device token does not keep
           * between the queue and the send, but a person does. See the push
           * branch in `outbox-drain.ts`.
           */
          recipient: person.profileId as string,
          // The title travels as the subject because that is the column the
          // outbox has for "the short line at the top", whatever the channel
          // calls it. The drain reads it back as the notification title.
          subject,
          body: plain,
        });
      } else if (channel === 'sms') {
        messages.push({
          ...common,
          channel: 'sms',
          recipient: person.phone as string,
          body: plain,
          dltId: input.dltTemplateId ?? null,
        });
      } else if (channel === 'whatsapp') {
        messages.push({
          ...common,
          channel: 'whatsapp',
          recipient: person.phone as string,
          body: plain,
          // Meta approves a NAME, not a numeric id — see `TemplateRegistration`.
          templateId: input.whatsappTemplate ?? null,
        });
      } else {
        messages.push({
          ...common,
          channel: 'email',
          recipient: person.email as string,
          subject,
          body: plain,
          html: renderEmailHtml(text),
          // Paths, not bytes (0480). The drain downloads the set once per pass.
          attachments: input.attachments ?? null,
        });
      }

      carried += 1;
    }

    // What this channel is about to carry. Counted from what was BUILT, so the
    // per-channel sentence still adds up when the queue refuses an insert — the
    // shortfall is reported as `failed` below, once, rather than smeared across
    // the channels.
    tally.perChannel[channel] = carried;
  }

  // A person the cascade could not place was never attempted, so they are
  // skipped rather than failed — the same distinction `lib/messaging` draws
  // between "no number on file" and "the gateway refused it".
  tally.skipped += routed.unreachable.length;

  /**
   * The bell, before the early return and not after it.
   *
   * `input.recipients`, not `routed` — everybody the campaign was ADDRESSED to,
   * including the people the cascade could place on no channel at all. Those
   * are exactly the ones this helps: no number, no address, no registered
   * device, and until now nothing anywhere to tell them they had been written
   * to. If they hold a login they can open the app and read it.
   *
   * Which is also why it runs above `if (messages.length === 0)`: a campaign
   * that queued nothing has still been delivered to anyone who can sign in, and
   * returning first would have skipped precisely the case that needed it.
   */
  await ringTheBell({
    schoolId: input.schoolId,
    communicationId: input.communicationId,
    title: input.title,
    body: input.body,
    recipients: input.recipients,
  });

  if (messages.length === 0) return tally;

  /**
   * One statement for the whole campaign, every channel together.
   *
   * Twelve hundred families used to be twelve hundred sequential gateway calls
   * inside this request; they are three inserts now — `enqueue` chunks at five
   * hundred rows — and the clerk's Send returns in the time those take.
   */
  const { queued, error } = await enqueue(messages);
  tally.queued = queued;
  tally.failed = messages.length - queued;
  if (tally.failed > 0) {
    console.error(`campaign ${input.communicationId}: ${tally.failed} message(s) not queued`, error);
  }

  return tally;
}
