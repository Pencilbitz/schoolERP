import { z } from 'zod';

/**
 * Template, design, merge-field and letter schemas.
 *
 * Kept out of `actions.ts` because that module is `'use server'` and may export
 * only async functions — a schema exported from it arrives at the client as
 * `undefined`, and `zodResolver(undefined)` throws when the designer or the
 * merge-field dialog mounts.
 */

/**
 * Every page a template may print on — one list, because three schemas below
 * accept the value and a size added to two of them is a size the third refuses
 * with "invalid enum value", which reads as a bug in the save.
 *
 * Portrait first, since that is what almost everything is; the landscape three
 * are 0353's, for the wide mark sheets a term report card turns into.
 */
export const PAGE_SIZES = [
  'A4',
  'A5',
  'A6',
  'Letter',
  'A4 Landscape',
  'A5 Landscape',
  'Letter Landscape',
  /*
   * CR80 — the size every lanyard holder, wallet and card printer expects, and
   * the size the identity card designs have always been drawn at.
   *
   * It is a PAGE size here because a school with a card printer feeds blanks
   * one at a time: the sheet builder lays one card per page, edge to edge, with
   * no margin and no cut guide, because there is nothing to cut. A school with
   * a laser printer leaves the design on A4 and gets ten to a sheet as before.
   */
  'ID Card',
  'ID Card Landscape',
] as const;

/**
 * A page size: one of the names above, or a measurement a school typed.
 *
 * ── Why the enum could not stay ─────────────────────────────────────────────
 * Schools print report cards on what their press cuts — legal, foolscap, a long
 * strip for a consolidated grid — and a name per size is a list that is always
 * one school short, each addition needing a migration. 0372 widened the
 * database to the same rule; this is the door, and the two must agree or a
 * school types a size the save refuses with a constraint name.
 *
 * `215mm x 330mm`, `21.5cm × 33cm`, `8.5in x 14in`, or a bare pair read as mm.
 */
const TYPED_SIZE = /^\s*\d+(\.\d+)?\s*(mm|cm|in)?\s*[x×*]\s*\d+(\.\d+)?\s*(mm|cm|in)?\s*$/i;

export const pageSizeSchema = z
  .string()
  .trim()
  .min(1)
  .max(40)
  .refine(
    (value) => (PAGE_SIZES as readonly string[]).includes(value) || TYPED_SIZE.test(value),
    'Choose a page size, or type one like 215mm x 330mm',
  );

export const templateSchema = z.object({
  kind: z
    .enum([
      'admission',
      'letter',
      'receipt',
      'fee_paid_certificate',
      'fee_due_certificate',
      'fee_challan',
      'fee_cancellation_note',
      'fee_refund_voucher',
      'fee_wallet_receipt',
      'transfer_certificate',
      'id_card',
      'report_card',
      'staff_letter',
      'staff_id_card',
      'admission_receipt',
    ])
    .default('admission'),
  name: z.string().trim().min(2, 'Give the template a name').max(80),
  page_size: pageSizeSchema.default('A4'),
  stage: z.enum(['enquiry', 'application', 'both']).default('application'),
  is_active: z.boolean().default(true),
  /**
   * Report cards only — §5.1's term-wise and assessment-wise axes (0108). Null
   * on either means "whatever the term" or "any assessment"; the class axis is
   * `classIds` below, as it has been since 0007. A Unit Test slip and a Final
   * Term card are two designs mapped to the same classes, distinguished here.
   */
  term_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  exam_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
  /**
   * Report cards only — §3.2's numeric-versus-grade-only card and §5.3's
   * show/hide switches, which are the same requirement from two ends (0113).
   * Off makes the token resolve to nothing; the design is never edited, so the
   * choice is reversible.
   */
  show_marks: z.boolean().default(true),
  show_grade: z.boolean().default(true),
  show_rank: z.boolean().default(true),
  show_result: z.boolean().default(true),
});

export type TemplateInput = z.input<typeof templateSchema>;


/**
 * The design, and the two things a school decides at the same moment it makes
 * one: who it is for, and which register its numbers come out of.
 *
 * ── Why they are one payload and not three saves ────────────────────────────
 * Because they are one decision. A bonafide design that is mapped to no class
 * prints for nobody, and one left on the default run when the school keeps a
 * separate register for it takes a number out of the wrong book — and both
 * failures are silent, discovered weeks later by an office reconciling a
 * register. The dialog that creates the design asks for all three, and the
 * action writes them together.
 *
 * Kept apart from `templateSchema` because that one is handed to the generic
 * CRUD action, which inserts every field it parses as a COLUMN. `classIds` and
 * `seriesId` are rows in two other tables; posted through there they would be
 * an insert naming columns `document_templates` does not have.
 */
export const templateWithMappingSchema = templateSchema.extend({
  /**
   * Absent means "leave the mapping alone"; an empty array means EVERY class,
   * which is what the galleries have always shown for an unmapped design. The
   * two must stay distinguishable — defaulting an absent list to empty would
   * make a caller that only meant to rename a design unmap it.
   */
  classIds: z.array(z.uuid()).max(200).optional(),
  /**
   * Which terms and assessments this design serves — 0575.
   *
   * Absent leaves them alone; an EMPTY array means every one, exactly as it
   * does for `classIds` above and as `term_id: null` did before a design could
   * name more than one. The scalar columns are written alongside as a mirror
   * of the first member, so a reader that predates 0575 still behaves.
   *
   * A design is claimed at one level or the other: naming assessments makes
   * the term redundant (an assessment already sits in one), so the two are
   * never both set by the screens — but nothing here forbids it, because the
   * resolver scores each axis independently and a belt-and-braces claim is
   * not wrong, only wordy.
   */
  termIds: z.array(z.uuid()).max(50).optional(),
  examIds: z.array(z.uuid()).max(200).optional(),
  /**
   * The named run this design is put on. Null is the default run — the one an
   * unclaimed design falls back to — and, by the same argument as above, is not
   * the same as absent.
   */
  seriesId: z.uuid().nullable().optional(),
});

export type TemplateWithMappingInput = z.input<typeof templateWithMappingSchema>;

/** Pointing one design at one run, from its own gallery. */
export const templateSeriesSchema = z.object({
  templateId: z.uuid(),
  seriesId: z.uuid().nullable(),
});

/**
 * Creating a fee receipt template from a starter, mapped in the same act.
 *
 * `html` carries the starter design the wizard picked. It is bounded by the
 * same ceiling the designer saves under, because a starter is just a design
 * somebody has not edited yet — and it is sanitised server-side on the way in
 * regardless of where it came from.
 */
export const receiptTemplateSchema = z.object({
  name: z.string().trim().min(2, 'Give the template a name').max(80),
  page_size: pageSizeSchema,
  html: z.string().max(500_000, 'This design is too large to save'),
  // Empty is allowed: a school may design first and decide who gets it later.
  // The gallery says "0 classes" rather than pretending it is in use.
  classIds: z.array(z.uuid()).max(200),
  /**
   * The fee heads this receipt book is issued for — 0132's second axis.
   *
   * ── Why the wizard has to offer this and not only the classes ────────────
   * The step is called "Map Template" and asks who the design prints for, but
   * it could only answer half of that: a school setting up a Transport receipt
   * book had to create it class-wise, leave the wizard, find the design in the
   * gallery and open the mapping dialog to say the thing it came to say. Worse
   * than a missing shortcut — `createReceiptTemplate` checked for a clash with
   * `headIds: []`, so a new Transport book was compared against every rival as
   * though it served every head, and a school that already had a class-wide
   * book was refused a mapping that does not in fact collide with it.
   *
   * Optional rather than defaulted, and read as `?? []` on the server: this is
   * a CREATE, so there is no existing mapping for an absent list to disturb —
   * the distinction `templateMappingSchema` draws (absent means "leave alone")
   * has nothing to mean here, and an older caller that posts no heads still
   * parses.
   */
  headIds: z.array(z.uuid()).max(200).optional(),
});

export type ReceiptTemplateInput = z.input<typeof receiptTemplateSchema>;

export const templateDesignSchema = z.object({
  templateId: z.uuid(),
  html: z.string().max(500_000, 'This design is too large to save'),
  page_size: pageSizeSchema,
  note: z.string().trim().max(120).optional().nullable(),
  /**
   * Save IS publish — the report-card editors' contract (one design, two
   * editing methods; see `saveTemplateDesign`). Absent on every other kind,
   * where the draft/publish split stays exactly as 0366 built it.
   */
  publish: z.boolean().optional(),
});

export const templateClassesSchema = z.object({
  templateId: z.uuid(),
  classIds: z.array(z.uuid()).max(200),
});

/**
 * Which fee heads a receipt design is issued for — see migration 0132.
 *
 * Separate from `templateClassesSchema` rather than folded into it, because the
 * two mappings are written by different screens for different kinds: every
 * template kind has classes, and only a receipt has heads. One schema carrying
 * an always-empty array for eleven kinds would invite a caller to send heads
 * for an admission form, which the database would then have to refuse.
 */
export const templateHeadsSchema = z.object({
  templateId: z.uuid(),
  feeTypeIds: z.array(z.uuid()).max(200),
});

/**
 * The same shape for the admission counter's own axis (0235).
 *
 * Its own schema rather than a reuse of the one above, on exactly the argument
 * that comment makes: the ids are `application_fees` rows, not `fee_types`, and
 * a single schema whose field is called `feeTypeIds` would invite a caller to
 * post one table's keys into the other's foreign key.
 */
export const templateApplicationFeesSchema = z.object({
  templateId: z.uuid(),
  applicationFeeIds: z.array(z.uuid()).max(200),
});

/**
 * A design's whole claim — the classes it serves and, where the kind has one,
 * the second axis — posted as ONE thing.
 *
 * ── Why the mapping dialog no longer posts two ─────────────────────────────
 * It used to write the classes, then the heads, in two calls. Two writes cannot
 * be validated as one claim: the state between them is a design that holds its
 * NEW classes and its OLD heads, and a school moving a design from "Grade 5,
 * transport" to "Grade 6, tuition" was refused for colliding with a design it
 * was being moved off. The half-written mapping was also real — the first write
 * had landed when the second was refused.
 *
 * `headIds` is one field for two tables. Which table is decided on the server
 * from the template's kind, because the kind is the only authority on it: a
 * client that posted fee-head ids for an admission receipt would otherwise be
 * writing `fee_types` keys into an `application_fees` foreign key.
 */
export const templateMappingSchema = z.object({
  templateId: z.uuid(),
  classIds: z.array(z.uuid()).max(200),
  /**
   * Absent means "leave the second axis alone" — the same distinction
   * `templateWithMappingSchema` draws for classes, and for the same reason: an
   * absent list defaulted to empty would have a rename quietly unmap every fee
   * head the design was issued for.
   */
  headIds: z.array(z.uuid()).max(200).optional(),
});

export const mergeFieldSchema = z.object({
  category: z.string().trim().min(1).max(60).default('Custom'),
  label: z.string().trim().min(1, 'A label is required').max(80),
  token: z
    .string()
    .trim()
    .min(2, 'A token is required')
    .max(40)
    .regex(/^[a-z][a-z0-9_]*$/, 'Lowercase letters, numbers and underscores; start with a letter'),
  source_key: z.string().trim().min(1, 'Pick a data source').max(60),
  sort_order: z.coerce.number().int().min(0).default(0),
});

export const recordLetterSchema = z.object({
  studentId: z.uuid(),
  templateId: z.uuid(),
});

/**
 * What a school posts when it takes a copy of a library design (0240).
 *
 * Lives here rather than beside the console's own schemas because the act is
 * the school's: it writes a row in `document_templates` under the school's
 * grant, and the tenant side must not import from the platform plane to
 * describe its own request.
 */
export const adoptLibraryTemplateSchema = z.object({
  libraryId: z.uuid(),
  /** An optional rename at the moment of copying, so two copies can coexist. */
  name: z.string().trim().min(2).max(80).optional(),
  /**
   * What the copy is FOR, claimed at adoption time (0575) — report cards only;
   * the action ignores these on any other kind. Absent means the old one-tap
   * behaviour; EMPTY arrays are a real claim ("every class/occasion"), and the
   * adopted copy then arrives switched off, exactly as a duplicate does.
   */
  classIds: z.array(z.uuid()).max(200).optional(),
  termIds: z.array(z.uuid()).max(50).optional(),
  examIds: z.array(z.uuid()).max(200).optional(),
});
