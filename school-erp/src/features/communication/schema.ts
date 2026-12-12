import { z } from 'zod';

/**
 * Schema for the notice / campaign composer.
 *
 * Kept out of `actions.ts` because that module is `'use server'` and may export
 * only async functions — a schema exported from it arrives at the client as
 * `undefined`, and `zodResolver(undefined)` throws when the composer mounts.
 */

export const communicationSchema = z.object({
  title: z.string().trim().min(3, 'Give the message a title').max(120),
  body: z.string().trim().min(3, 'Write the message').max(2000),
  channel: z.enum(['push', 'sms', 'email', 'notice']).default('push'),
  audience: z.enum(['all', 'students', 'staff', 'parents', 'class']).default('all'),
  /**
   * The class as an ID (0115). `class_name` and `section` travel with it as the
   * names at the time of sending — free text alone meant that renaming Grade 5
   * to Class V made every campaign to it address nobody, silently, because "no
   * recipients" is not an error.
   */
  class_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  section_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  class_name: z.union([z.string().trim().max(60), z.literal(''), z.null()]).optional(),
  section: z.union([z.string().trim().max(20), z.literal(''), z.null()]).optional(),
})
  .refine((values) => values.audience !== 'class' || Boolean(values.class_id), {
    message: 'Pick the class this is going to',
    path: ['class_id'],
  });

export type CommunicationInput = z.input<typeof communicationSchema>;

/* -------------------------------------------------------------------------- */
/* Templates                                                                  */
/* -------------------------------------------------------------------------- */

export const COMMUNICATION_CHANNELS = ['notice', 'push', 'sms', 'email', 'whatsapp'] as const;

export const COMMUNICATION_CHANNEL_LABELS: Record<
  (typeof COMMUNICATION_CHANNELS)[number],
  string
> = {
  notice: 'Notice board',
  push: 'Push',
  sms: 'SMS',
  email: 'Email',
  whatsapp: 'WhatsApp',
};

export const COMMUNICATION_AUDIENCES = [
  'all',
  'students',
  'parents',
  'staff',
  'class',
] as const;

export const COMMUNICATION_AUDIENCE_LABELS: Record<
  (typeof COMMUNICATION_AUDIENCES)[number],
  string
> = {
  all: 'Whole school',
  students: 'Students',
  parents: 'Parents',
  staff: 'Staff',
  class: 'One class',
};

/**
 * Which of the five old audience words a set of segments actually means.
 *
 * ── Why this is not just 'all' ────────────────────────────────────────────
 * `communications.audience` predates the segment model, and both composers —
 * this one and the phone's — used to write the literal string 'all' into it.
 * The reason was good: a campaign addressed to "8B parents and the transport
 * staff" cannot be said in five words, and 'all' is the honest answer where
 * none of them fits.
 *
 * It is NOT the honest answer when exactly one of them does fit, because the
 * notice board is read off that column. `notice_visible_to_me` answers
 * `when 'staff' then false` — the rule is right, and nothing could ever reach
 * it, because a staff-only notice arrived at it claiming to be for the whole
 * school. Every notice a school put up for its teachers was sitting on every
 * parent's board. 0589 fixed the rows already up; this stops new ones.
 *
 * `applicants` and `others` have no word of their own in the old vocabulary.
 * They stay 'all', which is wrong in the same way — but the board's rule has
 * no arm to put them on, and inventing one here would be a schema change
 * wearing a helper's clothes.
 */
export function audienceForSegments(
  segments: readonly { kind: string }[],
): (typeof COMMUNICATION_AUDIENCES)[number] {
  const kinds = new Set(segments.map((segment) => segment.kind));
  if (kinds.size !== 1) return 'all';
  const only = [...kinds][0];
  if (only === 'staff' || only === 'parents' || only === 'students') return only;
  return 'all';
}

/**
 * The two channels whose text must be registered before it can carry.
 *
 * SMS goes through an Indian operator's DLT registration; WhatsApp goes through
 * a Meta template approval. Different portals, same consequence — unregistered
 * text is accepted and then dropped, so the sender sees success and the family
 * sees nothing. Every rule in this file that treats them alike does so for that
 * reason and no other.
 */
export const SMS_LIKE_CHANNELS = ['sms', 'whatsapp'] as const;

export const TEMPLATE_APPROVAL_STATUSES = [
  'none',
  'draft',
  'submitted',
  'approved',
  'rejected',
] as const;

export const TEMPLATE_APPROVAL_LABELS: Record<
  (typeof TEMPLATE_APPROVAL_STATUSES)[number],
  string
> = {
  none: 'Not required',
  draft: 'Draft',
  submitted: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
};

/**
 * A notice a school sends every year.
 *
 * `dlt_template_id` is asked for and not required. An Indian SMS gateway will
 * only carry text matching a registration, word for word — so for SMS it is the
 * difference between arriving and being accepted then silently dropped. A
 * notice and an email need none, and demanding one would make the feature
 * unusable for the two channels that do not.
 */
export const communicationTemplateSchema = z.object({
  name: z.string().trim().min(2, 'Give the template a name').max(80),
  title: z.string().trim().min(3, 'Give the message a title').max(120),
  body: z.string().trim().min(3, 'Write the message').max(2000),
  channel: z.enum(COMMUNICATION_CHANNELS).default('notice'),
  audience: z.enum(COMMUNICATION_AUDIENCES).default('all'),
  dlt_template_id: z
    .union([z.string().trim().max(60), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),

  /* ── The approval trail (0298) ─────────────────────────────────────────
   *
   * `dlt_template_id` records the happy ending and nothing about the weeks
   * before it — which is exactly the period a school needs on a screen, since
   * an SMS whose registration is still pending is accepted by the gateway and
   * dropped downstream. These four make that period visible. */

  /** Which module this belongs to. Grouped in the picker, never validated. */
  category: z.string().trim().max(40).default('general'),
  /** Which automatic alert it serves. Null for a hand-composed notice. */
  event_key: z
    .union([z.string().trim().max(80), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  /** The header this exact body was cleared under. Six characters on DLT. */
  sender_id: z
    .union([z.string().trim().max(20), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  approval_status: z.enum(TEMPLATE_APPROVAL_STATUSES).default('none'),
  approval_date: z
    .union([z.string().trim().max(20), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  /** Above all, why a refusal was a refusal. */
  approval_note: z
    .union([z.string().trim().max(400), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),

  is_active: z.boolean().default(true),
  sort_order: z.coerce.number<number>().int().min(0).default(0),
})
  /**
   * A template cannot claim to be approved with nothing to show for it.
   *
   * This is the one lie that costs money: a school marks the row approved, the
   * composer sends under a registration that does not exist, the operator
   * accepts and drops every message, and the screen says everything is fine.
   * The id IS the approval — without it, "approved" is a note to self.
   */
  .refine(
    (values) =>
      values.approval_status !== 'approved' ||
      !SMS_LIKE_CHANNELS.includes(values.channel as (typeof SMS_LIKE_CHANNELS)[number]) ||
      Boolean(values.dlt_template_id),
    {
      message: 'An approved SMS or WhatsApp template must carry the id the operator returned.',
      path: ['dlt_template_id'],
    },
  );

export type CommunicationTemplateInput = z.input<typeof communicationTemplateSchema>;

/* -------------------------------------------------------------------------- */
/* The composer (0143)                                                        */
/* -------------------------------------------------------------------------- */

/**
 * The audience vocabulary lives HERE and not in `audience.ts`.
 *
 * `audience.ts` is `server-only`, and the composer that renders these labels is
 * a client component. Importing the vocabulary from there would pull the
 * service-role client into the browser bundle and fail the build — the same
 * reason this file exists at all, spelled out at the top. So the words are
 * declared here, where both sides may read them, and the server module imports
 * them back.
 */
export const SEGMENT_KINDS = ['parents', 'staff', 'students', 'applicants', 'others'] as const;

export type SegmentKind = (typeof SEGMENT_KINDS)[number];

/**
 * The groups the composer OFFERS as a new choice.
 *
 * Schools hand out parent logins, not student ones: a child is reached
 * through their father and mother, which the Parents group already does
 * (narrowed by class, house, bus or named child). A "Students" card only
 * invited a sender to address people who have no inbox.
 *
 * `students` stays a SegmentKind — saved campaigns, handed-over selections and
 * the notice board's `audience = 'students'` still parse and resolve — and the
 * composer still shows the card while a draft already has it, so it can be
 * switched off. It is just no longer offered.
 */
export const OFFERED_SEGMENT_KINDS: readonly SegmentKind[] = SEGMENT_KINDS.filter(
  (kind) => kind !== 'students',
);

export const SEGMENT_LABELS: Record<SegmentKind, { title: string; hint: string }> = {
  // Short enough to sit on one line of an audience card. What each group can
  // be narrowed BY is answered by the filter row underneath, not here.
  parents: { title: 'Parents', hint: 'Fathers, mothers and guardians' },
  staff: { title: 'Staff', hint: 'Teaching and admin' },
  students: { title: 'Students', hint: 'Everyone on the roll' },
  applicants: { title: 'Applicants', hint: 'From admissions' },
  others: { title: 'Others', hint: 'Vendors, alumni, board' },
};

export const COMPOSE_MODES = ['smart', 'normal'] as const;
export const COMPOSE_PRIORITIES = ['low', 'normal', 'high'] as const;

/**
 * What Smart Compose actually does, in order.
 *
 * Fixed rather than configurable: the point of the mode is that a school does
 * not have to think about it. Cheapest first, and SMS — the only one that costs
 * money per message — last.
 */
export const SMART_CASCADE = ['push', 'email', 'sms'] as const;

/**
 * ── Why WhatsApp is not in the cascade ────────────────────────────────────
 * It costs money per conversation, like SMS, and unlike SMS it also needs a
 * template approved by Meta for the specific thing being said. Slipping a paid,
 * separately-approved channel between two free ones would mean a school that
 * ticked "Smart" started spending without choosing to — and would see most of
 * it refused for want of a template it never knew it needed. It is offered in
 * Normal mode, where ticking it IS the choice.
 */

/**
 * `M` / `F`, because that is what the columns hold.
 *
 * Not `male` / `female`: `students.gender` and `staff.gender` store single
 * letters, and a filter written in the prettier vocabulary would match nothing
 * — silently, since "no recipients" is not an error. The label is prettied in
 * the composer; the VALUE stays whatever the database actually uses.
 */
export const GENDER_FILTERS = ['M', 'F'] as const;

export const GENDER_LABELS: Record<(typeof GENDER_FILTERS)[number], string> = {
  M: 'Male',
  F: 'Female',
};

/**
 * One chosen group, and the ways it can be narrowed.
 *
 * ── Why four lists and not one ────────────────────────────────────────────
 * `filters` used to be the only one, holding "whatever narrows this kind" —
 * departments for staff, classes for students. That stops working the moment a
 * school wants "female teaching staff": two facets at once, and a flat list
 * cannot say which value belongs to which question. Prefix-encoding them
 * (`dept:x`, `gender:F`) would have kept one column at the cost of parsing
 * strings back apart everywhere, so each facet gets its own list.
 *
 * ── How they combine ──────────────────────────────────────────────────────
 * `ids` WINS. Naming people individually is the most specific thing a sender
 * can do, and silently intersecting that with a department filter would let a
 * school pick five names, see three, and have no way to tell why.
 *
 * Otherwise the facets are ANDed and each empty list means "no constraint on
 * this question" — so an untouched segment is still the whole group, exactly as
 * before. Old rows carrying only `{kind, filters}` parse unchanged because
 * every new list defaults to empty.
 */
export const segmentSchema = z.object({
  kind: z.enum(SEGMENT_KINDS),
  /** The primary facet: departments, classes, relations, admission stages. */
  filters: z.array(z.string().trim().min(1).max(80)).max(200).default([]),
  /** Role ids. Staff only — nobody else in this system holds one. */
  roles: z.array(z.string().trim().min(1).max(80)).max(60).default([]),
  /** Students, staff and applicants record it. Guardians and vendors do not. */
  genders: z.array(z.enum(GENDER_FILTERS)).max(2).default([]),
  /** Named individuals. Non-empty means "exactly these", ignoring the rest. */
  ids: z.array(z.string().trim().min(1).max(80)).max(500).default([]),

  /* ── The student-shaped facets ────────────────────────────────────────────
   *
   * A school does not think of parents as a list of guardians. It thinks
   * "the parents of 8B", "the parents of the girls", "the families on the
   * Palladam bus" — every one of those is a property of the CHILD, not of the
   * guardian, and the guardian row carries none of them. So these four narrow
   * a set of students first and reach the guardians through
   * `guardian_students`.
   *
   * They are separate lists rather than more values in `filters` for the
   * reason given above: a flat list cannot say which value answers which
   * question, and "8B AND female AND on route 3" is three questions.
   *
   * For the students group they narrow the students directly, which is the
   * same query without the final hop. `classes` is the one exception: the
   * students group has always carried its class ids in `filters`, and stored
   * campaigns say so, so that stays where it is and `classes` is read only
   * for parents. */

  /** Class or section ids. Read for `parents`; students keep theirs in `filters`. */
  classes: z.array(z.string().trim().min(1).max(80)).max(200).default([]),
  /** House ids — the "student group" a school sorts children into. */
  houses: z.array(z.string().trim().min(1).max(80)).max(80).default([]),
  /** Transport route ids. Whoever rides that bus today. */
  routes: z.array(z.string().trim().min(1).max(80)).max(120).default([]),
  /** Named children. For `parents`, "the guardians of exactly these students". */
  children: z.array(z.string().trim().min(1).max(80)).max(500).default([]),
});

/**
 * A campaign as composed.
 *
 * ── Why SMS drags a DLT registration in with it ───────────────────────────
 * Indian operators refuse a transactional SMS whose body does not match a
 * template registered on the DLT portal, character for character outside the
 * variables. They do not refuse it loudly: the gateway accepts the request and
 * the message is dropped downstream, so the sender sees "sent" and the parent
 * sees nothing. Requiring the registration at compose time is the only place
 * this application can turn that silence into a form error somebody can act on.
 *
 * It is required only when SMS is actually in play. A notice or an email needs
 * none, and demanding one would make the composer unusable for the channels
 * that do not.
 */
export const composeSchema = z
  .object({
    mode: z.enum(COMPOSE_MODES).default('smart'),
    channels: z.array(z.enum(COMMUNICATION_CHANNELS)).default([]),
    segments: z.array(segmentSchema).min(1, 'Choose who this is going to'),
    priority: z.enum(COMPOSE_PRIORITIES).default('normal'),
    tag: z.union([z.string().trim().max(60), z.literal(''), z.null()]).optional(),
    dlt_template_id: z
      .union([z.string().trim().max(60), z.literal(''), z.null()])
      .optional()
      .transform((value) => value || null),
    template_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    // 200, matching the subject cap the composer shows.
    title: z.string().trim().min(3, 'Give the message a subject').max(200),
    body: z.string().trim().min(3, 'Write the message').max(2000),
    scheduled_for: z.union([z.string().trim(), z.literal(''), z.null()]).optional(),
    /**
     * Smart mode, with the SMS rung deliberately left out.
     *
     * Carried as its own field rather than inferred from `channels`, because
     * smart mode ignores `channels` entirely and a sender who ticked boxes in
     * normal mode and then switched back would otherwise have those stale
     * ticks silently narrow the cascade. See `effectiveChannels`.
     */
    skip_sms: z.boolean().default(false),
    /**
     * Uploaded before the campaign exists, so the composer holds paths.
     *
     * Capped at five: an email provider bounces a large message outright, which
     * would lose the words as well as the files.
     */
    attachments: z
      .array(
        z.object({
          path: z.string().trim().min(1).max(400),
          name: z.string().trim().min(1).max(200),
          size: z.number().int().min(0),
          type: z.string().trim().max(120),
        }),
      )
      .max(5)
      .default([]),
  })
  .superRefine((values, ctx) => {
    const carriers = effectiveChannels(values.mode, values.channels, {
      withoutSms: values.skip_sms,
    });

    if (carriers.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['channels'],
        message: 'Pick at least one way to send this.',
      });
    }

    if (carriers.includes('sms') && !values.dlt_template_id) {
      ctx.addIssue({
        code: 'custom',
        path: ['dlt_template_id'],
        message: 'SMS needs a DLT-approved template, or operators will drop it silently.',
      });
    }
  });

export type ComposeInput = z.input<typeof composeSchema>;

/**
 * Which channels a campaign will really use.
 *
 * Smart mode ignores the tick boxes — its cascade is fixed — so the two modes
 * would otherwise disagree about what "channels" means, and every caller would
 * have to remember which one it was looking at. One function, so they cannot.
 */
export function effectiveChannels(
  mode: (typeof COMPOSE_MODES)[number],
  channels: readonly (typeof COMMUNICATION_CHANNELS)[number][],
  /**
   * The one thing smart mode's sender may take OUT of the fixed cascade.
   *
   * ── Why it exists ────────────────────────────────────────────────────────
   * Smart mode's cascade always contained SMS, so `carriers.includes('sms')`
   * was permanently true and the composer demanded DLT-registered wording of
   * every message written in the RECOMMENDED mode — at a school with no DLT
   * registration (which is every school on this estate bar one trial
   * template) that made the default mode unsendable. The escape offered
   * instead was to switch to normal mode with push and email ticked, which is
   * a DIFFERENT campaign: normal mode broadcasts, so every recipient got one
   * message per channel — two each instead of one. The phone's composer has
   * carried the right answer for a while (`comms_compose.dart` `_dropSms`):
   * stay in the cascade, drop only the leg nobody needs.
   *
   * So this takes the SMS rung out and leaves the cascade a cascade. It never
   * touches normal mode, where ticking SMS IS the choice and the registration
   * demand is correct.
   */
  opts?: { withoutSms?: boolean },
): (typeof COMMUNICATION_CHANNELS)[number][] {
  if (mode === 'smart') {
    return opts?.withoutSms
      ? SMART_CASCADE.filter((channel) => channel !== 'sms')
      : [...SMART_CASCADE];
  }
  return [...channels];
}

/* -------------------------------------------------------------------------- */
/* Automatic alerts (0298)                                                    */
/* -------------------------------------------------------------------------- */

/**
 * One school's decision about one automatic alert.
 *
 * ── Why `channels` may be empty on an enabled rule ────────────────────────
 * Because that is a state a school genuinely passes through: it switches the
 * absence alert on, then goes to pick the channels. Refusing to save it would
 * mean losing the first half of the decision to enforce tidiness about the
 * second. The screen shows an armed rule with no carrier as incomplete, which
 * is honest and recoverable; a validation error there is neither.
 *
 * ── Why `event_key` is validated as a string and not as an enum ───────────
 * The catalogue is code and this schema is data. A build that removes an event
 * must not make a school's saved row unparseable — the row is what the school
 * decided, and the right response to an unknown key is to show it as
 * unrecognised, not to refuse to load the screen it appears on.
 */
export const alertRuleSchema = z.object({
  event_key: z.string().trim().min(1).max(80),
  is_enabled: z.boolean().default(false),
  channels: z.array(z.enum(COMMUNICATION_CHANNELS)).max(5).default([]),
  audience: z.enum(COMMUNICATION_AUDIENCES).default('parents'),
  lead_days: z.coerce.number<number>().int().min(0).max(60).default(0),
  /**
   * Null is "as it happens" — a real choice, not a missing one.
   *
   * ── Why `z.null()` comes FIRST in this union ──────────────────────────
   * A union returns the first branch that accepts, and `z.coerce.number()`
   * ACCEPTS null: `Number(null)` is 0, which then passes `.int().min(0)`
   * happily. With the number branch first, every "as it happens" was stored as
   * midnight — a school arming the absence alert would have found it queued for
   * 00:00 with nothing on any screen to say why. Caught on 0298's first
   * round trip through the real database. Order is the fix; do not sort these.
   *
   * `features/exams/schema.ts` hit the same trap on marks entry and solved it
   * the same way — null matched FIRST, so coercion never sees it. That one
   * turned "not keyed in" into a nought and failed children; this one turned
   * "as it happens" into midnight. Same three characters, both times.
   */
  send_hour: z
    .union([z.null(), z.literal(''), z.coerce.number<number>().int().min(0).max(23)])
    .optional()
    .transform((value) => (value === '' || value === null || value === undefined ? null : value)),
  note: z
    .union([z.string().trim().max(400), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),

  /* ── Who exactly hears it (0299) ────────────────────────────────────────
   *
   * `audience` alone says `staff`, which is two hundred people — so "stock is
   * running low" was announced to every teacher in the building, and a notice
   * meant for one class could not be armed at all. These four narrow it.
   *
   * All four default to empty, and empty means NO narrowing. That is what
   * makes this safe to add to a table schools are already using: a rule saved
   * before this existed parses unchanged and addresses the same people.
   *
   * `uuid()` and not a loose string: these are joined against real rows on the
   * screen, and a stray value would resolve to nothing and be indistinguishable
   * from a class somebody deleted. */

  /** Classes the families or children hear it for. Empty means every class. */
  class_ids: z.array(z.uuid()).max(200).default([]),
  /** Narrower still. A section implies the class it belongs to. */
  section_ids: z.array(z.uuid()).max(400).default([]),
  /** Departments, read when the audience reaches staff. Empty means all. */
  department_ids: z.array(z.uuid()).max(100).default([]),
  /**
   * Named staff copied on every send, whatever the audience — additive, never
   * narrowing. "The principal, plus every parent" has to be sayable, and it is
   * not if one list means both things depending on which other list is empty.
   */
  staff_ids: z.array(z.uuid()).max(100).default([]),

  /** The school's own closing line, appended to every channel. */
  footer_note: z
    .union([z.string().trim().max(300), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
});

export type AlertRuleInput = z.input<typeof alertRuleSchema>;

/**
 * The words themselves, edited on the alerts screen rather than next door.
 *
 * ── Why this is not `communicationTemplateSchema` ─────────────────────────
 * That schema describes a template as the templates screen edits it: a name, a
 * channel, an audience, an approval trail, a sort order — fifteen fields, of
 * which a person fixing the wording of the absence SMS wants two. Handing the
 * alerts screen the full schema would mean it had to invent values for the
 * other thirteen on every save, and the first time one of those inventions
 * disagreed with what the templates screen holds, a school would find its
 * carefully-named template renamed by a typo fix.
 *
 * So this is the narrow one: the subject, the body, and nothing else. The
 * action fills the rest from the catalogue on insert and leaves it untouched on
 * update.
 *
 * ── The 2000-character cap ────────────────────────────────────────────────
 * Matches the column and the composer. SMS has its own, much harder, meter —
 * 160 characters is one message and the school pays per message — but that is
 * shown as a counter and not enforced: a school sending a three-part SMS on
 * purpose is making a decision about money, not a mistake.
 */
export const alertTextSchema = z.object({
  event_key: z.string().trim().min(1).max(80),
  channel: z.enum(COMMUNICATION_CHANNELS),
  title: z.string().trim().min(3, 'Give the message a subject').max(120),
  body: z.string().trim().min(3, 'Write the message').max(2000),
});

export type AlertTextInput = z.input<typeof alertTextSchema>;
