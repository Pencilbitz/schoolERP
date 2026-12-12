import { z } from 'zod';

/**
 * Library module Zod schemas.
 *
 * Kept separate from `actions.ts` (which is `'use server'`) so client
 * components can import them without pulling server code — a schema exported
 * from a `'use server'` file is stripped to `undefined` on the client and
 * crashes `zodResolver`.
 */

const optionalText = (max = 200) =>
  z.union([z.string().trim().max(max), z.literal(''), z.null()]).optional();

export const RECORD_STATUSES = ['active', 'inactive'] as const;
export const RECORD_STATUS_LABELS: Record<(typeof RECORD_STATUSES)[number], string> = {
  active: 'Active',
  inactive: 'Inactive',
};

/* -------------------------------------------------------------------------- */
/* Libraries — a school may run more than one                                */
/* -------------------------------------------------------------------------- */

export const WEEKDAYS = [
  { value: 1, label: 'Monday' },
  { value: 2, label: 'Tuesday' },
  { value: 3, label: 'Wednesday' },
  { value: 4, label: 'Thursday' },
  { value: 5, label: 'Friday' },
  { value: 6, label: 'Saturday' },
  { value: 7, label: 'Sunday' },
] as const;

export const librarySchema = z.object({
  library_name: z.string().trim().min(1, 'Library name is required').max(150),
  library_code: z.string().trim().min(1, 'Library code is required').max(30),
  branch: optionalText(150),
  librarian_id: z.string().uuid().nullable().optional(),
  contact_number: optionalText(30),
  email: z.union([z.string().trim().email().max(150), z.literal(''), z.null()]).optional(),
  working_days: z.array(z.number().int().min(1).max(7)).default([1, 2, 3, 4, 5, 6]),
  opening_time: optionalText(8),
  closing_time: optionalText(8),
  status: z.enum(RECORD_STATUSES).default('active'),
});

export type LibraryInput = z.input<typeof librarySchema>;

/* -------------------------------------------------------------------------- */
/* Membership Type                                                            */
/* -------------------------------------------------------------------------- */

export const libraryMembershipTypeSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  max_books: z.coerce.number().int().nonnegative().default(2),
  loan_period_days: z.coerce.number().int().positive().default(14),
  renewal_allowed: z.boolean().default(true),
  max_renewals: z.coerce.number().int().nonnegative().default(1),
  reservation_allowed: z.boolean().default(true),
  fine_applicable: z.boolean().default(true),
  overdue_restriction: z.boolean().default(true),
  status: z.enum(RECORD_STATUSES).default('active'),
});

export type LibraryMembershipTypeInput = z.input<typeof libraryMembershipTypeSchema>;

/* -------------------------------------------------------------------------- */
/* Book Category                                                             */
/* -------------------------------------------------------------------------- */

export const libraryCategorySchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  code: optionalText(20),
  subcategory: optionalText(100),
  description: optionalText(500),
  status: z.enum(RECORD_STATUSES).default('active'),
});

export type LibraryCategoryInput = z.input<typeof libraryCategorySchema>;

/* -------------------------------------------------------------------------- */
/* Book Type                                                                  */
/* -------------------------------------------------------------------------- */

export const libraryBookTypeSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(100),
  description: optionalText(300),
  status: z.enum(RECORD_STATUSES).default('active'),
});

export type LibraryBookTypeInput = z.input<typeof libraryBookTypeSchema>;

/* -------------------------------------------------------------------------- */
/* Author                                                                     */
/* -------------------------------------------------------------------------- */

export const libraryAuthorSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(150),
  biography: optionalText(2000),
  nationality: optionalText(100),
  status: z.enum(RECORD_STATUSES).default('active'),
});

export type LibraryAuthorInput = z.input<typeof libraryAuthorSchema>;

/* -------------------------------------------------------------------------- */
/* Publisher                                                                  */
/* -------------------------------------------------------------------------- */

export const libraryPublisherSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(150),
  address: optionalText(300),
  city: optionalText(100),
  state: optionalText(100),
  country: optionalText(100),
  website: optionalText(200),
  email: z.union([z.string().trim().email().max(150), z.literal(''), z.null()]).optional(),
  contact_number: optionalText(30),
  status: z.enum(RECORD_STATUSES).default('active'),
});

export type LibraryPublisherInput = z.input<typeof libraryPublisherSchema>;

/* -------------------------------------------------------------------------- */
/* Language                                                                   */
/* -------------------------------------------------------------------------- */

export const libraryLanguageSchema = z.object({
  name: z.string().trim().min(1, 'Name is required').max(60),
  status: z.enum(RECORD_STATUSES).default('active'),
});

export type LibraryLanguageInput = z.input<typeof libraryLanguageSchema>;

/* -------------------------------------------------------------------------- */
/* Location                                                                   */
/* -------------------------------------------------------------------------- */

export const LIBRARY_LOCATION_TYPES = [
  'building',
  'floor',
  'room',
  'rack',
  'shelf',
  'bin',
] as const;

export const LIBRARY_LOCATION_TYPE_LABELS: Record<(typeof LIBRARY_LOCATION_TYPES)[number], string> = {
  building: 'Building',
  floor: 'Floor',
  room: 'Room',
  rack: 'Rack',
  shelf: 'Shelf',
  bin: 'Bin',
};

export const libraryLocationSchema = z.object({
  library_id: z.string().uuid('Pick a library'),
  parent_id: z.string().uuid().nullable().optional(),
  location_type: z.enum(LIBRARY_LOCATION_TYPES),
  name: z.string().trim().min(1, 'Name is required').max(100),
  code: z.string().trim().min(1, 'Code is required').max(40),
  capacity: z.coerce.number().int().nonnegative().nullable().optional(),
  status: z.enum(RECORD_STATUSES).default('active'),
});

export type LibraryLocationInput = z.input<typeof libraryLocationSchema>;

/* -------------------------------------------------------------------------- */
/* Fine Settings                                                              */
/* -------------------------------------------------------------------------- */

export const LIBRARY_FINE_TYPES = ['per_day', 'fixed', 'percentage', 'replacement_cost'] as const;
export const LIBRARY_FINE_TYPE_LABELS: Record<(typeof LIBRARY_FINE_TYPES)[number], string> = {
  per_day: 'Per Day',
  fixed: 'Fixed',
  percentage: 'Percentage',
  replacement_cost: 'Replacement Cost',
};

export const LIBRARY_LOST_DAMAGED_FINE_TYPES = ['replacement_cost', 'fixed_amount'] as const;
export const LIBRARY_LOST_DAMAGED_FINE_TYPE_LABELS: Record<
  (typeof LIBRARY_LOST_DAMAGED_FINE_TYPES)[number],
  string
> = {
  replacement_cost: 'Replacement Cost',
  fixed_amount: 'Fixed Amount',
};

export const libraryFineSettingsSchema = z.object({
  fine_type: z.enum(LIBRARY_FINE_TYPES).default('per_day'),
  grace_period_days: z.coerce.number().int().nonnegative().default(0),
  fine_per_day: z.coerce.number().nonnegative().default(0),
  maximum_fine: z.coerce.number().nonnegative().nullable().optional(),
  lost_book_fine_type: z.enum(LIBRARY_LOST_DAMAGED_FINE_TYPES).default('replacement_cost'),
  lost_book_fixed_amount: z.coerce.number().nonnegative().nullable().optional(),
  damaged_book_fine_type: z.enum(LIBRARY_LOST_DAMAGED_FINE_TYPES).default('replacement_cost'),
  damaged_book_fixed_amount: z.coerce.number().nonnegative().nullable().optional(),
  status: z.enum(RECORD_STATUSES).default('active'),
});

export type LibraryFineSettingsInput = z.input<typeof libraryFineSettingsSchema>;

/* -------------------------------------------------------------------------- */
/* Issue / Circulation Rules                                                  */
/* -------------------------------------------------------------------------- */

export const libraryIssueRulesSchema = z.object({
  default_max_books: z.coerce.number().int().nonnegative().default(2),
  default_loan_period_days: z.coerce.number().int().positive().default(14),
  renewal_allowed: z.boolean().default(true),
  max_renewal_count: z.coerce.number().int().nonnegative().default(1),
  reservation_allowed: z.boolean().default(true),
  overdue_restriction: z.boolean().default(true),
  pending_fine_restriction: z.boolean().default(true),
  reference_only_restriction: z.boolean().default(true),
});

export type LibraryIssueRulesInput = z.input<typeof libraryIssueRulesSchema>;

/* -------------------------------------------------------------------------- */
/* Book Master                                                                */
/* -------------------------------------------------------------------------- */

export const LIBRARY_BOOK_AUTHOR_ROLES = [
  'main_author',
  'co_author',
  'editor',
  'translator',
  'illustrator',
  'contributor',
] as const;

export const LIBRARY_BOOK_AUTHOR_ROLE_LABELS: Record<(typeof LIBRARY_BOOK_AUTHOR_ROLES)[number], string> = {
  main_author: 'Main Author',
  co_author: 'Co-Author',
  editor: 'Editor',
  translator: 'Translator',
  illustrator: 'Illustrator',
  contributor: 'Contributor',
};

export const LIBRARY_LANGUAGE_TYPES = ['original', 'translated', 'bilingual', 'multilingual'] as const;
export const LIBRARY_LANGUAGE_TYPE_LABELS: Record<(typeof LIBRARY_LANGUAGE_TYPES)[number], string> = {
  original: 'Original',
  translated: 'Translated',
  bilingual: 'Bilingual',
  multilingual: 'Multilingual',
};

const bookAuthorLineSchema = z.object({
  author_id: z.string().uuid('Pick an author'),
  role: z.enum(LIBRARY_BOOK_AUTHOR_ROLES).default('main_author'),
});

export const LIBRARY_ACQUISITION_TYPES = [
  'purchase',
  'donation',
  'gift',
  'transfer',
  'subscription',
  'other',
] as const;
export const LIBRARY_ACQUISITION_TYPE_LABELS: Record<
  (typeof LIBRARY_ACQUISITION_TYPES)[number],
  string
> = {
  purchase: 'Purchase',
  donation: 'Donation',
  gift: 'Gift',
  transfer: 'Transfer',
  subscription: 'Subscription',
  other: 'Other',
};

export const LIBRARY_BOOK_ATTACHMENT_KINDS = [
  'cover_front',
  'cover_back',
  'spine',
  'invoice',
  'po',
  'publisher_doc',
  'donation_letter',
  'copyright_doc',
  'other',
] as const;
export const LIBRARY_BOOK_ATTACHMENT_KIND_LABELS: Record<
  (typeof LIBRARY_BOOK_ATTACHMENT_KINDS)[number],
  string
> = {
  cover_front: 'Front cover',
  cover_back: 'Back cover',
  spine: 'Spine',
  invoice: 'Invoice',
  po: 'Purchase order',
  publisher_doc: 'Publisher document',
  donation_letter: 'Donation letter',
  copyright_doc: 'Copyright document',
  other: 'Other document',
};

const bookAttachmentSchema = z.object({
  kind: z.enum(LIBRARY_BOOK_ATTACHMENT_KINDS),
  path: z.string().trim().min(1).max(400),
  name: z.string().trim().max(300),
  size: z.number().int().nonnegative().nullable().optional(),
  type: z.string().trim().max(150).nullable().optional(),
});

const optionalYear = () =>
  z.coerce.number().int().min(1400).max(2200).nullable().optional();
const optionalNonNeg = () => z.coerce.number().nonnegative().nullable().optional();
const optionalBool = () => z.boolean().nullable().optional();

export const libraryBookSchema = z.object({
  title: z.string().trim().min(1, 'Title is required').max(300),
  subtitle: optionalText(300),
  short_title: optionalText(150),
  book_type_id: z.string().uuid('Pick a book type'),
  category_id: z.string().uuid('Pick a category'),
  status: z.enum(RECORD_STATUSES).default('active'),

  isbn_10: optionalText(20),
  isbn_13: optionalText(20),
  issn: optionalText(20),
  series_name: optionalText(150),
  series_number: optionalText(30),
  volume_number: optionalText(30),
  edition: optionalText(50),
  edition_number: optionalText(20),
  publication_year: z.coerce.number().int().min(1400).max(2200).nullable().optional(),
  publication_date: optionalText(10),
  description: optionalText(4000),
  keywords: optionalText(500),

  publisher_id: z.string().uuid().nullable().optional(),

  primary_language_id: z.string().uuid('Pick the primary language'),
  language_type: z.enum(LIBRARY_LANGUAGE_TYPES).default('original'),

  genre: optionalText(100),
  call_number: optionalText(50),
  classification_number: optionalText(50),

  class_id: z.string().uuid().nullable().optional(),
  board: optionalText(50),
  curriculum: optionalText(100),

  number_of_pages: z.coerce.number().int().nonnegative().nullable().optional(),
  binding_type: optionalText(50),
  cover_type: optionalText(50),
  cover_image_url: optionalText(2000),

  can_issue: z.boolean().default(true),
  can_renew: z.boolean().default(true),
  can_reserve: z.boolean().default(true),
  reference_only: z.boolean().default(false),

  librarian_remarks: optionalText(2000),

  /* --- 0219 book master depth (§5.2–§5.16) --- */
  doi: optionalText(120),
  part_number: optionalText(30),
  table_of_contents: optionalText(8000),
  collection: optionalText(100),
  dewey_decimal: optionalText(30),
  lc_number: optionalText(50),
  section_id: z.string().uuid().nullable().optional(),
  academic_year: optionalText(20),
  reprint_number: optionalText(30),
  reprint_year: optionalYear(),
  copyright_year: optionalYear(),
  original_publication_year: optionalYear(),
  publication_place: optionalText(150),
  additional_language_ids: z.array(z.string().uuid()).default([]),
  height_cm: optionalNonNeg(),
  width_cm: optionalNonNeg(),
  thickness_cm: optionalNonNeg(),
  weight_g: optionalNonNeg(),
  paper_type: optionalText(100),
  illustrations_included: optionalBool(),
  maps_included: optionalBool(),
  index_included: optionalBool(),
  bibliography_included: optionalBool(),
  acquisition_type: z.enum(LIBRARY_ACQUISITION_TYPES).nullable().optional(),
  vendor_id: z.string().uuid().nullable().optional(),
  invoice_number: optionalText(100),
  purchase_date: optionalText(10),
  unit_price: optionalNonNeg(),
  discount: optionalNonNeg(),
  tax: optionalNonNeg(),
  funding_source: optionalText(150),
  donor: optionalText(200),
  donation_date: optionalText(10),
  donation_value: optionalNonNeg(),
  attachments: z.array(bookAttachmentSchema).default([]),
  digital_available: z.boolean().default(false),
  ebook_url: optionalText(2000),
  preview_url: optionalText(2000),
  digital_access_type: optionalText(100),
  license_info: optionalText(2000),
  digital_expiry_date: optionalText(10),
  max_loan_days: z.coerce.number().int().positive().nullable().optional(),
  special_fine_note: optionalText(1000),
  member_restrictions_note: optionalText(1000),
  internal_remarks: optionalText(2000),
  special_instructions: optionalText(2000),
  source: optionalText(200),
  replacement_info: optionalText(2000),
  notes: optionalText(4000),

  authors: z.array(bookAuthorLineSchema).min(1, 'Add at least one author'),
  subject_ids: z.array(z.string().uuid()).default([]),
});

export type LibraryBookInput = z.input<typeof libraryBookSchema>;
export type LibraryBookAuthorLine = z.input<typeof bookAuthorLineSchema>;

/* -------------------------------------------------------------------------- */
/* Book Copy                                                                  */
/* -------------------------------------------------------------------------- */

export const LIBRARY_BOOK_CONDITIONS = ['new', 'good', 'fair', 'poor', 'damaged', 'under_repair'] as const;
export const LIBRARY_BOOK_CONDITION_LABELS: Record<(typeof LIBRARY_BOOK_CONDITIONS)[number], string> = {
  new: 'New',
  good: 'Good',
  fair: 'Fair',
  poor: 'Poor',
  damaged: 'Damaged',
  under_repair: 'Under Repair',
};

/**
 * The full status enum has nine values (`library_book_copies.status` in
 * 0207), but 'issued' / 'reserved' / 'overdue' are set by circulation (L4),
 * never by hand — so the Add/Edit Copy screen only offers the at-rest subset.
 *
 * 'lost', 'damaged' and 'missing' stay in this list for existing copies
 * already sitting at one of those statuses (this form is still how their
 * other fields — condition, location, remarks — get edited), but the
 * *transition* into any of them should now go through a dedicated flow
 * instead of a plain save here: Report Lost / Report Damaged
 * (`/library/lost-damaged`, 0214) for the first two, Stock Verification
 * (`/library/stock-verification`, 0215) for 'missing' — only those raise the
 * matching charge (lost/damaged) or log the matching adjustment (missing).
 * Likewise, resolving any of the three (write off or replace) is
 * `library_resolve_lost_damaged_copy`, not a manual status flip back to
 * 'available' — that would erase the copy's history instead of retiring it.
 */
export const LIBRARY_BOOK_COPY_MANUAL_STATUSES = [
  'available',
  'lost',
  'damaged',
  'missing',
  'repair',
  'withdrawn',
] as const;
export const LIBRARY_BOOK_COPY_STATUS_LABELS: Record<string, string> = {
  available: 'Available',
  issued: 'Issued',
  reserved: 'Reserved',
  overdue: 'Overdue',
  lost: 'Lost',
  damaged: 'Damaged',
  missing: 'Missing',
  repair: 'Under Repair',
  archived: 'Archived',
  withdrawn: 'Withdrawn',
};

export const libraryBookCopySchema = z.object({
  library_id: z.string().uuid('Pick a library'),
  location_id: z.string().uuid().nullable().optional(),
  condition: z.enum(LIBRARY_BOOK_CONDITIONS).default('new'),
  status: z.enum(LIBRARY_BOOK_COPY_MANUAL_STATUSES).default('available'),
  acquisition_date: optionalText(10),
  purchase_price: z.coerce.number().nonnegative().nullable().optional(),
  current_value: z.coerce.number().nonnegative().nullable().optional(),
  rfid_tag_id: z
    .union([z.string().trim().max(100), z.null()])
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null)),
  remarks: optionalText(500),
});

export type LibraryBookCopyInput = z.input<typeof libraryBookCopySchema>;

/* -------------------------------------------------------------------------- */
/* Member                                                                     */
/* -------------------------------------------------------------------------- */

export const LIBRARY_MEMBER_TYPES = ['student', 'staff'] as const;
export const LIBRARY_MEMBER_TYPE_LABELS: Record<(typeof LIBRARY_MEMBER_TYPES)[number], string> = {
  student: 'Student',
  staff: 'Staff',
};

export const LIBRARY_MEMBER_STATUSES = ['active', 'inactive', 'blocked'] as const;
export const LIBRARY_MEMBER_STATUS_LABELS: Record<(typeof LIBRARY_MEMBER_STATUSES)[number], string> = {
  active: 'Active',
  inactive: 'Inactive',
  blocked: 'Blocked',
};

/** Create only — `member_type`/`member_id` are immutable once a membership exists. */
export const libraryMemberSchema = z.object({
  member_type: z.enum(LIBRARY_MEMBER_TYPES),
  member_id: z.string().uuid('Pick a person'),
  membership_type_id: z.string().uuid('Pick a membership type'),
  status: z.enum(LIBRARY_MEMBER_STATUSES).default('active'),
  issued_at: optionalText(10),
  blocked_reason: optionalText(500),
});

export type LibraryMemberInput = z.input<typeof libraryMemberSchema>;

/** Edit — the person a membership belongs to never changes. */
export const libraryMemberUpdateSchema = z.object({
  membership_type_id: z.string().uuid('Pick a membership type'),
  status: z.enum(LIBRARY_MEMBER_STATUSES).default('active'),
  issued_at: optionalText(10),
  blocked_reason: optionalText(500),
});

export type LibraryMemberUpdateInput = z.input<typeof libraryMemberUpdateSchema>;

/* -------------------------------------------------------------------------- */
/* Circulation — Issue, Return, Renewal, Reservation                         */
/* -------------------------------------------------------------------------- */

export const libraryIssueInputSchema = z.object({
  copy_id: z.string().uuid('Scan a copy'),
  member_id: z.string().uuid('Identify a member'),
});
export type LibraryIssueActionInput = z.input<typeof libraryIssueInputSchema>;

export const libraryReturnInputSchema = z.object({
  copy_id: z.string().uuid('Scan a copy'),
  condition: z.enum(LIBRARY_BOOK_CONDITIONS).default('good'),
});
export type LibraryReturnActionInput = z.input<typeof libraryReturnInputSchema>;

export const libraryRenewInputSchema = z.object({
  loan_id: z.string().uuid(),
});
export type LibraryRenewActionInput = z.input<typeof libraryRenewInputSchema>;

export const libraryReservationInputSchema = z.object({
  book_id: z.string().uuid(),
  member_id: z.string().uuid('Pick a member'),
});
export type LibraryReservationActionInput = z.input<typeof libraryReservationInputSchema>;

/* -------------------------------------------------------------------------- */
/* Fines — Collection, Waiver request/decision                               */
/* -------------------------------------------------------------------------- */

export const libraryFineCollectSchema = z.object({
  loan_id: z.string().uuid('Pick a loan'),
  amount: z.coerce.number().positive('Enter an amount greater than zero'),
});
export type LibraryFineCollectInput = z.input<typeof libraryFineCollectSchema>;

export const libraryFineWaiverRequestSchema = z.object({
  loan_id: z.string().uuid('Pick a loan'),
  amount: z.coerce.number().positive('Enter an amount greater than zero'),
  reason: z.string().trim().min(3, 'Give a reason of at least 3 characters'),
});
export type LibraryFineWaiverRequestInput = z.input<typeof libraryFineWaiverRequestSchema>;

export const libraryFineWaiverDecisionSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(['approved', 'rejected']),
  remark: z.string().trim().min(3, 'Give a reason of at least 3 characters'),
});
export type LibraryFineWaiverDecisionInput = z.input<typeof libraryFineWaiverDecisionSchema>;

/* -------------------------------------------------------------------------- */
/* Lost/Damaged + Copy Transfer (L9, 0214)                                   */
/* -------------------------------------------------------------------------- */

const optionalAmount = z.coerce.number().nonnegative().nullable().optional();

export const libraryReportLostSchema = z.object({
  loan_id: z.string().uuid('Scan the copy first to find its loan'),
  amount: optionalAmount,
  notes: optionalText(500),
});
export type LibraryReportLostInput = z.input<typeof libraryReportLostSchema>;

export const libraryReportDamagedSchema = z.object({
  copy_id: z.string().uuid('Scan or pick a copy'),
  loan_id: z.string().uuid().nullable().optional(),
  amount: optionalAmount,
  notes: optionalText(500),
});
export type LibraryReportDamagedInput = z.input<typeof libraryReportDamagedSchema>;

export const LIBRARY_LOST_DAMAGED_RESOLUTIONS = ['write_off', 'replace'] as const;
export const LIBRARY_LOST_DAMAGED_RESOLUTION_LABELS: Record<
  (typeof LIBRARY_LOST_DAMAGED_RESOLUTIONS)[number],
  string
> = {
  write_off: 'Write off',
  replace: 'Replace',
};

export const libraryResolveLostDamagedSchema = z.object({
  copy_id: z.string().uuid(),
  action: z.enum(LIBRARY_LOST_DAMAGED_RESOLUTIONS),
  notes: optionalText(500),
});
export type LibraryResolveLostDamagedInput = z.input<typeof libraryResolveLostDamagedSchema>;

export const libraryTransferCopiesSchema = z.object({
  copy_ids: z.array(z.string().uuid()).min(1, 'Select at least one copy'),
  library_id: z.string().uuid().nullable().optional(),
  location_id: z.string().uuid().nullable().optional(),
  notes: optionalText(500),
});
export type LibraryTransferCopiesInput = z.input<typeof libraryTransferCopiesSchema>;

/* -------------------------------------------------------------------------- */
/* Stock Verification (L10, 0215)                                            */
/* -------------------------------------------------------------------------- */

export const LIBRARY_SV_SESSION_STATUSES = ['open', 'pending_approval', 'approved', 'rejected', 'cancelled'] as const;
export const LIBRARY_SV_SESSION_STATUS_LABELS: Record<(typeof LIBRARY_SV_SESSION_STATUSES)[number], string> = {
  open: 'Open — scanning',
  pending_approval: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
  cancelled: 'Cancelled',
};

/**
 * Only the first three ever change a copy (0215's own migration header) —
 * the rest are surfaced for a librarian to look into, not acted on here.
 */
export const LIBRARY_SV_DISCREPANCY_TYPES = [
  'missing',
  'unexpected_location',
  'recovered',
  'wrong_library',
  'unexpected_issued',
  'unexpected_lost_damaged',
  'unrecognized_code',
] as const;
export const LIBRARY_SV_DISCREPANCY_TYPE_LABELS: Record<(typeof LIBRARY_SV_DISCREPANCY_TYPES)[number], string> = {
  missing: 'Missing',
  unexpected_location: 'Found in wrong location',
  recovered: 'Found — was missing',
  wrong_library: 'Wrong library',
  unexpected_issued: 'Found, but shows issued',
  unexpected_lost_damaged: 'Found, but shows lost/damaged',
  unrecognized_code: 'Unrecognized code',
};

export const libraryStockVerificationStartSchema = z.object({
  library_id: z.string().uuid('Pick a library'),
  location_id: z.string().uuid().nullable().optional(),
  notes: optionalText(500),
});
export type LibraryStockVerificationStartInput = z.input<typeof libraryStockVerificationStartSchema>;

export const libraryStockVerificationScanSchema = z.object({
  session_id: z.string().uuid(),
  code: z.string().trim().min(1, 'Scan or type a code'),
});
export type LibraryStockVerificationScanInput = z.input<typeof libraryStockVerificationScanSchema>;

export const libraryStockVerificationDecisionSchema = z
  .object({
    session_id: z.string().uuid(),
    decision: z.enum(['approved', 'rejected']),
    remark: optionalText(500),
  })
  .refine((v) => v.decision !== 'rejected' || !!v.remark?.trim(), {
    message: 'Give a reason of at least 3 characters',
    path: ['remark'],
  });
export type LibraryStockVerificationDecisionInput = z.input<typeof libraryStockVerificationDecisionSchema>;

export const libraryStockVerificationCancelSchema = z.object({
  session_id: z.string().uuid(),
  reason: z.string().trim().min(3, 'Give a reason of at least 3 characters'),
});
export type LibraryStockVerificationCancelInput = z.input<typeof libraryStockVerificationCancelSchema>;

/* -------------------------------------------------------------------------- */
/* Acquisition — Purchase Request, Purchase Order, Receiving                 */
/* -------------------------------------------------------------------------- */

export const libraryPurchaseRequestSchema = z.object({
  library_id: z.string().uuid('Pick a library'),
  notes: z.string().trim().max(2000).optional(),
  items: z
    .array(
      z.object({
        book_id: z.string().uuid('Pick a book'),
        quantity: z.coerce.number().int().positive('Enter a quantity greater than zero'),
        notes: z.string().trim().max(500).optional(),
      }),
    )
    .min(1, 'Add at least one book'),
});
export type LibraryPurchaseRequestInput = z.input<typeof libraryPurchaseRequestSchema>;

export const libraryPurchaseRequestDecisionSchema = z.object({
  id: z.string().uuid(),
  decision: z.enum(['approved', 'rejected']),
  remark: z.string().trim().min(3, 'Give a reason of at least 3 characters'),
});
export type LibraryPurchaseRequestDecisionInput = z.input<typeof libraryPurchaseRequestDecisionSchema>;

export const libraryPurchaseOrderSchema = z.object({
  library_id: z.string().uuid('Pick a library'),
  supplier_id: z.string().uuid('Pick a supplier'),
  request_id: z.string().uuid().nullable().optional(),
  expected_delivery_date: z.string().trim().optional(),
  notes: z.string().trim().max(2000).optional(),
  items: z
    .array(
      z.object({
        book_id: z.string().uuid('Pick a book'),
        quantity: z.coerce.number().int().positive('Enter a quantity greater than zero'),
        unit_price: z.coerce.number().nonnegative('Enter a unit price of zero or more'),
      }),
    )
    .min(1, 'Add at least one book'),
});
export type LibraryPurchaseOrderInput = z.input<typeof libraryPurchaseOrderSchema>;

export const libraryReceiveGrnSchema = z.object({
  po_id: z.string().uuid(),
  supplier_challan_number: z.string().trim().max(100).optional(),
  notes: z.string().trim().max(2000).optional(),
  items: z
    .array(
      z.object({
        purchase_order_item_id: z.string().uuid(),
        received_quantity: z.coerce.number().int().positive('Enter a quantity greater than zero'),
        accepted_quantity: z.coerce.number().int().nonnegative(),
        rejected_quantity: z.coerce.number().int().nonnegative().default(0),
        unit_price: z.coerce.number().nonnegative(),
      }),
    )
    .min(1, 'Record at least one line received'),
});
export type LibraryReceiveGrnInput = z.input<typeof libraryReceiveGrnSchema>;

/* -------------------------------------------------------------------------- */
/* Digital Library (L12b) — an uploaded file or an external link, optionally  */
/* pinned to a class list.                                                    */
/* -------------------------------------------------------------------------- */

export const LIBRARY_DIGITAL_RESOURCE_TYPES = [
  'ebook',
  'pdf',
  'study_material',
  'reference',
  'video',
  'external_link',
] as const;

export const LIBRARY_DIGITAL_RESOURCE_TYPE_LABELS: Record<
  (typeof LIBRARY_DIGITAL_RESOURCE_TYPES)[number],
  string
> = {
  ebook: 'E-book',
  pdf: 'PDF',
  study_material: 'Study material',
  reference: 'Reference',
  video: 'Video',
  external_link: 'External link',
};

export const LIBRARY_DIGITAL_AUDIENCES = ['all', 'students', 'staff'] as const;
export const LIBRARY_DIGITAL_AUDIENCE_LABELS: Record<
  (typeof LIBRARY_DIGITAL_AUDIENCES)[number],
  string
> = {
  all: 'Everyone',
  students: 'Students & parents',
  staff: 'Staff only',
};

/** '' → null, so the DB check ("file or link") isn't fooled by an empty string. */
const nullableTrimmed = (max: number) =>
  z
    .union([z.string().trim().max(max), z.null()])
    .optional()
    .transform((v) => (v && v.length > 0 ? v : null));

export const libraryDigitalResourceSchema = z
  .object({
    title: z.string().trim().min(1, 'Title is required').max(200),
    description: nullableTrimmed(2000),
    resource_type: z.enum(LIBRARY_DIGITAL_RESOURCE_TYPES),
    book_id: z.string().uuid().nullable().optional(),
    file_path: nullableTrimmed(400),
    file_name: nullableTrimmed(300),
    file_size: z.coerce.number().int().nonnegative().nullable().optional(),
    mime_type: nullableTrimmed(150),
    external_url: z
      .union([z.string().trim().url('Enter a valid URL').max(1000), z.literal(''), z.null()])
      .optional()
      .transform((v) => (v && v.length > 0 ? v : null)),
    access_scope: z.enum(['all', 'class']).default('all'),
    class_ids: z.array(z.string().uuid()).default([]),
    audience: z.enum(LIBRARY_DIGITAL_AUDIENCES).default('all'),
    published: z.boolean().default(true),
  })
  .refine((d) => Boolean(d.file_path) || Boolean(d.external_url), {
    message: 'Attach a file or provide a link',
    path: ['external_url'],
  })
  .refine((d) => d.access_scope === 'all' || d.class_ids.length > 0, {
    message: 'Pick at least one class, or share with everyone',
    path: ['class_ids'],
  });

export type LibraryDigitalResourceInput = z.input<typeof libraryDigitalResourceSchema>;

/* -------------------------------------------------------------------------- */
/* Barcode Settings (§4.12) and Notification Settings (§22)                   */
/* -------------------------------------------------------------------------- */

export const LIBRARY_BARCODE_FORMATS = ['CODE128', 'CODE39', 'EAN13'] as const;
export const LIBRARY_LABEL_SIZES = ['small', 'medium', 'large'] as const;
export const LIBRARY_LABEL_SIZE_LABELS: Record<(typeof LIBRARY_LABEL_SIZES)[number], string> = {
  small: 'Small (38 × 25 mm)',
  medium: 'Medium (50 × 30 mm)',
  large: 'Large (75 × 50 mm)',
};

export const libraryBarcodeSettingsSchema = z.object({
  barcode_format: z.enum(LIBRARY_BARCODE_FORMATS).default('CODE128'),
  qr_enabled: z.boolean().default(true),
  label_size: z.enum(LIBRARY_LABEL_SIZES).default('medium'),
  show_school_name: z.boolean().default(true),
  show_book_title: z.boolean().default(true),
  show_accession_number: z.boolean().default(true),
  show_rack_shelf: z.boolean().default(true),
});
export type LibraryBarcodeSettingsInput = z.input<typeof libraryBarcodeSettingsSchema>;

export const libraryNotificationSettingsSchema = z.object({
  due_reminder_enabled: z.boolean().default(true),
  due_reminder_lead_days: z.coerce.number().int().min(0).max(7).default(1),
  overdue_enabled: z.boolean().default(true),
  reservation_ready_enabled: z.boolean().default(true),
  fine_due_enabled: z.boolean().default(true),
  stock_verification_enabled: z.boolean().default(true),
  channel_sms: z.boolean().default(true),
  channel_whatsapp: z.boolean().default(true),
  channel_email: z.boolean().default(true),
});
export type LibraryNotificationSettingsInput = z.input<typeof libraryNotificationSettingsSchema>;
