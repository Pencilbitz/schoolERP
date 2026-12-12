import { z } from 'zod';

import { optionalEmailField, optionalPhoneField } from '@/lib/validation/primitives';

/**
 * The help desk's input contracts.
 *
 * ── The rule this file follows ─────────────────────────────────────────────
 * `z.input` and `z.output` must be IDENTICAL for anything a form uses, because
 * `zodResolver` types `useForm<Output>` and then requires the resolver to accept
 * `Input` — a `.transform()` or a `.default()` makes the two diverge and the
 * form either stops type-checking or, worse, compiles and mis-parses. So the
 * form schemas here are transform-free and normalisation happens in the action
 * after parsing.
 *
 * ── And the one that keeps catching people ─────────────────────────────────
 * `.nullable()` is NOT `.optional()`. A union that admits null still REJECTS an
 * absent key, and the resulting toast names fields the form does not even have.
 * Every optional text field below is `.nullable().optional()` in that order,
 * which is the pairing the rest of this codebase uses.
 */

const optionalText = (max: number) =>
  z.union([z.string().trim().max(max), z.literal('')]).nullable().optional();

export const TICKET_PRIORITY_VALUES = ['low', 'medium', 'high', 'urgent'] as const;

/** A `ticket_statuses` slug. That it EXISTS, and that the move is legal, is decided in the action. */
const statusSlug = z
  .string()
  .trim()
  .min(1, 'Choose a status')
  .max(40)
  .regex(/^[a-z][a-z0-9_]*$/, 'That is not a valid status');

const uuid = z.string().uuid('Choose a valid option');

/**
 * `'none'` is what a `<select>` submits for "not chosen", and it is not a uuid.
 * Accepted here and turned into null by the action rather than rejected, because
 * the alternative is a select whose placeholder fails validation.
 */
const optionalId = z.union([uuid, z.literal('none'), z.literal('')]).nullable().optional();

/* -------------------------------------------------------------------------- */
/* Raising one                                                                */
/* -------------------------------------------------------------------------- */

/**
 * What a staff member fills in.
 *
 * ── There is no subject field, and no "who is it about" ────────────────────
 * Both were removed because both were being answered badly. A subject box above
 * a details box gets the same sentence typed twice, or a subject of "issue"; and
 * "who is it about" was asked of somebody who had already identified themselves
 * by signing in — the desk can see the raiser's account, their department or
 * their child, without asking.
 *
 * `tickets.subject` still exists and is still what every list, alert and SMS
 * shows. It is DERIVED from the first line of the details by `deriveSubject`,
 * which is a better subject than most people type.
 */
export const raiseTicketSchema = z.object({
  description: z
    .string()
    .trim()
    .min(10, 'Say what is wrong — a line or two is enough')
    .max(4000),
  queue_id: uuid,
  category_id: optionalId,
  priority: z.enum(TICKET_PRIORITY_VALUES),
  /** Only honoured for a caller who may manage the queue — checked in the action. */
  assigned_to: optionalId,
  contact_name: optionalText(120),
  contact_phone: optionalPhoneField,
  contact_email: optionalEmailField,
  /** `office` means a clerk is logging a call; the contact trio is then the caller. */
  on_behalf: z.boolean().nullable().optional(),
});

export type RaiseTicketInput = z.input<typeof raiseTicketSchema>;

/**
 * A subject, from what somebody actually wrote.
 *
 * The first line if there is one, because people write a headline and then
 * elaborate; otherwise the first sentence; otherwise the first eighty characters.
 * Trimmed to fit `tickets_subject_sane` and ellipsised so a truncated one reads
 * as truncated rather than as a sentence that stops.
 *
 * Never returns something too short for the column's CHECK: a details field of
 * "help" cannot reach here — the schema above demands ten characters — but a
 * first LINE of "help" can, so the fallback widens to the whole text.
 */
export function deriveSubject(description: string): string {
  const whole = description.trim().replace(/\s+/g, ' ');
  const firstLine = description.trim().split(/\r?\n/)[0].trim();
  // The headline inside the first line. Somebody who types one paragraph usually
  // opens with the point — "Bus was late again. Third time this week…" — and the
  // sentence is a better subject than the paragraph.
  const firstSentence = firstLine.split(/(?<=[.!?])\s/)[0].trim();

  const candidate =
    [firstSentence, firstLine, whole].find((option) => option.length >= 5) ?? whole;

  if (candidate.length <= 120) return candidate.slice(0, 200);

  // Cut on a word boundary where there is one within reach, so a subject does
  // not end mid-word, and ellipsise so a truncated one reads as truncated
  // rather than as a sentence that simply stops.
  const cut = candidate.slice(0, 120);
  const lastSpace = cut.lastIndexOf(' ');
  return `${(lastSpace > 80 ? cut.slice(0, lastSpace) : cut).trimEnd()}…`;
}

/** What a family fills in. No queue roster, no assignee, no priority. */
export const raiseFamilyTicketSchema = z.object({
  subject: z.string().trim().min(5, 'Say in a line what this is about').max(200),
  description: z
    .string()
    .trim()
    .min(10, 'Tell the school what happened — a line or two is enough')
    .max(4000),
  queue_id: uuid,
  category_id: optionalId,
});

export type RaiseFamilyTicketInput = z.input<typeof raiseFamilyTicketSchema>;

/* -------------------------------------------------------------------------- */
/* Working one                                                                */
/* -------------------------------------------------------------------------- */

export const ticketReplySchema = z.object({
  ticket_id: uuid,
  body: z.string().trim().min(1, 'Write a reply').max(10000),
});

export type TicketReplyInput = z.input<typeof ticketReplySchema>;

export const ticketNoteSchema = z.object({
  ticket_id: uuid,
  body: z.string().trim().min(1, 'Write a note').max(10000),
  /**
   * Colleagues to tell about this note, by `staff.id`.
   *
   * A NOTIFICATION and nothing else. Being tagged does not grant access to a
   * ticket somebody could not already open — if it did, tagging would be a way
   * to hand out standing without going near the roster, and the person doing it
   * would have no idea that is what they had done.
   */
  notify_staff_ids: z.array(uuid).default([]),
});

export const changeTicketStatusSchema = z.object({
  ticket_id: uuid,
  status: statusSlug,
  /**
   * Optional, and the reason `field()`-style plucking matters: a form that does
   * not render this input submits nothing for it, and a schema that demanded a
   * value would refuse a perfectly good status change while blaming the status.
   */
  note: optionalText(2000),
});

export const changeTicketProgressSchema = z.object({
  ticket_id: uuid,
  /** Arrives from a `<select>` as a string. */
  progress: z.coerce.number().int().min(0, '0 to 100').max(100, '0 to 100'),
});

export const assignTicketSchema = z.object({
  ticket_id: uuid,
  assigned_to: optionalId,
});

export const moveTicketSchema = z.object({
  ticket_id: uuid,
  queue_id: uuid,
  category_id: optionalId,
  priority: z.enum(TICKET_PRIORITY_VALUES).nullable().optional(),
});

/* -------------------------------------------------------------------------- */
/* Configuring the desk                                                       */
/* -------------------------------------------------------------------------- */

export const saveQueueSchema = z.object({
  id: optionalId,
  /**
   * The queue's stable identity. Optional, because nobody types it any more.
   *
   * It was a required field beside the name, and it was friction with no reader:
   * a school naming a queue "Transport" has no opinion about whether the code is
   * `transport` or `transport_queue`, and the form made them have one. The action
   * derives it from the name and finds a free one; on an existing queue it is
   * shown and not editable, because changing it is how a school breaks whatever
   * it has been reporting against.
   */
  code: z
    .union([
      z
        .string()
        .trim()
        .min(2, 'A code is at least two characters')
        .max(40)
        .regex(/^[a-z][a-z0-9_]*$/, 'Lower-case letters, numbers and underscores only'),
      z.literal(''),
    ])
    .nullable()
    .optional(),
  name: z.string().trim().min(2, 'Name the queue').max(80),
  description: optionalText(500),
  default_priority: z.enum(TICKET_PRIORITY_VALUES),
  open_to_staff: z.boolean(),
  open_to_parents: z.boolean(),
  /**
   * Who may RAISE a ticket here, by department and by name.
   *
   * Written as roster seats rather than as columns: `ticket_queue_members`
   * already records who works a queue, with the three grants attached, and a
   * second list on the queue itself would be the same fact in two places.
   *
   * Empty means everybody — the same fallback the roster has always had. Naming
   * one department narrows the queue to it.
   */
  create_department_ids: z.array(uuid).default([]),
  create_staff_ids: z.array(uuid).default([]),
  /**
   * Who may ANSWER, RESOLVE and ASSIGN one.
   *
   * The stronger of the two, and it includes raising — somebody who runs a queue
   * can obviously open a ticket in it, and a school that had to tick them into
   * both lists would eventually tick them into one.
   */
  resolve_department_ids: z.array(uuid).default([]),
  resolve_staff_ids: z.array(uuid).default([]),
  /**
   * The classes this queue serves, BY NAME. Empty means every class.
   *
   * Names, not ids, because `classes` is year-scoped: a queue pinned to an id
   * would serve nobody the moment the year turned. Same reasoning as the
   * subject-teacher rollover, which copies by class name.
   */
  class_names: z.array(z.string().trim().min(1).max(80)).default([]),
  sort_order: z.coerce.number().int().min(1).max(9999),
  is_active: z.boolean(),
});

export type SaveQueueInput = z.input<typeof saveQueueSchema>;

export const saveCategorySchema = z.object({
  id: optionalId,
  queue_id: uuid,
  name: z.string().trim().min(1, 'Name the category').max(80),
  sort_order: z.coerce.number().int().min(1).max(9999),
  is_active: z.boolean(),
});

export type SaveCategoryInput = z.input<typeof saveCategorySchema>;

/**
 * Adding people to a queue, from the queue's own page.
 *
 * ── Three lists, not one encoded string ───────────────────────────────────
 * This was a single `grantee` field carrying `role:<uuid>` so that ONE dropdown
 * could offer all three kinds. The encoding worked; the control it forced did
 * not. A single select means a school naming six people opens it six times and
 * sets the three switches six times, and the sentence they are trying to write —
 * "these four answer this queue" — is one sentence.
 *
 * Three arrays instead: pick everybody, set the grants once, save once. The
 * grants apply to every grantee in the submission, which is the point. Somebody
 * who needs different grants for different people adds them in two goes, and the
 * screen says so.
 */
export const addQueueMembersSchema = z
  .object({
    queue_id: uuid,
    department_ids: z.array(uuid).default([]),
    role_ids: z.array(uuid).default([]),
    staff_ids: z.array(uuid).default([]),
    can_create: z.boolean(),
    can_respond: z.boolean(),
    can_manage: z.boolean(),
  })
  .refine((v) => v.department_ids.length + v.role_ids.length + v.staff_ids.length > 0, {
    message: 'Choose at least one department, role or person',
    path: ['staff_ids'],
  })
  .refine((v) => v.can_create || v.can_respond || v.can_manage, {
    message: 'Tick at least one — raise, answer or resolve',
    path: ['can_respond'],
  });

export type AddQueueMembersInput = z.input<typeof addQueueMembersSchema>;

export const saveSlaSchema = z.object({
  queue_id: uuid,
  priority: z.enum(TICKET_PRIORITY_VALUES),
  /** Minutes. The form offers hours and days and multiplies before submitting. */
  response_minutes: z.coerce.number().int().min(5, 'At least five minutes').max(100000),
  resolution_minutes: z.coerce.number().int().min(5, 'At least five minutes').max(500000),
});

export type SaveSlaInput = z.input<typeof saveSlaSchema>;

export const saveStatusSchema = z.object({
  id: optionalId,
  slug: statusSlug,
  name: z.string().trim().min(2, 'Name the status').max(60),
  color: z
    .union([z.string().trim().regex(/^#[0-9a-fA-F]{6}$/, 'Pick a colour'), z.literal('')])
    .nullable()
    .optional(),
  is_default: z.boolean(),
  is_terminal: z.boolean(),
  progress_floor: z.coerce.number().int().min(0).max(100),
  sort_order: z.coerce.number().int().min(1).max(9999),
  is_active: z.boolean(),
});

export type SaveStatusInput = z.input<typeof saveStatusSchema>;

/** A slug from a name, for the settings form's "fill it in for me". */
export function slugify(value: string): string {
  let slug = value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!/^[a-z]/.test(slug)) slug = `s_${slug}`;
  return slug.slice(0, 40);
}

/** `'none'` and `''` both mean "nothing chosen". */
export function idOrNull(value: string | null | undefined): string | null {
  return value && value !== 'none' ? value : null;
}

/** An empty string from a form input is a NULL column, not an empty one. */
export function textOrNull(value: string | null | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed ? trimmed : null;
}
