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
  // The offered channels (`OFFERED_CHANNELS`, declared below this schema).
  channel: z.enum(['push', 'email', 'notice']).default('push'),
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

/**
 * Every channel a message has ever been sent on.
 *
 * Kept whole because `communications`, `message_log` and the outbox still
 * hold SMS and WhatsApp rows from before 2026-12-18, and a history screen must
 * be able to name what it is showing. Nothing NEW may be sent on a channel
 * outside `OFFERED_CHANNELS`: pick from that list, never from this one.
 */
export const COMMUNICATION_CHANNELS = ['notice', 'push', 'sms', 'email', 'whatsapp'] as const;

/**
 * The channels a school can send on: the app (notification and notice board)
 * and email.
 *
 * SMS and WhatsApp were withdrawn on 2026-12-18 at the owner's decision, from
 * every screen and from sign-in. `sendSms` and `sendWhatsapp` refuse as well,
 * so an older app build or an alert rule saved before then cannot bring
 * either back.
 */
export const OFFERED_CHANNELS = ['notice', 'push', 'email'] as const;

export type OfferedChannel = (typeof OFFERED_CHANNELS)[number];

/** The two that were withdrawn. For filtering saved settings, not for offering. */
export const RETIRED_CHANNELS = ['sms', 'whatsapp'] as const;

export function isOfferedChannel(channel: string): channel is OfferedChannel {
  return (OFFERED_CHANNELS as readonly string[]).includes(channel);
}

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
 * A notice a school sends every year.
 *
 * Offered channels only: a template on SMS or WhatsApp could no longer be sent.
 */
export const communicationTemplateSchema = z.object({
  name: z.string().trim().min(2, 'Give the template a name').max(80),
  title: z.string().trim().min(3, 'Give the message a title').max(120),
  body: z.string().trim().min(3, 'Write the message').max(2000),
  channels: z.array(z.enum(OFFERED_CHANNELS)).min(1, 'Choose at least one channel'),
  audiences: z
    .array(z.enum(COMMUNICATION_AUDIENCES))
    .min(1, 'Choose at least one audience')
    .refine((values) => !values.includes('all') || values.length === 1, {
      message: 'Whole school already includes everyone',
    }),

  /** Which module this belongs to. Grouped in the picker, never validated. */
  category: z.string().trim().max(40).default('general'),
  /** Which automatic alert it serves. Null for a hand-composed notice. */
  event_key: z
    .union([z.string().trim().max(80), z.literal(''), z.null()])
    .optional()
    .transform((value) => value || null),
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number<number>().int().min(0).default(0),
});

export type CommunicationTemplateInput = z.input<typeof communicationTemplateSchema>;

/**
 * Every channel a template's words are for.
 *
 * Read through this rather than off the column: a database still waiting for
 * 0728 has only the single `channel`.
 */
export function templateChannels<T extends string>(template: {
  channel: T;
  channels?: T[] | null;
}): T[] {
  return template.channels?.length ? template.channels : [template.channel];
}

/** Everyone a template's words are for. See `templateChannels`. */
export function templateAudiences<T extends string>(template: {
  audience: T;
  audiences?: T[] | null;
}): T[] {
  return template.audiences?.length ? template.audiences : [template.audience];
}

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
 * not have to think about it. The app first, then email. SMS was the last rung
 * until it was withdrawn on 2026-12-18.
 */
export const SMART_CASCADE = ['push', 'email'] as const;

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

/** A campaign as composed. Offered channels only. */
export const composeSchema = z
  .object({
    mode: z.enum(COMPOSE_MODES).default('smart'),
    channels: z.array(z.enum(OFFERED_CHANNELS)).default([]),
    segments: z.array(segmentSchema).min(1, 'Choose who this is going to'),
    priority: z.enum(COMPOSE_PRIORITIES).default('normal'),
    tag: z.union([z.string().trim().max(60), z.literal(''), z.null()]).optional(),
    template_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    // 200, matching the subject cap the composer shows.
    title: z.string().trim().min(3, 'Give the message a subject').max(200),
    body: z.string().trim().min(3, 'Write the message').max(2000),
    scheduled_for: z.union([z.string().trim(), z.literal(''), z.null()]).optional(),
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
    if (effectiveChannels(values.mode, values.channels).length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['channels'],
        message: 'Pick at least one way to send this.',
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
): OfferedChannel[] {
  if (mode === 'smart') return [...SMART_CASCADE];
  // A draft saved before SMS and WhatsApp were withdrawn may still list them.
  return channels.filter(isOfferedChannel);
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
  // Offered channels only, so a screen loaded before SMS and WhatsApp were
  // withdrawn cannot save either back onto a rule.
  channels: z.array(z.enum(OFFERED_CHANNELS)).max(5).default([]),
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
 * which a person fixing the wording of the absence message wants two. Handing the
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
 * Matches the column and the composer.
 */
export const alertTextSchema = z.object({
  event_key: z.string().trim().min(1).max(80),
  channel: z.enum(OFFERED_CHANNELS),
  title: z.string().trim().min(3, 'Give the message a subject').max(120),
  body: z.string().trim().min(3, 'Write the message').max(2000),
});

export type AlertTextInput = z.input<typeof alertTextSchema>;
