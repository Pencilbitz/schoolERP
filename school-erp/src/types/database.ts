/**
 * Database contract.
 *
 * Hand-authored to mirror `supabase/migrations/*.sql` exactly. Keeping it in the
 * repo (rather than generating into node_modules) means the compiler fails the
 * build whenever a query drifts from the schema.
 *
 * Convention: `Row` is what a select returns, `Insert` is what the app may write
 * (DB-defaulted columns optional), `Update` is a partial of `Insert`.
 */

export type Json = string | number | boolean | null | { [key: string]: Json | undefined } | Json[];

/** Values captured by school-defined custom fields, keyed by `field_key`. */
export type CustomFieldValues = Record<string, string | number | boolean | null>;

/** The long-tail record bag (parents, medical, siblings, previous school…). */
export type DetailsBag = Record<string, Json | undefined>;

export type UserRole = 'super_admin' | 'admin' | 'staff' | 'teacher' | 'parent' | 'student';
export type RecordStatus = 'active' | 'inactive';
/** In pipeline order. Mirrors `public.admission_stages()` — see migration 0077. */
export type AdmissionStage =
  | 'enquiry'
  | 'application'
  /** `registration` sat here until 0234 folded it into `application`. */
  | 'evaluation'
  | 'confirmation';
export type AdmissionOutcome = 'shortlist' | 'waitlist' | 'confirmed' | 'rejected';
export type DocumentStatus = 'pending' | 'soft_copy' | 'collected';
/**
 * Which document master a checklist line came from. See 0253.
 *
 * `admission` is collected from an APPLICANT before a seat is confirmed;
 * `student` is what an enrolled child's file must hold and keeps growing after
 * admission. They are separate tables under separate grants, and a child's file
 * shows both — labelled, so nobody has to guess which counter asks for what.
 */
export type DocumentChecklistKind = 'admission' | 'student';
export type AttendanceStatus = 'present' | 'absent' | 'late' | 'leave' | 'holiday';
/**
 * How money arrived. Widened by 0065; `challan` is what ties a receipt to the
 * bank slip that demanded it. The runtime list lives in
 * `@/features/fees/collection-rules` — this is the type the row shape needs,
 * and the two are checked against each other by G5.
 *
 * `wallet` (0281) is the odd one and says the opposite of the rest: no money
 * arrived at all. The fee was settled out of a balance the school was already
 * holding and banked on the day it was deposited, so a wallet receipt must be
 * left out of every figure answering "what came in". It is not a mode a school
 * switches on — see `RECEIPT_MODES` against `PAYMENT_MODES`.
 */
export type PaymentMode =
  | 'cash'
  | 'cheque'
  | 'dd'
  | 'challan'
  | 'online'
  | 'card'
  | 'qr'
  | 'other'
  | 'wallet';
/**
 * The eight ways money ARRIVES — `PaymentMode` less `wallet`.
 *
 * Named here because a split-tender leg (0317) may be any of them and may not
 * be `wallet`: a wallet payment debits the family's balance by the whole
 * receipt, so it cannot be part of one.
 */
export type ArrivalMode = Exclude<PaymentMode, 'wallet'>;
export type FieldType = 'text' | 'multiline' | 'number' | 'date' | 'dropdown' | 'boolean';
/** Whose information a custom field holds. See `CustomFieldDefinitionRow`. */
export type Stakeholder = 'student' | 'guardian' | 'staff';
/** Which form asks for it. See `CustomFieldPlacementRow`. */
export type FormKey = 'enquiry' | 'application' | 'student' | 'staff' | 'portal';
/**
 * Where a built-in field's value lives: a real column on the record's table, or
 * a key inside its `details` bag. Carried in `form_field_settings` because the
 * two namespaces can collide — `father_name` is a column on students and a
 * detail key on staff.
 */
export type FieldSource = 'column' | 'detail';
/**
 * What a designed document is.
 *
 * The three `fee_*` kinds are owned by the fees module rather than admissions —
 * see PAGE_FOR_KIND in features/templates/actions.ts and `is_fee_document` in
 * migration 0061, which must agree with this list.
 */
export type TemplateKind =
  | 'admission'
  | 'letter'
  | 'receipt'
  | 'fee_paid_certificate'
  | 'fee_due_certificate'
  | 'fee_challan'
  /**
   * The two papers handed over when money goes back the other way (0276).
   *
   * A cancellation note voids a receipt the school has already written; a
   * refund voucher is the paper for a refund that has carried a number since
   * 0067 and had nothing to print it on. Both answer to the fees grant —
   * `is_fee_document` in 0276 lists them, and PAGE_FOR_KIND must agree.
   */
  | 'fee_cancellation_note'
  | 'fee_refund_voucher'
  /**
   * The paper a family is handed when they leave money with the school (0283).
   *
   * Its own kind and not the fee receipt, because the fee receipt's entire
   * layout says "this settles the following instalments" — for a payment that
   * deliberately settles none of them. A parent handed that receipt has been
   * told something untrue by a document with the school's name on it, and in
   * nine months, when they come to spend the balance, the only paper they hold
   * says they already paid their fees.
   */
  | 'fee_wallet_receipt'
  /** Staff designs, kept apart from the children's so neither picker offers
   *  the other's list. See 0088. */
  | 'staff_letter'
  | 'staff_id_card'
  /** A student document, not a fee one — the fee grant deliberately does not reach it. */
  | 'transfer_certificate'
  /** Designed as ONE card; the print path lays a sheet of them onto A4. */
  | 'id_card'
  /** One line per subject, rendered from marks that already exist. */
  | 'report_card'
  /** The receipt for an application fee, kept apart from the fee `receipt`
   *  so the admission picker does not offer the fees office's designs (0235). */
  | 'admission_receipt';
export type TemplateStage = 'enquiry' | 'application' | 'both';
/**
 * The page a document prints on. 0353 added the three landscape sizes.
 *
 * Orientation is part of the size rather than a second column because every
 * reader already switches on this one value — including the one place that
 * interpolates it straight into `@page { size: … }`, which these names are
 * deliberately valid CSS for.
 */
/**
 * The paper a document prints on.
 *
 * The names are the paper a stationer sells. A school may also type a
 * measurement — `215mm x 330mm` — for what its own press cuts (0372), which is
 * why the union ends open. `(string & {})` is the trick that keeps the seven
 * names in autocomplete while still accepting anything: a bare `| string`
 * would collapse the union and offer nothing.
 *
 * `pageSheet()` in `features/templates/merge` is the one reader that turns
 * either form into a width and a height.
 */
export type NamedPageSize =
  | 'A4'
  | 'A5'
  | 'A6'
  | 'Letter'
  | 'A4 Landscape'
  | 'A5 Landscape'
  | 'Letter Landscape';

export type PageSize = NamedPageSize | (string & {});
export type CommunicationChannel = 'push' | 'sms' | 'email' | 'notice' | 'whatsapp';
export type CommunicationAudience = 'all' | 'students' | 'staff' | 'parents' | 'class';
/**
 * `cancelled` joined these in 0530 — somebody stopped it before it went.
 *
 * A campaign that reached anybody is `sent`, even if the rest was stopped: a
 * partially delivered campaign filed as cancelled would vanish from every
 * report that counts what this school actually sent.
 */
export type CommunicationStatus = 'draft' | 'sent' | 'failed' | 'cancelled';
/** How a campaign spends its channels (0143). */
export type CommunicationMode = 'smart' | 'normal';
export type CommunicationPriority = 'low' | 'normal' | 'high';
/**
 * One chosen audience group.
 *
 * Every list empty means the whole group. `ids` wins outright when set — naming
 * people individually is the most specific thing a sender can do. The others
 * are ANDed. Rows written before the facets existed carry only `kind` and
 * `filters`, which is why the rest are optional here.
 */
export type CommunicationSegment = {
  kind: 'parents' | 'staff' | 'students' | 'applicants' | 'others';
  filters: string[];
  roles?: string[];
  genders?: ('M' | 'F')[];
  ids?: string[];
};
export type IntegrationKind = 'smtp' | 'sms' | 'payment' | 'whatsapp' | 'storage';
export type SubscriptionStatus = 'trial' | 'active' | 'past_due' | 'suspended' | 'cancelled';
export type BillingCycle = 'monthly' | 'half_yearly' | 'yearly';
/**
 * `submit`, `lock`, `unlock`, `publish` and `unpublish` were added with 0105 so
 * the examination workflow lands in the same trail as everything else — §7's
 * Audit Log Report wants "every mark edit, approval, unlock and publish action"
 * in one list, which a second table could not give it.
 */
export type AuditAction =
  | 'create' | 'update' | 'delete' | 'restore' | 'approve' | 'reject'
  | 'submit' | 'lock' | 'unlock' | 'publish' | 'unpublish';
export type ActivityAction =
  | 'login' | 'logout' | 'view' | 'export' | 'print' | 'download' | 'search'
  /**
   * A question put to the assistant — 0619, which widened the CHECK on
   * `activity_logs.action` to admit it.
   *
   * Not folded into 'search': the two are different acts with different
   * answers, and a console that cannot tell "somebody searched for a surname"
   * from "somebody asked the assistant about a surname" cannot answer either
   * question about an account that read too much.
   */
  | 'assistant_ask';
export type LoginStatus = 'success' | 'failed' | 'locked' | 'logout';
export type NotificationKind = 'info' | 'success' | 'warning' | 'error';
export type SearchKind = 'student' | 'staff' | 'enquiry' | 'receipt';
export type UsageKind = 'sms' | 'email' | 'push';
/**
 * `core`, `elective` and `language` are scholastic. `co_scholastic` and
 * `non_scholastic` (0199) both print without moving the percentage — they
 * differ only in the heading a report card files them under.
 */
export type SubjectType =
  | 'core'
  | 'elective'
  | 'language'
  | 'co_scholastic'
  | 'non_scholastic';
/**
 * What kind of thing a calendar entry is — a LABEL and a colour, never a
 * behaviour. Whether the school actually shuts is `HolidayRow.closes_school`;
 * see migration 0322 for why the two had to be separated.
 */
export type HolidayType =
  /** The original five, kept because rows already say them. */
  | 'holiday'
  | 'vacation'
  | 'exam'
  | 'event'
  | 'optional'
  /** Added by 0322, when `holidays` became the whole school calendar. */
  | 'academic'
  | 'sports'
  | 'cultural'
  | 'meeting'
  | 'activity'
  | 'other';

/** How a series repeats. `none` is a one-off, which is most entries. */
export type HolidayRecurrence = 'none' | 'weekly' | 'monthly' | 'yearly';
/** 0 = Sunday … 6 = Saturday, matching JavaScript's `Date.getDay()`. */
export type Weekday = 0 | 1 | 2 | 3 | 4 | 5 | 6;
export type RollNumberOrder = 'name' | 'admission' | 'dob';
export type InventoryCategoryType = 'consumable' | 'non_consumable' | 'fixed_asset' | 'perishable';
export type InventoryStoreType = 'central' | 'departmental' | 'kitchen' | 'asset_store';
export type InventoryItemType = 'general' | 'asset' | 'service';

/* -------------------------------------------------------------------------- */
/* Row shapes                                                                  */
/* -------------------------------------------------------------------------- */

export type SchoolRow = {
  id: string;
  name: string;
  code: string;
  address: string | null;
  phone: string | null;
  email: string | null;
  board: string | null;
  /** 0226 — a school may follow more than one board; `board` is the primary. */
  boards: string[];
  /**
   * 0625 — a PATH in the public `logos` bucket, not an address. Read it through
   * `publicStorageUrl('logos', …)`; `session.school` already has.
   */
  logo_url: string | null;
  academic_year: string | null;
  subdomain: string | null;
  website: string | null;
  /** 0625 — a path in `logos`, like `logo_url`. */
  photo_url: string | null;
  alternate_phone: string | null;
  /**
   * The header this school's SMS goes out as (0305). Set on Settings → School
   * profile, because the gateway account is shared and only the sender is
   * per-school. Must be registered on the DLT portal or the carrier drops the
   * message silently — see `smsSenderId` in `lib/messaging/send.ts`.
   */
  sms_sender_id: string | null;
  /**
   * This school's OWN DLT header for login, OTP and password-reset SMS (0492).
   *
   * Null — the default, and what every school starts with — means those
   * messages go out on the PLATFORM's header and templates, so a school with no
   * DLT registration of its own can still send somebody a way back into their
   * account. A value overrides that for this school alone.
   *
   * Deliberately separate from `sms_sender_id`: a fee reminder is from the
   * school and should carry its name, while a reset code is from the software
   * and is improved by nothing except arriving. See `authSmsRegistration`.
   */
  auth_sms_sender_id: string | null;
  /**
   * The template ids registered against `auth_sms_sender_id`, keyed as
   * `config.dlt_templates` is. Read only when that header is set, and only by
   * Kaleyra — Spring Edge carries no template id and matches on the body.
   */
  auth_sms_dlt_templates: Json;
  /**
   * When somebody last followed the link mailed to `email` (0307).
   *
   * Proves the mailbox is readable. Proves NOTHING about whether the provider
   * will relay as it — read it with `email_verified_for`, never alone: a badge
   * shown without that comparison survives an address change and vouches for an
   * address nobody checked.
   */
  email_verified_at: string | null;
  /** The address `email_verified_at` refers to. Compare against `email`. */
  email_verified_for: string | null;
  /** sha256 of the outstanding one-time token. Never the token. */
  email_verify_hash: string | null;
  email_verify_expires: string | null;
  city: string | null;
  state: string | null;
  pincode: string | null;
  country: string | null;
  affiliation_no: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type ProfileRow = {
  id: string;
  school_id: string | null;
  role_id: string | null;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  avatar_url: string | null;
  /**
   * Also `internal_staff` or `google_unlinked` (0707), ACCOUNT roles only: a
   * SchoolDemo employee, and a Google sign-up not on the list. Neither is ever
   * a session's role inside a school, so `UserRole` does not carry them;
   * compare against the constants in `@/lib/auth/internal-staff`.
   */
  role: UserRole;
  is_active: boolean;
  /** Heartbeat from the chat presence channel (0111). Null until first sign-in after 0111. */
  last_seen_at: string | null;
  nav_prefs: Json | null;
  created_at: string;
  updated_at: string;
}

/**
 * Which permission vocabulary a role speaks (0133).
 *
 * `staff` roles are ticked against `PageKey` — the dashboard's modules.
 * `parent` roles are ticked against `ParentPageKey` — the family portal's. The
 * two lists never appear on one screen, because a staff role holding
 * `parent_fees` would grant nothing and read as a bug.
 */
export type RoleScope = 'staff' | 'parent';

export type RoleRow = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  scope: RoleScope;
  created_at: string;
}

/**
 * One person's belonging to one school (0195).
 *
 * `coarse_role` is copied onto `profiles.role` when the membership is
 * activated, which is what routes the session — admin/staff to the dashboard,
 * parent to the portal (0197).
 */
export type SchoolMemberRow = {
  id: string;
  user_id: string;
  school_id: string;
  coarse_role: 'admin' | 'staff' | 'parent';
  is_active: boolean;
  created_at: string;
  created_by: string | null;
}

/** A role held within a membership. Several rows per membership is the point. */
export type SchoolMemberRoleRow = {
  member_id: string;
  role_id: string;
}

/**
 * One password-reset attempt (0491).
 *
 * Service role only — the table has RLS enabled and no policies, so nothing
 * holding a user's token can read a row. `user_id` null is a VOID challenge:
 * the row minted for an identifier that matched nobody, so that the screens are
 * identical whether or not an account exists. Neither hash is reversible, and
 * neither is ever handed to a browser.
 */
export type PasswordResetChallengeRow = {
  id: string;
  user_id: string | null;
  school_id: string | null;
  /**
   * What a proved code buys (0493). Despite the table's name it serves both.
   *
   * `password_reset` buys a single-use ticket to set a new password;
   * `sign_in` mints a session. A challenge opened for one is never accepted by
   * the other, so a code read out to somebody claiming to be from the school
   * — "your password reset code" — cannot be walked into a login.
   */
  purpose: 'password_reset' | 'sign_in';
  channel: 'email' | 'sms';
  destination: string;
  code_hash: string;
  ticket_hash: string | null;
  attempts: number;
  expires_at: string;
  verified_at: string | null;
  consumed_at: string | null;
  created_at: string;
}

export type RolePermissionRow = {
  id: string;
  school_id: string;
  role_id: string;
  page_key: string;
  can_view: boolean;
  can_edit: boolean;
  can_approve: boolean;
  can_export: boolean;
  can_print: boolean;
  created_at: string;
}

/**
 * One screen withheld from a role that holds the module (0380).
 *
 * No `id`: the pair is the identity, and a role cannot deny the same screen
 * twice. A row's absence is what grants — see the migration for why this is a
 * deny-list.
 */
export type RoleScreenDenialRow = {
  school_id: string;
  role_id: string;
  page_key: string;
  href: string;
  created_at: string;
}

export type PermissionGroupRow = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  is_system: boolean;
  created_at: string;
  updated_at: string;
}

export type PermissionGroupItemRow = {
  id: string;
  school_id: string;
  group_id: string;
  page_key: string;
  can_view: boolean;
  can_edit: boolean;
  can_approve: boolean;
  can_export: boolean;
  can_print: boolean;
}

export type AcademicSessionRow = {
  id: string;
  school_id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
  is_active: boolean;
  admission_enabled: boolean;
  created_at: string;
  updated_at: string;
}

export type ClassRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  name: string;
  class_type: string | null;
  total_capacity: number | null;
  admission_open: boolean;
  sort_order: number;
  /** Senior classes may sit under a stream; primary classes usually do not. */
  stream_id: string | null;
  /** NULL means "whatever the school's board is" (0226). */
  board: string | null;
  created_at: string;
}

export type SectionRow = {
  id: string;
  school_id: string;
  class_id: string;
  name: string;
  capacity: number | null;
  /** Who this section's student leave requests go to. */
  class_teacher_id: string | null;
  /**
   * The second class teacher (0148). Not decoration: `iam.scoped_sections()`
   * gives them the same sight of the section as the first, which is the only
   * thing that makes standing in possible.
   */
  assistant_class_teacher_id: string | null;
  sort_order: number;
  created_at: string;
}

/**
 * Every teacher of one class-subject allocation (0148).
 *
 * Two teachers share a class's Mathematics; a lab subject has a theory teacher
 * and a practical teacher. The primary one is mirrored onto
 * `class_subjects.staff_id` by trigger, because that column is what
 * `iam.scoped_sections()` and `iam.scoped_classes()` read — adding somebody here
 * grants them sight of that class's register and mark sheet.
 */
export type ClassSubjectTeacherRow = {
  id: string;
  school_id: string;
  class_subject_id: string;
  staff_id: string;
  /** At most one per allocation, enforced by a partial unique index. */
  is_primary: boolean;
  /** 'Practical', 'Second half', 'Support' — free text because all are real. */
  note: string | null;
  created_by: string | null;
  created_at: string;
}

export type BranchRow = {
  id: string;
  school_id: string;
  name: string;
  address: string | null;
  phone: string | null;
  is_main: boolean;
  created_at: string;
}

export type DepartmentRow = {
  id: string;
  school_id: string;
  name: string;
  /**
   * Level 2 of the leave approval chain (0160). Null means unassigned, which
   * 0162 treats as a level to SKIP rather than a request to stall.
   */
  head_staff_id: string | null;
  created_at: string;
}

export type DesignationRow = {
  id: string;
  school_id: string;
  department_id: string;
  name: string;
  created_at: string;
}

/**
 * A custom field is defined once. `stakeholders` says whose information it
 * holds; `custom_field_placements` says which forms ask for it. Migration 0034
 * split those apart — before it, one `entity_type` column answered both
 * questions and a field asked at enquiry could not also appear on the student
 * record.
 *
 * A SET since 0244, and the singular column was dropped in the same migration:
 * "blood group" is a question about the child and about the parent, and one
 * field has to be able to say so.
 */
export type CustomFieldDefinitionRow = {
  id: string;
  school_id: string;
  stakeholders: Stakeholder[];
  field_key: string;
  label: string;
  field_type: FieldType;
  options: string[];
  help_text: string | null;
  is_active: boolean;
  created_at: string;
}

/** Where a field is asked, and whether it is required *on that form*. */
export type CustomFieldPlacementRow = {
  id: string;
  school_id: string;
  field_id: string;
  form_key: FormKey;
  is_required: boolean;
  /**
   * Not the same as having no placement. Removing the placement forgets the
   * order, the requirement and the group; hiding keeps all three, so a field
   * taken off a form for one admission season comes back configured.
   */
  is_visible: boolean;
  group_id: string | null;
  sort_order: number;
  created_at: string;
}

/**
 * A section of a form. Per form, not global: the same field belongs under
 * "About the student" on a public application and under "Personal" on the staff
 * record, and one heading cannot be both.
 */
export type FieldGroupRow = {
  id: string;
  school_id: string;
  form_key: FormKey;
  title: string;
  description: string | null;
  /** Set where the group was seeded from a section the application ships. */
  system_key: string | null;
  sort_order: number;
  created_at: string;
}

/**
 * A school's overrides for one built-in field on one form.
 *
 * Sparse: a missing row means the field renders exactly as shipped, so a fresh
 * school carries none of these at all.
 */
export type FormFieldSettingsRow = {
  id: string;
  school_id: string;
  form_key: FormKey;
  source: FieldSource;
  field_key: string;
  is_visible: boolean;
  is_required: boolean;
  /** Display only — the column and the bag key never change. */
  label_override: string | null;
  sort_order: number;
  group_id: string | null;
  updated_at: string;
}

/* -------------------------------------------------------------------------- */
/* form_layout() — one call returns a form's whole configuration               */
/* -------------------------------------------------------------------------- */

export type LayoutGroup = {
  id: string;
  form_key: FormKey;
  title: string;
  description: string | null;
  system_key: string | null;
  sort_order: number;
  /**
   * Which step of the parent's journey this section is asked at (0248).
   *
   * Meaningful on the `portal` form only — every other form ignores it, and the
   * column defaults to `enquiry` so a school that never opens the control keeps
   * the single-screen form it already had.
   */
  portal_stage: PortalStage;
};

/**
 * The two halves of the public form.
 *
 * `enquiry` is what a stranger fills in from the link on the poster.
 * `application` is what the same family fills in afterwards, from the same
 * link, once the school has let them go on — which, when the school reviews
 * enquiries first, means once it has moved the record to Application.
 */
export type PortalStage = 'enquiry' | 'application';

/** An override, not a field. The field list itself comes from the registry. */
export type LayoutBuiltin = {
  form_key: FormKey;
  source: FieldSource;
  field_key: string;
  is_visible: boolean;
  is_required: boolean;
  label_override: string | null;
  sort_order: number;
  group_id: string | null;
};

export type LayoutCustom = {
  id: string;
  field_key: string;
  label: string;
  field_type: FieldType;
  options: string[];
  help_text: string | null;
  /** A set since 0244 — see `CustomFieldDefinitionRow`. */
  stakeholders: Stakeholder[];
  is_required: boolean;
  is_visible: boolean;
  sort_order: number;
  group_id: string | null;
};

export type FormLayout = {
  groups: LayoutGroup[];
  builtins: LayoutBuiltin[];
  custom: LayoutCustom[];
};

export type StudentRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  admission_no: string | null;
  first_name: string;
  last_name: string | null;
  gender: string | null;
  dob: string | null;
  email: string | null;
  phone: string | null;
  guardian_name: string | null;
  guardian_phone: string | null;
  father_name: string | null;
  mother_name: string | null;
  /**
   * The class and section as ids, alongside the denormalised names below.
   * Both exist in the database — `admission_seat_matrix` has counted students
   * through `class_id` since 0033 — but neither was ever declared here, so
   * every query that wanted to filter a class had to go through the name.
   * G5 checks the PERMISSION contract, not column parity, which is why this
   * drift survived.
   */
  class_id: string | null;
  section_id: string | null;
  class_name: string | null;
  section: string | null;
  /**
   * Which fee category this student is allocated to. Null means not yet
   * allocated, which is not the same as General.
   */
  fee_category_id: string | null;
  /** Unique within a class-section of a session; assigned by generate_roll_numbers(). */
  roll_no: number | null;
  house_id: string | null;
  religion: string | null;
  blood_group: string | null;
  date_of_admission: string | null;
  status: RecordStatus;
  /**
   * Why the student is inactive, and from when (0252).
   *
   * All five are cleared by a trigger the moment the status goes back to
   * active, so they describe the CURRENT absence and never a past one. The
   * history of who flipped the switch, in either direction, is in `audit_logs`.
   */
  inactive_type: string | null;
  inactive_reason: string | null;
  inactive_from: string | null;
  deactivated_at: string | null;
  deactivated_by: string | null;
  promoted: boolean;
  /**
   * The previous-year row this one was promoted from (0103). Null means the
   * child was admitted into this session rather than promoted into it — which
   * is what tells a year's intake apart from a year's promotion, and what makes
   * `revert_promotions` able to find the way back.
   */
  promoted_from_id: string | null;
  promotion_run_id: string | null;
  /**
   * How this row arrived. Null for an admission. Never rewritten on clearance:
   * a child promoted on a condition stays 'provisional' in the record, and
   * `provisional_cleared_at` says when the condition was met.
   */
  promotion_kind: PromotionKind | null;
  provisional_reason: string | null;
  provisional_cleared_at: string | null;
  provisional_cleared_by: string | null;
  provisional_cleared_note: string | null;
  username: string | null;
  login_enabled: boolean;
  /** The login this student belongs to — a parent or student portal account. */
  profile_id: string | null;
  photo_url: string | null;
  /**
   * The parents' photographs (0258). Filed against the child rather than
   * against `guardians` because they are loaded by admission number — the
   * photographer's file is `ADM1041_f.jpg`, which names a child's father —
   * and because the gate, the ID card back and the transport register all
   * want them from the one row they already read.
   */
  father_photo_url: string | null;
  mother_photo_url: string | null;
  details: DetailsBag;
  custom_fields: CustomFieldValues;
  created_at: string;
  updated_at: string;
}

/** How an adult is related to a child. See `GuardianRow` (0133). */
export type GuardianRelation = 'father' | 'mother' | 'guardian';

/**
 * A parent who may hold a portal login (0133).
 *
 * Keyed on `phone` per school, and that is the design rather than a convenience:
 * the school dials one number per family, so a parent with three children is
 * ONE row and one password instead of the three that `students.profile_id`
 * alone could express.
 */
export type GuardianRow = {
  id: string;
  school_id: string;
  full_name: string;
  phone: string;
  email: string | null;
  relation: GuardianRelation;
  /** Null until an administrator activates a login, like `staff.username`. */
  username: string | null;
  profile_id: string | null;
  login_enabled: boolean;
  /** When credentials last went out — the question the office is asked first. */
  credentials_sent_at: string | null;
  is_active: boolean;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Which children one guardian may see. Many-to-many, both ways (0133). */
export type GuardianStudentRow = {
  id: string;
  school_id: string;
  guardian_id: string;
  student_id: string;
  relation: GuardianRelation;
  /** Whose number a single-recipient message about this child goes to. */
  is_primary: boolean;
  created_by: string | null;
  created_at: string;
}

export type StudentLeaveType =
  | 'Sick Leave'
  | 'Personal Leave'
  | 'Family Function'
  | 'Vacation'
  | 'Other';
export type StudentLeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** A student's leave application, decided by their section's class teacher. */
export type StudentLeaveRequestRow = {
  id: string;
  school_id: string;
  student_id: string;
  /** Snapshot of the student's class teacher at the moment of applying. */
  class_teacher_id: string | null;
  leave_type: StudentLeaveType;
  start_date: string;
  end_date: string;
  days: number;
  reason: string | null;
  status: StudentLeaveStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  /** Set when approved leave is cancelled through `cancel_student_leave`. 0645. */
  cancelled_at: string | null;
  /** The profile (sign-in) that cancelled it. 0645. */
  cancelled_by: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * A sibling at THIS school — a link between two `students` rows.
 *
 * Stored in both directions and kept in step by a trigger (0068), so "who are
 * this student's siblings" is one indexed lookup rather than an `or` across two
 * columns that no index serves well.
 */
export type StudentSiblingRow = {
  id: string;
  school_id: string;
  student_id: string;
  sibling_id: string;
  created_by: string | null;
  created_at: string;
};

/**
 * A sibling who is NOT at this school.
 *
 * Not a record the school can act on — four fields kept because the admission
 * form asked. Deliberately a separate table from the in-school link rather than
 * one table with a nullable student_id and every query wondering which it had.
 */
export type StudentExternalSiblingRow = {
  id: string;
  school_id: string;
  student_id: string;
  name: string;
  gender: string | null;
  dob: string | null;
  institution: string | null;
  course: string | null;
  created_at: string;
};

export type ExitStatus = 'requested' | 'approved' | 'rejected' | 'issued';

/**
 * A child leaving, and the certificate that says so.
 *
 * `students.status` moving to inactive is the CONSEQUENCE of this row, not the
 * record of it — flipping the column directly would lose who decided, when the
 * child actually left, and whether the fees were settled or forgiven. See 0069.
 */
export type StudentExitRow = {
  id: string;
  school_id: string;
  student_id: string;
  academic_session_id: string | null;
  class_id: string | null;
  /** When they stop attending, which is rarely when somebody entered it. */
  leaving_date: string;
  reason: string;
  destination: string | null;
  status: ExitStatus;
  tc_no: string | null;
  issued_on: string | null;
  /** What was still owed when the certificate was handed over. */
  dues_at_issue: number | null;
  /** Required by a check constraint when `dues_at_issue` is above zero. */
  dues_waived_reason: string | null;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  /**
   * What the clerk typed on the certificate itself, keyed by the template
   * token it answers — conduct, promoted_to, remarks. Kept so a reprint says
   * what the original said. See 0084.
   */
  certificate_fields: DetailsBag;
  issued_by: string | null;
  created_at: string;
};

export type ExamStatus = 'draft' | 'open' | 'locked' | 'published';

export type ExamTermStatus = 'active' | 'locked' | 'archived';

/** Formative work counts continuously; summative work is the paper at the end. */
export type ExamAssessmentType = 'formative' | 'summative';

/** What an assessment IS, as against what it weighs. 0372. */
export type ExamScholasticType = 'scholastic' | 'co_scholastic';


/**
 * A named assessment inside a session — Term 1, Half Yearly, Annual.
 *
 * `locked` and `published` are separate: a school checks a whole class before
 * it tells a single parent, and the checking must happen against numbers that
 * can no longer move. See 0071.
 */
export type ExamRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  name: string;
  code: string | null;
  starts_on: string | null;
  ends_on: string | null;
  /** What this exam is worth when several combine into a final result. */
  weightage: number;
  status: ExamStatus;
  published_on: string | null;
  /**
   * The term this assessment sits under. Never null: a session that has never
   * heard of terms gets one `is_default` term and every exam is adopted by it.
   * See 0104.
   */
  term_id: string;
  assessment_type: ExamAssessmentType | null;
  sort_order: number;
  /**
   * Which of 0108's three remark voices this assessment collects (0323).
   * Narrowing it stops NEW remarks of that kind; it never deletes one already
   * written, so a school can change its mind without losing a teacher's words.
   */
  remark_types: ExamRemarkType[];
  /**
   * What a subject ADDED to this assessment starts as — 0341.
   *
   * A default and nothing more. The engine reads `exam_activities.entry_mode`
   * and `exam_subject_maps.grade_scale_id`, exactly as before; these two only
   * decide what a new row is created holding, so a clerk who names the exam on
   * Monday and maps its subjects on Wednesday is not asked the same question
   * eleven times on Wednesday.
   */
  default_entry_mode: ExamEntryMode | null;
  default_grade_scale_id: string | null;
  /**
   * Scholastic or co-scholastic, stated ON the assessment — 0372.
   *
   * Before this the only statement was `subjects.subject_type` one level down,
   * so a co-scholastic assessment was co-scholastic only by accident of what
   * happened to be mapped into it, and read wrong the moment one ordinary
   * subject was.
   */
  scholastic_type: ExamScholasticType;
  /** The child must pass this assessment to pass the term. */
  is_mandatory: boolean;
  /**
   * What the assessment as a whole is out of, when the school states it rather
   * than letting it fall out of the subjects mapped under it. Null means "add
   * up the subjects" — what every assessment did before 0372.
   */
  max_marks: number | null;
  /** The pass mark for the assessment total. Null defers to the class rule. */
  cut_off_percent: number | null;
  /** A child absent from any subject gets a hyphen rather than a computed total. */
  hyphen_for_absentees: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * One student's result in one subject for one exam.
 *
 * `max_marks` is COPIED here at entry rather than read from `class_subjects`:
 * a school changing Maths from 100 to 80 next year must not turn last term's
 * 92 into 92-out-of-80 on a report card already sent home.
 */
export type ExamMarkRow = {
  id: string;
  school_id: string;
  exam_id: string;
  student_id: string;
  /**
   * The timetable allocation, for a subject keyed as one whole paper. Null for
   * a computed roll-up, whose subject comes from the 0104 mapping instead.
   */
  class_subject_id: string | null;
  /** The 0105 mapping this total was computed from. Null for a manual mark. */
  subject_map_id: string | null;
  /**
   * `manual` — somebody typed this subject total.
   * `computed` — the engine built it from activity marks (0105).
   * Everything downstream reads the number and never asks which.
   */
  source: ExamMarkSource;
  class_id: string | null;
  section_id: string | null;
  max_marks: number;
  pass_marks: number | null;
  /** Null when absent — which is not the same as scoring nothing. */
  marks_obtained: number | null;
  is_absent: boolean;
  /**
   * A grade held against the subject itself (0192) — typed for a grade-only
   * subject, or typed to override the calculated one. The roll-up never writes
   * this column, so an override outlives the next recalculation.
   */
  grade: string | null;
  grade_source: ExamGradeSource | null;
  remark: string | null;
  entered_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * A named set of bands — a 9-point scholastic scale, a co-scholastic A–D, a
 * pass/fail-only scale. Assignable per activity, per subject, or as the school
 * default. See 0104.
 */
/**
 * `percent` bands carry a range and are matched by `grade_for()`. `ordinal`
 * bands carry none and are picked from a list — which is precisely what keeps
 * a rating scale from ever being returned by a percentage lookup (0192).
 */
export type GradeScaleKind = 'percent' | 'ordinal';

export type GradeScaleRow = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  scale_kind: GradeScaleKind;
  /**
   * How a percentage is rounded BEFORE it is matched against this scale's bands
   * (0573).
   *
   * Null — what every scale had until 0573 — means "follow the result rule",
   * `exam_passfail_configs.round_mode`. It lives here as well because rounding
   * is what decides which band a mark lands in: a CBSE scale cuts A1 at 91, so
   * whether 90.6% is an A1 is a rounding question and not a banding one, and a
   * school whose scholastic card prints whole numbers while its unit tests
   * print two decimals cannot say so with one rule per school.
   */
  round_mode: ExamRoundMode | null;
  /**
   * Read only where `round_mode` is also set on this scale — a CHECK
   * constraint enforces the pair. Decimals alone would be inherited beside
   * another row's mode, which is a rounding rule nobody chose.
   */
  round_decimals: number | null;
  is_default: boolean;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type GradeBandRow = {
  id: string;
  school_id: string;
  /** A grade is unique within its scale, not within the school. */
  scale_id: string;
  grade: string;
  /** Null on an ordinal scale, where a band covers no range of marks. */
  min_percent: number | null;
  max_percent: number | null;
  grade_point: number | null;
  remark: string | null;
  /**
   * Whether the band is a pass. Descriptive only: the verdict on a card comes
   * from `exam_passfail_configs`, which knows about aggregates and grace.
   */
  is_pass: boolean;
  description: string | null;
  /** `#rrggbb`, or null. */
  color: string | null;
  sort_order: number;
  created_at: string;
};

export type ExamSubjectGroup = 'scholastic' | 'co_scholastic';



/** How the activities under a subject become the subject total. */
export type ExamCalcMethod = 'sum' | 'weighted_average' | 'best_of' | 'custom';

/**
 * How a subject or a component is keyed (0192).
 *
 * `grade` and `rating` produce no number, so a thing in either mode may not
 * count towards a total — a CHECK constraint on both tables, not a convention.
 */
export type ExamEntryMode = 'marks' | 'grade' | 'marks_and_grade' | 'rating';

/** Whether a grade was chosen by a person or derived from a percentage. */
export type ExamGradeSource = 'entered' | 'computed';

/**
 * A subject brought into one assessment, for one class. A subject that is not
 * mapped does not appear for mark entry — that is the whole point of the table.
 */
export type ExamSubjectMapRow = {
  id: string;
  school_id: string;
  exam_id: string;
  /**
   * The `class_subjects` allocation this assessment examines (0126). One
   * reference pins the class, the section and the subject, and carries what the
   * class is marked out of — so the examination module and the timetable can
   * never disagree about what a subject is.
   */
  class_subject_id: string;
  class_id: string;
  calc_method: ExamCalcMethod;
  best_of_n: number | null;
  custom_formula: string | null;
  /**
   * What a custom formula's result is out of. Every other method derives its
   * denominator from the activities; a formula cannot, because only its author
   * knows what it is expressing. Required when `calc_method` is `custom`.
   */
  custom_out_of: number | null;
  /** Null means the school's default scale. */
  grade_scale_id: string | null;
  pass_marks: number | null;
  /** A co-scholastic grade can print without moving the percentage. */
  counts_to_total: boolean;
  /** How this subject is keyed. A graded subject cannot count to the total. */
  entry_mode: ExamEntryMode;
  sort_order: number;
  /**
   * What this subject is out of in THIS assessment — 0372. Null means the
   * class allocation's `max_marks`, which is what every row meant before.
   */
  max_marks: number | null;
  cut_off_percent: number | null;
  /** Failing this subject fails the assessment, whatever the aggregate says. */
  is_mandatory: boolean;
  /** Print a distinction marker when the mark clears the scale's top band. */
  add_distinction: boolean;
  hyphen_for_absentees: boolean;
  created_at: string;
  updated_at: string;
};

/**
 * One scored component of a subject — Written, Oral, Project.
 *
 * `serial_no` is unique per subject map at the database level, which is the one
 * thing the handover document asks for explicitly.
 */
/**
 * A term-level column that adds several assessments together and scales the
 * result into one maximum — 0346.
 *
 * "Unit Test 1 out of 50 and Unit Test 2 out of 50, printed on the Term 1 card
 * as one row per subject out of 50." Not `exams.weightage`, which averages
 * PERCENTAGES per student for the term aggregate (0134): this adds MARKS per
 * subject, which is what a parent can check with a pencil.
 */
export type ExamAssessmentGroupRow = {
  id: string;
  school_id: string;
  /** A group is a column on ONE term's card. */
  term_id: string;
  name: string;
  short_name: string | null;
  /** What the combined marks are shown out of. 50 + 50 = 100 printed as 50. */
  converts_to: number;
  /**
   * How the members combine — 0347.
   *
   * `sum` adds the marks and scales by the maxima that exist, so a 100-mark
   * paper counts twice a 50-mark one. `average` gives each assessment an equal
   * share whatever it is out of. `best_of` averages the best `best_of_n`
   * shares — "best three of four unit tests". Sum and average are the same
   * number until the maxima differ, which is why the choice looks cosmetic and
   * is not.
   */
  calc_method: 'sum' | 'average' | 'best_of';
  /** How many count, on `best_of` alone. A CHECK ties the two together. */
  best_of_n: number | null;
  /**
   * `round_add` rounds each assessment's contribution before adding
   * (4.6, 3.7 → 5, 4 → 9); `add_round` adds first and rounds once (8.3 → 8).
   * A whole mark, on every subject, on every card.
   */
  rounding: 'round_add' | 'add_round';
  decimals: number;
  cut_off_percent: number | null;
  /** The scale the group's own letter is read on. Null is the school default. */
  grade_scale_id: string | null;
  /** Where its column sits on the card. */
  sort_order: number;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Which assessments an 0346 group adds together, and in what order. */
export type ExamAssessmentGroupMemberRow = {
  id: string;
  school_id: string;
  group_id: string;
  exam_id: string;
  sort_order: number;
  created_at: string;
};

/**
 * What the examination module has to say about a term — 0372.
 *
 * A side table rather than columns on `terms` because `terms` is an academic
 * master the timetable, attendance and fees all read. "Print a hyphen in the
 * term total for an absentee" is a sentence about a report card and nothing
 * else, and hanging it on the shared row invites the next module to read it
 * and mean something different.
 */
export type ExamTermConfigRow = {
  id: string;
  school_id: string;
  term_id: string;
  /**
   * The window attendance is counted over, when it is not the term's own. Both
   * null — the ordinary case — means "use the term's dates", so no row and an
   * empty row say the same thing.
   */
  attendance_starts_on: string | null;
  attendance_ends_on: string | null;
  is_mandatory: boolean;
  hyphen_for_absentees: boolean;
  max_marks: number | null;
  cut_off_percent: number | null;
  grade_scale_id: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Several terms printed as one figure — 0372's mirror of 0346, one level up.
 *
 * A second pair of tables rather than a `level` column on the assessment
 * groups, because three readers (0354, 0355, 0357) depend on a group's members
 * being `exams` rows and its parent being a term.
 */
export type ExamTermGroupRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  name: string;
  short_name: string | null;
  /** What the combined figure is scaled to. */
  converts_to: number;
  calc_method: 'sum' | 'average' | 'best_of';
  best_of_n: number | null;
  /**
   * Round each term and then add, or add and then round once. 4.6 + 3.7 is 9
   * the first way and 8 the second, and a school that has printed one of them
   * for thirty years will notice the other.
   */
  rounding: 'round_add' | 'add_round';
  decimals: number;
  cut_off_percent: number | null;
  grade_scale_id: string | null;
  /**
   * Off, the group is a card beside the terms it combines. On, it is the
   * year's own figure — and there is at most one of those per session.
   */
  is_session_level: boolean;
  sort_order: number;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Which terms an 0372 group combines, and in what order. */
export type ExamTermGroupMemberRow = {
  id: string;
  school_id: string;
  group_id: string;
  term_id: string;
  sort_order: number;
  created_at: string;
};

/**
 * Horizontal or vertical — how a total is arrived at, per class (0372).
 *
 * horizontal: total each assessment's subjects, then combine those totals.
 * vertical:   combine each subject across assessments, then total those.
 *
 * They differ wherever rounding happens, and the difference compounds across a
 * year. A row with a null `class_id` is the school-wide answer, used by every
 * class that has not stated its own.
 */
export type ExamTotalMethodRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  class_id: string | null;
  method: ExamTotalMethod;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ExamTotalMethod = 'horizontal' | 'vertical';

/**
 * A statement judged under an activity (0368) — the level a holistic card is
 * written at.
 *
 * "Listening" is an activity; "Follows two-step instructions" is a rubric under
 * it, graded on its own. A card addresses the statement as `$!s1_a1_b1` and the
 * child's grade for it as `$!gp1_es1_s1_a1_b1_gd`.
 */
export type ExamRubricRow = {
  id: string;
  school_id: string;
  activity_id: string;
  name: string;
  /** Where it sits under its activity — what `$!…_b<n>` counts. */
  serial_no: number;
  created_at: string;
};

/**
 * What one child was judged to have done against one rubric (0368).
 *
 * A grade and not a mark: a rubric is "consistently / with help / not yet", and
 * a number would mean inventing a maximum for a statement that has none.
 */
export type ExamRubricGradeRow = {
  id: string;
  school_id: string;
  rubric_id: string;
  student_id: string;
  /** All filled by trigger, like `exam_activity_marks`. */
  activity_id: string;
  subject_map_id: string;
  exam_id: string;
  class_id: string | null;
  section_id: string | null;
  grade: string | null;
  remark: string | null;
  entered_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ExamActivityRow = {
  id: string;
  school_id: string;
  subject_map_id: string;
  /**
   * The activity this one is a component of — Theory → Paper 1 (0194). Null is
   * a top-level activity. Marks live on the LEAVES: a parent's mark is the sum
   * of its components, and its `max_marks` is derived from them.
   */
  parent_id: string | null;
  name: string;
  serial_no: number;
  max_marks: number;
  min_pass_marks: number | null;
  /** A paper out of 100 that contributes 20: max_marks 100, converts_to 20. */
  converts_to: number | null;
  grade_scale_id: string | null;
  /** Null inherits the subject's mode, exactly as a null scale does. */
  entry_mode: ExamEntryMode | null;
  /** An informational component is entered and printed but never added in. */
  calc_included: boolean;
  /**
   * 0372 — `min_pass_marks` says what passing this component means; this says
   * whether failing it matters to the subject.
   */
  is_mandatory: boolean;
  cut_off_percent: number | null;
  created_at: string;
  updated_at: string;
};

export type ExamMarkSource = 'manual' | 'computed';

export type ExamPublicationStatus = 'published' | 'unpublished';

/**
 * §6. One row per class-section per assessment — a school releases a class,
 * looks at the phone calls, and occasionally pulls the whole thing back.
 * Un-publishing changes the status and keeps the row, so the trail reads
 * "published on the 4th, pulled back on the 5th, republished on the 7th".
 */
export type ExamPublicationRow = {
  id: string;
  school_id: string;
  exam_id: string;
  class_id: string;
  section_id: string | null;
  template_id: string | null;
  status: ExamPublicationStatus;
  published_by: string | null;
  published_at: string;
  unpublished_by: string | null;
  unpublished_at: string | null;
  reason: string | null;
  notified_at: string | null;
  /**
   * The moment the card becomes visible to the family (0140). Null means "as
   * soon as it is published". A future value is a scheduled release: the row is
   * published and `exam_result_published()` still answers false until the clock
   * passes it, so nothing has to fire for the cards to appear on time.
   */
  release_at: string | null;
  /**
   * The far end (0572). Null means for ever. `exam_result_published()` reads
   * both ends, so a window that has closed hides the card again — before 0572
   * the closing date lived on the run, was printed on the publish screen, and
   * was read by nothing at all.
   */
  release_until: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Where a result run stands — 0339.
 *
 * `generating` is the state the download button reads: there are no bytes yet,
 * so the button is not merely disabled, it has nothing to point at. `ready`
 * means a PDF exists and the office may have it; only `published` means a
 * family can see anything.
 */
export type ExamResultRunStatus =
  | 'draft'
  | 'generating'
  | 'ready'
  | 'failed'
  | 'published'
  | 'withdrawn';

/**
 * One "build and release these cards" — 0339.
 *
 * The office's workflow object in front of `exam_publications`. The publication
 * stays the visibility record and this stays the piece of work: created with a
 * window, generated into a stored PDF, then published by calling `exam_publish`
 * exactly as the old single button did.
 */
export type ExamResultRunRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  exam_id: string;
  class_id: string;
  /** Null means the whole class, matching `exam_publications`. */
  section_id: string | null;
  /**
   * When families get it. Null is the deliberate case: build the cards, hand
   * the class teacher a PDF, and tell nobody. A value is passed straight to
   * `exam_publish` as `p_release_at`, so a future date schedules itself.
   */
  release_from: string | null;
  /** When it stops being readable in the portal. Null means for ever. */
  release_until: string | null;
  status: ExamResultRunStatus;
  template_id: string | null;
  publication_id: string | null;
  /** The object key in the `exam-result-cards` bucket. Signed per download. */
  file_path: string | null;
  file_name: string | null;
  file_size: number | null;
  card_count: number;
  roll_count: number;
  generated_at: string | null;
  generated_by: string | null;
  error: string | null;
  published_at: string | null;
  published_by: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
  updated_at: string;
};

/** How one run of "tell the families" went — 0140. */
export type ExamNotificationChannel = 'sms' | 'email' | 'app';

export type ExamNotificationRow = {
  id: string;
  school_id: string;
  publication_id: string;
  channels: ExamNotificationChannel[];
  /** Whether the message carried the numbers or only the news. */
  include_marks: boolean;
  /** Whether the e-mail carried the rendered report card itself. */
  attach_card: boolean;
  status: 'queued' | 'sent' | 'failed';
  scheduled_for: string | null;
  families: number;
  sent_count: number;
  failed_count: number;
  skipped_count: number;
  error: string | null;
  requested_by: string | null;
  created_at: string;
  completed_at: string | null;
};

/**
 * The three voices the product itself defines.
 *
 * A remark kind is no longer only one of these: 0367 widened `exam_remarks` so
 * a school may carry its own commentary — "Things I like", "My favourite
 * colours" — under the same versioning, scope and RLS, printed as
 * `$!cs_<key>`. `ExamRemarkKind` is what a column or an argument now holds; the
 * union is kept because the three built-ins are still referred to by name all
 * over the exam module, and narrowing to them is still meaningful.
 */
export type ExamRemarkType = 'subject_teacher' | 'class_teacher' | 'principal';

/** A built-in voice, or a key from `report_card_comment_fields`. */
export type ExamRemarkKind = ExamRemarkType | (string & {});

/**
 * A commentary field a school defined for its own report card (0367).
 *
 * The card prints it as `$!cs_<field_key>` — the prefix added when the card's
 * values are built, never stored, so a field a school happens to call `grade`
 * can never collide with the card's own `$!grade`.
 */
/**
 * A school's own remark bank — 0569.
 *
 * Both scopes are optional and null means "not narrowed": `class_id` null is
 * every class, `remark_type` null is every voice.
 */
export type ExamRemarkPhraseRow = {
  id: string;
  school_id: string;
  /** Null for every class. */
  class_id: string | null;
  /** Null for every voice. Matches 0367's widened remark-type shape. */
  remark_type: string | null;
  text: string;
  sort_order: number;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ExamTimetableSlotRow = {
  id: string;
  school_id: string;
  /** The structure row this slot schedules — one slot per paper (0579). */
  exam_subject_map_id: string;
  exam_id: string;
  class_id: string;
  exam_date: string;
  starts_at: string | null;
  ends_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * A class's date sheet, announced to its families (0628). One row per
 * (assessment, class); no row means the sheet is still with the office.
 */
export type ExamTimetableReleaseRow = {
  id: string;
  school_id: string;
  exam_id: string;
  class_id: string;
  released_at: string;
  released_by: string | null;
};

export type ReportCardCommentFieldRow = {
  id: string;
  school_id: string;
  /** Lower-case, no prefix. `thingsilike`. */
  field_key: string;
  label: string;
  /** `image` is a picture the child drew, which a holistic card asks for. */
  field_type: 'text' | 'multiline' | 'number' | 'image';
  sort_order: number;
  is_active: boolean;
  created_at: string;
};

/**
 * §5.4. Every save writes a NEW row with the next version and the highest one
 * is the remark — "what did it say before it was changed" is a question a
 * school must be able to answer, and an UPDATE cannot answer it (0108).
 */
export type ExamRemarkRow = {
  id: string;
  school_id: string;
  exam_id: string;
  student_id: string;
  class_id: string | null;
  section_id: string | null;
  remark_type: ExamRemarkKind;
  /** Set only for a subject teacher's remark, which is about one subject. */
  subject_map_id: string | null;
  text: string;
  version: number;
  entered_by: string | null;
  created_at: string;
};

export type ExamCurrentRemark = {
  remark_type: ExamRemarkType;
  subject_map_id: string | null;
  text: string;
  version: number;
  created_at: string;
};

export type ExamRankScope = 'class' | 'section' | 'subject';

/**
 * §3.4. All-null `exam_id` and `class_id` is the school's rule; naming either
 * narrows it, and `exam_rank_config()` picks the most specific match.
 */
/**
 * `obtained` adds the subject marks as they were scored, so a 100-mark paper
 * moves the ordering twice as far as a 50-mark one. `scaled` brings every
 * subject to a common hundred first, so each subject counts equally. 0348.
 */
export type ExamRankMarksSource = 'obtained' | 'scaled';

/** Which figure the order is read from — the total, or the percentage. 0348. */
export type ExamRankMeasure = 'marks' | 'percent';

export type ExamRankConfigRow = {
  id: string;
  school_id: string;
  exam_id: string | null;
  class_id: string | null;
  /** Off entirely, for a class that does not rank at all. */
  enabled: boolean;
  scope: ExamRankScope;
  exclude_co_scholastic: boolean;
  /** Highest marks in this subject break a tie, then the child's name. */
  tie_break_subject_id: string | null;
  /** Also publish a place inside each subject — `exam_subject_ranks()`. 0348. */
  subject_rank: boolean;
  marks_source: ExamRankMarksSource;
  measure: ExamRankMeasure;
  /** Off takes a failed child out of the places AND out of the denominator. */
  include_failed: boolean;
  /** Everybody who passed above everybody who did not, whatever the marks say. */
  passed_first: boolean;
  /** On is 1st, 2nd, 2nd, 4th. Off is dense — 1st, 2nd, 2nd, 3rd. */
  skip_ranks: boolean;
  created_at: string;
  updated_at: string;
};

/** §7's subject rank list — one row per child per subject. 0348. */
export type ExamSubjectRankListRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  subject_id: string;
  subject_name: string;
  student_id: string;
  admission_no: string | null;
  roll_no: number | null;
  student_name: string;
  marks_obtained: number | null;
  max_marks: number;
  percent: number | null;
  rank: number | null;
  rank_of: number;
};

/* -------------------------------------------------------------------------- */
/* Graph configuration — 0349                                                 */
/* -------------------------------------------------------------------------- */

export type ExamGraphChartType = 'column' | 'line' | 'bar';

/** How wide a span one graph covers. */
export type ExamGraphLevel = 'session' | 'terms' | 'assessments';

/** What one position on the x-axis is. */
export type ExamGraphXBasis = 'terms' | 'assessments' | 'subjects';

/** What the height of a mark means. `scaled` is 0348's common hundred. */
export type ExamGraphMeasure = 'percent' | 'marks' | 'scaled';

/**
 * `student` is the child the graph is read for — what makes a graph belong on
 * a report card. The other three are the class-section's own figures.
 */
export type ExamGraphSeries = 'student' | 'average' | 'highest' | 'lowest';

/**
 * One named, saved chart definition. Holds the question, never the results:
 * the marks are read when the graph is drawn, so a definition made in April is
 * still true in March. 0349.
 */
export type ExamGraphConfigRow = {
  id: string;
  school_id: string;
  /** Null is every year. */
  academic_session_id: string | null;
  /** Null is every class — the same inheritance the result rules use. */
  class_id: string | null;
  name: string;
  chart_type: ExamGraphChartType;
  level: ExamGraphLevel;
  term_ids: string[];
  exam_ids: string[];
  include_total: boolean;
  x_label: string;
  x_basis: ExamGraphXBasis;
  subject_types: SubjectType[];
  y_label: string;
  y_measure: ExamGraphMeasure;
  series: ExamGraphSeries[];
  is_active: boolean;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ExamPassMode = 'each_subject' | 'aggregate' | 'both';

/** §3.5, resolved the same way as the rank rule. */
/**
 * How the aggregate percentage is rounded before it is graded and judged.
 * `up` and `down` are a ceiling and a floor at the chosen scale, not a
 * "round half" — a board that says "always round up" means 89.01 is 90. 0337.
 */
export type ExamRoundMode = 'none' | 'half_up' | 'up' | 'down';

export type ExamPassFailConfigRow = {
  id: string;
  school_id: string;
  exam_id: string | null;
  class_id: string | null;
  mode: ExamPassMode;
  round_mode: ExamRoundMode;
  round_decimals: number;
  min_subject_percent: number;
  min_aggregate_percent: number;
  grace_max_marks: number;
  grace_max_subjects: number;
  compartment_max_subjects: number;
  label_pass: string;
  label_fail: string;
  label_compartment: string;
  created_at: string;
  updated_at: string;
};

/**
 * Which grading scale a scope grades against (0338).
 *
 * At most one of `term_id`, `class_id` and `exam_id` is set — a database CHECK
 * says so — and `exam_grade_scale()` resolves them assessment → class → term →
 * the school row → the scale marked `is_default`.
 */
export type ExamGradeScaleRuleRow = {
  id: string;
  school_id: string;
  term_id: string | null;
  class_id: string | null;
  exam_id: string | null;
  scale_id: string;
  created_at: string;
  updated_at: string;
};

/**
 * What `exam_results()` answers — the single source every report card, rank
 * list and pass/fail summary reads, so two documents cannot disagree.
 */
export type ExamResultRow = {
  student_id: string;
  roll_no: number | null;
  student_name: string;
  subjects_counted: number;
  subjects_failed: number;
  total: number;
  out_of: number;
  percent: number | null;
  grade: string | null;
  /** How many marks the grace policy gave, so a card can say so. */
  grace_marks: number;
  /** The configured label, not a fixed word. */
  result_status: string | null;
  /** Null when ranking is off, or when the child has no result yet. */
  rank: number | null;
  rank_of: number;
};

/**
 * One child's place inside ONE subject (0348). Returned only where the rank
 * rule asks for subject ranks — a school that has not switched them on gets no
 * rows at all, so a caller can tell "off" from "not entered yet".
 */
export type ExamSubjectRankRow = {
  student_id: string;
  roll_no: number | null;
  student_name: string;
  subject_id: string;
  subject_name: string;
  marks_obtained: number | null;
  max_marks: number;
  percent: number | null;
  rank: number | null;
  rank_of: number;
};

/**
 * Whether a child sat a component.
 *
 * `absent` counts in the denominator — a missed paper is marks they did not
 * get. `exempt` comes out of it, so the subject is marked out of less. That
 * difference is the reason both flags exist (0105).
 */
/**
 * Why there is no mark. Never stored as a mark of zero — §40.
 *
 * `absent` and `malpractice` score nothing and STAY in the denominator; the
 * others come out of it on both sides. That split is `exam_presence_scores_zero()`
 * in the database (0201), and `presenceScoresZero` here — one rule, mirrored,
 * so the entry grid's live total and the engine's cannot disagree.
 */
export type ExamPresence =
  | 'present'
  | 'absent'
  | 'exempt'
  | 'medical'
  | 'malpractice'
  | 'not_applicable';

/** One student's mark in one activity — the atom mark entry writes. */
export type ExamActivityMarkRow = {
  id: string;
  school_id: string;
  activity_id: string;
  student_id: string;
  subject_map_id: string;
  exam_id: string;
  class_id: string | null;
  section_id: string | null;
  /** Frozen at entry, so changing the paper's max never rewrites history. */
  max_marks: number;
  marks_obtained: number | null;
  /** Set only on a graded component, and validated against its scale (0192). */
  grade: string | null;
  grade_source: ExamGradeSource | null;
  presence: ExamPresence;
  remark: string | null;
  entered_by: string | null;
  created_at: string;
  updated_at: string;
};

export type ExamBatchStatus = 'draft' | 'submitted' | 'sent_back' | 'approved' | 'locked';

/**
 * One subject's marks for one section — the unit a teacher submits, a reviewer
 * approves, and the database freezes once approved (0105 §4.3).
 */
export type ExamMarkBatchRow = {
  id: string;
  school_id: string;
  exam_id: string;
  subject_map_id: string;
  class_id: string | null;
  /** Null means the whole class, for a subject not split by section. */
  section_id: string | null;
  status: ExamBatchStatus;
  submitted_by: string | null;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  unlocked_by: string | null;
  unlocked_at: string | null;
  unlock_reason: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Whether keyed marks need signing off, and by whom (0563).
 *
 * `none` is not "approval is off for now" — it is the school saying there is no
 * such step, so the Submit button is not drawn and `exam_may_approve()` returns
 * false for everybody including an administrator.
 */
export type ExamApprovalMode = 'none' | 'class_teacher' | 'named_staff';

/** Who may release report cards to families — 0578. */
export type RcPublishMode = 'admins_only' | 'class_teacher';

export type ExamApprovalSettingsRow = {
  school_id: string;
  mode: ExamApprovalMode;
  /**
   * Profiles, not `staff` rows: approving is an act performed by a login, and a
   * staff member with no account could be named and never sign anything.
   * Meaningful only in `named_staff` mode.
   */
  approver_ids: string[];
  /**
   * Defaults TRUE, unlike its message-approval sibling. In `class_teacher` mode
   * the person keying a subject very often IS the class teacher of that
   * section, and switching this off would leave that batch with nobody who may
   * sign it.
   */
  allow_self_approval: boolean;
  lock_on_approval: boolean;
  /**
   * Who may RELEASE report cards to families (0578) — a different question
   * from who signs the marks, asked at the other end of the same process.
   * `admins_only` is the pre-0578 behaviour and the default.
   */
  rc_publish_mode: RcPublishMode;
  updated_at: string;
  updated_by: string | null;
};


/* -------------------------------------------------------------------------- */
/* Examination reports — §7, as views (0112)                                  */
/*                                                                            */
/* Every one is `security_invoker`, so the caller's own policies decide what   */
/* comes back. A parent reads them empty by design: they hold no grant on      */
/* `exams`, and their own result comes through the portal's narrow self-read.  */
/* -------------------------------------------------------------------------- */

/** §7 Term/Assessment-wise Mark Sheet — one row per student per subject. */
export type ExamMarkSheetRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  term_id: string | null;
  term_name: string | null;
  student_id: string;
  admission_no: string | null;
  roll_no: number | null;
  student_name: string;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  subject_name: string;
  subject_group: ExamSubjectGroup;
  max_marks: number;
  marks_obtained: number | null;
  is_absent: boolean;
  pass_marks: number | null;
  percent: number | null;
  grade: string | null;
  source: ExamMarkSource;
};

/** §7 Subject-wise Performance — averages exclude the absent. */
export type ExamSubjectPerformanceRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  subject_name: string;
  subject_group: ExamSubjectGroup;
  students: number;
  absent: number;
  average_marks: number | null;
  average_percent: number | null;
  highest: number | null;
  lowest: number | null;
  passed: number;
  failed: number;
};

/** §7 Activity-wise Analysis — Written vs Oral vs Project. */
export type ExamActivityAnalysisRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  subject_name: string;
  activity_id: string;
  activity_name: string;
  serial_no: number;
  activity_max: number;
  converts_to: number | null;
  calc_included: boolean;
  entries: number;
  absent: number;
  exempt: number;
  average_marks: number | null;
  highest: number | null;
  lowest: number | null;
  average_percent: number | null;
};

/** §7 Rank List — reads `exam_results()`, so it cannot disagree with a card. */
/** One row per student per assessment, de-duplicated — 0201. */
export type ExamStudentResultRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  student_id: string;
  student_name: string;
  percent: number | null;
  grade: string | null;
  result_status: string | null;
  /** Resolved against the school's OWN labels, not by matching on the word. */
  is_pass: boolean;
  is_fail: boolean;
  is_compartment: boolean;
};

export type ExamClassComparisonRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  class_id: string | null;
  class_name: string | null;
  students: number;
  average_percent: number | null;
  highest_percent: number | null;
  lowest_percent: number | null;
  median_percent: number | null;
  passed: number;
  failed: number;
  compartment: number;
  pass_percent: number | null;
};

export type ExamSectionComparisonRow = Omit<ExamClassComparisonRow, 'median_percent'> & {
  section_id: string;
  section_name: string | null;
};

export type ExamStreamComparisonRow = Omit<
  ExamClassComparisonRow,
  'class_id' | 'class_name' | 'median_percent'
> & {
  stream_id: string;
  stream_name: string;
  classes: number;
};

export type ExamRankListRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  student_id: string;
  admission_no: string | null;
  roll_no: number | null;
  student_name: string;
  subjects_counted: number;
  subjects_failed: number;
  total: number;
  out_of: number;
  percent: number | null;
  grade: string | null;
  grace_marks: number;
  result_status: string | null;
  rank: number | null;
  rank_of: number;
};

/** §7 Pass/Fail Summary — one row per outcome, using the school's own labels. */
export type ExamPassFailSummaryRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  result_status: string;
  students: number;
  average_percent: number | null;
  given_grace: number;
  share_percent: number | null;
};

/** §7 Grade Distribution — count of students per grade, per subject. */
export type ExamGradeDistributionRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  subject_name: string;
  grade: string;
  students: number;
  share_percent: number | null;
};

/** §7 Mark Entry Status — what is keyed, submitted, approved, locked. */
export type ExamEntryStatusRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  exam_status: ExamStatus;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  subject_name: string;
  subject_map_id: string;
  activities: number;
  students_with_marks: number;
  roll: number;
  batch_status: ExamBatchStatus;
  submitted_at: string | null;
  reviewed_at: string | null;
  review_note: string | null;
};

/** §7 Report Card Publish Status — a class with no row has never been released. */
export type ExamPublishStatusRow = {
  school_id: string;
  exam_id: string;
  exam_name: string;
  class_id: string;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  status: ExamPublicationStatus;
  published_at: string;
  unpublished_at: string | null;
  reason: string | null;
  notified_at: string | null;
  roll: number;
  with_results: number;
};

/** §7 Student Progress — term over term, with the change already computed. */
export type ExamStudentProgressRow = {
  school_id: string;
  student_id: string;
  admission_no: string | null;
  student_name: string;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  exam_id: string;
  exam_name: string;
  term_id: string | null;
  term_name: string | null;
  starts_on: string | null;
  total: number;
  out_of: number;
  percent: number | null;
  grade: string | null;
  result_status: string | null;
  rank: number | null;
  rank_of: number;
  /** Percentage points gained or lost since the previous assessment. */
  change_from_previous: number | null;
};

/**
 * What a child got for a TERM — the weighted roll-up of its assessments (0125).
 *
 * `exams.weightage` and `exam_terms.weightage` were stored from the beginning
 * and read by nothing until then, so the module could report the Mid Term and
 * not Term 1 — which is the figure the annual card and a promotion decision
 * actually turn on.
 */
export type ExamTermResultRow = {
  school_id: string;
  term_id: string;
  term_name: string;
  class_id: string | null;
  class_name: string | null;
  section_id: string | null;
  section_name: string | null;
  student_id: string;
  roll_no: number | null;
  student_name: string;
  assessments_counted: number;
  assessments_in_term: number;
  /**
   * How much of the term's weight this figure covers. A term in progress is
   * averaged over what has HAPPENED, not over what will — so 100 once
   * everything is keyed, and less before that.
   */
  weight_used: number;
  percent: number | null;
  grade: string | null;
  result_status: string | null;
  rank: number | null;
  rank_of: number;
};

/** The same one level up: the year, rolled from its terms by their weightage. */
export type ExamFinalResultRow = {
  student_id: string;
  roll_no: number | null;
  student_name: string;
  terms_counted: number;
  terms_in_year: number;
  weight_used: number;
  percent: number | null;
  grade: string | null;
  result_status: string | null;
  rank: number | null;
  rank_of: number;
};

/** §7 Audit Log Report, scoped to the examination module. */
export type ExamAuditRow = {
  school_id: string;
  id: string;
  created_at: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  action: AuditAction;
  entity_type: string;
  entity_id: string | null;
  entity_label: string | null;
  summary: string | null;
  changes: Json;
};

/* -------------------------------------------------------------------------- */
/* Transport — Phase 8 (0120)                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A bus.
 *
 * The expiry dates are dates and not booleans because "valid" is a question
 * about today, and a boolean answers it wrongly from the moment it is set.
 */
export type TransportVehicleRow = {
  id: string;
  school_id: string;
  registration_no: string;
  name: string | null;
  make_model: string | null;
  capacity: number | null;
  fitness_expiry: string | null;
  insurance_expiry: string | null;
  permit_expiry: string | null;
  pollution_expiry: string | null;
  is_active: boolean;
  notes: string | null;
  model: string | null;
  category: 'owned' | 'rented';
  is_ac: boolean;
  gps_enabled: boolean;
  gps_imei: string | null;
  speed_limit: number | null;
  image_url: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * A member of staff who may drive, or ride as the second adult.
 *
 * Not a copy of a person: the name, the phone and the exit date stay in
 * `staff`, so a driver who leaves stops being a driver without a second edit.
 * What `staff` does not hold is the licence, which is what this adds.
 */
export type TransportDriverRow = {
  id: string;
  school_id: string;
  staff_id: string;
  licence_no: string;
  licence_expiry: string | null;
  is_attendant: boolean;
  is_active: boolean;
  /** A number to ring for this driver that is not the one on their staff record — 0186. */
  emergency_contact: string | null;
  created_at: string;
  updated_at: string;
};

export type TransportDirection = 'pickup' | 'drop' | 'both';

export type TransportRouteRow = {
  id: string;
  school_id: string;
  /** 0551. The year this route is run for; null only on a school with no session. */
  academic_session_id: string | null;
  code: string | null;
  name: string;
  vehicle_id: string | null;
  driver_id: string | null;
  attendant_id: string | null;
  direction: TransportDirection;
  is_active: boolean;
  notes: string | null;
  /** The whole run, in kilometres — 0186. Null means nobody has measured it. */
  total_distance_km: number | null;
  created_at: string;
  updated_at: string;
};

/**
 * A stop, and the fare SLAB it belongs to.
 *
 * `fee_type_id` names a fee head — "Transport Zone B" — priced once in the
 * ordinary fee structure. Money does not live here: putting a fare on the stop
 * would build a second billing path with its own concessions and instalments,
 * and the two would disagree within a term.
 */
export type TransportStopRow = {
  id: string;
  school_id: string;
  route_id: string;
  name: string;
  landmark: string | null;
  sequence_no: number;
  pickup_time: string | null;
  drop_time: string | null;
  fee_type_id: string | null;
  is_active: boolean;
  /** 0186. Distance from the previous stop, and the slack the timetable allows here. */
  distance_km: number | null;
  buffer_minutes: number | null;
  /** Where the bus actually pulls in. Null on both means the stop is not on the map yet. */
  latitude: number | null;
  longitude: number | null;
  created_at: string;
  updated_at: string;
};

/**
 * Who rides — and the missing half of `FeeNature = 'optional'`.
 *
 * Nothing in the product could say which children opted into an optional fee.
 * This is that statement, and it carries dates rather than a flag because a
 * flag cannot answer "was this child on the bus in September" three months
 * later, which is the question a fee dispute turns on.
 */
export type TransportAssignmentRow = {
  id: string;
  school_id: string;
  student_id: string;
  stop_id: string;
  class_id: string | null;
  section_id: string | null;
  direction: TransportDirection;
  starts_on: string;
  /** Null means still riding. */
  ends_on: string | null;
  /**
   * 0291. The schedule the fare is charged against, and the instalment it
   * starts at — the office's own answer to "from when does the new fare
   * apply", which used to be written into `notes` as prose nothing could read
   * back. Null falls back to the first instalment still open on `starts_on`.
   */
  fee_schedule_id: string | null;
  fee_effective_installment_id: string | null;
  /** Why the stop changed, in the office's words. */
  change_reason: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Who rides among the staff — deliberately its own table (0294), not a
 * fee-less row inside [TransportAssignmentRow].
 *
 * That table is what the fee engine reads. Staff ride FREE, so this one has no
 * `fee_schedule_id`, no `fee_effective_installment_id` and no fare: there is no
 * column in which to say otherwise, and no reader that could pick one up by
 * accident. The absence is the enforcement.
 */
export type TransportStaffAssignmentRow = {
  id: string;
  school_id: string;
  staff_id: string;
  stop_id: string;
  direction: TransportDirection;
  starts_on: string;
  /** Null means still riding. */
  ends_on: string | null;
  /** Why the stop changed, in the office's words. */
  change_reason: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** What each route carries, against what its bus holds. */
export type TransportRouteLoadRow = {
  school_id: string;
  /**
   * 0551. Appended at the END of the view's select list rather than sat beside
   * `school_id` where it belongs — `create or replace view` may add a column
   * but may not insert one. Declared here in reading order all the same.
   */
  academic_session_id: string | null;
  route_id: string;
  code: string | null;
  route_name: string;
  direction: TransportDirection;
  is_active: boolean;
  vehicle_id: string | null;
  registration_no: string | null;
  capacity: number | null;
  driver_name: string | null;
  driver_phone: string | null;
  stops: number;
  riders: number;
  /** Null when the vehicle has no capacity recorded — unknown, not none free. */
  seats_free: number | null;
};

/* -------------------------------------------------------------------------- */
/* Front Office & Visitor Management — 0154                                   */
/* -------------------------------------------------------------------------- */

/** The reusable person record. A repeat visitor gets one row, not one per visit. */
export type FrontOfficeVisitorRow = {
  id: string;
  school_id: string;
  name: string;
  contact: string;
  id_proof_type: string | null;
  id_proof_no: string | null;
  photo_url: string | null;
  vehicle_number: string | null;
  /** Kept in sync by a trigger off front_office_blacklist; not hand-written. */
  is_blacklisted: boolean;
  created_at: string;
  updated_at: string;
};

export type FrontOfficeVisitorLogStatus = 'on_campus' | 'checked_out' | 'blocked';

/** One row per visit. */
export type FrontOfficeVisitorLogRow = {
  id: string;
  school_id: string;
  visitor_id: string;
  host_id: string | null;
  department_id: string | null;
  purpose: string;
  expected_duration_minutes: number | null;
  badge_no: string | null;
  check_in_at: string;
  check_out_at: string | null;
  status: FrontOfficeVisitorLogStatus;
  created_by: string | null;
  created_at: string;
};

export type FrontOfficeGatePassType = 'student' | 'staff' | 'visitor';
export type FrontOfficeGatePassStatus = 'pending' | 'approved' | 'rejected' | 'used' | 'expired';

export type FrontOfficeGatePassRow = {
  id: string;
  school_id: string;
  pass_no: string;
  /** Which table `person_id` resolves against — students, staff or front_office_visitors. */
  person_type: FrontOfficeGatePassType;
  person_id: string;
  reason: string;
  valid_from: string;
  valid_to: string;
  status: FrontOfficeGatePassStatus;
  is_emergency: boolean;
  emergency_reason: string | null;
  requested_by: string | null;
  exit_verified_by: string | null;
  exit_at: string | null;
  /** What the printed QR encodes; security looks the pass up by it. */
  qr_token: string;
  created_at: string;
  updated_at: string;
};

/** One configured approval step for one pass — the trail, not just the outcome. */
export type FrontOfficeGatePassApprovalRow = {
  id: string;
  school_id: string;
  gate_pass_id: string;
  step_no: number;
  approver_role: string;
  approver_id: string | null;
  decision: 'pending' | 'approved' | 'rejected';
  decided_at: string | null;
  reason: string | null;
  created_at: string;
};

export type FrontOfficeBlacklistRow = {
  id: string;
  school_id: string;
  name: string;
  id_proof_no: string | null;
  reason: string;
  /** Set when the entry names someone who has actually visited before. */
  visitor_id: string | null;
  added_by: string | null;
  added_at: string;
  removed_by: string | null;
  removed_at: string | null;
};

export type FrontOfficeEnquiryType = 'admission' | 'general' | 'complaint' | 'courier' | 'other';
export type FrontOfficeEnquiryStatus = 'new' | 'in_progress' | 'resolved' | 'closed';

/** Courier/parcel is `type = 'courier'` here, not a separate table. */
export type FrontOfficeEnquiryRow = {
  id: string;
  school_id: string;
  enquiry_no: string;
  type: FrontOfficeEnquiryType;
  enquirer_name: string;
  contact: string | null;
  details: string | null;
  assigned_to: string | null;
  status: FrontOfficeEnquiryStatus;
  sla_due_at: string | null;
  courier_item: string | null;
  courier_received_from: string | null;
  courier_addressed_to: string | null;
  courier_collected_by: string | null;
  courier_collected_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** One row per school. Every workflow function reads its limits from here. */
export type FrontOfficeSettingsRow = {
  id: string;
  school_id: string;
  gate_pass_types: Json;
  gate_pass_workflow: Json;
  emergency_override_roles: Json;
  require_qr: boolean;
  visitor_required_fields: Json;
  visitor_badge_fields: Json;
  expected_visit_duration_minutes: number;
  overdue_threshold_minutes: number;
  blacklist_match_fields: Json;
  block_on_blacklist_match: boolean;
  blacklist_alert_admin: boolean;
  blacklist_alert_security: boolean;
  security_role_id: string | null;
  enquiry_types: Json;
  default_sla_hours: number;
  sla_reminder_enabled: boolean;
  sla_escalation_enabled: boolean;
  notify_host_on_registration: boolean;
  updated_at: string;
};

/* -------------------------------------------------------------------------- */
/* Discipline & Behavior (0176)                                               */
/*                                                                             */
/* Two resources, not one — `discipline` and `discipline_counseling` are flat */
/* siblings (see RESOURCE_FOR_PAGE in lib/auth/iam.ts). Row types below are    */
/* grouped the same way the migration RLS's them, not by table order.         */
/* -------------------------------------------------------------------------- */

export type DisciplineIncidentTypeRow = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type DisciplineSeverity = 'minor' | 'moderate' | 'major';
export type DisciplineIncidentStatus =
  | 'submitted'
  | 'under_review'
  | 'pending_approval'
  | 'action_recorded'
  | 'closed';

export type DisciplineIncidentRow = {
  id: string;
  school_id: string;
  incident_no: string;
  incident_type_id: string;
  severity: DisciplineSeverity;
  status: DisciplineIncidentStatus;
  description: string;
  location: string | null;
  occurred_at: string;
  reported_by: string | null;
  witnesses: Json;
  attachments: Json;
  /**
   * The two decisions the report form asks about the FAMILY — see 0624.
   *
   * `notify_parents` is read once, by `createIncident`, and never again: it
   * decides whether `discipline.incident_logged` fires. `visible_to_parents`
   * is read on every portal request, and can be flipped afterwards — an
   * incident shared by mistake has to be retractable.
   */
  notify_parents: boolean;
  visible_to_parents: boolean;
  /** The teacher-visible half of the confidentiality boundary — see 0176 §2. */
  counseling_recommended: boolean;
  counseling_recommended_by: string | null;
  counseling_recommended_note: string | null;
  /** Set only by the discipline_sync_incident_flag trigger, never by app code. */
  counseling_referred: boolean;
  counseling_case_id: string | null;
  escalation_triggered: boolean;
  escalation_rule_label: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type DisciplineIncidentStudentRow = {
  id: string;
  school_id: string;
  incident_id: string;
  student_id: string;
  severity_override: DisciplineSeverity | null;
  created_at: string;
};

export type DisciplineActionType =
  | 'verbal_warning'
  | 'written_warning'
  | 'detention'
  | 'parent_meeting'
  | 'suspension';
export type DisciplineActionApprovalStatus = 'not_required' | 'pending' | 'approved' | 'rejected';

export type DisciplineIncidentActionRow = {
  id: string;
  school_id: string;
  incident_id: string;
  student_id: string;
  action_type: DisciplineActionType;
  notes: string | null;
  approval_status: DisciplineActionApprovalStatus;
  approved_by: string | null;
  approved_at: string | null;
  decision_reason: string | null;
  recorded_by: string | null;
  recorded_at: string;
  created_at: string;
};

/** One row per school. `escalation_rules` is an array of {count,severity,window,escalate_to}. */
export type DisciplineSettingsRow = {
  id: string;
  school_id: string;
  escalation_rules: Json;
  principal_review_role_id: string | null;
  parent_counseling_visibility: boolean;
  notify_reporter_on_status_change: boolean;
  notify_on_escalation: boolean;
  updated_at: string;
};

export type DisciplineReferralType =
  | 'incident_referral'
  | 'self_referral'
  | 'parent_requested'
  | 'proactive_checkin';
export type DisciplineCaseStatus = 'open' | 'follow_up' | 'closed';

/** RLS'd on `discipline_counseling`, never `discipline` — see 0176 §6. */
export type DisciplineCounselingCaseRow = {
  id: string;
  school_id: string;
  case_no: string;
  student_id: string;
  counselor_id: string | null;
  incident_id: string | null;
  referral_type: DisciplineReferralType;
  status: DisciplineCaseStatus;
  opened_at: string;
  closed_at: string | null;
  closure_summary: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** The confidential notes. RLS'd on `discipline_counseling` — see 0176 §7. */
export type DisciplineCounselingSessionRow = {
  id: string;
  school_id: string;
  case_id: string;
  session_date: string;
  duration_minutes: number | null;
  topics: Json;
  observations: string | null;
  notes: string | null;
  follow_up_plan: string | null;
  next_session_date: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type DisciplineCounselingFollowupStatus = 'upcoming' | 'due_today' | 'overdue' | 'completed';

export type DisciplineCounselingFollowupRow = {
  id: string;
  school_id: string;
  case_id: string;
  session_id: string | null;
  counselor_id: string | null;
  follow_up_date: string;
  purpose: string;
  status: DisciplineCounselingFollowupStatus;
  completed_at: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type DisciplineCounselingAccessLogRow = {
  id: string;
  school_id: string;
  case_id: string;
  session_id: string | null;
  viewed_by: string;
  viewed_at: string;
  action: string;
};

export type StaffDocument = {
  name: string;
  file_url: string;
  type?: string;
  uploaded_at?: string;
}

export type StaffRow = {
  id: string;
  school_id: string;
  employee_no: string | null;
  first_name: string;
  last_name: string | null;
  gender: string | null;
  dob: string | null;
  email: string | null;
  phone: string | null;
  department_id: string | null;
  designation_id: string | null;
  role_id: string | null;
  /** The login this employee record belongs to. Null until an account is activated. */
  profile_id: string | null;
  /** Who this employee's leave requests go to. */
  reporting_head_id: string | null;
  department: string | null;
  designation: string | null;
  date_of_joining: string | null;
  status: RecordStatus;
  username: string | null;
  login_enabled: boolean;
  photo_url: string | null;
  documents: StaffDocument[];
  details: DetailsBag;
  custom_fields: CustomFieldValues;
  created_at: string;
  updated_at: string;
}

/* -------------------------------------------------------------------------- */
/* Staff groups                                                               */
/* -------------------------------------------------------------------------- */

/**
 * A named set of employees — "Exam invigilators", "Transport duty".
 *
 * A group is not a department and not a designation: it cuts across both, it is
 * made and dissolved by the office rather than by the org chart, and one person
 * may be in several. That is why membership is its own table rather than a
 * column on `staff`.
 */
export type StaffGroupRow = {
  id: string;
  school_id: string;
  group_name: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * What a note about an employee can be filed under (0204).
 *
 * Declared late: the table has existed since 0204 and every query against it
 * went through `(supabase as any)`, so nothing — not tsc, not the schema
 * guards — could tell whether a column named here still existed. `status` is a
 * `varchar(20)` with a text default rather than an enum, which is why it is
 * widened to the two values the application actually writes.
 */
export type StaffRemarkCategoryRow = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  status: 'active' | 'inactive';
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** One employee's place in one group. Unique on (group_id, staff_id). */
export type StaffGroupMemberRow = {
  id: string;
  school_id: string;
  group_id: string;
  staff_id: string;
  created_at: string;
}

export type LeaveType =
  | 'Casual Leave'
  | 'Sick Leave'
  | 'Earned Leave'
  | 'Maternity/Paternity'
  | 'Comp Off'
  | 'Other';
export type LeaveStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/** A staff member's leave application, decided by their reporting head. */
/* -------------------------------------------------------------------------- */
/* Leave — the policy engine (0160-0162)                                      */
/* -------------------------------------------------------------------------- */

/**
 * How a school describes the grant arriving — the label on the type, not the
 * maths. `leave_policy_entitlements.accrual` is what `generate_leave_balances`
 * actually reads; 'quarterly' and 'custom' are recorded for the reports that
 * group by them and are granted yearly until a school says otherwise.
 */
export type LeaveAssignCycle = 'monthly' | 'quarterly' | 'yearly' | 'custom';

/** `yearly` grants the quota on day one; `monthly` accrues it per month. */
export type LeaveAccrual = 'yearly' | 'monthly';

/** Scope of a leave grant — narrowest wins. See 0514. */
export type LeaveGrantScope = 'school' | 'department' | 'staff';

export type LeaveTypeRow = {
  id: string;
  school_id: string;
  code: string;
  name: string;
  description: string | null;
  color: string;
  is_paid: boolean;
  /**
   * Whether taking this deducts from a quota. False for Duty Leave and the
   * like: permission is still needed, but the person is working, so nothing is
   * charged and attendance is not marked `leave`.
   */
  counts_toward_balance: boolean;
  is_active: boolean;
  sort_order: number;

  /* --- The rules the type carries, added by 0263 ------------------------- */

  /** The seeded kind a school's own type behaves as — "Study Leave" tagged to EL. */
  tag_to: string | null;
  /** How the school describes the grant arriving. `accrual` decides the maths. */
  assign_cycle: LeaveAssignCycle;
  lapse_on_cycle_end: boolean;
  lapse_on_year_end: boolean;
  /** Scale a yearly grant to the part of the year the person is here for. */
  pro_rata: boolean;
  /** Probation. Null credits from the joining date. */
  credit_after_joining_days: number | null;
  /** Refuses the day FOLLOWING a closure. */
  restrict_day_after_holiday: boolean;
  /** Refuses the day PRECEDING a closure. */
  restrict_day_before_holiday: boolean;
  allow_encashment: boolean;
  encashment_limit: number | null;
  allow_accumulation: boolean;
  accumulation_limit: number | null;
  /** Requests at or under this are approved on arrival. Null never auto-approves. */
  auto_approve_upto: number | null;
  /**
   * Recorded and shown on the apply form; NOT enforced by
   * `submit_leave_request`, which has no attachment to check. Wiring it up
   * needs a document on the request itself.
   */
  requires_document: boolean;
  document_required_above: number | null;
  /** Type ids this one may not be taken alongside or immediately next to. */
  exclusive_with: string[];

  created_at: string;
  updated_at: string;
  /* ── Moved up from the entitlement row in 0514 ───────────────────────────── */
  /** The smallest a single request of this type may be. */
  min_days_per_request: number;
  /** Null means no ceiling. */
  max_days_per_request: number | null;
  /** Null falls back to `leave_settings.min_notice_days`. */
  requires_notice_days: number | null;
  max_per_month: number | null;
  max_consecutive_days: number | null;
  /** Maternity and paternity. Null means everybody. */
  gender_restriction: string | null;
  /** How many unused days roll into the next leave year. 0518. */
  carry_forward_max: number;
}

export type LeavePolicyRow = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  is_default: boolean;
  is_active: boolean;
  /** Level 1 — `staff.reporting_head_id`. */
  requires_reporting_head_approval: boolean;
  /** Level 2 — `departments.head_staff_id`. */
  requires_department_head_approval: boolean;
  /** Level 3 — whoever holds `leave_management:approve`. */
  requires_hr_approval: boolean;
  min_notice_days: number;
  allow_half_day: boolean;
  allow_negative_balance: boolean;
  created_at: string;
  updated_at: string;
}

/** How a level of `leave_policy_approvers` finds the people who must sign off. */
export type LeaveApproverStrategy =
  /** The applicant's own, from `staff.reporting_head_id`. */
  | 'reporting_head'
  /** The head of the applicant's own department. */
  | 'department_head'
  /** The head of one chosen department, whoever is applying. */
  | 'named_department_head'
  /** Everybody holding a role — all of them must approve. */
  | 'role'
  /** One named person. */
  | 'staff'
  /** A grant, not a person: whoever holds `leave_management:approve`. */
  | 'hr';

/** `leave_policy_approvers` — the configured chain, one row per level (0262). */
export type LeavePolicyApproverRow = {
  id: string;
  school_id: string;
  policy_id: string;
  /** Contiguous from 1; the save action renumbers. */
  level: number;
  strategy: LeaveApproverStrategy;
  /** Set only when `strategy` is 'role'. */
  role_id: string | null;
  /** Set only when `strategy` is 'staff'. */
  staff_id: string | null;
  /** Set only when `strategy` is 'named_department_head'. */
  department_id: string | null;
  /** What happens when the level resolves to nobody. */
  on_unresolved: 'skip' | 'block';
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

export type LeavePolicyEntitlementRow = {
  id: string;
  school_id: string;
  policy_id: string;
  leave_type_id: string;
  /** The leave year this quota is for. Null is the standing one — see 0513. */
  calendar_id: string | null;
  annual_days: number;
  accrual: LeaveAccrual;
  carry_forward_max: number;
  min_days_per_request: number;
  max_days_per_request: number | null;
  /** Overrides the policy's `min_notice_days` for this type. */
  requires_notice_days: number | null;
  gender_restriction: string | null;
  /** Most days of this type in one calendar month. Null is no cap. */
  max_per_month: number | null;
  /** Longest single spell, in calendar days across the request. Null is no cap. */
  max_consecutive_days: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * One leave period, stated rather than derived.
 *
 * Until 0510 there was no such row: the year was computed from
 * `leave_settings`' start month every time it was needed, so changing that
 * setting silently re-labelled every balance already written. `leave_year` is
 * the label the ledger keys on, and `staff_leave_balances.leave_year` is a
 * foreign key into it.
 */
export type LeaveCalendarRow = {
  id: string;
  school_id: string;
  /** "2026-27" when the period crosses a new year, "2026" when it does not. */
  name: string;
  /** The calendar year the period OPENS in. Unique per school. */
  leave_year: number;
  starts_on: string;
  ends_on: string;
  /** Closed: every balance and encashment write into this year is refused. */
  is_closed: boolean;
  /** The year in force. At most one per school — an explicit choice, not a date test. */
  is_current: boolean;
  closed_at: string | null;
  closed_by: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * Who gets how many days of which leave type, in which leave year.
 *
 * Scope school/department/staff, narrowest wins. Replaces leave_policies +
 * leave_policy_entitlements + leave_policy_assignments. See 0514.
 */
export type LeaveGrantRow = {
  id: string;
  school_id: string;
  leave_type_id: string;
  /** The leave year this plan sits inside. Required since 0518. */
  calendar_id: string;
  /** What the school calls this plan — "Teaching CL", "Probation". */
  name: string;
  /** The plan's own window. Must lie inside the calendar's range. */
  effective_from: string;
  effective_to: string;
  scope: LeaveGrantScope;
  department_id: string | null;
  staff_id: string | null;
  annual_days: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/** Whose requests a chain is for. Narrowest wins — see 0516, widened by 0521. */
export type ApprovalLevelScope = 'school' | 'department' | 'staff';

/** Who signs a leave request off, in order. School-wide, a department's, or one person's. */
export type LeaveApprovalLevelRow = {
  id: string;
  school_id: string;
  scope: ApprovalLevelScope;
  /** Whose requests this chain is for. Null for the school-wide one. */
  scope_department_id: string | null;
  /**
   * Whose requests this chain is for, when it belongs to one person.
   *
   * NOT `staff_id` below — that is WHO SIGNS at a `staff` level. This is WHOSE
   * requests travel this chain. See 0521.
   */
  scope_staff_id: string | null;
  level: number;
  strategy: LeaveApproverStrategy;
  role_id: string | null;
  staff_id: string | null;
  /** Whose HEAD signs, for `named_department_head`. Not the same as scope. */
  target_department_id: string | null;
  on_unresolved: 'skip' | 'block';
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * What a holiday sitting beside leave is counted as.
 *
 * `holiday` is free, `leave` is charged to the balance, `absent` is charged to
 * neither — an absence is not leave. See 0519.
 */
export type HolidayBesideLeave = 'holiday' | 'leave' | 'absent';

/**
 * Which departments may earn compensatory off, and how much they may bank.
 *
 * No row means not enabled — comp off is an exception a school opts into, and
 * defaulting it on would hand every department a balance nobody decided to
 * give them. See 0522.
 */
export type CompOffDepartmentSettingRow = {
  id: string;
  school_id: string;
  department_id: string;
  is_enabled: boolean;
  /** Null is no ceiling. 0 is a real answer: enabled, may bank nothing. */
  max_limit: number | null;
  created_at: string;
  updated_at: string;
}

/** One closure somebody worked, and the day off it earned them. See 0522. */
export type CompOffCreditRow = {
  id: string;
  school_id: string;
  staff_id: string;
  /** The closure that was worked — the answer to "which Saturday was this for". */
  worked_on: string;
  days: number;
  note: string | null;
  granted_by: string | null;
  created_at: string;
}

export type LeaveSettingsRow = {
  school_id: string;
  /** 1-12. April (4) by default, which is the Indian norm. */
  leave_year_start_month: number;
  /** 1-28, so the opening day exists in every month. */
  leave_year_start_day: number;
  /** Null derives the close as one year less a day after the open. */
  leave_year_end_month: number | null;
  leave_year_end_day: number | null;
  /** SUPERSEDED by the three holiday rules below (0519). No longer read. */
  sandwich_rule: boolean;
  /* ── What a holiday beside leave counts as. 0519. ────────────────────────── */
  /** The closure immediately BEFORE the request starts. */
  holiday_preceding_leave: HolidayBesideLeave;
  /** The closure immediately AFTER it ends. */
  holiday_succeeding_leave: HolidayBesideLeave;
  /** Non-working days enclosed by leave on both sides. */
  holiday_between_leave: HolidayBesideLeave;
  /* ── Loss of pay. 0520. ──────────────────────────────────────────────────── */
  /** Let a request past the entitlement through, the excess unpaid. */
  allow_without_balance: boolean;
  /** Which leave type this school calls unpaid. Required for the above to act. */
  lwp_leave_type_id: string | null;
  /** A request bridging two closures is unpaid in full. */
  between_holidays_as_lwp: boolean;
  between_holidays_lwp_type_id: string | null;
  /** The leave type earned comp-off days are credited to. 0522. */
  comp_off_leave_type_id: string | null;
  notify_head_on_apply: boolean;
  notify_hr_on_apply: boolean;
  created_at: string;
  updated_at: string;
  /* ── Moved off leave_policies in 0514: one answer per school ─────────────── */
  allow_half_day: boolean;
  allow_negative_balance: boolean;
  min_notice_days: number;
}

export type LeavePolicyAssignmentRow = {
  id: string;
  school_id: string;
  staff_id: string;
  policy_id: string;
  effective_from: string;
  /** Null while open. Closed by `assign_leave_policy`, never by hand. */
  effective_to: string | null;
  assigned_by: string | null;
  created_at: string;
}

/**
 * The ledger. Five additive columns rather than one `remaining`, each with
 * exactly one writer — see 0161. `available` is not here because it is not
 * stored; read `vw_staff_leave_balances` for it.
 */
export type StaffLeaveBalanceRow = {
  id: string;
  school_id: string;
  staff_id: string;
  leave_type_id: string;
  /** The calendar year the leave year OPENS in. */
  leave_year: number;
  entitled: number;
  carried_forward: number;
  /** Signed: HR's correction, either way. */
  adjusted: number;
  availed: number;
  /** Days taken before this school came onto the system. Only `set_leave_opening` writes it. */
  opening_availed: number;
  encashed: number;
  created_at: string;
  updated_at: string;
}

/** `vw_staff_leave_balances` — the ledger with `available` resolved. */
export type StaffLeaveBalanceView = {
  id: string;
  school_id: string;
  staff_id: string;
  leave_type_id: string;
  leave_type_code: string;
  leave_type_name: string;
  leave_type_color: string;
  is_paid: boolean;
  counts_toward_balance: boolean;
  leave_year: number;
  entitled: number;
  carried_forward: number;
  adjusted: number;
  availed: number;
  encashed: number;
  /** Approved HERE, without the imported opening figure. */
  availed_here: number;
  opening_availed: number;
  /** entitled + carried_forward + adjusted - availed - opening_availed - encashed */
  available: number;
  updated_at: string;
}

/** The strategy that produced an approval row. Widened by 0262. */
export type LeaveApproverRole = LeaveApproverStrategy;
export type LeaveApprovalStatus = 'pending' | 'approved' | 'rejected' | 'skipped';

export type LeaveRequestApprovalRow = {
  id: string;
  school_id: string;
  leave_request_id: string;
  level: number;
  approver_role: LeaveApproverRole;
  /** Null at the `hr` level: that is a grant, not a named person. */
  approver_id: string | null;
  /** Which role a `role` row was resolved from, for the timeline's label. */
  role_id: string | null;
  status: LeaveApprovalStatus;
  decided_by: string | null;
  decided_at: string | null;
  note: string | null;
  created_at: string;
}

export type LeaveRequestRow = {
  id: string;
  school_id: string;
  staff_id: string;
  /** Snapshot of the applicant's reporting head at the moment of applying. */
  reporting_head_id: string | null;
  /**
   * The truth about which type this is. `leave_type` below is a denormalised
   * label kept in step by `submit_leave_request` — four screens read it, the
   * same way they read `staff.department`.
   */
  leave_type_id: string;
  /** The policy in force when they applied. Null on rows that predate 0161. */
  policy_id: string | null;
  leave_type: string;
  start_date: string;
  end_date: string;
  /** Whole days, mirroring `total_days`. Prefer `total_days`. */
  days: number;
  /** Chargeable days, halves included, as counted at submit time. */
  total_days: number;
  is_half_day: boolean;
  half_day_session: 'first_half' | 'second_half' | null;
  /** The approval level awaiting a decision; null once decided. */
  current_level: number | null;
  reason: string | null;
  status: LeaveStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  cancelled_at: string | null;
  /** The profile (sign-in) that cancelled it. 0645. */
  cancelled_by: string | null;
  cancel_reason: string | null;
  created_at: string;
  updated_at: string;
  /** How much of this request was unpaid because the balance ran out. 0520. */
  lwp_days: number;
}

/* -------------------------------------------------------------------------- */
/* Payroll (0163-0164)                                                        */
/* -------------------------------------------------------------------------- */

export type PayrollComponentKind = 'earning' | 'deduction';
/** How a component arrives at a number. See 0163. */
export type PayrollCalc = 'fixed' | 'percent_of_basic' | 'slab';

export type PayrollComponentRow = {
  id: string;
  school_id: string;
  code: string;
  name: string;
  description: string | null;
  kind: PayrollComponentKind;
  calc: PayrollCalc;
  value: number;
  /** Does attendance move it? False for a statutory deduction. */
  prorate: boolean;
  /**
   * Counts toward the daily rate for leave encashment and gratuity. Separate
   * from `in_gross`: a conveyance allowance is part of gross pay and not part
   * of what a leave day is worth.
   */
  in_encashment_base: boolean;
  in_gross: boolean;
  taxable: boolean;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export type PayrollComponentSlabRow = {
  id: string;
  school_id: string;
  component_id: string;
  from_amount: number;
  /** Null means "and above" — the open top band. */
  upto_amount: number | null;
  amount: number | null;
  percent: number | null;
  created_at: string;
}

export type PayrollSettingsRow = {
  school_id: string;
  lop_mode: 'proportionate' | 'percentage';
  lop_percent: number;
  period_basis: 'calendar' | 'working_days';
  rounding: 'none' | 'nearest' | 'up' | 'down';
  round_to: number;
  pay_day: number;
  /** Days a month is divided by for leave encashment. 30 by convention. */
  encashment_days_basis: number;
  gratuity_enabled: boolean;
  gratuity_min_years: number;
  /** 26 — the statutory working month the Gratuity Act divides by, not 30. */
  gratuity_days_basis: number;
  created_at: string;
  updated_at: string;
}

export type SalaryStructureRow = {
  id: string;
  school_id: string;
  staff_id: string;
  effective_from: string;
  /** Null means current. Closed by `save_salary_structure`, never by hand. */
  effective_to: string | null;
  /** Everything `percent_of_basic` is a percentage OF. */
  basic: number;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type SalaryStructureLineRow = {
  id: string;
  school_id: string;
  structure_id: string;
  component_id: string;
  /** Null means "whatever the component says" — not the same as zero. */
  amount: number | null;
  percent: number | null;
  created_at: string;
  updated_at: string;
}

export type PayrollCycleStatus = 'draft' | 'locked' | 'paid';

export type PayrollCycleRow = {
  id: string;
  school_id: string;
  /** Always the first of the month; normalised by trigger. */
  month: string;
  status: PayrollCycleStatus;
  period_start: string | null;
  period_end: string | null;
  note: string | null;
  generated_at: string | null;
  locked_at: string | null;
  locked_by: string | null;
  paid_at: string | null;
  paid_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type PayrollItemRow = {
  id: string;
  school_id: string;
  cycle_id: string;
  staff_id: string;
  structure_id: string | null;
  working_days: number;
  payable_days: number;
  lop_days: number;
  /** Days forgiven by hand; survives a re-run. */
  lop_waived: number;
  gross: number;
  deductions: number;
  net: number;
  note: string | null;
  created_at: string;
  updated_at: string;
}

export type PayrollItemLineRow = {
  id: string;
  school_id: string;
  item_id: string;
  component_id: string;
  /** Snapshotted, so a renamed component cannot restate an issued payslip. */
  code: string;
  label: string;
  kind: PayrollComponentKind;
  amount: number;
  in_gross: boolean;
  /** Entered for this month only; the run rebuilds its own lines around it. */
  is_manual: boolean;
  sort_order: number;
  created_at: string;
}

export type StaffLoanKind = 'loan' | 'advance';

export type StaffLoanRow = {
  id: string;
  school_id: string;
  staff_id: string;
  kind: StaffLoanKind;
  principal: number;
  instalment: number;
  /** Always the 1st of the month the first instalment falls due. */
  start_month: string;
  reason: string | null;
  status: 'active' | 'closed' | 'cancelled';
  approved_by: string | null;
  created_at: string;
  updated_at: string;
}

export type StaffLoanInstalmentRow = {
  id: string;
  school_id: string;
  loan_id: string;
  seq: number;
  due_month: string;
  amount: number;
  status: 'pending' | 'recovered' | 'waived';
  /** Which run took it. Null while pending — this is what makes a re-run safe. */
  cycle_id: string | null;
  recovered_at: string | null;
  created_at: string;
}

/** `vw_staff_loan_outstanding` — what is still owed, read from the schedule. */
export type StaffLoanOutstandingView = {
  loan_id: string;
  school_id: string;
  staff_id: string;
  kind: StaffLoanKind;
  principal: number;
  instalment: number;
  start_month: string;
  status: string;
  recovered: number;
  waived: number;
  outstanding: number;
  next_due: string | null;
}

/* -------------------------------------------------------------------------- */
/* Face attendance (0166)                                                     */
/*                                                                            */
/* Staff only, and deliberately so — a child's face needs verifiable PARENTAL */
/* consent, which is a different record from the one below. See the migration.*/
/* -------------------------------------------------------------------------- */

export type FaceEnrolmentStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'replaced'
  | 'withdrawn';

export type FaceCheckResult =
  | 'match'
  | 'no_match'
  | 'no_face'
  | 'many_faces'
  | 'liveness_failed'
  | 'poor_quality'
  | 'not_enrolled'
  | 'pending'
  | 'skipped';

export type FaceSettingsRow = {
  school_id: string;
  is_enabled: boolean;
  /** SERVER SIDE ONLY. Never send this to a client — see 0166's header. 0.70 since 0646. */
  match_threshold: number;
  require_liveness: boolean;
  retention_days: number;
  consent_version: string;
  /** Fixed at three poses since 0646 — front, left, right. No longer set from the form. */
  required_samples: number;
  /** 0646: each of the three registration photos must reach this (0.40). */
  capture_min_quality: number;
  /** 0646: the front photo, which every check is measured against first (0.70). */
  front_min_quality: number;
  /** 0646: the front must agree with the weaker side at least this well to approve (0.55). */
  enrolment_min_agreement: number;
  /** 0646: a punch from a web browser. Off by default; narrowed per person. */
  web_punch_allowed: boolean;
  /** 0646: refuse a punch from off campus. Needs the campus point set. */
  location_required: boolean;
  campus_latitude: number | null;
  campus_longitude: number | null;
  campus_radius_m: number;
  /** 0646: a fix vaguer than this is "cannot tell", which refuses rather than guesses. */
  max_accuracy_m: number;
  created_at: string;
  updated_at: string;
}

export type FaceEnrolmentRow = {
  id: string;
  school_id: string;
  staff_id: string;
  /** The old descriptor column (0174). Nothing writes it; 0646's is `descriptor`. */
  embedding: string | null;
  /**
   * 0646: the 192 numbers of the clearest capture. Never select this into a
   * page — it is biometric data, and nothing on a screen needs it.
   */
  descriptor: number[] | null;
  descriptor_model: string | null;
  /** 0646: which pose `descriptor` and `selfie_path` came from. */
  angle: string | null;
  /** 0646: the lowest agreement between any two of the three poses. */
  self_similarity: number | null;
  model_version: string | null;
  quality_score: number | null;
  /** A path in the PRIVATE `face-captures` bucket. */
  selfie_path: string | null;
  /** Not null by design: an enrolment without recorded consent is a problem. */
  consent_given_at: string;
  consent_version: string;
  retain_until: string | null;
  status: FaceEnrolmentStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  enrolled_by: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * One photograph of an enrolment. The three registration poses, plus (0646)
 * `look` — one the person added themselves, glasses usually — and `auto`, one
 * learned from a confident match.
 */
export type FaceEnrolmentSampleAngle = 'front' | 'left' | 'right' | 'up' | 'down' | 'look' | 'auto';

export type FaceEnrolmentSampleRow = {
  id: string;
  school_id: string;
  enrolment_id: string;
  angle: FaceEnrolmentSampleAngle;
  selfie_path: string | null;
  embedding: string | null;
  /** 0646. Never select this into a page. */
  descriptor: number[] | null;
  descriptor_model: string | null;
  quality_score: number | null;
  captured_at: string;
  /** 0646: the check an `auto` sample was learned from. */
  learned_from: string | null;
  created_at: string;
}

/** Which surface took the photograph. A check from one cannot be spent on another. */
export type FaceSurface = 'handset' | 'web' | 'kiosk';

/** What carried a match: the registration poses, a look, a learned sample, or the kiosk. */
export type FaceMatchedBy = 'registration' | 'look' | 'auto' | 'kiosk';

export type FaceVerificationRow = {
  id: string;
  school_id: string;
  staff_id: string;
  enrolment_id: string | null;
  /** The punch this produced. Null for a refusal. */
  punch_id: string | null;
  result: FaceCheckResult;
  matched: boolean | null;
  score: number | null;
  /** The threshold in force at the time, so a later change cannot restate it. */
  threshold_used: number | null;
  liveness_passed: boolean | null;
  faces_found: number | null;
  selfie_path: string | null;
  captured_at: string;
  latitude: number | null;
  longitude: number | null;
  /** 0646: how vague the fix was, in metres. */
  accuracy_m: number | null;
  device_hash: string | null;
  device_label: string | null;
  /** 0646. */
  descriptor_model: string | null;
  surface: FaceSurface;
  /** 0646: spent — one check buys one punch. */
  consumed_at: string | null;
  /** 0646: the score against the registration poses alone. */
  registration_score: number | null;
  matched_by: FaceMatchedBy | null;
  /** 0646: the door kiosk that took it, for `surface = 'kiosk'`. */
  kiosk_id: string | null;
  created_at: string;
}

/**
 * 0646: one person who differs from the school's face settings. No row means
 * "the school's setting".
 */
export type FaceStaffOptionRow = {
  school_id: string;
  staff_id: string;
  /** `always` gives a desk punch with the school's switch off; `never` takes it away. */
  web_punch: 'default' | 'always' | 'never';
  /** False keeps this person out of the door kiosk's search. */
  use_kiosk: boolean;
  updated_by: string | null;
  updated_at: string;
}

/** 0646: what the approval queue needs to judge one live enrolment. */
export type FaceEnrolmentReviewRow = {
  enrolment_id: string;
  /** The side pose the front agrees with least, and how well. */
  weakest_angle: string | null;
  agreement: number | null;
  /** The school's `enrolment_min_agreement` — below it, approval is refused. */
  bar: number | null;
  looks: number;
  /** Samples learned from confident matches. */
  learned: number;
  learned_last: string | null;
  /** For a waiting enrolment: the closest approved face of somebody ELSE, at or above 0.72. */
  lookalike_staff_id: string | null;
  lookalike_name: string | null;
  lookalike_score: number | null;
}

/* -------------------------------------------------------------------------- */
/* Encashment and settlement (0167)                                           */
/* -------------------------------------------------------------------------- */

export type LeaveEncashmentRow = {
  id: string;
  school_id: string;
  staff_id: string;
  leave_type_id: string;
  leave_year: number;
  days: number;
  rate_per_day: number;
  amount: number;
  /** Where the money went out. Both null while it is only approved. */
  payroll_item_id: string | null;
  settlement_id: string | null;
  status: 'approved' | 'paid' | 'cancelled';
  note: string | null;
  approved_by: string | null;
  created_at: string;
}

export type SettlementStatus = 'draft' | 'approved' | 'paid';

export type StaffSettlementRow = {
  id: string;
  school_id: string;
  staff_id: string;
  exit_id: string | null;
  last_working_day: string;
  status: SettlementStatus;
  gross: number;
  deductions: number;
  net: number;
  /** Years of continuous service, as `compute_settlement` worked it out. */
  service_years: number | null;
  note: string | null;
  computed_at: string | null;
  approved_at: string | null;
  approved_by: string | null;
  paid_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type StaffSettlementLineRow = {
  id: string;
  school_id: string;
  settlement_id: string;
  kind: PayrollComponentKind;
  code: string;
  label: string;
  amount: number;
  /** `manual` is the one a recompute leaves alone. */
  source: 'computed' | 'salary' | 'leave_encashment' | 'gratuity' | 'loan' | 'manual';
  note: string | null;
  sort_order: number;
  created_at: string;
}

/** The four conditions 0079 can actually enforce. */
export type AdmissionValidations = {
  require_fee?: boolean;
  require_documents?: boolean;
  require_marks?: boolean;
  require_custom_fields?: boolean;
};

export type AdmissionSettingsRow = {
  school_id: string;
  enquiry_prefix: string;
  enquiry_next: number;
  application_prefix: string;
  application_next: number;
  admission_prefix: string;
  admission_next: number;
  receipt_prefix: string;
  receipt_next: number;
  number_padding: number;
  /** The public admission form. Off until a school deliberately opens it. */
  portal_enabled: boolean;
  /**
   * On: an online enquiry waits for staff to approve it before the family can
   * fill the application, and approval is what issues their login. Off: the
   * parent carries straight on from enquiry to application.
   */
  portal_requires_approval: boolean;
  /** How long an issued portal login stays usable. */
  portal_login_days: number;
  portal_intro: string | null;
  portal_thank_you: string | null;
  portal_closes_on: string | null;
  /**
   * Stages this school does not run. Records cannot be moved into one, and the
   * pipeline does not draw it. Never holds `enquiry` or `confirmation` — a
   * CHECK in 0078 refuses both, since one is where records begin and the other
   * is where the student record is made.
   */
  skipped_stages: AdmissionStage[];
  /**
   * The stages a NEW record may be created at. Always contains `enquiry` — a
   * CHECK in 0082 refuses a list without it, since a pipeline a record cannot
   * begin at is a pipeline nothing enters. A stage listed here that the school
   * does not run is ignored rather than refused.
   */
  entry_stages: AdmissionStage[];
  /** Off makes `entry_stages` advisory: every candidate starts at enquiry. */
  direct_entry_enabled: boolean;
  /** Stage-change conditions this school enforces. See migration 0079. */
  validations: AdmissionValidations;
  /** Online-admission switches that do not change what the database accepts. */
  options: Record<string, boolean | string | null>;
  /**
   * Fields the counter's quick-add form repeats from the enquiry form, as
   * `source:key` — the same identity the Form fields editor ticks them by
   * (0246). `[]` means the school has not chosen and the application's default
   * set applies; see `resolveQuickAddKeys`.
   */
  quick_add_fields: string[];
  portal_opens_on: string | null;
  updated_at: string;
}

/**
 * An applicant's temporary sign-in. Never holds a passcode — `secret_hash` is
 * bcrypt, and the plaintext exists exactly once, on the screen of whoever
 * issued it.
 */
export type AdmissionPortalCredentialRow = {
  id: string;
  school_id: string;
  enquiry_id: string;
  /** The enquiry reference, denormalised so sign-in is one lookup. */
  login_id: string;
  secret_hash: string;
  issued_at: string;
  issued_by: string | null;
  last_used_at: string | null;
  /** Set to switch the login off without destroying the passcode in use. */
  revoked_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
  /** 0045: when it stops working. Null for credentials issued before that. */
  expires_at: string | null;
  approved_at: string | null;
  approved_by: string | null;
}

export type AdmissionPortalSessionRow = {
  id: string;
  school_id: string;
  enquiry_id: string;
  token_hash: string;
  created_at: string;
  expires_at: string;
  revoked_at: string | null;
  ip_hash: string | null;
}

export type AdmissionEnquiryRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  enquiry_no: string | null;
  application_no: string | null;
  admission_no: string | null;
  student_name: string;
  parent_name: string | null;
  phone: string | null;
  email: string | null;
  class_applied: string | null;
  section: string | null;
  /* 0033: the identifiers. `class_applied`/`section` stay as the text a parent
   * wrote — it is what the printed form shows — but capacity, quota and merit
   * all resolve against these. */
  class_id: string | null;
  section_id: string | null;
  source: string | null;
  status: AdmissionStage;
  /** Why the record was last moved BACK a stage. Required by the guard trigger. */
  stage_change_reason: string | null;
  outcome: AdmissionOutcome | null;
  dob: string | null;
  gender: string | null;
  address: string | null;
  previous_school: string | null;
  follow_up_date: string | null;
  notes: string | null;
  date_of_admission: string | null;
  student_id: string | null;
  /**
   * Set by `portal_submit_enquiry` and by nothing else. `source` carries
   * 'website' too, but staff can edit that — a record that arrived from the
   * internet is a different thing to audit than one typed at the counter.
   */
  submitted_online: boolean;
  submitted_at: string | null;
  /**
   * What was agreed about money and the bus before the seat was offered (0499).
   *
   * Held on the enquiry rather than written through, because until
   * `confirm_admission` runs there is no student row to hang any of it on. All
   * four are carried across in that one transaction: the category onto
   * `students.fee_category_id`, the heads into `student_optional_fees`, the
   * stop into `transport_assignments`.
   *
   * An empty `optional_fee_type_ids` is a decision — "they took none" — and
   * not a gap. A null `transport_stop_id` is the same: this child does not ride.
   */
  fee_category_id: string | null;
  optional_fee_type_ids: string[];
  transport_stop_id: string | null;
  transport_direction: TransportDirection | null;
  details: DetailsBag;
  custom_fields: CustomFieldValues;
  created_at: string;
  updated_at: string;
}

/**
 * What a clerk typed on the preview of an admission form (0255).
 *
 * One row per applicant per design. Not a register — an admission form is
 * printed rather than issued, and carries no number to be answerable for.
 */
export type AdmissionFormAnswerRow = {
  id: string;
  school_id: string;
  enquiry_id: string;
  template_id: string;
  /** Keyed by the template token each answer fills, as `issued_documents.fields` is. */
  fields: DetailsBag;
  updated_by: string | null;
  updated_at: string;
}

export type AdmissionDocumentRow = {
  id: string;
  school_id: string;
  name: string;
  is_required: boolean;
  class_names: string[];
  sort_order: number;
  created_at: string;
}

/**
 * The age a class admits. See migration 0081.
 *
 * `dob_from` and `dob_to` are INCLUSIVE at both ends — a child born exactly on
 * either date is accepted. Named for that rather than "born after"/"born
 * before", which are strict when read literally and are not what a school
 * publishing a window means.
 */
/* -------------------------------------------------------------------------- */
/* Staff attendance and biometric terminals (0085)                            */
/* -------------------------------------------------------------------------- */

/**
 * A terminal on a wall. `secret` never reaches the browser — see 0085: on most
 * eSSL firmware the path is fixed and cannot carry it, so pre-registration of
 * the serial is the real gate and this is the belt for firmware that can.
 */
export type BiometricDeviceRow = {
  id: string;
  school_id: string;
  serial_no: string;
  label: string;
  secret: string;
  is_active: boolean;
  last_seen_at: string | null;
  last_punch_at: string | null;
  punch_count: number;

  /**
   * Read off the handshake and the INFO reply, never typed by a school (0090).
   * Null until the terminal has said so itself — which is honest, and better
   * than a form asking an office to copy its own firmware version off a menu.
   */
  device_name: string | null;
  firmware: string | null;
  user_count: number | null;
  fingerprint_count: number | null;
  face_count: number | null;
  last_sync_at: string | null;

  /**
   * What this terminal is told to do, handed over in the handshake (0097).
   *
   * Per device rather than per school on purpose: two terminals in one building
   * are routinely on different networks — the gate on a dongle, the office on
   * fibre — and the poll interval that keeps one alive floods the other.
   */
  poll_seconds: number;
  error_delay_seconds: number;
  realtime: boolean;
  /**
   * Whether the terminal may upload its users and biometric templates. Off is a
   * school saying fingerprint data should not leave the wall; punches still come
   * either way, because that is the register.
   */
  accept_user_sync: boolean;
  /**
   * Hours pushed to the device clock, or null to leave it alone — which is the
   * default and almost always right. 0090 sent 8 (China) to every terminal, and
   * the device clock is what decides which DAY a punch belongs to.
   */
  timezone_offset: number | null;
  transaction_interval: number;

  created_at: string;
  updated_at: string;
}

/**
 * The number a terminal knows somebody by, mapped to who they actually are.
 *
 * Exactly one of `staff_id` / `student_id` is set — 0086 enforces it. A PIN is
 * a single flat namespace on the device, so it cannot mean a teacher and a
 * child at once without the punch being filed against whichever row was read
 * first.
 */
export type BiometricEnrolmentRow = {
  id: string;
  school_id: string;
  staff_id: string | null;
  student_id: string | null;
  /** Allocated by `next_biometric_pin` since 0264, never typed by a school. */
  device_pin: string;
  created_at: string;
}

/**
 * One stretch of a terminal being online (0266).
 *
 * `last_seen_at` on the device answers "is it up now" and nothing else — it is
 * overwritten every ten seconds, so by the following morning an outage has left
 * no trace. This is the history behind it: one row per stretch of being
 * connected, opened on the first heartbeat and closed at the LAST one before
 * the silence.
 *
 * That last part is the load-bearing bit. These devices cannot say goodbye —
 * there is no disconnect in the protocol — so `offline_at` is always "we know
 * it was alive up to here", discovered when it comes back, never "when somebody
 * noticed". A session that stays open for a device that never returns is read
 * as "offline since its last heartbeat", which is exactly what is known.
 */
export type BiometricDeviceConnectionRow = {
  id: string;
  school_id: string;
  device_id: string;
  online_at: string;
  /** Still-alive-as-of, updated every poll. Not the same as `offline_at`. */
  last_seen_at: string;
  /** Null while it is still talking. */
  offline_at: string | null;
  /** `switched_off` is a decision somebody made; `silence` is a fault. */
  ended_by: 'silence' | 'switched_off' | null;
  polls: number;
  created_at: string;
}

/**
 * Which people belong on this school's terminals (0264).
 *
 * The row's absence is meaningful: a school that has not configured device sync
 * has no row here, and every trigger in 0264 reads this table first and returns
 * when it finds nothing. `staff_group_id` null is NOT "unset" — it means the
 * whole active roll, which is what a small school wants and what it would
 * otherwise have to express as a group containing everybody.
 */
export type BiometricSyncSettingsRow = {
  school_id: string;
  staff_group_id: string | null;
  /** Keep the terminals in step as people join, without anybody pressing sync. */
  auto_enrol: boolean;
  /** Take somebody off the terminals when they stop being active staff. */
  revoke_on_exit: boolean;
  /** Where allocation starts when the school has nothing enrolled yet. */
  pin_start: number;
  /**
   * How many fingerprints one person may hold on a terminal (0265).
   *
   * 1 by design. A face is a different credential and is never capped by this —
   * somebody may be recognised by both, and usually should be.
   */
  fingerprint_limit: number;
  /** On: a surplus finger is queued for removal the moment a device reports it. */
  enforce_fingerprint_limit: boolean;
  last_sync_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * One person holding more fingers than the school allows them (0265).
 *
 * Keyed on the PIN rather than the person because that is what the hardware
 * reports, and a surplus finger on a PIN nobody has mapped is still a finger
 * that opens the gate. `fingerprints` is the MAXIMUM across terminals, not the
 * sum — the same two fingers on three devices is two fingers.
 */
export type BiometricFingerSurplusRow = {
  school_id: string;
  device_pin: string;
  fingerprints: number;
  /** How many are over the limit. Always at least 1 for a row that exists. */
  surplus: number;
}

/* -------------------------------------------------------------------------- */
/* Talking back to the terminals (0090)                                       */
/* -------------------------------------------------------------------------- */

/**
 * One instruction waiting for a terminal to ask for it.
 *
 * Nothing here can open a connection to a device: it sits on the school's LAN
 * with no listening port and polls `getrequest` every few seconds. So every
 * instruction is a row that waits, and the queue being a table is what lets the
 * office see six people still queued for a terminal nobody has plugged in.
 *
 * `body` is the exact line the device will be handed, stored rather than
 * rebuilt — see 0090's header. `cmd_no` is the small integer the firmware
 * echoes back, and the only thing a reply can be joined on.
 */
export type BiometricCommandRow = {
  id: string;
  school_id: string;
  device_id: string;
  cmd_no: number;
  kind:
    | 'push_user'
    | 'delete_user'
    | 'query_user'
    | 'query_templates'
    | 'check'
    | 'info'
    | 'clear_users'
    | 'reboot'
    /** Puts a stored fingerprint or face back onto a terminal — see 0096. */
    | 'push_template'
    /** Takes one surplus finger off a terminal — the one-finger rule, 0265. */
    | 'delete_template';
  body: string;
  device_pin: string | null;
  enrolment_id: string | null;
  status: 'pending' | 'sent' | 'done' | 'failed';
  attempts: number;
  sent_at: string | null;
  replied_at: string | null;
  /** eSSL's `Return=`. 0 is success; the rest are the device's own numbers. */
  return_code: number | null;
  reply: string | null;
  created_by: string | null;
  created_at: string;
}

/**
 * One PIN, on one terminal, as far as this ERP knows.
 *
 * `enrolment_id` is nullable and that is the point: a PIN the device reports
 * which nobody here has mapped is either somebody enrolled by hand and never
 * recorded, or a finger that opens the gate and belongs to nobody.
 *
 * `pushed_at` and `confirmed_at` stay apart on purpose. Pushed with nothing
 * confirmed behind it is the state worth seeing, and one "synced" flag would
 * erase exactly that.
 */
export type BiometricDeviceUserRow = {
  id: string;
  school_id: string;
  device_id: string;
  enrolment_id: string | null;
  device_pin: string;
  /** As the DEVICE reports it, which is not always what was sent. */
  name_on_device: string | null;
  privilege: number | null;
  card_no: string | null;
  has_password: boolean;
  /** Maintained by trigger from `biometric_credentials`. Never written by hand. */
  fingerprints: number;
  faces: number;
  palms: number;
  photos: number;
  pushed_at: string | null;
  confirmed_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * A fingerprint or a face, as the device stores it.
 *
 * `template` is present here because the ingest route writes it, but selecting
 * it as an authenticated client FAILS — 0090 revokes the table grant and hands
 * back every column except this one. That is deliberate: a `select('*')` on
 * this table should break loudly rather than quietly ship biometric data into a
 * page payload. Name your columns, and leave this one out.
 */
export type BiometricCredentialRow = {
  id: string;
  school_id: string;
  device_id: string;
  device_pin: string;
  kind: 'fingerprint' | 'face' | 'palm' | 'vein' | 'iris' | 'photo';
  finger_index: number;
  template: string | null;
  size: number | null;
  valid: boolean;
  version: string | null;
  captured_at: string;
  updated_at: string;
}

/**
 * One row per staff member per date. `first_in`, `last_out` and `punches` are
 * maintained by trigger from the punches themselves and are never written by
 * hand — a day that disagrees with its own punches has no defensible answer.
 */
export type StaffAttendanceDayRow = {
  id: string;
  school_id: string;
  staff_id: string;
  date: string;
  first_in: string | null;
  last_out: string | null;
  punches: number;
  status: 'present' | 'absent' | 'leave' | 'holiday';
  remark: string | null;
  marked_by: string | null;
  /**
   * The derived half — 0382. Every one of these is written by the BEFORE
   * trigger from the punches and the shift in force on this date, and none of
   * them has a write path from the application. Sending one in an insert is
   * silently overwritten, which is the intended outcome.
   */
  shift_id: string | null;
  /** What this person was due to do on THIS date, kept so a later shift edit cannot rewrite it. */
  expected_in: string | null;
  expected_out: string | null;
  late_minutes: number | null;
  early_minutes: number | null;
  /** First to last, less the shift's break. Null with one punch or none. */
  worked_minutes: number | null;
  is_weekly_off: boolean;
  /**
   * 1, 0.5 or 0 — how much of a working day this came to.
   *
   * Null means the question does not apply: a holiday, a weekly off, or a day
   * with no shift to judge against. Null is NOT zero, and a reader that sums it
   * as zero reports absences nobody took.
   */
  day_value: number | null;
  /** Which of the school's own staff statuses was picked — 0627. Null for a built-in mark. */
  status_type_id: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * A duty shift — 0382.
 *
 * The three `min_*`/`half_day_after_*` thresholds are nullable and null means
 * "form no opinion". A school that fills in only the times gets late marking
 * and nothing else, which is the right default for a terminal configured to
 * take a single daily punch: it reports first and last as the same event, so
 * there are no hours to judge and deducting against them would be invention.
 */
export type StaffShiftRow = {
  id: string;
  school_id: string;
  name: string;
  /** `HH:MM:SS`, on the school's wall clock. */
  starts_at: string;
  ends_at: string;
  grace_in_minutes: number;
  grace_out_minutes: number;
  break_minutes: number;
  min_full_day_minutes: number | null;
  min_half_day_minutes: number | null;
  half_day_after_late_minutes: number | null;
  /** 0 is Sunday, matching `extract(dow …)` so nothing has to translate. */
  weekly_offs: number[];
  is_active: boolean;
  is_default: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * Who is on which shift, and from when — 0382.
 *
 * `weekday` null is the standing answer; 0-6 narrows it to one day and beats
 * the general row for that date. That is how "and a short Saturday" is said
 * without a second table.
 */
export type StaffShiftAssignmentRow = {
  id: string;
  school_id: string;
  staff_id: string;
  shift_id: string;
  weekday: number | null;
  effective_from: string;
  /** Null while it is the standing answer. Set when it hands over. */
  effective_to: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A claim about a moment. Append-only: 0085 drops the update and delete policies. */
export type StaffAttendancePunchRow = {
  id: string;
  school_id: string;
  staff_id: string;
  day_id: string | null;
  /** The day `day_id` sits in. 0423 partitioned `staff_attendance_days` by date, and
   *  a foreign key into a partitioned table has to carry its partition key. Written
   *  by the trigger alongside `day_id`; never set it by hand. */
  day_date: string | null;
  punched_at: string;
  received_at: string;
  clock_skew_seconds: number | null;
  punch_type: 'in' | 'out' | 'break_out' | 'break_in' | 'unknown';
  verify_mode: string | null;
  device_id: string | null;
  device_serial: string | null;
  device_pin: string | null;
  source: 'device' | 'manual';
  note: string | null;
  created_by: string | null;
  created_at: string;
}

export type AdmissionAgeCriteriaRow = {
  id: string;
  school_id: string;
  class_id: string;
  dob_from: string | null;
  dob_to: string | null;
  /** The same window as an age in years, against `options.age_reference`. */
  min_age: number | null;
  max_age: number | null;
  created_at: string;
  updated_at: string;
}

export type AdmissionEnquiryDocumentRow = {
  id: string;
  school_id: string;
  enquiry_id: string;
  document_id: string | null;
  name: string;
  status: DocumentStatus;
  file_url: string | null;
  updated_at: string;
}

export type AdmissionFollowupRow = {
  id: string;
  school_id: string;
  enquiry_id: string;
  stage: string | null;
  followed_on: string;
  next_followup_date: string | null;
  remark: string | null;
  created_by: string | null;
  created_at: string;
}

export type AdmissionExamSubjectRow = {
  id: string;
  school_id: string;
  class_name: string;
  /** 0033. Nullable while a school still has papers keyed only by class name. */
  class_id: string | null;
  subject_name: string;
  duration: string | null;
  max_marks: number;
  pass_marks: number;
  sort_order: number;
  created_at: string;
}

/**
 * One entrance mark. Replaces `details -> 'evaluation' -> 'marks'`, which could
 * not be indexed, could not be constrained to the paper's total, and orphaned
 * every mark silently when a subject was renamed.
 */
export type AdmissionExamMarkRow = {
  id: string;
  school_id: string;
  enquiry_id: string;
  subject_id: string;
  marks_obtained: number | null;
  is_absent: boolean;
  /** The paper's total AT ENTRY TIME, so raising it later cannot rewrite history. */
  max_marks: number;
  remark: string | null;
  entered_by: string | null;
  entered_at: string;
  updated_at: string;
};

export type AdmissionHistoryRow = {
  id: string;
  school_id: string;
  enquiry_id: string;
  event: string;
  detail: string | null;
  changes: Record<string, { old: Json; new: Json }> | null;
  actor: string | null;
  created_at: string;
}

/**
 * How an application fee may be paid (0249).
 *
 * `online` and `both` are refused by a trigger unless the school has a live
 * payment gateway — a setting that promises a capability the tenant has not
 * configured is a promise made to a parent who is not in the room.
 */
export type FeePaymentMode = 'offline' | 'online' | 'both';

export type ApplicationFeeRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  name: string;
  amount: number;
  /** NULL means "collect whenever" — otherwise the stage that demands it. */
  collect_at_stage: AdmissionStage | null;
  payment_mode: 'offline' | 'online' | 'both';
  /**
   * Which of the school's accounts this fee's money belongs to — see 0312.
   *
   * Null means the school default, which is what every fee was before. Stamped
   * onto the receipt at the counter; once an applicant can be charged online it
   * is also the account whose linked settlement destination (0310) the payment
   * splits into, because destinations attach to banks.
   */
  bank_account_id: string | null;
  created_at: string;
  updated_at: string;
}

export type FeeReceiptRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  class_id: string | null;
  enquiry_id: string | null;
  student_id: string | null;
  receipt_no: string | null;
  fee_for: string;
  amount: number;
  payment_mode: PaymentMode;
  reference_no: string | null;
  bank_account_id: string | null;
  remark: string | null;
  /** How much of `amount` was late fee rather than fee. Since 0064. */
  fine_amount: number;
  /**
   * What the concessions took off what this receipt settled (0542).
   *
   * NOT part of `amount` — nobody handed it over. A denormalised sum of the
   * allocations, written once by the action that took the money and never
   * recomputed, so a reprint states the discount as it stood on the day.
   */
  concession_amount: number;
  /**
   * The school's own names for the schemes that discounted it, frozen at
   * collection (0542). Empty for a family with no concession, and on every
   * receipt written before 0542.
   */
  concession_names: string[];
  /**
   * The cheque was returned by the bank (0179). Set alongside `deleted_at` — a
   * bounce is a cancellation with a reason nobody at the school chose, and this
   * is what tells the register the two apart.
   */
  bounced_at: string | null;
  /**
   * The number on the cancellation note handed to the family (0276).
   *
   * Stamped by a trigger the first time `deleted_at` is set — by a cancellation
   * or by a bounce — and never overwritten, so a receipt cancelled twice keeps
   * one note. Null on every live receipt, and on every receipt cancelled before
   * 0276: those were voided with no paper to hand over, which is the gap this
   * closes.
   */
  cancellation_no: string | null;
  /** Set when this receipt settles an admission application fee (0235). */
  application_fee_id: string | null;
  /**
   * The single head this receipt settles, or null when it settles more than
   * one — see migration 0132.
   *
   * Written by the application at insert, not derived: the numbering trigger
   * fires before `fee_receipt_allocations` exist, so it cannot work this out
   * for itself. Null falls to the class or school-wide receipt book.
   */
  primary_fee_type_id: string | null;
  /**
   * The receipt design this receipt was issued from (0557).
   *
   * Stamped by `assign_receipt_no` at insert, from the same resolver that
   * decides which design PRINTS it. Recorded rather than recomputed because
   * the resolver reads the CURRENT mapping — asking it after a re-map would
   * report the design a receipt would resolve to now, not the one it came off,
   * and the rule that reads this exists to stop exactly that re-map.
   *
   * Null on receipts predating 0557 for which no design resolves at all.
   */
  template_id: string | null;
  /**
   * The day the money arrived, as `yyyy-MM-dd` (0277).
   *
   * What the receipt prints, what the day book counts and what a collection
   * report groups by. Distinct from `created_at`, which is when the ROW was
   * written and which nobody at a counter can move — keeping both is what makes
   * a back-dated receipt visible AS back-dated rather than indistinguishable
   * from one entered on the day.
   */
  paid_on: string;
  /**
   * The date written on the instrument itself (0278) — the cheque date, the
   * draft date, the value date of a transfer. Null for cash and for anything
   * with no date of its own.
   */
  instrument_date: string | null;
  /**
   * The OTHER party's bank (0278): who the cheque is drawn on, who issued the
   * draft. Where the money landed is `bank_account_id`, a different question.
   */
  instrument_bank: string | null;
  /**
   * The pooled cheque or draft this receipt was drawn against (0279).
   *
   * Null for every payment taken as its own instrument, which is nearly all of
   * them. When it is set, the three columns above are COPIES of the
   * instrument's — maintained by trigger, so nothing that reads a reference off
   * a receipt has to learn about `fee_instruments` — and the row's share of the
   * cheque is what `fee_instruments.utilised_amount` is counting.
   */
  instrument_id: string | null;
  /**
   * How much of `amount` the school is HOLDING rather than earning (0281).
   *
   * Equal to `amount` on a pure wallet deposit, a part of it when a clerk parks
   * the change off an ordinary payment, and zero on every other receipt in the
   * product — which is every row written before 0281.
   *
   * ── The rule every money figure has to follow ─────────────────────────────
   * Fee income is `amount - wallet_credit`. `amount` on its own is what reached
   * the drawer, which is what the day book counts and what the deposit slip
   * says; it is NOT what the school has earned, because a deposit is a
   * liability until a fee is settled out of it. Two different questions, two
   * different figures, and the pair of them is why this is a column on the
   * receipt rather than a flag with a ledger to reconcile against.
   *
   * Frozen once posted: the passbook line was written from this number, and a
   * receipt that has moved a wallet refuses to have its amount or mode changed.
   */
  wallet_credit: number;
  /**
   * The number on the wallet deposit receipt (0283).
   *
   * Stamped on insert when the WHOLE receipt is held (`wallet_credit = amount`)
   * and never otherwise: a payment that merely parks its change is a fee
   * receipt with a line about the change, not a deposit, and issuing a second
   * numbered document for the tail of an ordinary payment would put two papers
   * in a parent's hand for one transaction.
   *
   * Sits BESIDE `receipt_no`, which a deposit also keeps — two papers off one
   * row, as with `cancellation_no`. Null on every other receipt, and on every
   * row written before 0283.
   */
  wallet_no: string | null;
  /**
   * The bulk upload that wrote this receipt, when one did (0381).
   *
   * Null on every receipt taken at the counter — which is nearly all of them —
   * and null on every bulk receipt written before 0381, because the link did not
   * exist to record. Stamped once, when the upload's history row is archived,
   * and never moved.
   *
   * It exists so an upload can be taken back as a batch. A bulk collection is
   * the one act at the counter that can be wrong forty times in one click, and
   * without this the only trace tying those forty receipts together is a
   * `created_at` within the same minute — which is an inference, not a fact, and
   * nothing should strike forty receipts on the strength of one.
   */
  bulk_run_id: string | null;
  created_by: string | null;
  created_at: string;
  deleted_at: string | null;
  deleted_by: string | null;
}

/**
 * One cheque or demand draft the school is physically holding (0279).
 *
 * ── Why an instrument is a row at all ──────────────────────────────────────
 * Because one cheque routinely pays for more than one child. A parent with
 * three at the school writes one cheque; the counter owes three receipts; and
 * until this table existed each of those receipts carried its own copy of the
 * same cheque number, which the school's own "no reference twice" rule then
 * refused. The instrument is the thing the school holds, receipts point at it,
 * and it outlives any of them.
 *
 * `utilised_amount` and `balance_amount` are never written by the application:
 * the first is recomputed from the live receipts by trigger and the second is
 * generated from it, so "what is left on this cheque" has exactly one answer.
 */
export type FeeInstrumentRow = {
  id: string;
  school_id: string;
  /** What the office quotes. Stamped from the school's `reconciliation` series. */
  reco_no: string;
  /** Only the two modes a school holds one piece of paper for. */
  payment_mode: 'cheque' | 'dd';
  reference_no: string;
  instrument_date: string | null;
  /** The OTHER party's bank — drawn on, or issuing. */
  instrument_bank: string | null;
  /** The school's account it is banked into. */
  bank_account_id: string | null;
  /** The face value written on the instrument. */
  amount: number;
  /** Sum of the live receipts drawn on it. Trigger-maintained; read only. */
  utilised_amount: number;
  /** `amount - utilised_amount`, generated. Read only. */
  balance_amount: number;
  remark: string | null;
  /** Set when nothing more may be drawn — a bounce, or a residue nobody will claim. */
  closed_at: string | null;
  closed_by: string | null;
  close_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * What a head does about the school's tax rule. See migration 0270, and
 * `@/features/fees/tax-policy` for how the three resolve to a rate.
 *
 * Restated here rather than imported: this file is the database's contract and
 * must not depend on a feature module, which is the same reason `FeeNature`
 * and `FeeColour` are declared below rather than pulled from the fee schemas.
 */
export type HeadTaxMode = 'default' | 'exempt' | 'custom';

/**
 * What a head IS, as distinct from how often it repeats. `is_recurring` answers
 * a different question: transport is recurring AND optional, an admission fee
 * is neither, an adhoc charge is neither but gets raised anyway.
 */
export type FeeNature = 'mandatory' | 'optional' | 'adhoc' | 'new_admission';

/** The palette the category and fee-type pickers offer. */
export type FeeColour = 'sky' | 'amber' | 'lime' | 'emerald' | 'rose' | 'violet';

export type FeeTypeRow = {
  id: string;
  school_id: string;
  /**
   * The academic year this belongs to (0405).
   *
   * Fee SETUP is filed under a year, not under the school. Null only where
   * the school has no academic year at all — every read path must carry the
   * selected year or it shows one school's heads several times over, once
   * per year the school has run.
   */
  academic_session_id: string | null;
  /** The same fee head in the previous year, set by rollover. See `carry_fee_setup_forward`. */
  carried_from_id: string | null;
  name: string;
  code: string | null;
  /** Short form shown on the card and on a receipt line. */
  label: string | null;
  colour: FeeColour;
  nature: FeeNature;
  /** Off hides the head from the parent portal entirely. */
  show_in_parent_portal: boolean;
  /** Off shows it in the portal as payable at the office only. */
  payable_online: boolean;
  /** Returned at exit, so it is not income. */
  is_refundable_deposit: boolean;
  description: string | null;
  is_recurring: boolean;
  is_active: boolean;
  sort_order: number;
  /**
   * The account this head is reported under (0187). Null means not mapped yet,
   * and the reports say so rather than quietly dropping the collection.
   */
  ledger_id: string | null;
  /**
   * Who the head reaches, beyond the class map (0188). Every one of these is
   * null or absent on a head nobody has narrowed, which is the state every head
   * created before 0188 is in — see `head-policy.ts` for how they combine.
   *
   * Matched case-insensitively: `students.gender` is free text holding "Male".
   */
  applies_to_gender: string | null;
  /** First day charged. Null is open. */
  effective_from: string | null;
  /** Last day charged, inclusive. Null is open. */
  effective_to: string | null;
  /**
   * The most one adhoc charge on this head may be raised for (0271).
   *
   * Null is no ceiling, which is where every head created before 0271 sits. It
   * means nothing on a head of any other nature — those are priced by a
   * structure, and this column is never read for them.
   */
  max_amount: number | null;
  /**
   * What this head does about the school's tax rule (0270).
   *
   * `exempt` is not the same statement as a custom rate of zero: it survives
   * the school changing its rate, and a zero does not. See `tax-policy.ts`.
   */
  tax_mode: HeadTaxMode;
  /** This head's own rate, required when `tax_mode` is 'custom' and null otherwise. */
  tax_percent: number | null;
  created_at: string;
  /** Retired, not deleted — see migration 0126. Null means live. */
  archived_at: string | null;
  archived_by: string | null;
}

/**
 * What a school's accountant reads, as against what its office reads (0187).
 *
 * Several heads usually land in one ledger. The group is not decoration: a
 * liability ledger holds money the school has not earned — a deposit returned
 * at exit — and totalling it as collection overstates the year.
 */
export type FeeLedgerGroup = 'income' | 'liability';

export type FeeLedgerRow = {
  id: string;
  school_id: string;
  /** The academic year this ledger belongs to (0405). Null = school has no year. */
  academic_session_id: string | null;
  /** The same ledger in the previous year, set by rollover. See `carry_fee_setup_forward`. */
  carried_from_id: string | null;
  name: string;
  /** The accountant's own code, matching books this product did not write. */
  code: string | null;
  ledger_group: FeeLedgerGroup;
  description: string | null;
  is_active: boolean;
  sort_order: number;
  archived_at: string | null;
  archived_by: string | null;
  created_at: string;
}

/**
 * The fee categories a head is charged to (0188).
 *
 * NO ROWS for a head means every category — the convention `fee_fine_heads`
 * uses, and the state every head created before 0188 is already in.
 *
 * School level rather than session scoped, unlike `FeeTypeClassRow` below: a
 * class belongs to a year and a category does not.
 */
export type FeeTypeCategoryRow = {
  id: string;
  school_id: string;
  fee_type_id: string;
  category_id: string;
  created_at: string;
}

/**
 * Session scoped. A head outlives a year; which classes it applies to does not,
 * because `classes` are themselves session rows. `academic_session_id` is held
 * to the class's own session by a composite foreign key, so it cannot drift.
 */
export type FeeTypeClassRow = {
  id: string;
  school_id: string;
  fee_type_id: string;
  class_id: string;
  academic_session_id: string;
  created_at: string;
}

export type StudentFeeCategoryRow = {
  id: string;
  school_id: string;
  /** The academic year this category belongs to (0405). Null = school has no year. */
  academic_session_id: string | null;
  /** The same category in the previous year, set by rollover. See `carry_fee_setup_forward`. */
  carried_from_id: string | null;
  name: string;
  code: string | null;
  colour: FeeColour;
  /** Statutory, so it is flagged rather than matched on the title. */
  is_rte: boolean;
  description: string | null;
  created_at: string;
  /** Retired, not deleted — see migration 0126. Null means live. */
  archived_at: string | null;
  archived_by: string | null;
}

/**
 * Who took an optional head up — the missing half of `nature = 'optional'`
 * outside transport (0267).
 *
 * The billing engine charges an optional head only to a family who opted in,
 * and until this table existed it could only ask `transport_assignments`. A
 * school's own optional head — a club, a lab, a second language — was therefore
 * priced and then billed to nobody, silently.
 *
 * Dates rather than a flag, on the same reasoning as [TransportAssignmentRow]:
 * the engine overlaps them against each instalment's period, so a child who
 * joined in July is charged the terms they were in it for and not the year.
 */
export type StudentOptionalFeeRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  fee_type_id: string;
  student_id: string;
  /** Denormalised from the roll by a trigger — never written by the app. */
  class_id: string | null;
  starts_on: string;
  /** Null means still in it. */
  ends_on: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Session scoped, on the same terms as [FeeTypeClassRow]. No rows for a
 *  session means the category is not offered in it — not that it is universal. */
export type FeeCategoryClassRow = {
  id: string;
  school_id: string;
  category_id: string;
  class_id: string;
  academic_session_id: string;
  created_at: string;
}

export type FeeStructureRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  class_id: string | null;
  category_id: string | null;
  name: string;
  is_active: boolean;
  created_at: string;
  /** Retired, not deleted — see migration 0126. Null means live. */
  archived_at: string | null;
  archived_by: string | null;
}

export type FeeStructureItemRow = {
  id: string;
  school_id: string;
  structure_id: string;
  fee_type_id: string;
  /**
   * The yearly figure the `fee_structure_item_installments` children add up to.
   * Never billed on its own: a head is charged only through its instalments,
   * each with a due date, so a row with an `amount` and no children charges
   * nothing. (Before 0044 this was the single charge, and it was once billed
   * as a "Full year" line with no due date; that is gone.)
   */
  amount: number;
  due_date: string | null;
  installment: string | null;
  /** The Status switch on the structure's fee-type table. */
  is_active: boolean;
  schedule_id: string | null;
  sort_order: number;
  created_at: string;
}

/**
 * A named installment plan for one session. The card's start and end dates are
 * derived from its installments rather than stored.
 */
export type FeeScheduleRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  name: string;
  description: string | null;
  is_active: boolean;
  created_at: string;
  /** Retired, not deleted — see migration 0126. Null means live. */
  archived_at: string | null;
  archived_by: string | null;
}

/**
 * Held to two sessions at once — the plan's and the class's — by a pair of
 * composite foreign keys, so a plan can never be mapped across years.
 */
export type FeeScheduleClassRow = {
  id: string;
  school_id: string;
  schedule_id: string;
  class_id: string;
  academic_session_id: string;
  created_at: string;
}

/**
 * Four dates, two pairs, and they are not interchangeable. The due pair is what
 * a parent sees and what a fine keys off; the period pair is what the
 * installment covers, and is what pro rata is computed over. An installment
 * covering July–September can be due in June.
 */
export type FeeScheduleInstallmentRow = {
  id: string;
  school_id: string;
  schedule_id: string;
  seq: number;
  name: string;
  due_start_date: string;
  due_end_date: string;
  period_start_date: string | null;
  period_end_date: string | null;
  created_at: string;
}

/**
 * One move of an instalment's due pair — see migration 0273.
 *
 * Append-only, and written only by `record_fee_due_date_change()`, so there is
 * no Insert or Update shape worth having: the recorder reads the new dates, the
 * collected figure and the actor for itself rather than being told them.
 *
 * `collected_amount` is collection AS AT the change, not as at now. That is the
 * point of the row — it is what separates a date corrected before anybody was
 * billed from one moved after money had already come in against it.
 */
export type FeeDueDateChangeRow = {
  id: string;
  school_id: string;
  schedule_id: string;
  /** Null once the instalment has been dropped from the plan; the name below survives. */
  installment_id: string | null;
  installment_name: string;
  installment_seq: number | null;
  previous_due_start_date: string;
  previous_due_end_date: string;
  due_start_date: string;
  due_end_date: string;
  collected_amount: number;
  collected_receipts: number;
  reason: string | null;
  changed_by: string | null;
  /** Denormalised, so the trail still names somebody after they leave. */
  changed_by_name: string | null;
  changed_by_role: string | null;
  changed_at: string;
}

/**
 * One move of a student between fee categories — see migration 0274.
 *
 * Written only by `apply_fee_category_reallocation()`, which re-attaches every
 * payment the student has made to the new price list in the same transaction.
 * Append-only, so there is no Update shape worth having.
 *
 * `collected` is receipts less approved refunds AS AT the move. That is the
 * figure the whole row is about: `reallocated` is how much of it the new price
 * list had room for and `refunded` is the rest, and the two always add back to
 * it.
 */
export type StudentFeeCategoryChangeRow = {
  id: string;
  school_id: string;
  student_id: string;
  academic_session_id: string | null;
  class_id: string | null;
  /** Null once the category has been retired; the name beside it survives. */
  from_category_id: string | null;
  from_category_name: string | null;
  to_category_id: string | null;
  to_category_name: string | null;
  previous_payable: number;
  new_payable: number;
  collected: number;
  reallocated: number;
  refunded: number;
  pending: number;
  reason: string | null;
  changed_by: string | null;
  /** Denormalised, so the trail still names somebody after they leave. */
  changed_by_name: string | null;
  changed_by_role: string | null;
  changed_at: string;
}

/** How one line fared across a category move. */
export type FeeCategoryChangeDisposition = 'carried' | 'dropped' | 'added';

/**
 * The reallocation table exactly as it was shown before Confirm — see 0274.
 *
 * Stored rather than recomputed, on the same reasoning as
 * `FeeDueDateChangeRow.collected_amount`: the interesting figures are the ones
 * at the moment of the move, and a schedule edited afterwards would answer a
 * different question confidently.
 */
export type StudentFeeCategoryChangeLineRow = {
  id: string;
  school_id: string;
  change_id: string;
  fee_type_id: string | null;
  fee_type_name: string;
  installment_id: string | null;
  installment_name: string | null;
  disposition: FeeCategoryChangeDisposition;
  previous_payable: number;
  previous_paid: number;
  new_payable: number;
  new_paid: number;
  new_pending: number;
  sort_order: number;
  created_at: string;
}

/**
 * What one receipt settled before a category move, and what it settles after —
 * see 0274.
 *
 * The only record of an attribution that has been rewritten:
 * `fee_receipt_allocations` holds the current one alone, and the whole point of
 * a reallocation is that it replaces those rows. One row per receipt per line,
 * with a zero on whichever side did not have it.
 */
export type StudentFeeCategoryChangeMoveRow = {
  id: string;
  school_id: string;
  change_id: string;
  receipt_id: string;
  receipt_no: string | null;
  fee_type_id: string | null;
  fee_type_name: string;
  installment_id: string | null;
  installment_name: string | null;
  adhoc_charge_id: string | null;
  previous_amount: number;
  new_amount: number;
  created_at: string;
}

/**
 * Which vouchers a move raised. One row per refund, because a refund names one
 * receipt and excess sitting across three part-payments is three vouchers.
 */
export type StudentFeeCategoryChangeRefundRow = {
  id: string;
  school_id: string;
  change_id: string;
  refund_id: string;
  created_at: string;
}

/**
 * What one head costs in one installment. A head mapped to two of a schedule's
 * four installments has rows for those two and nothing for the others — a
 * school charging in Q1 and Q3, stated rather than computed.
 */
export type FeeStructureItemInstallmentRow = {
  id: string;
  school_id: string;
  item_id: string;
  installment_id: string;
  amount: number;
  created_at: string;
}

/**
 * What kind of concession this is, which is what an eligibility rule can be
 * written against. `general` is the one with no test — which is why it cannot
 * be the fallback for the others, or they all become unconditional.
 */
export type ConcessionKind = 'general' | 'staff' | 'sibling' | 'smart_pay';

export type FeeConcessionRow = {
  id: string;
  school_id: string;
  /** The academic year this concession belongs to (0405). Null = school has no year. */
  academic_session_id: string | null;
  /** The same concession in the previous year, set by rollover. See `carry_fee_setup_forward`. */
  carried_from_id: string | null;
  name: string;
  code: string | null;
  kind: ConcessionKind;
  /** What the value is measured against. Only fee_type today. */
  applies_to: 'fee_type';
  /** The screens call this Logic: Fixed Amount or Fixed Percentage. */
  concession_type: 'percent' | 'amount';
  value: number;
  description: string | null;
  is_active: boolean;
  created_at: string;
  /** Retired, not deleted — see migration 0126. Null means live. */
  archived_at: string | null;
  archived_by: string | null;
  /**
   * A one-off discount raised at the counter for one child (0334).
   *
   * False on every scheme the school actually maintains. True rows are a
   * catalogue of exactly one assignment and are filtered OUT of every picker —
   * the concession roll, the assign screen, the counter's own list — while
   * staying fully visible everywhere a grant already held is reported.
   */
  is_adhoc: boolean;
  /** Whose one-off it is. Null on every catalogue scheme (0334). */
  adhoc_student_id: string | null;
  /**
   * What a one-off was proposed at, when an approver granted a different figure
   * (0336). Null on everything never amended.
   *
   * `value` is overwritten because `value` is what the bill computes from; this
   * keeps the other half of the record, so "approved at ₹1,200" can still say
   * it was asked for at ₹2,000.
   */
  adhoc_original_value: number | null;
}

/**
 * A named ceiling on what one person may give away (0336).
 *
 * A refusal and not a queue: the approval bands answer "who signs for this
 * much", and this answers "may this person propose it at all". A school that
 * tells its counter clerk "up to a thousand yourself" means the second — under
 * bands alone the clerk could raise ₹40,000 and merely queue it, having already
 * told a family something somebody senior now has to take back.
 *
 * Two ceilings because a discount is a rupee figure or a percentage and the two
 * cannot be compared. Null in either is "no ceiling of that kind".
 */
export type FeeDiscountLimitRow = {
  id: string;
  school_id: string;
  /** The year this ceiling is in force for. Null until filed — see 0539. */
  academic_session_id: string | null;
  /** This group's previous-year self, for rollover. See 0539. */
  carried_from_id: string | null;
  name: string;
  max_amount: number | null;
  max_percent: number | null;
  is_active: boolean;
  created_at: string;
}

/**
 * Who is on a ceiling. One person is in at most one group PER YEAR — 0336 for
 * the rule, 0539 for the year. The column is on the row rather than reached
 * through `limit_id` because the unique index that enforces it cannot join.
 */
export type FeeDiscountLimitMemberRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  limit_id: string;
  profile_id: string;
  created_at: string;
}

/**
 * Which heads, in which instalments, for which classes a concession reaches.
 * "50% off" means nothing until it says 50% off what.
 *
 * A null `installment_id` means every instalment of that head — the common
 * case, and distinct from listing them all, which would freeze the answer at
 * the instalments that happened to exist that day.
 */
export type FeeConcessionTargetRow = {
  id: string;
  school_id: string;
  concession_id: string;
  class_id: string;
  academic_session_id: string;
  fee_type_id: string;
  installment_id: string | null;
  created_at: string;
}

/** A concession is a request until somebody with the grant approves it. */
export type ConcessionStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

export type StudentFeeConcessionRow = {
  id: string;
  school_id: string;
  student_id: string;
  concession_id: string;
  fee_type_id: string | null;
  remark: string | null;
  /** Pending discounts nothing — money given away needs a second signature. */
  status: ConcessionStatus;
  requested_by: string | null;
  approved_at: string | null;
  approved_by: string | null;
  decided_note: string | null;
  created_at: string;
}

/**
 * What one receipt settled.
 *
 * Optional: an unallocated receipt still counts toward what a family has paid,
 * it simply cannot say which instalment it cleared. A null `installment_id`
 * means a head charged for the year with no schedule — not "unknown".
 */
export type FeeReceiptAllocationRow = {
  id: string;
  school_id: string;
  receipt_id: string;
  fee_type_id: string;
  installment_id: string | null;
  amount: number;
  /**
   * The late-fee part of this line. Not fee: it settles no instalment, and
   * folding it into `amount` would leave the line looking overpaid by exactly
   * the penalty. Since 0064.
   */
  fine_amount: number;
  /**
   * What the concession took off the part of this line the receipt settled
   * (0542).
   *
   * A SHARE, not the instalment's whole discount, so `amount +
   * concession_amount` is this line's gross on a part payment too. Not money:
   * the over-allocation triggers sum `amount + fine_amount` and must go on
   * doing so.
   */
  concession_amount: number;
  /**
   * Why this line points where it does, when a machine moved it (0337).
   *
   * Null on every allocation an ordinary payment wrote. Set when a fee-category
   * change re-priced the year and the receipts were reallocated onto the new
   * price list — the sentence names the date and both categories, so a line
   * that no longer matches the receipt a family holds explains itself.
   */
  remark: string | null;
  /**
   * The adhoc charge this line settled (0271). Null for everything a price list
   * raised, which is every line written before 0271.
   *
   * Without it two adhoc charges on the same head are indistinguishable: both
   * carry a null `installment_id`, so both key to the same "head:year" bucket
   * and paying one would show the other settled.
   */
  adhoc_charge_id: string | null;
  /**
   * The academic year this line settles (0275). Usually the receipt's own.
   *
   * It differs only when the receipt cleared an arrear carried forward from a
   * year the student has since been promoted out of — the one case where a
   * single receipt spans two sessions. Carried because `fee_types` are
   * school-level, so "Tuition, charged for the year" is the same head with the
   * same null `installment_id` in both years, and without this the two lines
   * key to one bucket and paying one shows both settled.
   */
  academic_session_id: string | null;
  created_at: string;
}

/**
 * How one receipt arrived, mode by mode (0317).
 *
 * Absent on a single-mode payment, which is nearly all of them and every
 * receipt written before 0317 — a receipt with no legs arrived entirely as its
 * own `payment_mode` says. When legs exist they sum to the receipt's `amount`
 * exactly, and the receipt's `payment_mode` is the largest of them.
 *
 * `wallet` is not among the modes here, deliberately: a wallet payment debits
 * the family's balance by the whole receipt, so it cannot be part of one. See
 * the migration header.
 */
export type FeeReceiptTenderRow = {
  id: string;
  school_id: string;
  receipt_id: string;
  /** Entry order, which is print order. Stored, because created_at ties. */
  seq: number;
  payment_mode: ArrivalMode;
  amount: number;
  /**
   * This leg's own instrument, on 0278's reasoning one level down: a payment
   * that is half cash and half cheque has exactly one cheque number, and it
   * belongs to the cheque rather than to the receipt.
   */
  reference_no: string | null;
  instrument_date: string | null;
  instrument_bank: string | null;
  /** Where THIS leg landed. Null means the receipt's own account. */
  bank_account_id: string | null;
  created_at: string;
}

/**
 * An intent to pay, written BEFORE the parent is sent to the gateway.
 *
 * A browser cannot be believed about money — the only trustworthy account is
 * the gateway talking to the server, which arrives later and possibly twice.
 * This row is what that webhook matches against.
 */
export type FeePaymentOrderRow = {
  id: string;
  school_id: string;
  student_id: string;
  /** Recorded per order: a school that changes gateway still has these to settle. */
  provider: string;
  /**
   * WHICH account raised it — see migration 0130.
   *
   * `provider` stopped being enough to find credentials the moment a school
   * could run two Razorpay accounts. Null on orders predating 0130.
   */
  gateway_id: string | null;
  /** Where the routing said this money should land, stamped when it was raised. */
  bank_account_id: string | null;
  /**
   * The linked account this order was split into — see migration 0310.
   *
   * Null when the school runs no linked account for the routed bank, in which
   * case the merchant account itself took the money.
   */
  linked_account_id: string | null;
  /**
   * The payout this payment arrived in — see migration 0314.
   *
   * Null while it is still awaiting settlement, which is the ordinary state for
   * anything taken in the last day or two.
   */
  settlement_id: string | null;
  provider_order_id: string | null;
  provider_payment_id: string | null;
  /**
   * What the PARENT is charged, surcharge included — see migration 0315.
   *
   * Not the school's income. That is `amount - convenience_fee`, which is what
   * the receipt is written for. This field is the total because it is what goes
   * to the gateway and what the webhook verifies against.
   */
  amount: number;
  /**
   * The gateway's charge, passed on to the payer (0315).
   *
   * Zero when the school absorbs it, which is the default and every order
   * raised before the setting existed.
   */
  convenience_fee: number;
  /** What this payment is meant to settle. Copied onto the receipt verbatim. */
  intent: Json;
  /**
   * What the browser needs to open this gateway, as the adapter returned it —
   * see migration 0135. PUBLISHABLE MATERIAL ONLY: it is served to anybody
   * holding the payment link, so a key id belongs here and a key secret never
   * does.
   */
  checkout: Json | null;
  description: string | null;
  status: 'created' | 'paid' | 'failed' | 'expired';
  receipt_id: string | null;
  last_event: Json | null;
  failure_reason: string | null;
  created_by: string | null;
  created_at: string;
  settled_at: string | null;
}

/**
 * Money a school has decided not to collect from one family, after it was
 * demanded — see migration 0129.
 *
 * Not a concession. A concession is policy applied BEFORE the bill and reaches
 * every child in a category; a waiver is a judgement about one child, taken
 * after the school has already asked for the money. Only an approved row
 * reduces a due.
 */
/**
 * A merchant account — see migration 0130.
 *
 * Many per school, so transport money and tuition money can settle into
 * different banks. `secrets` is admin-only by RLS and is never selected by
 * anything that reaches a browser.
 */
export type PaymentGatewayRow = {
  id: string;
  school_id: string;
  /** What the office calls it: "Razorpay — Transport". */
  name: string;
  provider: string;
  mode: 'test' | 'live';
  /** Publishable half — `key_id`, `display_name`. */
  config: Json;
  /** `key_secret`, `webhook_secret`. Server-side only. */
  secrets: Json;
  /** Where this gateway settles. Advisory; the gateway itself decides. */
  bank_account_id: string | null;
  is_active: boolean;
  sort_order: number;
  archived_at: string | null;
  archived_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * A settlement destination under one merchant account — see migration 0310.
 *
 * A Razorpay Route linked account, a Cashfree Easy Split vendor, a PayU or Atom
 * sub-merchant. Attached to one of the school's own `bank_accounts`, which is
 * how a fee routed to that bank finds the account its money must be split into:
 * the school maps fees to banks on its own screen, the operator maps banks to
 * destinations here, and neither has to know about the other.
 *
 * Operator-owned by RLS, exactly like `payment_gateways`. Tenants read it
 * through `payment_linked_account_options()`.
 */
export type PaymentLinkedAccountRow = {
  id: string;
  school_id: string;
  /** The merchant account this one is linked under. */
  gateway_id: string;
  /** Which of the school's banks it settles into. The point of the row. */
  bank_account_id: string;
  name: string;
  /**
   * The gateway's own id — `acc_XXXX`, a vendor id, a sub-merchant id. Sent
   * verbatim in the split instruction. Not a credential: it appears in the
   * school's own settlement report.
   */
  provider_account_id: string;
  /**
   * What the gateway says about it, as the operator read it off the dashboard.
   * Anything but `active` refuses the payment — a pending destination HOLDS the
   * money rather than settling it, which looks like success from here.
   */
  status: 'pending' | 'active' | 'suspended';
  is_active: boolean;
  note: string | null;
  archived_at: string | null;
  archived_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * One payout from a gateway into a school bank account — see migration 0314.
 *
 * `fee_payment_orders` says a family paid; this says what the school RECEIVED,
 * and they are never the same number. The difference is the gateway's fee, GST
 * on that fee, and any chargeback netted off — all of which live in
 * `gateway_adjustments`.
 *
 * The arithmetic is deliberately not enforced: this is somebody else's
 * calculation, and refusing to record a payout because it disagrees with its own
 * report would leave the school with no record of the discrepancy.
 */
export type GatewaySettlementRow = {
  id: string;
  school_id: string;
  gateway_id: string | null;
  /** Which linked account it came from — Route pays each destination apart. */
  linked_account_id: string | null;
  bank_account_id: string | null;
  /** The gateway's own payout id, `setl_XXXX`. Null on a hand-keyed row. */
  provider_settlement_id: string | null;
  /** The bank reference. What a human actually matches against a statement. */
  utr: string | null;
  gross_amount: number;
  fee_amount: number;
  tax_amount: number;
  adjustment_amount: number;
  /** What arrived. Stored as given, not computed. */
  net_amount: number;
  settled_on: string | null;
  status: 'pending' | 'processed' | 'failed' | 'reversed';
  /** So an imported figure is never mistaken for one somebody typed. */
  source: 'manual' | 'import' | 'api';
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Why a payout differs from the payments in it — see migration 0314.
 *
 * `amount` is SIGNED: negative takes money off the payout, positive puts it
 * back. A sign rather than a direction column, because these are summed far more
 * often than filtered and `sum(amount)` reading as the net effect is what makes
 * the reports honest.
 */
export type GatewayAdjustmentRow = {
  id: string;
  school_id: string;
  settlement_id: string | null;
  gateway_id: string | null;
  /** The payment it relates to. A monthly platform fee has none. */
  order_id: string | null;
  kind: 'fee' | 'tax' | 'chargeback' | 'refund' | 'reversal' | 'hold' | 'release' | 'other';
  amount: number;
  reason: string | null;
  reference: string | null;
  occurred_on: string | null;
  source: 'manual' | 'import' | 'api';
  created_by: string | null;
  created_at: string;
};

/**
 * "Money for THIS goes THERE" — see migration 0130.
 *
 * Every scoping column is nullable and null means "any". The route matching
 * the most non-null columns wins; `sort_order` breaks a tie.
 */
export type FeePaymentRouteRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  /** Null means any class. */
  class_id: string | null;
  /** Null means any head. */
  fee_type_id: string | null;
  /** Null means any instalment. */
  installment_id: string | null;
  /**
   * Which merchant account takes it online. Null since 0268 — a route may name
   * only a bank, which is what a school collecting at a counter actually
   * decides.
   */
  gateway_id: string | null;
  /** Where it belongs. Null means "whatever the gateway settles into". */
  bank_account_id: string | null;
  sort_order: number;
  note: string | null;
  archived_at: string | null;
  archived_by: string | null;
  created_at: string;
};

export type FeeWaiverRow = {
  id: string;
  school_id: string;
  student_id: string;
  academic_session_id: string;
  /**
   * Which money was forgiven — the fee itself, or the late fee computed on it
   * (0178). One approval chain for both: two queues for one decision is how a
   * school ends up with money written off that nobody signed for.
   */
  kind: WaiverKind;
  fee_type_id: string;
  /** Null is the UNSCHEDULED annual line, not "every instalment". */
  installment_id: string | null;
  /** A sum of money, never a percentage. */
  amount: number;
  reason: string;
  status: WaiverStatus;
  requested_by: string | null;
  requested_at: string;
  /** Set on rejection too — read it with `status`. */
  decided_by: string | null;
  decided_at: string | null;
  decision_remark: string | null;
  created_at: string;
};

/**
 * The four acts whose approval is banded by amount. See migrations 0272, 0280.
 *
 * Deliberately not merged with `ApprovalRouteRow['action_key']` (0087): an exit
 * is routed to a person, full stop, and has no amount to band on. One union
 * covering both would offer every screen a key it cannot honour.
 *
 * 0272 banded the two acts that reduce a bill; 0280 added the two where cash
 * actually leaves — a refund, and striking a receipt. They are one union
 * because they are one question ("how much before somebody signs") answered on
 * one screen, and because `fee_approval_bands` and `fee_approval_steps` hold
 * all four.
 */
export type FeeApprovalAction =
  | 'fee_waiver'
  | 'fee_concession'
  /**
   * The counter's own one-off discount (0335).
   *
   * A BAND key only. Its signatures are recorded in `fee_approval_steps` under
   * `fee_concession`, because `guard_banded_approval` is attached to
   * `student_fee_concessions` with that key as a trigger argument and counts
   * only steps carrying it — a second step key would leave every adhoc chain
   * uncounted and approvable unsigned.
   */
  | 'fee_adhoc_concession'
  | 'fee_refund'
  | 'fee_receipt_cancel';

/**
 * How much this school may give up before somebody has to sign, and who signs.
 *
 * `upper_amount` null is the open-ended top band — at most one per act. The
 * bottom of a band is the next ceiling down and is never stored, so bands
 * cannot overlap or leave a gap however they are edited.
 *
 * An EMPTY `approver_ids` is meaningful and is the whole point of the feature:
 * an amount in that band is written off the moment it is raised. No bands at
 * all for an act is a different thing again — the module falls back to the
 * on/off switch on the Approvals tab, which is how every school ran before 0272.
 */
export type FeeApprovalBandRow = {
  id: string;
  school_id: string;
  /** The year this band is in force for. Null until filed — see 0539. */
  academic_session_id: string | null;
  /** This band's previous-year self, for rollover. See 0539. */
  carried_from_id: string | null;
  action_key: FeeApprovalAction;
  /** Inclusive. Null is the open-ended top band. */
  upper_amount: number | null;
  /** Ordered — `[0]` signs first. Empty means nobody has to. */
  approver_ids: string[];
  updated_at: string;
  created_at: string;
};

/** Where one signature in a chain has got to. */
export type FeeApprovalStepStatus = 'pending' | 'approved' | 'rejected';

/**
 * One expected signature on one banded request.
 *
 * `request_id` points at `fee_waivers.id` or `student_fee_concessions.id`
 * depending on `action_key`, and carries no foreign key for that reason — see
 * the column comment in 0272.
 *
 * `approver_id` is a COPY of what the band said when the request was raised.
 * Editing the bands does not re-address a queue already in flight.
 */
export type FeeApprovalStepRow = {
  id: string;
  school_id: string;
  action_key: FeeApprovalAction;
  request_id: string;
  /** 1-based. */
  step: number;
  approver_id: string;
  status: FeeApprovalStepStatus;
  decided_by: string | null;
  decided_at: string | null;
  remark: string | null;
  created_at: string;
};

/** Same four states as a concession request, and for the same reasons. */
export type WaiverStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

/** Fee money, or the penalty computed on it — see migration 0178. */
export type WaiverKind = 'fee' | 'fine';

/**
 * How a late fee climbs — see migration 0178.
 *
 * `daily_percent` prices the penalty off the bill rather than off a flat rate;
 * `slab` hands the rate to `fee_fine_slabs`, keyed on how late the payment is.
 */
export type FineType = 'fixed' | 'daily' | 'percent' | 'daily_percent' | 'slab';

/**
 * What a fine attaches to — see migration 0178.
 *
 * `fee_type` is 0055's rule and what every fine written before 0178 means:
 * `fee_type_id` decides, null meaning every head. The other two are listed in
 * `fee_fine_targets`.
 */
export type FineMapping = 'fee_type' | 'installment' | 'class';

/**
 * What sets a fine off — see migration 0179.
 *
 * `cheque_bounce` has no due date, no grace and no days: the event is the
 * charge, and it is stamped on `fee_bounce_charges` at the moment the bank
 * returns the cheque rather than recomputed from a rule that may since have
 * changed.
 */
export type FineKind = 'late' | 'cheque_bounce';

/**
 * How a slab table is read — see migration 0179.
 *
 * "₹300 for days 1–30, ₹600 for 31–60", 31 days late: `applicable` charges
 * ₹600 (the band the delay lands in), `cumulative` charges ₹900 (every band it
 * passed through). Both are in use; a flat table usually means the first and a
 * table of daily rates the second.
 */
export type SlabMode = 'applicable' | 'cumulative';

export type FeeFineRow = {
  id: string;
  school_id: string;
  /** The academic year this fine belongs to (0405). Null = school has no year. */
  academic_session_id: string | null;
  /** The same fine in the previous year, set by rollover. See `carry_fee_setup_forward`. */
  carried_from_id: string | null;
  name: string;
  /** 0179: what sets it off. A bounce fine never looks at a due date. */
  fine_kind: FineKind;
  fine_type: FineType;
  /** 0179: which reading of the slab table. Ignored by every other type. */
  slab_mode: SlabMode;
  value: number;
  grace_days: number;
  is_active: boolean;
  /** 0055: ceiling for a daily fine. Null means uncapped. */
  max_amount: number | null;
  /** 0055: not applied to instalments that fell due before this. */
  effective_from: string | null;
  /** 0178: a head, named instalments of named classes, or whole classes. */
  mapping_mode: FineMapping;
  created_at: string;
  /** Retired, not deleted — see migration 0126. Null means live. */
  archived_at: string | null;
  archived_by: string | null;
}

/**
 * Where a fine lands when it is mapped to instalments or classes — 0178.
 *
 * Exclusive per line: two fines cannot both claim one instalment of one class,
 * because a family cannot be told two penalties for one late payment.
 */
/**
 * A head this fine attaches to — see migration 0180.
 *
 * NO ROWS for a fine means every head, which is the meaning
 * `fee_fines.fee_type_id` carried as null before 0180 and the state most
 * schools want: one blanket late fee, with nothing to enumerate.
 *
 * Named heads narrow whatever else the rule is mapped to. A rule on instalment
 * 2 of the senior classes that also names Tuition charges tuition on those
 * lines and nothing else on them.
 */
export type FeeFineHeadRow = {
  id: string;
  school_id: string;
  fine_id: string;
  fee_type_id: string;
  created_at: string;
}

export type FeeFineTargetRow = {
  id: string;
  school_id: string;
  fine_id: string;
  academic_session_id: string;
  class_id: string;
  /** Null means the whole class, NOT "every instalment listed separately". */
  installment_id: string | null;
  created_at: string;
}

/**
 * What ONE class is charged by a fine rule, where it differs — 0494.
 *
 * A class with no row here is charged what the rule says, which is what every
 * class means until somebody says otherwise. The columns are overrides, not a
 * second rule: null inherits, and `is_exempt` spares the class outright.
 *
 * ── Why it is not on `fee_fine_targets` ───────────────────────────────────
 * That table holds one row per LINE in instalment mode, so a rate put there
 * would have to be repeated across every instalment of a class and kept in
 * step. Keyed on the class alone, the rate is stated once — and it works in
 * `fee_type` mode too, where there are no target rows at all.
 */
export type FeeFineClassRateRow = {
  id: string;
  school_id: string;
  fine_id: string;
  academic_session_id: string;
  class_id: string;
  /** Read exactly as `fee_fines.value` is. Null inherits the rule's own. */
  value: number | null;
  /** This class's ceiling on one instalment. Null inherits the rule's. */
  max_amount: number | null;
  /** Not fined by this rule at all. Never carries a rate beside it. */
  is_exempt: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * One day band of a climbing fine — 0178.
 *
 * Days are counted from the first chargeable day (due date + grace), so a fine
 * with three days' grace whose first slab starts at day 1 begins on the fourth
 * day. Bands may not overlap; a null `to_day` is "and onwards", and a table
 * without one stops charging past its last band.
 */
/**
 * What a school charged one family because their cheque was returned — 0179.
 *
 * Stamped, not computed. A late fee is a function of today and is right to be
 * recomputed; a bounce happened once, for an amount fixed by whatever the rule
 * said then, and restating it later would change a charge the family has
 * already been told about.
 */
export type FeeBounceChargeRow = {
  id: string;
  school_id: string;
  student_id: string;
  academic_session_id: string;
  /** The returned receipt. One charge per bounce. */
  receipt_id: string;
  /** Which rule produced the figure. Survives that rule being retired. */
  fine_id: string | null;
  /** The line it lands on, so the counter can settle it and a waiver forgive it. */
  fee_type_id: string;
  installment_id: string | null;
  amount: number;
  /** What the bank said. Required — "bounced" on its own is not a record. */
  reason: string;
  recorded_by: string | null;
  created_at: string;
}

/**
 * Which date a late fee counts from, for one head — see migration 0181.
 *
 * NO ROW means the instalment's own due date, which is what every school did
 * before this existed. It never moves the due date itself: `due_end_date` is
 * what the family was told and what "overdue" means everywhere, and a setting
 * that quietly restated it would make the fee card disagree with the challan
 * the parent is holding.
 */
export type FeeFineDueDateRow = {
  id: string;
  school_id: string;
  fee_type_id: string;
  /**
   * `offset` — the instalment's due date plus `offset_days` (which may be
   * negative). `day_of_month` — that day of the month the instalment falls due
   * in, clamped to the month's length. `fixed` — one calendar date all year.
   * There is no `installment` mode; that is the absence of a row.
   */
  mode: 'offset' | 'day_of_month' | 'fixed';
  offset_days: number | null;
  day_of_month: number | null;
  fixed_date: string | null;
  created_at: string;
  updated_at: string;
}

export type FeeFineSlabRow = {
  id: string;
  school_id: string;
  fine_id: string;
  from_day: number;
  to_day: number | null;
  slab_type: 'fixed' | 'daily' | 'percent';
  value: number;
  created_at: string;
}

export type BankAccountRow = {
  id: string;
  school_id: string;
  name: string;
  account_number: string | null;
  ifsc: string | null;
  branch: string | null;
  is_default: boolean;
  is_active: boolean;
  created_at: string;
  /** Retired, not deleted — see migration 0126. Null means live. */
  archived_at: string | null;
  archived_by: string | null;
}

export type FeeSettingsRow = {
  /** Surrogate key added by 0405, which took the primary key off `school_id`. */
  id: string;
  school_id: string;
  /** The academic year these settings belong to (0405). One row per year. */
  academic_session_id: string | null;
  tax: Record<string, Json>;
  numbering: Record<string, Json>;
  options: Record<string, Json>;
  updated_at: string;
}

export type DocumentTemplateRow = {
  id: string;
  school_id: string;
  kind: TemplateKind;
  name: string;
  page_size: PageSize;
  stage: TemplateStage;
  /**
   * The PUBLISHED design — what every print path renders (0366).
   *
   * Never edited in place. `publishTemplateDesign` snapshots it into
   * `document_template_versions` and replaces it, which is what lets a reprint
   * be the same certificate as the one that was signed.
   */
  html: string;
  /** Unpublished working copy. Null means the published design is current. */
  draft_html: string | null;
  draft_page_size: PageSize | null;
  is_active: boolean;
  /**
   * Which numbering series a receipt drawn under this template takes its
   * number from. Null means the school's default series, and null on a
   * template that is not a receipt means nothing at all.
   */
  sequence_id: string | null;
  /**
   * Report cards only (0108). §5.1 asks for templates scoped class-wise,
   * term-wise and assessment-wise; the class axis is `document_template_classes`
   * and these are the other two. Null on either means "whatever the term" or
   * "any assessment" — a Unit Test slip and a Final Term card are two templates
   * mapped to the same classes.
   */
  term_id: string | null;
  exam_id: string | null;
  /**
   * Report cards only (0113) — §3.2 and §5.3. Switching `show_marks` off gives
   * the grade-only card the document asks for, without editing the layout: the
   * marks tokens resolve to nothing and the design is left alone, so the switch
   * is reversible.
   */
  show_marks: boolean;
  show_grade: boolean;
  show_rank: boolean;
  show_result: boolean;
  /**
   * Which of this design's lines may be typed on before it prints (0503).
   *
   * Token -> `'never'` | `'always'`. An absent token means `'blank'` — a box
   * only where the record cannot answer — which is what every design did
   * before the column existed, so the map is sparse by construction. Read
   * through `parseFillRules`; the shape is also a check constraint.
   */
  fill_rules: Record<string, 'never' | 'always'>;
  /** The library template this was copied from — a provenance note, not a link. */
  source_library_id: string | null;
  /**
   * Report cards built with the no-code block designer (0324). Null means the
   * HTML was authored by hand. NEVER read by a print path: `html` is compiled
   * from this and stays the single source every renderer uses, so one card can
   * never have two designs that disagree.
   */
  design_blocks: unknown;
  /**
   * The palette and typography a block-built card is drawn in (0326). Null
   * means the compiler's defaults. Compiled into `html` like the blocks are —
   * no print path reads it.
   */
  design_theme: unknown;
  updated_at: string;
  created_at: string;
}

export type DocumentTemplateClassRow = {
  school_id: string;
  template_id: string;
  class_id: string;
}

/**
 * Which terms a report card serves — migration 0575.
 *
 * NO ROWS means EVERY term, the same "absent is universal" rule
 * [DocumentTemplateClassRow] uses for classes, and what the legacy
 * `document_templates.term_id` NULL meant before a design could name more
 * than one. The scalar is kept as a mirror of the first member so a reader
 * that has not been taught about this table still behaves as it did.
 */
export type DocumentTemplateTermRow = {
  school_id: string;
  template_id: string;
  term_id: string;
}

/** Which assessments a report card serves — 0575. No rows means every one. */
export type DocumentTemplateExamRow = {
  school_id: string;
  template_id: string;
  exam_id: string;
}

/**
 * Which departments a staff design is printed for — see migration 0533.
 *
 * No rows means the design serves every department, the same "unmapped is
 * universal" rule [DocumentTemplateClassRow] uses for classes. Keyed on
 * `departments.id` rather than on the denormalised `staff.department` text, so
 * a renamed department does not silently unmap the design pointed at it.
 */
export type DocumentTemplateDepartmentRow = {
  school_id: string;
  template_id: string;
  department_id: string;
  created_at: string;
};

/**
 * Which fee heads a receipt design is issued for — see migration 0132.
 *
 * No rows means the design serves every head, the same "unmapped is universal"
 * rule [DocumentTemplateClassRow] uses for classes.
 */
export type DocumentTemplateHeadRow = {
  id: string;
  school_id: string;
  template_id: string;
  fee_type_id: string;
  created_at: string;
};

export type DocumentTemplateVersionRow = {
  id: string;
  school_id: string;
  template_id: string;
  page_size: PageSize;
  html: string;
  /**
   * Per-template, from 1, in creation order (0366) — what a school calls
   * "version 3". Null only on a snapshot taken before the column existed and
   * somehow missed by the backfill.
   */
  version_no: number | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
}

/**
 * How one kind of document is numbered, for one school.
 *
 * The shape only — where each counter has got to lives in `document_counters`,
 * because a series scoped per design and class runs many counters at once and
 * one column could not hold their positions. See migration 0089.
 */
export type NumberSeriesRow = {
  id: string;
  school_id: string;
  doc_type: NumberSeriesDocType;
  /**
   * What the school calls this run. Null is THE DEFAULT RUN — the one a
   * document falls back to when no target claims it, and the only row 0089
   * could hold. Exactly one per document type, which
   * `number_series_run_unique` enforces over `name_key`. See 0094.
   */
  name: string | null;
  /** `coalesce(name, '')`, generated. It exists so the unique constraint can
   *  cover the default run, which a nullable column cannot. Never written. */
  name_key: string;
  /** May carry `{session}`, `{code}`, `{class}`, `{dept}`, `{fee_type}`, `{category}`. */
  prefix: string;
  suffix: string;
  padding: number;
  /** Where a counter begins, not where it has reached. */
  start_number: number;
  /**
   * How finely this run counts. Four independent switches rather than 0089's
   * three-way scope, which could not say "per class whatever the design" and
   * had nowhere to put a fee head. All off is one counter for the school.
   */
  by_template: boolean;
  by_class: boolean;
  by_fee_type: boolean;
  by_fee_category: boolean;
  reset_period: NumberSeriesReset;
  /** Which named run is tried first when two claim a document equally well. */
  sort_order: number;
  updated_at: string;
};

/**
 * What a named run claims. A document must match one target of EVERY kind the
 * run carries, so {class: XI, XII} claims the senior school and adding
 * {fee_type: Transport} narrows it to senior transport. See 0094.
 */
export type NumberSeriesTargetRow = {
  series_id: string;
  school_id: string;
  kind: NumberSeriesTargetKind;
  /** A design, class, fee head or student fee category id, per `kind`. Held
   *  without a foreign key: it points at four tables, and a target whose row is
   *  gone should stop matching rather than block the delete. */
  ref_id: string;
};

export type NumberSeriesTargetKind =
  | 'template'
  | 'class'
  | 'fee_type'
  | 'fee_category'
  /** 0241 — a series may restart each academic year. */
  | 'academic_session';

/**
 * The four things a run may count separately by. Mirrors the `by_*` columns.
 *
 * A strict subset of `NumberSeriesTargetKind` since 0241, not an alias of it:
 * a series may be picked FOR an academic year, but there is no
 * `by_academic_session` switch — a year is a claim, not a counter.
 */
export type NumberSeriesDimension = Exclude<NumberSeriesTargetKind, 'academic_session'>;

/**
 * The documents the product issues a number for.
 *
 * `letter` covers every certificate and letter printed from a design —
 * bonafide, character, conduct. It is spelled `letter` rather than
 * `certificate` because that is the word already inside every counter key a
 * school has, and renaming it would restart all of them at 001.
 */
export type NumberSeriesDocType =
  | 'enquiry'
  | 'application'
  | 'admission'
  | 'receipt'
  | 'challan'
  | 'refund'
  /**
   * The cancellation note's own register (0276).
   *
   * Its own run rather than the receipt's, because two papers sharing one
   * number is how a register stops reconciling — the note and the receipt it
   * voids would both answer to RCP0003. The note carries CAN0001 and quotes
   * the receipt, which is the ordinary shape of a credit note.
   */
  | 'cancellation'
  /**
   * The reconciliation number a pooled cheque is quoted by (0279).
   *
   * Not a document anybody prints — which is why it has no design and no merge
   * token — but a number the office reads out over a phone and writes on a
   * deposit slip, so it belongs in the same list as the rest and takes its shape
   * from the same screen.
   */
  | 'reconciliation'
  /**
   * The wallet deposit receipt's own register (0283).
   *
   * Its own book rather than the receipt's, on `cancellation`'s reasoning: two
   * papers come off one row and the office quotes them separately. A deposit
   * keeps its RCP number too — the day book counts it, and a receipt book that
   * skipped a number every time somebody left an advance is one an auditor asks
   * about — so the row carries both, and WAL0007 quotes RCP0043.
   */
  | 'wallet_deposit'
  | 'transfer_certificate'
  | 'letter'
  | 'employee'
  | 'staff_letter'
  /** The admission application fee gets its own register (0233). */
  | 'application_fee'
  /**
   * The help desk's register (0554).
   *
   * It had a counter of its own and a format nothing could change — inherited
   * from the CRM this module was modelled on, whose argument was that a ticket
   * number should be plain because it is read out over a telephone. A school
   * disagreed, and numbering is the school's decision, so it joined the list
   * every other number is shaped from.
   */
  | 'ticket'
  /**
   * The two statements the fees module signs. Two types rather than one,
   * because a school keeps them in two registers: the paid one goes out to
   * every family in January, the due one goes out with a reminder — and a
   * single run would read as a gap in both. See 0093.
   */
  | 'fee_paid_certificate'
  | 'fee_due_certificate'
  /**
   * Library (0207/0209). `library_book_code` and `library_barcode` never
   * reset; `library_accession` restarts each session with the session in the
   * prefix (`LIB-{session}-`). Added to the DB check constraint and
   * `number_series_defaults()` in 0207 — surfaced on the Numbering screen
   * from 0219.
   */
  | 'library_book_code'
  | 'library_accession'
  | 'library_barcode'
  | 'library_transaction'
  | 'library_stock_verification';

export type NumberSeriesReset = 'never' | 'yearly';

/**
 * Where one counter has got to. Forward-only: the allocator is the only writer
 * in the normal path, and the numbering screen is the only other one.
 */
export type DocumentCounterRow = {
  school_id: string;
  /** `<doc_type>|<template>|<class>`, blank in the parts the scope ignores. */
  series: string;
  next: number;
  /** The session this counter last issued under, for series that restart. */
  session_token: string | null;
};

/**
 * A named receipt numbering series.
 *
 * A receipt template points at one; a receipt drawn under that template takes
 * its number from it. See migration 0059 for why the resolution lives in SQL.
 */
export type FeeNumberSequenceRow = {
  id: string;
  school_id: string;
  /** The academic year this series belongs to (0405). Null = school has no year. */
  academic_session_id: string | null;
  /** The same series in the previous year, set by rollover. See `carry_fee_setup_forward`. */
  carried_from_id: string | null;
  name: string;
  prefix: string;
  next_number: number;
  padding: number;
  /** The series used when a receipt's template names none. One per school. */
  is_default: boolean;
  created_at: string;
  updated_at: string;
  /** Retired, not deleted — see migration 0126. Null means live. */
  archived_at: string | null;
  archived_by: string | null;
};

/**
 * A challan issued to a family: what was demanded, and when.
 *
 * `lines` is frozen at issue. A challan is a document handed over — it must
 * still say what it said after the family part-pays and the live dues move
 * underneath it.
 */
export type FeeChallanRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  student_id: string;
  class_id: string | null;
  challan_no: string | null;
  amount: number;
  valid_till: string | null;
  bank_account_id: string | null;
  lines: Json;
  /**
   * `superseded` is distinct from `cancelled`: the school did not withdraw the
   * demand, it replaced it with a different one. Since 0063.
   */
  status: 'issued' | 'paid' | 'cancelled' | 'superseded';
  /**
   * The receipt that settled it. A challan cannot be 'paid' without one — money
   * enters this system through `fee_receipts` and nowhere else, and a register
   * with its own paid tick would be a second set of books.
   *
   * Kept in place if that receipt is later cancelled: a challan that is
   * 'issued' while carrying this is one that was paid and un-paid.
   */
  settled_receipt_id: string | null;
  settled_at: string | null;
  settled_by: string | null;
  closed_at: string | null;
  closed_by: string | null;
  close_reason: string | null;
  created_by: string | null;
  created_at: string;
};

export type RefundStatus = 'pending' | 'approved' | 'rejected';

export type FeeRefundRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  student_id: string;
  class_id: string | null;
  /**
   * Which collection is being given back (0067).
   *
   * Null on a WALLET PAYOUT and only there (0281): that voucher returns a
   * balance which was never attached to a collection, so naming whichever
   * deposit receipt happened to still have room would make the paper cite a
   * document with nothing to do with the sum on it. Exactly one of this and
   * `wallet_id` is set — the database refuses both and neither.
   */
  receipt_id: string | null;
  /** The wallet this voucher pays out of (0281). See `receipt_id`. */
  wallet_id: string | null;
  refund_no: string | null;
  amount: number;
  /** Not a remark: somebody will ask why the school gave money back. */
  reason: string;
  mode: PaymentMode;
  reference_no: string | null;
  bank_account_id: string | null;
  status: RefundStatus;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
};

/**
 * Which lines a refund un-settles.
 *
 * The mirror of `fee_receipt_allocations`. A family who paid two terms and
 * left after one is refunded the second term exactly; reversing the receipt
 * proportionally would reopen part of both and be wrong about each.
 */
export type FeeRefundAllocationRow = {
  id: string;
  school_id: string;
  refund_id: string;
  fee_type_id: string;
  installment_id: string | null;
  amount: number;
  fine_amount: number;
  /** The adhoc charge this line reopened (0271). Null for a priced line. */
  adhoc_charge_id: string | null;
  /**
   * The year this line reopens (0275). Mirrors the receipt side: a refund of an
   * arrear reopens the year that raised it, not the year the money went back.
   */
  academic_session_id: string | null;
  created_at: string;
};

/**
 * Money the school is holding on a student's behalf (0281).
 *
 * ── Why this is a liability and not a collection ───────────────────────────
 * A deposit is somebody else's money. The school may have to give all of it
 * back, and until a fee is settled out of it none of it has been earned. A
 * product that counted it as income would report a year's collection that
 * included money it still owed — and would count the same rupee again the day
 * it was finally spent.
 *
 * The three totals are never written by the application: the first two are
 * recomputed from `student_wallet_entries` by trigger and the third is
 * generated from them, so "what is left" has exactly one answer even when two
 * windows are spending it at once.
 *
 * Not scoped to a session, deliberately. A balance that reset every April would
 * lose a family's money at the moment it is most likely to be holding some —
 * the advance paid in March for the year starting in April. Carrying forward is
 * therefore what happens when nobody does anything, which is the only kind of
 * carry-forward that cannot be forgotten.
 */
export type StudentFeeWalletRow = {
  id: string;
  school_id: string;
  /** Whose money it is. One wallet per child, never per family — see 0281. */
  student_id: string;
  /** Everything that ever went in. */
  credited_amount: number;
  /** Everything that ever came out — spent, paid back, or reversed. */
  debited_amount: number;
  /** `credited_amount - debited_amount`. Generated; never negative. */
  balance_amount: number;
  /**
   * Nothing more goes in or out.
   *
   * Not emptying: a closed wallet keeps its passbook, and one closed with money
   * still on it has said in `close_reason` where that money went. Reversals are
   * still accepted, so a cancellation cannot be stranded by a closure.
   */
  closed_at: string | null;
  closed_by: string | null;
  close_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** Which way a wallet moved, from the wallet's own point of view. */
export type WalletDirection = 'in' | 'out';

/**
 * Why a wallet moved — the passbook's narration.
 *
 * `deposit` and `overpayment` are the same act told apart by how much of the
 * receipt was held: the whole of it, or the change off an ordinary payment.
 * `reversal` and `adjustment` face either way; the other four cannot.
 */
export type WalletEntryKind =
  | 'deposit'
  | 'overpayment'
  | 'fee_payment'
  | 'payout'
  | 'reversal'
  | 'adjustment'
  /**
   * The two halves of one wallet-to-wallet transfer (0286).
   *
   * Two kinds rather than one told apart by direction, because the passbook
   * prints the kind and the two say different things to the person reading
   * them: one family lost money and one gained it. They share a `transfer_id`
   * and are written together by `transfer_student_wallet` or not at all.
   */
  | 'transfer_in'
  | 'transfer_out';

/**
 * One line of the passbook (0281).
 *
 * Append-only, and enforced as such. A line is never edited or removed —
 * undoing one means posting a `reversal` facing the other way and pointing at
 * it through `reverses_id`. The reason is the reason receipts are cancelled
 * rather than deleted (0126): the question asked of a wallet a year later is
 * never "what is the balance", it is "how did it come to be that", and a
 * deposit that vanished leaves a family disputing a figure against a register
 * with no record of ever having said otherwise.
 */
export type StudentWalletEntryRow = {
  id: string;
  school_id: string;
  wallet_id: string;
  direction: WalletDirection;
  kind: WalletEntryKind;
  /** Always positive. `direction` carries the sign. */
  amount: number;
  /** The year the movement happened in — not the year the money is for. */
  academic_session_id: string | null;
  /** The receipt that caused it: a deposit, a parked overpayment, a spend. */
  receipt_id: string | null;
  /** The voucher it was paid out against. */
  refund_id: string | null;
  /** The line this one undoes. Set on reversals, null everywhere else. */
  reverses_id: string | null;
  /**
   * Shared by the two lines of one transfer (0286) — the `transfer_out` on the
   * giving wallet and the `transfer_in` on the receiving one.
   *
   * A shared key rather than a pointer from one line to the other: a pointer
   * has a direction, and the passbook has to walk it from whichever end the
   * reader is standing at. Null on every other line, and never half-present.
   */
  transfer_id: string | null;
  /** Required on an adjustment, where nothing else explains the movement. */
  note: string | null;
  created_by: string | null;
  created_at: string;
};

/** Same four states as a waiver request, and for the same reasons. */
export type CancellationRequestStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

/**
 * A request to strike a receipt, waiting on its signatures (0280).
 *
 * ── Why cancelling needed a row and refunding did not ──────────────────────
 * A refund has been shaped like a request since 0067 — raised, waiting,
 * decided. A cancellation is `deleted_at` being set on the receipt, and there
 * is no half-set timestamp: the moment it is written the dues reopen and the
 * day book changes. This is where "somebody has asked, nobody has agreed"
 * lives, and the receipt is not touched until the request is approved.
 *
 * `amount` is COPIED from the receipt rather than read through it. It decides
 * which band applies, so it must not move between the asking and the signing.
 */
export type FeeCancellationRequestRow = {
  id: string;
  school_id: string;
  receipt_id: string;
  student_id: string | null;
  amount: number;
  reason: string;
  status: CancellationRequestStatus;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  created_at: string;
};

/**
 * One adhoc charge, raised (0271).
 *
 * `fee_types.nature = 'adhoc'` says a head is charged case by case and never
 * from a price list. This is the case: one child, one head, one amount, one
 * reason, on one day. The same head is raised on the same child as often as the
 * school needs to — two breakages are two rows, each with its own receipt.
 *
 * The amount is checked against `fee_types.max_amount` by a trigger, not by the
 * form alone: a ceiling only the form enforces is one an import walks past.
 */
export type FeeAdhocChargeRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  fee_type_id: string;
  student_id: string;
  /** Denormalised from the roll by a trigger — never written by the app. */
  class_id: string | null;
  amount: number;
  charged_on: string;
  /** Null is due on sight, which is what a breakage slip means. */
  due_on: string | null;
  /** Why it was raised. Required — no price list explains this line. */
  reason: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TemplateMergeFieldRow = {
  id: string;
  school_id: string;
  category: string;
  label: string;
  token: string;
  source_key: string;
  sort_order: number;
  created_at: string;
}

export type StudentLetterRow = {
  id: string;
  school_id: string;
  student_id: string | null;
  template_id: string | null;
  template_name: string | null;
  class_name: string | null;
  /** The section at issue time. Null on letters issued before 0083. */
  section: string | null;
  letter_no: string | null;
  created_by: string | null;
  created_at: string;
}

/**
 * Who a school expects to approve one act. No row, or an empty list, means
 * anyone holding the approve grant on the relevant page — how every school ran
 * before 0087. Being named does not confer the right.
 */
export type ApprovalRouteRow = {
  school_id: string;
  action_key: 'student_exit' | 'staff_exit';
  approver_ids: string[];
  updated_at: string;
}

/**
 * One member of staff leaving, from the resignation to the day they are
 * relieved — which is the write that makes them inactive. See 0088.
 */
export type StaffExitRow = {
  id: string;
  school_id: string;
  staff_id: string;
  last_working_day: string;
  reason: string;
  destination: string | null;
  status: 'requested' | 'approved' | 'rejected' | 'relieved';
  relieved_on: string | null;
  /** Typed on the relieving letter, keyed by the token it answers. */
  certificate_fields: DetailsBag;
  requested_by: string | null;
  requested_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  relieved_by: string | null;
  created_at: string;
}

/**
 * One bulk import that wrote something. See 0256.
 *
 * The counts are what the screen showed the person who pressed Import;
 * `file_path` points at the workbook they uploaded, kept in the private
 * `bulk-uploads` bucket so the question "what did Tuesday's file actually say"
 * has an answer in the school's own document. Null when the object write was
 * refused — the import still happened, the copy did not.
 */
export type BulkUploadRunRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  /**
   * Which importer wrote this run — the check constraint's own list.
   *
   * `fee_collection` is not one of the generic bulk importer's forms (0288): it
   * is written by `features/fees/bulk-collect-history`, which shares this table
   * and the archive bucket and nothing else. `bulk_run_module()` maps it to the
   * `fees` grant, so a clerk who may import a roll of students cannot read how
   * much money a collection upload took.
   *
   * `transport_fee_pricing` is the same arrangement one module over (0290),
   * written by `features/transport/fee-pricing-history`. It maps to
   * `transport`, deliberately NOT `fees`: the office that sets a bus fare has
   * no business reading the counter's takings.
   *
   * `transport_assignment` is that module's other upload (0293), written by
   * `features/transport/assign-bulk-history` — who was put on which bus, from
   * which file. It answers `transport` for the same reason.
   */
  form:
    | 'student'
    | 'staff'
    | 'health'
    | 'immunization'
    | 'fee_collection'
    | 'transport_fee_pricing'
    | 'transport_assignment';
  mode: 'add' | 'update';
  file_name: string;
  file_path: string | null;
  file_size: number | null;
  total_rows: number;
  created_count: number;
  updated_count: number;
  failed_count: number;
  skipped_count: number;
  flagged_count: number;
  /**
   * The per-row outcome, for the importers that keep one (0293).
   *
   * Counts answer "how did Tuesday's upload go"; they cannot answer "was this
   * child in it, and what happened to her row", which is what a support call
   * about a bus actually asks. Capped by the writer — the archived file in the
   * bucket is the full copy, this is the readable summary. Null for every
   * importer that keeps counts only.
   */
  details: Json | null;
  uploaded_by: string | null;
  /** Denormalised, so the list still says who after the profile is gone. */
  uploaded_by_name: string | null;
  created_at: string;
}

/**
 * One line of the STUDENT document checklist — what an enrolled child's file
 * must hold. See 0253.
 *
 * Deliberately the same shape as {@link AdmissionDocumentRow}, and deliberately
 * a different table: that list is what an applicant hands over at the counter
 * under the `admissions` grant, this one is what accumulates afterwards under
 * `students`. A name may appear on one list or the other, never both — a
 * trigger refuses the collision, because `student_documents` is unique on
 * (student_id, name) and two masters competing for one row would show the same
 * document twice on every file.
 */
export type StudentDocumentTypeRow = {
  id: string;
  school_id: string;
  name: string;
  is_required: boolean;
  /** Classes this is collected for, by name. Empty means every class. */
  class_names: string[];
  sort_order: number;
  created_at: string;
}

/**
 * One document in a child's file. See 0102.
 *
 * `document_id` points at the ADMISSION checklist (`admission_documents`) when
 * this is a line of it, and is null both for anything a school attached that no
 * list anticipated and for a line of the student checklist added by 0253 —
 * which is reached by name, the way the compliance functions reach it. `name`
 * is carried either way so a retired checklist entry does not leave a nameless
 * row.
 */
export type StudentDocumentRow = {
  id: string;
  school_id: string;
  student_id: string;
  class_id: string | null;
  section_id: string | null;
  document_id: string | null;
  name: string;
  status: DocumentStatus;
  file_url: string | null;
  issued_on: string | null;
  expires_on: string | null;
  note: string | null;
  uploaded_by: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * One health checkup, on one date. See 0102 for why this is a series rather
 * than more columns on the record.
 */
export type StudentHealthCheckupRow = {
  id: string;
  school_id: string;
  student_id: string;
  class_id: string | null;
  section_id: string | null;
  checked_on: string;
  height_cm: number | null;
  weight_kg: number | null;
  vision_left: string | null;
  vision_right: string | null;
  dental: string | null;
  ear_nose_throat: string | null;
  bp: string | null;
  pulse: number | null;
  remarks: string | null;
  /** The visiting doctor, who is not a user of this system. */
  examined_by: string | null;
  recorded_by: string | null;
  created_at: string;
  updated_at: string;
  hearing_left: string | null;
  hearing_right: string | null;
  uses_glasses: boolean;
  uses_hearing_aid: boolean;
}

export type IncidentCategory =
  | 'discipline'
  | 'bullying'
  | 'property'
  | 'attendance'
  | 'uniform'
  | 'academic'
  | 'safety'
  | 'commendation'
  | 'injury'
  | 'illness'
  | 'other';

export type IncidentSeverity = 'minor' | 'major' | 'serious';

/**
 * One entry in the conduct-and-incident register. See 0102, and 0164 for the
 * health-escalation fields (hospital referral, follow-up, parent
 * acknowledgement) and the `injury`/`illness` categories a major nurse visit
 * escalates into.
 */
export type StudentIncidentRow = {
  id: string;
  school_id: string;
  student_id: string;
  class_id: string | null;
  section_id: string | null;
  occurred_on: string;
  category: IncidentCategory;
  severity: IncidentSeverity;
  description: string;
  action_taken: string | null;
  /** The teacher who witnessed it, who is often not the person entering it. */
  reported_by: string | null;
  parents_informed: boolean;
  informed_on: string | null;
  status: 'open' | 'resolved';
  resolved_on: string | null;
  resolution: string | null;
  recorded_by: string | null;
  created_at: string;
  updated_at: string;
  /** Set when this incident was escalated automatically from a nurse visit. */
  nurse_visit_id: string | null;
  location: string | null;
  witnesses: string | null;
  hospital_name: string | null;
  transport_mode: string | null;
  accompanying_staff: string | null;
  /** Staff-entered — "Mother confirmed by phone at 3:40pm" — not a parent read-receipt. */
  parent_ack_at: string | null;
  parent_ack_note: string | null;
}

/** A follow-up note against an incident, logged until it's closed. See 0164. */
export type IncidentFollowUpRow = {
  id: string;
  school_id: string;
  incident_id: string;
  noted_on: string;
  note: string;
  created_by: string | null;
  created_at: string;
}

/** A same-day nurse's-room visit — distinct from a scheduled checkup. See 0164. */
export type NurseVisitRow = {
  id: string;
  school_id: string;
  student_id: string;
  class_id: string | null;
  section_id: string | null;
  visited_at: string;
  referred_by: string | null;
  symptoms: string | null;
  temperature: string | null;
  pulse: number | null;
  bp: string | null;
  action_taken: string | null;
  rest_given: boolean;
  sent_back_to_class: boolean;
  severity: 'minor' | 'moderate' | 'major';
  /** Set by the escalation trigger when severity is 'major'. */
  incident_id: string | null;
  recorded_by: string | null;
  created_at: string;
  updated_at: string;
}

/** One medicine given during a nurse visit, drawn from `health_medicines`. See 0164. */
export type NurseVisitMedicineRow = {
  id: string;
  school_id: string;
  nurse_visit_id: string;
  medicine_id: string;
  dosage: string | null;
  quantity: number;
  created_at: string;
}

/** The nurse-room stock master. See 0164. */
export type HealthMedicineRow = {
  id: string;
  school_id: string;
  name: string;
  unit: string | null;
  stock_qty: number;
  reorder_level: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/** A school-configurable vaccine schedule master. See 0164. */
export type ImmunizationScheduleRow = {
  id: string;
  school_id: string;
  vaccine_name: string;
  recommended_age_months: number | null;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
}

/** One vaccine given to one student. See 0164. */
export type StudentImmunizationRow = {
  id: string;
  school_id: string;
  student_id: string;
  class_id: string | null;
  section_id: string | null;
  schedule_id: string | null;
  vaccine_name: string;
  date_given: string;
  next_due_date: string | null;
  notes: string | null;
  recorded_by: string | null;
  created_at: string;
  updated_at: string;
}

export type NoteCategory =
  | 'general'
  | 'academic'
  | 'behaviour'
  | 'attendance'
  | 'fees'
  | 'health'
  | 'meeting'
  | 'phone_call';

/** A dated remark in a child's file. Not an incident — see 0102. */
export type StudentNoteRow = {
  id: string;
  school_id: string;
  student_id: string;
  class_id: string | null;
  section_id: string | null;
  noted_on: string;
  category: NoteCategory;
  body: string;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** Per-tenant settings for the student module. See 0084. */
export type StudentSettingsRow = {
  school_id: string;
  /**
   * Whether an exit must be approved before a certificate can be issued. Off
   * means the request approves itself, recorded against whoever raised it —
   * the database rule that a TC needs an approved exit is never relaxed.
   */
  exit_approval_required: boolean;
  options: Record<string, boolean | string | number | null>;
  created_at: string;
  updated_at: string;
}

/** One bulk run of documents. See 0084. */
export type DocumentBatchRow = {
  id: string;
  school_id: string;
  subject_type: 'student' | 'staff';
  kind: 'letter' | 'id_card';
  template_id: string | null;
  template_name: string | null;
  /** What the run covered, in the words it was picked with. */
  scope_label: string | null;
  count: number;
  created_by: string | null;
  created_at: string;
}

/**
 * Every letter, certificate and identity card issued to a student or a member
 * of staff. Exactly one of `student_id` / `staff_id` is set — a check
 * constraint refuses both and neither.
 *
 * Transfer certificates are the one document NOT held here: they live on
 * `student_exits`, because a TC is the end of an approval that checked a
 * balance, and those are facts about the exit rather than about the paper.
 */
/**
 * What a row in the register is a record of.
 *
 * The two fee certificates joined the letters and the identity cards in 0093:
 * each is a document about a child, printed from a design, carrying a number,
 * which is the whole of what this table holds. They answer to the `fees` grant
 * rather than to `student_letters` — see `issued_document_page` — because that
 * is where they are produced and what they are about.
 *
 * `document_batches.kind` is deliberately NOT widened to match: a fee
 * certificate is asked for by one family at a time, and there is no screen that
 * issues a run of them.
 */
export type IssuedDocumentKind =
  | 'letter'
  | 'id_card'
  | 'fee_paid_certificate'
  | 'fee_due_certificate';

export type IssuedDocumentRow = {
  id: string;
  school_id: string;
  student_id: string | null;
  staff_id: string | null;
  kind: IssuedDocumentKind;
  template_id: string | null;
  template_name: string | null;
  /** Where the person was when it was issued, not where they are now. */
  class_name: string | null;
  section: string | null;
  department: string | null;
  document_no: string | null;
  /** Typed by hand at issue time, keyed by the template token it answers. */
  fields: DetailsBag;
  batch_id: string | null;
  issued_by: string | null;
  issued_at: string;
}

/**
 * The register: issued documents and issued transfer certificates as one list.
 * A view, and read-only by construction — a TC comes into being through the
 * exit process and nowhere else.
 */
export type StudentCertificateRow = {
  id: string;
  kind: IssuedDocumentKind | 'transfer_certificate';
  school_id: string;
  student_id: string | null;
  staff_id: string | null;
  type_id: string | null;
  type_name: string | null;
  class_name: string | null;
  section: string | null;
  certificate_no: string | null;
  issued_at: string;
  issued_by: string | null;
  batch_id: string | null;
}

export type AttendanceRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  student_id: string;
  class_name: string | null;
  section: string | null;
  date: string;
  status: AttendanceStatus;
  remark: string | null;
  marked_by: string | null;
  /**
   * Maintained by trigger from `student_attendance_punches` (0086) and never
   * written by hand. Null on a day that was marked rather than punched.
   */
  first_in: string | null;
  last_out: string | null;
  punches: number;
  /** Who wrote this row. A register that mixes the two must say which is which. */
  source: 'manual' | 'device';
  /**
   * Which of the school's own statuses was picked — 0627. Null for a plain
   * built-in mark. When set, `status` is that type's counts-as (a trigger
   * keeps the two in step), so every report keeps reading `status` alone.
   */
  status_type_id: string | null;
  /**
   * How much of a present day this was — 0630. Null is a whole day; 0.5 is a
   * half day, written by the trigger from the status picked. Never read it
   * raw: `attendanceCredit(status, day_value)` is the one rule.
   */
  day_value: number | null;
  created_at: string;
  updated_at: string;
}

/**
 * A status a school added to its own register — 0627. "On Duty (OD), counts
 * as present". Two tables with the same shape: one for the children's
 * register, one for the staffroom's.
 */
export type AttendanceStatusTypeRow<CountsAs extends string = string> = {
  id: string;
  school_id: string;
  name: string;
  /** Short and upper-case — what a register cell prints. */
  code: string;
  /** The built-in status every report files this one under. */
  counts_as: CountsAs;
  /**
   * How much of a present day it is worth — 0630. 1 or 0.5 for a status that
   * counts as present (or late); always 0 for absent and leave.
   */
  attendance_value: number;
  description: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

export type StudentAttendanceStatusTypeRow = AttendanceStatusTypeRow<
  'present' | 'absent' | 'late' | 'leave'
>;
export type StaffAttendanceStatusTypeRow = AttendanceStatusTypeRow<'present' | 'absent' | 'leave'>;

/** One row per school — who gets the monthly attendance report, and when. */
export type AttendanceReportScheduleRow = {
  school_id: string;
  recipients: string[];
  day_of_month: number;
  is_enabled: boolean;
  last_sent_month: string | null;
  created_by: string | null;
  updated_at: string;
}

/** A child's claim about a moment. Append-only, exactly as the staff table is. */
export type StudentAttendancePunchRow = {
  id: string;
  school_id: string;
  student_id: string;
  attendance_id: string | null;
  /** The day `attendance_id` sits in. 0421 partitioned `attendance` by date, and a
   *  foreign key into a partitioned table has to carry its partition key. Written
   *  by the trigger alongside `attendance_id`; never set it by hand. */
  attendance_date: string | null;
  punched_at: string;
  received_at: string;
  clock_skew_seconds: number | null;
  punch_type: 'in' | 'out' | 'break_out' | 'break_in' | 'unknown';
  verify_mode: string | null;
  device_id: string | null;
  device_serial: string | null;
  device_pin: string | null;
  source: 'device' | 'manual';
  note: string | null;
  created_by: string | null;
  created_at: string;
}

/** Whether a promotion was final, or granted on a condition (0103). */
export type PromotionKind = 'permanent' | 'provisional';

/**
 * What `revert_promotions` reports back (0103).
 *
 * `blocked` are children who have picked up a record in the new year —
 * attendance, an invoice, a receipt, marks — and so cannot have that year's row
 * deleted. `blocked_by` names the tables holding them. `not_promoted` are rows
 * that were never promoted in (or whose source row is gone), so there is
 * nowhere to send them back to.
 */
export type RevertPromotionsResult = {
  reverted: number;
  blocked: number;
  blocked_by: string[];
  not_promoted: number;
};

/**
 * One entry of a whole-school promotion plan (0625). `sections` maps a source
 * section key (trimmed, lower-cased; "" for no section) to a section of the
 * target class, or null to leave the child unseated.
 */
export type SchoolPromotionPlanEntry = {
  from_class: string;
  to_class: string;
  sections: Record<string, string | null>;
};

/** What `promote_school` reports back (0625). `student_ids` are SOURCE-year rows. */
export type PromoteSchoolResult = {
  promoted: number;
  classes: { from_class: string; to_class: string; promoted: number; student_ids: string[] }[];
};

/**
 * One line of `preview_school_revert` (0626): children in one class and
 * section NOW, who came from one class and section, split into those who can
 * go back (`ready`) and those held by a record in this year (`held`).
 */
export type SchoolRevertGroup = {
  class_name: string;
  section: string | null;
  from_session_id: string;
  from_class: string;
  from_section: string | null;
  ready: number;
  held: number;
};

/** A child who cannot be sent back, and the tables holding them (0626). */
export type SchoolRevertHeld = {
  id: string;
  name: string;
  admission_no: string | null;
  class_name: string;
  held_by: string[];
};

/** `held` is capped at 500 names; `held_total` and the group counts are exact. */
export type SchoolRevertPreview = {
  groups: SchoolRevertGroup[];
  held: SchoolRevertHeld[];
  held_total: number;
};

/** What `revert_school` reports back (0626) — `revert_promotions`' shape, per class too. */
export type RevertSchoolResult = RevertPromotionsResult & {
  classes: { class_name: string; back_to: string; reverted: number }[];
};

/**
 * What a `promotion_runs` row records (0103). `clear` lifts a provisional
 * promotion's condition; `revert` deletes the new-year rows and un-marks the
 * ones they came from.
 */
export type PromotionAction = 'promote' | 'clear' | 'revert';

export type PromotionRunRow = {
  id: string;
  school_id: string;
  from_session_id: string | null;
  to_session_id: string | null;
  from_class_name: string | null;
  to_class_name: string | null;
  student_count: number;
  performed_by: string | null;
  action: PromotionAction;
  kind: PromotionKind;
  note: string | null;
  created_at: string;
}

export type CommunicationRow = {
  id: string;
  school_id: string;
  /**
   * The academic year this was filed under (0509) — the one containing its own
   * `created_at`, stamped on insert by the database. Null only where the school
   * has declared no year covering that date.
   */
  academic_session_id: string | null;
  title: string;
  body: string;
  channel: CommunicationChannel;
  audience: CommunicationAudience;
  /**
   * The class as an ID (0115), and the name it had when the campaign was sent.
   *
   * Both, deliberately. The id is what the audience is resolved from — free
   * text meant that renaming Grade 5 to Class V made every campaign to it
   * address nobody, silently, because "no recipients" is not an error. The name
   * stays because a campaign is a record of what was sent, and renaming a class
   * must not rewrite history.
   */
  class_id: string | null;
  section_id: string | null;
  class_name: string | null;
  section: string | null;
  /**
   * How this campaign spends its channels (0143).
   *
   * `smart` cascades one message per person — app, then email, then SMS — and
   * stops at the first that carries it. `normal` sends on every channel in
   * `channels`. `channel` above is kept as the first of `channels` so every
   * reader written before 0143 still returns a sensible answer.
   */
  mode: CommunicationMode;
  channels: CommunicationChannel[];
  /**
   * The audience as CHOSEN, not the people it resolved to. The resolved list
   * lives in `message_log`, one row per person — that is what answers "was my
   * child told", and it must not move when a department is renamed.
   */
  segments: CommunicationSegment[];
  priority: CommunicationPriority;
  tag: string | null;
  /**
   * The files this campaign carries (0150).
   *
   * PATHS, never URLs. A signed URL expires, and one stored here would rot into
   * a broken link on exactly the archived campaign somebody is checking.
   */
  attachments: { path: string; name: string; size: number; type: string }[];
  /** The DLT registration this exact body was composed under (0143). */
  dlt_template_id: string | null;
  /** When a draft should go out. Null means "when somebody presses send". */
  scheduled_for: string | null;
  /**
   * When a scheduled sweep TOOK this campaign to send (0511) — not a status,
   * and no screen shows it.
   *
   * The sweeper runs every minute so that `scheduled_for` means the minute it
   * says, and a campaign's status is not written until its whole audience has
   * been delivered. Without this, the next minute's sweep would find the same
   * `draft` row mid-delivery and message the school twice. Stamped by
   * `claim_due_campaigns()` under `for update skip locked`.
   */
  dispatch_claimed_at: string | null;
  /**
   * Where this campaign's text came from. The sender reads the template's DLT
   * registration through it, so a registered SMS is sent as one and free text
   * is not pretended to be. Survives the template's deletion as null.
   */
  template_id: string | null;
  status: CommunicationStatus;
  sent_at: string | null;
  /**
   * People it reached: a gateway ACCEPTED it, or it is in the app for someone
   * who was not emailed (0727). Never meant "the parent read it".
   *
   * Filled in by the drain through `refresh_campaign_delivery` (0481) as the
   * messages go out, rather than in the request that queued them — so a campaign
   * just sent reads 0 and climbs over the next minute.
   */
  delivered_count: number;
  /** `unreachable_count` plus whatever the gateway refused. Recomputed (0481). */
  failed_count: number;
  /**
   * People this campaign left with no copy anywhere: no app login, and no email
   * written to them. Set once when the campaign is sent and never recomputed;
   * the queue's own refusals are the other half of `failed_count`.
   */
  unreachable_count: number;
  error: string | null;
  /**
   * Where this campaign's sign-off stands (0303).
   *
   * Separate from `status` on purpose: a message awaiting approval is still a
   * draft — nothing has been attempted and it has no counts — and folding a
   * fifth value into `status` would have reclassified those rows for every
   * list, report and dashboard written since 0008.
   */
  approval_status: CommunicationApprovalStatus;
  /** The remark. On a rejection, the reason; on an approval, an optional note. */
  approval_note: string | null;
  approval_by: string | null;
  approval_at: string | null;
  submitted_at: string | null;
  submitted_by: string | null;
  created_by: string | null;
  /** When a published notice was last edited by its author (0653). */
  edited_at: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * How far a campaign has got through its school's sign-off (0303).
 *
 * `not_required` is two answers in one word — "this school does not ask" and
 * "this channel is not covered" — and both are decided at SEND time, so a rule
 * changed in March cannot reach back and restamp February.
 */
export type CommunicationApprovalStatus =
  | 'not_required'
  | 'pending'
  | 'approved'
  | 'rejected';

/** What this school wants signed off before it leaves the building (0303). */
export type CommunicationApprovalSettingsRow = {
  school_id: string;
  is_enabled: boolean;
  /** Which channels need a signature. Defaults to the two that cost money. */
  channels: CommunicationChannel[];
  exempt_admins: boolean;
  allow_self_approval: boolean;
  /** An approver may correct the wording rather than bounce it over a comma. */
  allow_approver_edit: boolean;
  require_reject_remark: boolean;
  updated_at: string;
  updated_by: string | null;
};

/** One act in a campaign's approval, with the wording as it stood then (0303). */
export type CommunicationApprovalEventRow = {
  id: string;
  school_id: string;
  communication_id: string;
  action: 'submitted' | 'edited' | 'approved' | 'rejected' | 'withdrawn';
  remark: string | null;
  title: string | null;
  body: string | null;
  actor_id: string | null;
  created_at: string;
}

/**
 * A notice a school sends every year — half-day Friday, fees due, sports day.
 *
 * `dlt_template_id` is the half that decides whether an SMS arrives at all: an
 * Indian gateway carries only text matching a registration, word for word. Null
 * for a notice or an email, which need none.
 */
export type CommunicationTemplateRow = {
  id: string;
  school_id: string;
  name: string;
  title: string;
  body: string;
  /** The first of `channels`, kept in step by a trigger (0728). */
  channel: CommunicationChannel;
  /** Read through `templateChannels`. */
  channels: CommunicationChannel[];
  /** The first of `audiences`, kept in step by a trigger (0728). */
  audience: CommunicationAudience;
  /** Read through `templateAudiences`. */
  audiences: CommunicationAudience[];
  dlt_template_id: string | null;
  /** The module this belongs to — fees, students, staff. Free text (0298). */
  category: string;
  /**
   * Which automatic alert this is the text for, against the catalogue in
   * `features/communication/alert-catalogue.ts`. Null for a hand-composed
   * notice, which is most of them.
   */
  event_key: string | null;
  /** The sender header this exact body was cleared under. */
  sender_id: string | null;
  approval_status: TemplateApprovalStatus;
  approval_date: string | null;
  approval_note: string | null;
  is_active: boolean;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * SMS wording registered once on the company's default header (0638).
 *
 * Offered to every school that sends on that header. A school with a header of
 * its own uses its own `communication_templates` instead, because a template
 * approved on one header does not match under another.
 */
export type PlatformSmsTemplateRow = {
  id: string;
  name: string;
  title: string;
  body: string;
  category: string;
  audience: CommunicationAudience;
  /** Required: only approved wording is common. */
  dlt_template_id: string;
  note: string | null;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
};

/**
 * The password the school last issued to a login, sealed by the app (0639).
 *
 * Service-role only: RLS is on with no policies. Deleted by a trigger on
 * `auth.users` the moment the hash changes, so a row exists only while the
 * password the school chose is still the one in use.
 */
export type IssuedPasswordSource = 'created' | 'reset' | 'admin_set' | 'otp';

export type IssuedPasswordRow = {
  profile_id: string;
  school_id: string;
  /** `v1.<iv>.<body>`; null when an OTP was sent and nobody at school knows it. */
  sealed: string | null;
  source: IssuedPasswordSource;
  must_change: boolean;
  issued_by: string | null;
  issued_at: string;
};

/**
 * How far an SMS or WhatsApp registration has got.
 *
 * `none` is a template that needs none — a notice, a push, an email. The other
 * four are the weeks between writing a body and it being allowed to carry, and
 * `rejected` holds its reason in `approval_note` so the next person does not
 * resubmit the same words.
 */
export type TemplateApprovalStatus =
  | 'none'
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'rejected';

/**
 * Whether one automatic alert fires for one school, and how (0298).
 *
 * No row means off. An upgrade must never start sending on a school's behalf,
 * so every school begins with none of these and switching one on is an act.
 */
export type CommunicationAlertRuleRow = {
  id: string;
  school_id: string;
  /** Matches a key in `features/communication/alert-catalogue.ts`. */
  event_key: string;
  is_enabled: boolean;
  channels: CommunicationChannel[];
  audience: CommunicationAudience;
  /** Days before the thing itself. 0 means "as it happens". */
  lead_days: number;
  /** The hour to send at, school local time. Null means "as it happens". */
  send_hour: number | null;
  note: string | null;

  /* ── Who exactly hears it (0299) ────────────────────────────────────────
   *
   * Every one of these is EMPTY by default, and empty means "no narrowing" —
   * so a rule written before 0299 keeps addressing exactly whom it addressed.
   * Ids and not names, for the reason 0115 gives: a renamed class stored as
   * text addresses nobody, silently. */

  /** Classes this is narrowed to. Empty means every class. */
  class_ids: string[];
  /** Sections, narrower still. A section implies its class. */
  section_ids: string[];
  /** Departments, when the audience is staff. Empty means all of them. */
  department_ids: string[];
  /**
   * Named staff copied on every send, IN ADDITION to the audience — never a
   * narrowing list. See 0299 for why the two meanings are kept apart.
   */
  staff_ids: string[];
  /** A school's own line, appended to what goes out. Not `note`, which is internal. */
  footer_note: string | null;

  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * Why one firing of one automatic alert sent what it sent (0301).
 *
 * `message_log` records messages; this records DECISIONS — including the
 * firings that sent nothing, which leave no transport row behind and are
 * otherwise indistinguishable from an alert nobody ever triggered.
 */
export type CommunicationAlertLogRow = {
  id: string;
  school_id: string;
  /**
   * The academic year this was filed under (0509) — the one containing its own
   * `created_at`, stamped on insert by the database. Null only where the school
   * has declared no year covering that date.
   */
  academic_session_id: string | null;
  event_key: string;
  fired_at: string;
  /** 0432 — `queued` is the normal ending now that alerts go through the outbox. */
  status:
    | 'queued'
    | 'sent'
    | 'nothing_sent'
    | 'off'
    | 'no_channel'
    | 'no_recipients'
    | 'error';
  channels: string[];
  recipients: number;
  /** 0432 — messages written to `message_outbox`. Their fate is in `message_log`. */
  queued: number;
  /** Delivered inline. Since 0430 that means the in-app bell and nothing else. */
  sent: number;
  failed: number;
  skipped: number;
  detail: string | null;
  entity_type: string | null;
  entity_id: string | null;
  actor_id: string | null;
  created_at: string;
};

/** §CM-3. One row per reader, because "which families have not seen it" is the
 *  question a school asks — and a counter answers nothing. */
export type CommunicationReadRow = {
  communication_id: string;
  profile_id: string;
  school_id: string;
  read_at: string;
};

/** 0651. One row per person who liked a notice. */
export type CommunicationLikeRow = {
  communication_id: string;
  profile_id: string;
  school_id: string;
  liked_at: string;
};

/* -------------------------------------------------------------------------- */
/* Parent forms (0308)                                                        */
/* -------------------------------------------------------------------------- */

/** draft → published → closed. Only `published` is answerable. */
export type ParentFormStatus = 'draft' | 'published' | 'closed';

/**
 * The eleven block kinds a form is built from.
 *
 * `section` is not a question — it is a titled break with descriptive text. It
 * shares this union, and the table, because a form is ONE ordered list and
 * splitting it would make every renderer merge the two halves back together.
 */
export type ParentFormQuestionKind =
  | 'short_text'
  | 'long_text'
  | 'number'
  | 'date'
  | 'single_choice'
  | 'multi_choice'
  | 'dropdown'
  | 'yes_no'
  | 'rating'
  | 'file'
  | 'section';

/** How the school chose who to issue a form to. */
export type ParentFormAudience =
  | { kind: 'all' }
  | { kind: 'classes'; classes: string[] }
  | { kind: 'students'; students: string[] };

/** Per-kind knobs. Every field optional; the renderer supplies the defaults. */
export type ParentFormQuestionSettings = {
  /** number */
  min?: number;
  max?: number;
  /** rating — the top of the scale, 3 to 10. */
  scale?: number;
  /** file */
  maxFiles?: number;
  accept?: string[];
};

/** A questionnaire the school issues to families through the parent portal. */
export type ParentFormRow = {
  id: string;
  school_id: string;
  title: string;
  description: string | null;
  status: ParentFormStatus;
  opens_on: string | null;
  /** Inclusive: "by Friday" means Friday still counts. */
  closes_on: string | null;
  audience: ParentFormAudience;
  /** Whether a family may revise an answer it has already sent. */
  allow_edit: boolean;
  published_at: string | null;
  closed_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** One ordered block of a form. */
export type ParentFormQuestionRow = {
  id: string;
  school_id: string;
  form_id: string;
  /** Dense and 1-based. The builder rewrites the whole list on every save. */
  position: number;
  kind: ParentFormQuestionKind;
  label: string;
  help_text: string | null;
  is_required: boolean;
  options: string[];
  settings: ParentFormQuestionSettings;
  /**
   * Show this only when that question holds one of `show_when_values`. A
   * dangling or forward reference means "always show" — failing open, because a
   * permanently hidden required question cannot be answered.
   */
  show_when_question_id: string | null;
  show_when_values: string[];
  created_at: string;
};

/** The list a form was issued to, frozen at publish. */
export type ParentFormRecipientRow = {
  form_id: string;
  student_id: string;
  school_id: string;
  /** The child's class AT ISSUE — what the export and the file name are built from. */
  class_at_issue: string | null;
  issued_at: string;
};

/** One per child per form. A `draft` counts as no reply at all. */
export type ParentFormResponseRow = {
  id: string;
  school_id: string;
  form_id: string;
  student_id: string;
  status: 'draft' | 'submitted';
  submitted_by: string | null;
  submitted_at: string | null;
  created_at: string;
  updated_at: string;
};

/** A file as it sits in the private `parent-form-uploads` bucket. */
export type ParentFormUpload = {
  /** A key inside the bucket, never a URL — a stored signed URL is a link that rots. */
  path: string;
  /** What the parent's phone called it. The school's download is renamed. */
  name: string;
  size: number;
  type: string;
};

/**
 * One answer.
 *
 * Five typed columns rather than one jsonb, because this leaves the building as
 * a spreadsheet: a date in jsonb reaches Excel as text and does not sort, a
 * number reaches it as text and does not sum.
 */
export type ParentFormAnswerRow = {
  id: string;
  school_id: string;
  response_id: string;
  question_id: string;
  answer_text: string | null;
  answer_number: number | null;
  answer_date: string | null;
  answer_options: string[];
  files: ParentFormUpload[];
  updated_at: string;
};

/** What a campaign actually achieved: accepted, not accepted, and opened. */
export type CommunicationReachRow = {
  school_id: string;
  communication_id: string;
  title: string;
  channel: CommunicationChannel;
  audience: CommunicationAudience;
  class_id: string | null;
  class_name: string | null;
  status: CommunicationStatus;
  sent_at: string | null;
  delivered_count: number;
  failed_count: number;
  read_count: number;
  messages_sent: number;
  messages_not_sent: number;
};

export type DeviceTokenRow = {
  id: string;
  school_id: string;
  profile_id: string;
  token: string;
  platform: 'web' | 'ios' | 'android';
  audience: string;
  last_seen: string;
  created_at: string;
}

/* -------------------------------------------------------------------------- */
/* Chat (0111)                                                                 */
/* -------------------------------------------------------------------------- */

export type ConversationKind = 'dm' | 'group';
export type ConversationGroupKind = 'custom' | 'class' | 'department' | 'transport';
export type ConversationSendPolicy = 'everyone' | 'admins_only';
export type ConversationParticipantRole = 'member' | 'admin';

/* -------------------------------------------------------------------------- */
/* Chat groups (0116) — participant_a/participant_b (0111) retired in favour  */
/* of conversation_participants, so a conversation can hold two people (a dm) */
/* or many (a group).                                                         */
/* -------------------------------------------------------------------------- */

export type ConversationRow = {
  id: string;
  school_id: string;
  kind: ConversationKind;
  /** Group display name; null for a dm. */
  name: string | null;
  description: string | null;
  icon_url: string | null;
  /** Null for a dm; distinguishes a staff-made group from an ERP-synced one. */
  group_kind: ConversationGroupKind | null;
  sync_section_id: string | null;
  sync_department_id: string | null;
  /** 0632 — the bus route a `group_kind = 'transport'` group is kept in step with. */
  sync_route_id: string | null;
  send_policy: ConversationSendPolicy;
  /** 0295 — who may add members. Defaults to 'admins_only', which is what `add_group_member` hard-required before it became a choice. */
  add_policy: ConversationSendPolicy;
  /** 0295 — who may rename the group or change its description. Changing a POLICY stays admin-only whatever this says. */
  edit_policy: ConversationSendPolicy;
  /** Always paired with send_policy='admins_only' (0158) — one-way announcement, group_kind stays 'custom'. */
  is_broadcast: boolean;
  created_by: string | null;
  archived_at: string | null;
  /** `least(a,b)::text || ':' || greatest(a,b)::text`; null for a group. Enforces one dm per pair. */
  dm_key: string | null;
  last_message_at: string | null;
  last_message_preview: string | null;
  created_at: string;
}

export type ConversationParticipantRow = {
  conversation_id: string;
  profile_id: string;
  role: ConversationParticipantRole;
  /** True for a row only the Class/Department sync trigger (0117+) may write. */
  is_synced: boolean;
  joined_at: string;
}

export type ConversationStateRow = {
  conversation_id: string;
  profile_id: string;
  muted: boolean;
  notification_preference: 'all' | 'mentions' | 'muted';
  archived: boolean;
  hidden_at: string | null;
  last_read_at: string | null;
  /** Stamped by trg_conversation_state_touch; the column the trigger wanted since 0111 and only got in 0397. */
  updated_at: string;
}

export type MessageRow = {
  id: string;
  school_id: string;
  conversation_id: string;
  sender_id: string;
  body: string | null;
  created_at: string;
  delivered_at: string | null;
  read_at: string | null;
  /** Set when this message quotes another in the same conversation (0122). */
  reply_to_id: string | null;
  /** True when this row was created by forwarding another message's content (0122). */
  is_forwarded: boolean;
  /** Set by `edit_message` (0122); null means never edited. */
  edited_at: string | null;
  /** Set by `delete_message_for_everyone` (0122); body is nulled out alongside it. */
  deleted_at: string | null;
  pinned_at: string | null;
  pinned_by: string | null;
  /** Snapshot of the first URL's og: metadata at send time (0126) — null if the body has no link, or the fetch failed. */
  link_preview: { url: string; title: string | null; description: string | null; imageUrl: string | null; siteName: string | null } | null;
  /**
   * The id the SENDING CLIENT made up before this row existed (0383).
   *
   * It is what lets that client match its own optimistic bubble to the
   * committed row — its Realtime echo usually arrives before its own server
   * action returns, so "is this the message I am waiting for" has no other
   * answer — and what makes a retried send idempotent rather than a double
   * post. Null on anything written server-side.
   */
  client_token: string | null;
  /** Written by `chat_monitor_intervene` (0383): someone watching this conversation, who is not in it, has stepped in. Rendered as an outsider's note, never as an ordinary member's message. */
  is_monitor_note: boolean;
}

export type MessageAttachmentRow = {
  id: string;
  message_id: string;
  school_id: string;
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  created_at: string;
}

/** Per-user star state on a message (0122) — private, plain RLS, no RPC. */
export type MessageStarRow = {
  message_id: string;
  profile_id: string;
  created_at: string;
}

/** One reaction on a message (0126) — one row per (message, profile); conversation_id is trigger-populated for Realtime filtering. */
export type MessageReactionRow = {
  message_id: string;
  profile_id: string;
  conversation_id: string;
  emoji: string;
  created_at: string;
}

/** One @mention on a message (0126) — private per-user, server-written only (see insertMessage). */
export type MessageMentionRow = {
  message_id: string;
  profile_id: string;
  created_at: string;
}

/** Cached og: metadata for a URL (0126) — not tenant-scoped, purely public data. */
export type LinkPreviewRow = {
  url: string;
  title: string | null;
  description: string | null;
  image_url: string | null;
  site_name: string | null;
  fetched_at: string;
  fetch_failed: boolean;
}

/**
 * One allowed chat-role pairing (0125). `subject_a`/`subject_b` are each
 * either a `roles.id` (a real, school-defined role), the literal `'parent'`
 * (every portal profile), or the literal `'unassigned'` (a staff/teacher
 * profile with no `role_id`) — always canonicalised `subject_a <= subject_b`.
 * Row existence = allowed; there is no `allowed` column.
 */
export type ChatPermissionMatrixRow = {
  school_id: string;
  subject_a: string;
  subject_b: string;
  created_at: string;
}

/* -------------------------------------------------------------------------- */
/* Academic setup (0015)                                                       */
/* -------------------------------------------------------------------------- */

export type TermRow = {
  id: string;
  school_id: string;
  academic_session_id: string;
  /** A short label for report cards, where "Term 1" will not fit (0225). */
  code: string | null;
  name: string;
  start_date: string | null;
  end_date: string | null;
  sort_order: number;
  /**
   * What this term is worth when a final result combines several (§2.1).
   * Added by 0126 to the ONE term list rather than kept on a parallel
   * `exam_terms` — a school has one set of terms, made in Academic Structure.
   */
  weightage: number;
  /** Off keeps the term for history and takes it out of this year's result. */
  is_active: boolean;
  created_at: string;
}

/**
 * Which children take an optional subject.
 *
 * `class_subjects.is_elective` says a subject is optional for a class; nothing
 * said who takes it, so an elective could not be marked or printed correctly.
 * A mandatory subject needs no row here — the whole class takes it.
 */
export type StudentSubjectRow = {
  id: string;
  school_id: string;
  student_id: string;
  class_subject_id: string;
  class_id: string | null;
  section_id: string | null;
  starts_on: string;
  /** Null means still taking it. */
  ends_on: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type HouseRow = {
  id: string;
  school_id: string;
  name: string;
  code: string | null;
  color: string;
  motto: string | null;
  head_staff_id: string | null;
  sort_order: number;
  created_at: string;
}

export type StreamRow = {
  id: string;
  school_id: string;
  name: string;
  code: string | null;
  description: string | null;
  sort_order: number;
  created_at: string;
}

export type CurriculumRow = {
  id: string;
  school_id: string;
  name: string;
  board: string | null;
  description: string | null;
  is_active: boolean;
  created_at: string;
}

export type SubjectRow = {
  id: string;
  school_id: string;
  name: string;
  code: string | null;
  subject_type: SubjectType;
  /** Co-scholastic subjects are graded but excluded from percentage totals. */
  is_graded: boolean;
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export type SubjectGroupRow = {
  id: string;
  school_id: string;
  name: string;
  stream_id: string | null;
  description: string | null;
  min_choices: number;
  max_choices: number | null;
  created_at: string;
}

export type SubjectGroupSubjectRow = {
  id: string;
  school_id: string;
  group_id: string;
  subject_id: string;
  is_elective: boolean;
  sort_order: number;
}

export type ClassSubjectRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  class_id: string;
  subject_id: string;
  /** Null = the whole class; set to give one section its own teacher. */
  section_id: string | null;
  staff_id: string | null;
  is_elective: boolean;
  max_marks: number;
  pass_marks: number;
  weekly_periods: number;
  sort_order: number;
  created_at: string;
}

export type PeriodRow = {
  id: string;
  school_id: string;
  name: string;
  /** `HH:MM:SS` */
  start_time: string;
  end_time: string;
  is_break: boolean;
  sort_order: number;
  created_at: string;
}

export type WorkingDayRow = {
  id: string;
  school_id: string;
  weekday: Weekday;
  is_working: boolean;
  is_half_day: boolean;
  note: string | null;
}

export type HolidayRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  name: string;
  start_date: string;
  /** Single-day holidays repeat `start_date` rather than leaving this null. */
  end_date: string;
  holiday_type: HolidayType;
  description: string | null;
  created_at: string;
  /**
   * Does the school shut. `is_working_day()` and `leave_day_class()` read this
   * and `is_school_wide`, never the type — a sports day is on the calendar and
   * the register still runs.
   */
  closes_school: boolean;
  /** `#rrggbb`, enforced by a check constraint because the grid styles with it. */
  color: string;
  recurrence: HolidayRecurrence;
  /** The horizon of a repeating entry. Null exactly when `recurrence` is `none`. */
  recurrence_until: string | null;
  /**
   * Set on occurrences 2..n of a series. The first occurrence IS the parent
   * row, so a series is the parent plus its children — there is no template
   * row that is not also a date on the calendar.
   */
  recurrence_parent_id: string | null;
  /**
   * Maintained by trigger from `holiday_classes` / `holiday_departments`.
   * False the moment an entry names a class or a department, which is what
   * keeps one class's outing from closing the school for everybody.
   */
  is_school_wide: boolean;
  created_by: string | null;
  updated_at: string;
}

/** Which classes a calendar entry is for. No rows means the whole school. */
export type HolidayClassRow = {
  id: string;
  school_id: string;
  holiday_id: string;
  class_id: string;
  created_at: string;
}

/** Which departments a calendar entry is for. No rows means the whole school. */
export type HolidayDepartmentRow = {
  id: string;
  school_id: string;
  holiday_id: string;
  department_id: string;
  created_at: string;
}

export type TimetableEntryRow = {
  id: string;
  school_id: string;
  academic_session_id: string | null;
  class_id: string;
  section_id: string;
  weekday: Weekday;
  period_id: string;
  subject_id: string | null;
  staff_id: string | null;
  room: string | null;
  created_at: string;
  updated_at: string;
}

/** One resolved cell of a section's week, as returned by `timetable_grid()`. */
export type TimetableGridRow = {
  entry_id: string;
  weekday: Weekday;
  period_id: string;
  period_name: string;
  start_time: string;
  end_time: string;
  is_break: boolean;
  sort_order: number;
  subject_id: string | null;
  subject_name: string | null;
  staff_id: string | null;
  staff_name: string | null;
  room: string | null;
}

/* -------------------------------------------------------------------------- */
/* Tenant settings, integrations and subscription (0010)                       */
/* -------------------------------------------------------------------------- */

/** Design tokens a tenant may override. Stored as JSON so new tokens need no migration. */
export type SchoolTheme = {
  primary?: string;
  accent?: string;
  radius?: string;
  mode?: 'light' | 'dark' | 'system';
}

export type SchoolBrandingAssets = {
  favicon_url?: string;
  login_banner_url?: string;
  report_header_url?: string;
  tagline?: string;
}

/** Module switches read by the sidebar and route guards. Absent key = enabled. */
export type SchoolFeatures = Record<string, boolean>;

export type SchoolSettingsRow = {
  school_id: string;
  timezone: string;
  locale: string;
  date_format: string;
  currency: string;
  currency_symbol: string;
  week_start: number;
  session_start_month: number;
  theme: SchoolTheme;
  branding: SchoolBrandingAssets;
  features: SchoolFeatures;
  /** Modules the school bought (0662). NULL = every module. Only the platform sets it. */
  licensed_modules: string[] | null;
  storage_quota_mb: number;
  storage_used_mb: number;
  /** 0665 — offer parents on WhatsApp the menu to raise a helpdesk ticket. */
  whatsapp_ticket_menu: boolean;
  created_at: string;
  updated_at: string;
}

/**
 * `secrets` is admin-only at the RLS layer and must never be sent to a client
 * component — read it in a server action, write it back, and hand the UI the
 * redacted `SchoolIntegrationStatusRow` instead.
 */
export type SchoolIntegrationRow = {
  id: string;
  school_id: string;
  kind: IntegrationKind;
  provider: string;
  is_enabled: boolean;
  is_verified: boolean;
  verified_at: string | null;
  last_error: string | null;
  config: Record<string, Json | undefined>;
  secrets: Record<string, Json | undefined>;
  created_at: string;
  updated_at: string;
}

/**
 * The delivery account every school shares (0309).
 *
 * `school_integrations` holds a row per tenant and was, for a while, the only
 * home an API key had — so one Spring Edge key lived in as many copies as there
 * were schools. This is the platform's own account, resolved as the FALLBACK
 * when a school has no row of its own. `lib/messaging/send.ts` owns that order.
 *
 * `secrets` is under the same rule as its per-school sibling, and more so: this
 * key is not scoped to a tenant at all, so there is no "their own" version of
 * it anybody but the super admin may read. Never send it to a client component.
 */
export type PlatformIntegrationRow = {
  id: string;
  /** One row per channel, enforced by a unique constraint. */
  /** `payment_partner` is the SchoolDemo Razorpay partner key (0721). */
  kind: Extract<IntegrationKind, 'sms' | 'whatsapp' | 'smtp'> | 'payment_partner';
  provider: string;
  /**
   * The master switch for this channel platform-wide. NOT a promise that every
   * school sends: SMS still needs the school's own `schools.sms_sender_id`.
   */
  is_enabled: boolean;
  is_verified: boolean;
  verified_at: string | null;
  last_error: string | null;
  config: Record<string, Json | undefined>;
  secrets: Record<string, Json | undefined>;
  created_at: string;
  updated_at: string;
}

/**
 * One message this system tried to send.
 *
 * No body. A login passcode goes out by SMS and a log row is a place a secret
 * would live forever — the same reason `portal_issue_credential` refuses to
 * audit the passcode it returns. `preview` is the message's text, up to a
 * thousand characters, with passcodes redacted — and on a secret message
 * (an OTP, login details) with every code, password and link masked (0633).
 */
export type MessageLogRow = {
  id: string;
  school_id: string;
  /**
   * The academic year this was filed under (0509) — the one containing its own
   * `created_at`, stamped on insert by the database. Null only where the school
   * has declared no year covering that date.
   */
  academic_session_id: string | null;
  /** `push` joined with 0115 and `whatsapp` with 0144 — one log answers "who was told". */
  channel: 'sms' | 'email' | 'push' | 'whatsapp';
  /** What it was for — 'admission.login' — not what it said. */
  purpose: string;
  recipient: string;
  /** sent = the provider accepted it, not that it arrived. */
  status: 'sent' | 'failed' | 'skipped';
  provider: string | null;
  provider_ref: string | null;
  error: string | null;
  preview: string | null;
  entity_type: string | null;
  entity_id: string | null;
  /**
   * The queued message this delivery was made for — 0435.
   *
   * Null on every row an inline sender wrote, and on everything written before
   * that migration. Set, it is how a worker that restarts after a kill knows
   * this message already went out.
   */
  outbox_id: string | null;
  /**
   * Who this was FOR, and under which hat (0517).
   *
   * `recipient` is the address the gateway was handed, and an address is not a
   * person: on this database one mailbox belongs to a staff member, a guardian
   * and a student at once. Null on every row written before 0517 and wherever
   * the recipient has no login — the Inbox prefers this and falls back to
   * matching the address.
   */
  recipient_profile_id: string | null;
  /** staff | guardian | student | applicant | other. Not derivable from the
   *  profile: one person is routinely several of these. */
  recipient_kind: 'staff' | 'guardian' | 'student' | 'applicant' | 'other' | null;
  /**
   * SMS parts this message used — what the gateway charges (0633). Null on
   * other channels and on rows written before 0633; count those as 1.
   */
  sms_credits?: number | null;
  /** When the operator confirmed delivery. Null = no confirmation yet (0633). */
  delivered_at?: string | null;
  /** WhatsApp only: when the recipient opened it (0660). */
  read_at?: string | null;
  created_by: string | null;
  created_at: string;
}

/** 0661 — where a parent's number is in being matched to a school. */
export type WhatsappRoutingStage =
  | 'ask_school'
  | 'ask_number'
  | 'choose_school'
  | 'assigned'
  | 'gave_up'
  /** 0664 — the parent stopped answering; their next message starts afresh. */
  | 'closed';

export type WhatsappRoutingRow = {
  from_number: string;
  stage: WhatsappRoutingStage;
  candidate_school_ids: string[];
  school_id: string | null;
  attempts: number;
  /** 0665 — the registered number the parent typed, when not the one they write from. */
  verified_number: string | null;
  created_at: string;
  updated_at: string;
};

/** 0665 — where a parent's chat with their school is in the WhatsApp menu. */
export type WhatsappDeskStage =
  | 'menu'
  | 'pick_student'
  | 'pick_queue'
  | 'pick_category'
  | 'ask_subject'
  | 'ask_description'
  | 'ask_ticket_no'
  | 'find_student'
  | 'verify_guardian'
  | 'support'
  | 'chatting'
  | 'closed';

export type WhatsappDeskRow = {
  from_number: string;
  school_id: string;
  stage: WhatsappDeskStage;
  draft: Json;
  options: Json;
  attempts: number;
  created_at: string;
  updated_at: string;
};

/** 0660 — a WhatsApp message a parent sent the school. Written by the webhook only. */
export type WhatsappInboundRow = {
  id: string;
  /** Null until the parent's school is known (0661); no school can read it then. */
  school_id: string | null;
  wa_message_id: string;
  /** Digits with country code: `919876543210`. */
  from_number: string;
  contact_name: string | null;
  message_type: string;
  body: string | null;
  media_id: string | null;
  /** The `wamid` of the school's message this replies to. */
  in_reply_to: string | null;
  phone_number_id: string | null;
  /** 0680 — WhatsApp's description of a file: mime type, file name, any link. */
  media: Json | null;
  /** 0680 — our copy in the `whatsapp-media` bucket. */
  media_path: string | null;
  /** 0680 — why there is no copy. */
  media_error: string | null;
  /** 0700 — the helpdesk ticket this file was sent for. */
  ticket_id: string | null;
  /** 0700 — when it was copied onto that ticket; null while it waits. */
  ticket_attached_at: string | null;
  received_at: string;
  created_at: string;
};

/**
 * A message decided but not yet sent — 0430.
 *
 * ── Why this is not `message_log` with two extra columns ──────────────────
 * Because they answer opposite questions. `message_log` is written AFTER an
 * attempt and says what a provider did; it is append-only, it is never updated,
 * and every row in it is history. This is written BEFORE any attempt and says
 * what somebody intends; every row in it is a claim on a worker's time, and it
 * is updated until it reaches a terminal status and then never read again.
 *
 * Putting both in one table would mean a claim index over three hundred
 * million rows of history to find the four hundred that still need sending.
 *
 * ── The pair that identifies a row ────────────────────────────────────────
 * `(id, created_at)`. The table is partitioned by month, and Postgres requires
 * the partition key inside every unique index, so the primary key is the pair
 * and every function that closes a row takes both.
 */
/**
 * A person's opt-out, per module, per channel (0525).
 *
 * ABSENCE MEANS ENABLED. A row exists only where somebody has actually
 * declined something, so the table stays the size of the disagreements rather
 * than the size of the estate — 15 modules x 4 channels x every account would
 * be tens of millions of rows saying "yes, as usual".
 *
 * Rung-1 messages ignore this table entirely: see `priority.ts`.
 */
export type NotificationPreferenceRow = {
  id: string;
  school_id: string;
  profile_id: string;
  /** An `ALERT_MODULES` value — fees, attendance, exams … */
  module: string;
  /** No `notice`: the bell is the record of what was sent, not a channel. */
  channel: 'sms' | 'email' | 'whatsapp' | 'push';
  is_enabled: boolean;
  created_at: string;
  updated_at: string;
};

/**
 * One message intent, claimed once (0529).
 *
 * Deliberately NOT a column on `message_outbox`: that table is range
 * partitioned on `created_at`, and Postgres requires a unique index on a
 * partitioned table to include every partition key column — so the best
 * available there would permit the same key twice a second apart, which is
 * not idempotency at all while looking exactly like it.
 *
 * Written and read only by `enqueue` under the service role. RLS is on and no
 * policy grants anything: a queue is not a tenant's data to browse.
 */
export type NotificationIdempotencyRow = {
  school_id: string;
  /** Composed by the caller from event + entity + recipient + channel. */
  key: string;
  /** What the claim produced, so a duplicate can be explained. */
  outbox_id: string | null;
  created_at: string;
};

export type MessageOutboxRow = {
  id: string;
  school_id: string;
  channel: 'sms' | 'email' | 'push' | 'whatsapp';
  /**
   * A number for SMS and WhatsApp, an address for email — and a PROFILE ID for
   * push, whose device tokens are resolved at send time rather than queued.
   */
  recipient: string;
  /**
   * Who this was FOR, and under which hat (0517).
   *
   * `recipient` is the address the gateway was handed, and an address is not a
   * person: on this database one mailbox belongs to a staff member, a guardian
   * and a student at once. Null on every row written before 0517 and wherever
   * the recipient has no login — the Inbox prefers this and falls back to
   * matching the address.
   */
  recipient_profile_id: string | null;
  /** staff | guardian | student | applicant | other. Not derivable from the
   *  profile: one person is routinely several of these. */
  recipient_kind: 'staff' | 'guardian' | 'student' | 'applicant' | 'other' | null;
  /** Email only. */
  subject: string | null;
  /** The message as plain text, already personalised. Sent verbatim. */
  body: string;
  /** Email only. Null means send `body` as plain text. */
  html: string | null;
  /** The approved WhatsApp template name this body was cleared under. */
  template_id: string | null;
  /** The DLT registration this body was cleared under, for Indian SMS. */
  dlt_id: string | null;
  /**
   * Storage PATHS, never bytes (0480): `[{path, name, size, type}]`, the same
   * shape `communications.attachments` holds.
   *
   * Read on the drain's EMAIL branch only. A row that falls back from email to
   * SMS (0440) keeps this list — `finish_outbox_batch` rewrites the channel in
   * place — and the SMS gets a link in its body instead, which is what
   * `deliverSegmented` has always done.
   */
  attachments: { path: string; name: string; size: number; type: string }[] | null;
  /** 1 = urgent, 3 = today, 5 = same day. See `features/communication/priority.ts`. */
  priority: number;
  status: 'pending' | 'sending' | 'sent' | 'failed' | 'skipped';
  /** Incremented when a worker CLAIMS the row, not when a send fails. */
  attempts: number;
  /** Null on a row never tried. Otherwise the earliest a worker may claim it again. */
  retry_at: string | null;
  provider: string | null;
  provider_ref: string | null;
  error: string | null;
  /** The lease. A row `sending` since before now() - lease is recoverable. */
  claimed_at: string | null;
  claimed_by: string | null;
  /** `alert.fee.due_reminder`. Carried into `message_log` unchanged. */
  purpose: string;
  entity_type: string | null;
  entity_id: string | null;
  created_by: string | null;
  created_at: string;
  sent_at: string | null;
  /**
   * Where this message goes if its channel refuses the recipient outright
   * (0440). Null = no fallback, and a terminal failure is terminal.
   *
   * Both sentences are rendered when the message is queued, because the wording
   * is per channel — an SMS body has a 160-character meter and a DLT
   * registration that must match it word for word, and a worker that re-rendered
   * would be a second renderer out of sight of the composer's.
   */
  fallback_channel: 'sms' | 'email' | 'push' | 'whatsapp' | null;
  fallback_body: string | null;
  fallback_dlt_id: string | null;
  fallback_template_id: string | null;
}

/**
 * A school's channel policy — 0440.
 *
 * No row means disabled, which means every channel an alert ticks gets its own
 * message: exactly how this platform behaved before the table existed. Moving a
 * school's families onto WhatsApp needs a Business account and approved
 * templates, so it is a decision somebody makes on a screen and never one a
 * migration makes for five hundred tenants.
 */
export type MessageRoutingSettingsRow = {
  school_id: string;
  is_enabled: boolean;
  /** Where a non-urgent message goes when the policy is on. */
  preferred_channel: 'sms' | 'whatsapp';
  /** Where it goes when the preferred channel refuses the recipient. */
  fallback_channel: 'sms' | 'whatsapp';
  /** At or below this rung the policy is ignored — see `urgent_channel`. */
  urgent_up_to: number;
  /** What an urgent message uses, whatever the saving would have been. */
  urgent_channel: 'sms' | 'whatsapp';
  updated_at: string;
  updated_by: string | null;
}

/**
 * A number a channel cannot deliver to — 0440.
 *
 * Platform-wide, unlike `mail_suppressions` (0427): a hard bounce is about a
 * mailbox and a complaint is about a relationship with one school, but "this
 * number has no WhatsApp" is a fact about the number and about nobody's
 * relationship with anybody.
 *
 * Nothing here is suppressed. The parent still gets the message, by SMS.
 */
export type ChannelUnreachableRow = {
  id: string;
  channel: 'sms' | 'whatsapp';
  recipient: string;
  reason: 'not_registered' | 'refused' | 'manual';
  detail: string | null;
  occurrences: number;
  first_seen_at: string;
  last_seen_at: string;
}

/**
 * An SES sending identity — 0412.
 *
 * `school_id` null is the platform's own domain, the fallback every school
 * without DNS of its own sends on. `verified` is SES's answer cached at
 * `last_checked_at`; the authority is AWS, and a screen showing one without the
 * other is claiming something it cannot know.
 */
export type MailIdentityRow = {
  id: string;
  /** Null = the platform's own domain, owned by nobody. */
  school_id: string | null;
  /** A domain ('greenwood.edu') or one address. A domain is the right answer. */
  identity: string;
  identity_type: 'domain' | 'email';
  verified: boolean;
  /** SES's own word: PENDING, SUCCESS, FAILED, NOT_STARTED, TEMPORARY_FAILURE. */
  dkim_status: string | null;
  /** The three CNAME names the school's IT must publish. */
  dkim_tokens: string[];
  last_checked_at: string | null;
  last_error: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * An address this platform must not email again — 0427.
 *
 * `school_id` null is platform-wide and is what a HARD BOUNCE produces: a
 * mailbox that does not exist does not exist for one school and exist for
 * another. A COMPLAINT is scoped to the school complained about, because a
 * parent with children at two schools who reports one has said nothing at all
 * about the other.
 */
export type MailSuppressionRow = {
  id: string;
  /** Null = every school. Set = this school only. */
  school_id: string | null;
  /** Folded to lower case by `suppress_mail_address()`, which is its only writer. */
  address: string;
  reason: 'hard_bounce' | 'complaint' | 'manual';
  detail: string | null;
  occurrences: number;
  first_seen_at: string;
  last_seen_at: string;
  created_at: string;
}

/**
 * A delivery notification from SES — 0427.
 *
 * The numerator of the bounce and complaint rates; the denominator is
 * `message_log`, because SES sends delivery events only where an event
 * destination exists and sends bounces regardless.
 */
export type MailEventRow = {
  id: string;
  /** Null when the event could not be attributed. Never guessed. */
  school_id: string | null;
  /** SES's MessageId — the same value `message_log.provider_ref` carries. */
  message_ref: string | null;
  event_type: 'delivery' | 'bounce' | 'complaint' | 'reject' | 'other';
  /** 'Permanent' or 'Transient' on a bounce. Only Permanent suppresses. */
  bounce_type: string | null;
  bounce_sub: string | null;
  address: string | null;
  detail: string | null;
  occurred_at: string;
  created_at: string;
}

export type SchoolIntegrationStatusRow = {
  school_id: string;
  kind: IntegrationKind;
  provider: string;
  is_enabled: boolean;
  is_verified: boolean;
  verified_at: string | null;
  /**
   * For the `smtp` row only, the address this school's mail goes out as; null
   * on every other kind. Added in 0302 — a sender address is not a secret, and
   * a school that cannot see it cannot answer what its own parents receive.
   * Falls back to the address on the school's profile, exactly as the send path
   * does, so the two can never disagree.
   */
  from_email: string | null;
  /** The name beside that address. Same rule, falling back to the school's name. */
  from_name: string | null;
}

export type SubscriptionPlanRow = {
  id: string;
  name: string;
  code: string;
  description: string | null;
  price_monthly: number;
  price_half_yearly: number;
  price_yearly: number;
  /** null = unlimited */
  max_students: number | null;
  max_staff: number | null;
  storage_quota_mb: number;
  sms_quota: number;
  email_quota: number;
  /** Page keys this plan unlocks, or `["*"]` for everything. */
  modules: string[];
  is_active: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export type SchoolSubscriptionRow = {
  school_id: string;
  plan_id: string | null;
  status: SubscriptionStatus;
  billing_cycle: BillingCycle;
  started_on: string;
  trial_ends_on: string | null;
  renews_on: string | null;
  cancelled_on: string | null;
  amount: number;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type TenantUsageRow = {
  id: string;
  school_id: string;
  /** Always the first of the month. */
  period: string;
  sms_count: number;
  email_count: number;
  push_count: number;
  storage_mb: number;
  active_users: number;
  created_at: string;
  updated_at: string;
}

/* -------------------------------------------------------------------------- */
/* Platform billing (0582)                                                     */
/* -------------------------------------------------------------------------- */

/** Singleton describing the seller, place of supply and default tax. */
export type BillingSettingsRow = {
  id: boolean;
  seller_legal_name: string;
  seller_gstin: string | null;
  seller_pan: string | null;
  home_state_code: string | null;
  currency: string;
  gst_enabled: boolean;
  /**
   * The FALLBACK rate only, since 0620. The rate that actually applies to an
   * invoice line comes from `platform_service_rates`, or from the purchase
   * order's override of it.
   */
  gst_rate: number;
  hsn_sac: string;
  payment_terms_days: number;
  invoice_prefix: string;
  auto_issue: boolean;
  /* --- 0620: the seller's own address, and how it is paid --- */
  seller_address_line1: string | null;
  seller_address_line2: string | null;
  seller_city: string | null;
  seller_state: string | null;
  seller_postal_code: string | null;
  seller_email: string | null;
  seller_phone: string | null;
  seller_website: string | null;
  /** Makes the invoice QR scannable-to-pay rather than merely informative. */
  upi_vpa: string | null;
  upi_payee_name: string | null;
  bank_name: string | null;
  bank_account_name: string | null;
  bank_account_number: string | null;
  bank_ifsc: string | null;
  bank_branch: string | null;
  invoice_terms: string | null;
  invoice_notes: string | null;
  /** Off means no usage line is ever added, whatever an order has bought. */
  meter_usage: boolean;
  tax_rounding: 'per_line';
  created_at: string;
  updated_at: string;
}

export type BillingNumberSeriesRow = {
  id: string;
  kind: string;
  fiscal_year: string;
  prefix: string;
  next_number: number;
  padding: number;
  created_at: string;
}

export type BillingTaxRuleRow = {
  id: string;
  country: string;
  state_code: string | null;
  tax_kind: string;
  components: Json;
  hsn_sac: string | null;
  effective_from: string;
  effective_to: string | null;
  created_at: string;
}

export type BillingAccountRow = {
  id: string;
  school_id: string;
  legal_name: string;
  gstin: string | null;
  pan: string | null;
  tax_country: string;
  state_code: string | null;
  billing_email: string | null;
  cc_emails: string[];
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  postal_code: string | null;
  currency: string;
  payment_terms_days: number;
  credit_balance: number;
  is_tax_exempt: boolean;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

export type BillingInvoiceRow = {
  id: string;
  number: string | null;
  billing_account_id: string;
  school_id: string | null;
  kind: string;
  status: string;
  currency: string;
  cycle: BillingCycle | null;
  subtotal: number;
  discount_total: number;
  tax_total: number;
  total: number;
  amount_paid: number;
  /** Generated column (total - amount_paid); read-only. */
  balance: number;
  place_of_supply: string | null;
  tax_kind: string | null;
  period_start: string | null;
  period_end: string | null;
  issued_at: string | null;
  due_date: string | null;
  paid_at: string | null;
  voided_at: string | null;
  void_reason: string | null;
  written_off_at: string | null;
  write_off_reason: string | null;
  notes: string | null;
  /* --- 0588: the order it was raised under, and the roll it was sized on --- */
  purchase_order_id: string | null;
  /** Students with status 'active' on `counted_on`. Stamped, never recomputed. */
  student_count: number | null;
  /** `max(student_count, purchase order minimum)` — what was actually charged. */
  billable_students: number | null;
  rate_per_student: number | null;
  counted_on: string | null;
  /* --- 0620: usage is billed in arrears, so one invoice covers two windows --- */
  /**
   * The CLOSED period this invoice's usage lines charge for — one cycle behind
   * `period_start`. Null on the first invoice of an order (nothing is closed
   * behind it) and whenever `billing_settings.meter_usage` is off.
   */
  usage_period_start: string | null;
  usage_period_end: string | null;
  submitted_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/* --- 0588 onboarding: a school is paperwork before it is a tenant --- */

export type SchoolApplicationStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'provisioned'
  | 'withdrawn';

export type SchoolApplicationRow = {
  id: string;
  reference: string | null;
  status: SchoolApplicationStatus;
  school_name: string;
  proposed_code: string | null;
  board: string | null;
  boards: string[];
  subdomain: string | null;
  address_line1: string | null;
  address_line2: string | null;
  city: string | null;
  state: string | null;
  state_code: string | null;
  postal_code: string | null;
  country: string;
  principal_name: string | null;
  contact_name: string | null;
  contact_designation: string | null;
  contact_email: string | null;
  contact_phone: string | null;
  website: string | null;
  legal_name: string | null;
  gstin: string | null;
  pan: string | null;
  billing_email: string | null;
  expected_students: number | null;
  expected_staff: number | null;
  academic_year: string | null;
  plan_id: string | null;
  notes: string | null;
  submitted_by: string | null;
  submitted_at: string | null;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  school_id: string | null;
  provisioned_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type SchoolApplicationDocumentRow = {
  id: string;
  application_id: string;
  kind: string;
  label: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  uploaded_at: string;
}

export type PurchaseOrderStatus =
  | 'draft'
  | 'submitted'
  | 'approved'
  | 'rejected'
  | 'closed'
  | 'cancelled';

export type PlatformPurchaseOrderRow = {
  id: string;
  po_number: string | null;
  application_id: string;
  school_id: string | null;
  plan_id: string | null;
  status: PurchaseOrderStatus;
  billing_model: 'per_student';
  currency: string;
  rate_per_student: number;
  minimum_students: number;
  billing_cycle: BillingCycle;
  first_invoice_on: string;
  contract_start: string | null;
  contract_end: string | null;
  payment_terms_days: number;
  estimated_students: number | null;
  estimated_value: number | null;
  terms: string | null;
  notes: string | null;
  submitted_by: string | null;
  submitted_at: string | null;
  approved_by: string | null;
  approved_at: string | null;
  rejected_at: string | null;
  rejection_reason: string | null;
  closed_at: string | null;
  /* The deal with whoever introduced the school — 0603. */
  partner_id: string | null;
  commission_kind: 'percent' | 'per_student' | 'flat' | null;
  commission_value: number | null;
  commission_periods: number | null;
  commission_note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** A channel partner — the agent or firm that signed a school up. 0603. */
export type PlatformPartnerRow = {
  id: string;
  code: string;
  name: string;
  kind: 'individual' | 'firm';
  status: 'active' | 'paused' | 'ended';
  contact_name: string | null;
  email: string | null;
  phone: string | null;
  address: string | null;
  city: string | null;
  state_code: string | null;
  pan: string | null;
  gstin: string | null;
  bank_account_name: string | null;
  bank_account_number: string | null;
  bank_ifsc: string | null;
  tds_percent: number;
  default_commission_kind: 'percent' | 'per_student' | 'flat';
  default_commission_value: number;
  signed_on: string | null;
  ended_on: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/** One earning, frozen against the invoice it came off. 0603. */
export type PlatformPartnerCommissionRow = {
  id: string;
  partner_id: string;
  purchase_order_id: string | null;
  invoice_id: string | null;
  school_id: string | null;
  payout_id: string | null;
  period_start: string;
  period_end: string | null;
  basis_kind: 'percent' | 'per_student' | 'flat';
  basis_value: number;
  students: number | null;
  invoice_subtotal: number;
  invoice_total: number;
  currency: string;
  amount: number;
  status: 'accrued' | 'payable' | 'paid' | 'cancelled';
  hold_reason: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  note: string | null;
  created_at: string;
  updated_at: string;
}

/** One month's payment to one partner. 0603. */
export type PlatformPartnerPayoutRow = {
  id: string;
  reference: string | null;
  partner_id: string;
  period_start: string;
  period_end: string;
  status: 'draft' | 'approved' | 'paid' | 'cancelled';
  currency: string;
  gross_amount: number;
  tds_amount: number;
  net_amount: number;
  approved_by: string | null;
  approved_at: string | null;
  paid_on: string | null;
  paid_reference: string | null;
  paid_method: 'bank_transfer' | 'upi' | 'cheque' | 'cash' | 'adjustment' | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  note: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type PlatformPurchaseOrderDocumentRow = {
  id: string;
  purchase_order_id: string;
  kind: string;
  label: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  uploaded_at: string;
}

export type BillingInvoiceLineRow = {
  id: string;
  invoice_id: string;
  line_no: number;
  description: string;
  detail: string | null;
  hsn_sac: string | null;
  quantity: number;
  unit_price: number;
  discount: number;
  amount: number;
  tax_components: Json;
  tax_amount: number;
  created_at: string;
}

/* --- 0620: the platform's own rate card --- */

/** How a line's quantity is arrived at. See migration 0620 §2. */
export type PlatformServiceKind = 'subscription' | 'usage' | 'fixed';

/** Which meter answers "how many". Null for subscription and fixed services. */
export type PlatformServiceMetric = 'sms' | 'whatsapp' | 'email' | 'push' | 'storage_gb';

export type PlatformServiceRateRow = {
  id: string;
  code: string;
  name: string;
  description: string | null;
  kind: PlatformServiceKind;
  usage_metric: PlatformServiceMetric | null;
  unit_label: string;
  default_rate: number;
  included_free: number;
  /** Null means "use `billing_settings.gst_rate`". */
  gst_rate: number | null;
  hsn_sac: string | null;
  is_active: boolean;
  bill_by_default: boolean;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

/** What one purchase order bought, at the price that order agreed. */
export type PlatformPurchaseOrderServiceRow = {
  id: string;
  purchase_order_id: string;
  service_code: string;
  rate: number;
  included_free: number;
  gst_rate: number | null;
  hsn_sac: string | null;
  notes: string | null;
  agreed_at: string;
  agreed_by: string | null;
  /** True when the service was added after the order was approved. */
  is_addendum: boolean;
  created_at: string;
  updated_at: string;
}

/** One row of `platform_po_service_terms` — the resolved terms for a line. */
export type PlatformPoServiceTerms = {
  code: string;
  name: string;
  kind: PlatformServiceKind;
  usage_metric: PlatformServiceMetric | null;
  unit_label: string;
  rate: number;
  included_free: number;
  gst_rate: number;
  hsn_sac: string;
}

/* --- 0622: the console's last five modules --- */

export type FeatureFlagStatus = 'off' | 'on' | 'partial';

export type PlatformFeatureFlagRow = {
  id: string;
  key: string;
  name: string;
  description: string | null;
  status: FeatureFlagStatus;
  rollout_percent: number;
  /** Plan CODES, not ids — a rebuilt plan must not silently detach the flag. */
  target_plans: string[];
  last_read_at: string | null;
  is_archived: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type PlatformFeatureOverrideRow = {
  id: string;
  flag_id: string;
  school_id: string;
  enabled: boolean;
  /** Required by a check constraint: an override with no note is a mystery. */
  reason: string;
  expires_on: string | null;
  created_by: string | null;
  created_at: string;
}

export type LicenseStatus = 'active' | 'suspended' | 'revoked' | 'expired';

export type PlatformLicenseRow = {
  id: string;
  school_id: string;
  license_key: string;
  status: LicenseStatus;
  seats: number;
  over_seat_policy: 'warn' | 'block';
  issued_on: string;
  expires_on: string | null;
  grace_days: number;
  notes: string | null;
  issued_by: string | null;
  created_at: string;
  updated_at: string;
}

export type LicenseEventKind =
  | 'issued' | 'renewed' | 'suspended' | 'resumed'
  | 'revoked' | 'seats_changed' | 'expired' | 'note';

export type PlatformLicenseEventRow = {
  id: string;
  license_id: string;
  kind: LicenseEventKind;
  detail: string | null;
  actor_id: string | null;
  created_at: string;
}

export type BroadcastStatus =
  | 'draft' | 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'failed';
export type BroadcastAudience =
  | 'all' | 'active' | 'trial' | 'overdue' | 'plan' | 'selected';

export type PlatformBroadcastRow = {
  id: string;
  subject: string;
  body: string;
  channel: 'email' | 'sms' | 'in_app';
  audience: BroadcastAudience;
  audience_plan: string | null;
  audience_schools: string[];
  status: BroadcastStatus;
  scheduled_for: string | null;
  sent_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type PlatformBroadcastRecipientRow = {
  id: string;
  broadcast_id: string;
  school_id: string | null;
  address: string | null;
  /** 'skipped' is a setup gap — nobody to write to — not a delivery failure. */
  status: 'queued' | 'sent' | 'failed' | 'skipped';
  error: string | null;
  sent_at: string | null;
  created_at: string;
}

export type PlatformApiKeyRow = {
  id: string;
  name: string;
  /** First eight characters — enough to recognise, useless to replay. */
  key_prefix: string;
  /** SHA-256 of the full secret. The secret itself is never stored. */
  key_hash: string;
  school_id: string | null;
  scopes: string[];
  status: 'active' | 'revoked' | 'expired';
  expires_on: string | null;
  last_used_at: string | null;
  rate_limit: number | null;
  created_by: string | null;
  revoked_at: string | null;
  revoked_reason: string | null;
  created_at: string;
}

export type PlatformIpRuleRow = {
  id: string;
  kind: 'allow' | 'deny';
  cidr: string;
  note: string;
  is_active: boolean;
  created_by: string | null;
  created_at: string;
}

export type PlatformSecretRotationRow = {
  id: string;
  secret_key: string;
  label: string;
  rotated_on: string | null;
  interval_days: number | null;
  note: string | null;
  updated_at: string;
}

/*
  Prefixed, because the tenant helpdesk (0400-odd) already owns `TicketStatus`,
  `TicketPriority` and `TicketCategory` further down this file — and its
  priority scale is a DIFFERENT set of words (`medium`, not `normal`). Two
  unrelated desks with one name each is how a console ticket ends up typed as a
  school one and compiles happily.
*/
export type PlatformTicketStatus = 'open' | 'pending' | 'resolved' | 'closed';
export type PlatformTicketPriority = 'low' | 'normal' | 'high' | 'urgent';
export type PlatformTicketCategory =
  | 'billing' | 'technical' | 'onboarding' | 'feature_request' | 'bug' | 'other';

export type PlatformSupportTicketRow = {
  id: string;
  reference: string | null;
  school_id: string | null;
  subject: string;
  category: PlatformTicketCategory;
  priority: PlatformTicketPriority;
  status: PlatformTicketStatus;
  requester_name: string | null;
  requester_email: string | null;
  /** 0666 — 'whatsapp' for a parent who asked on WhatsApp; 0702 — 'web' / 'app' chat. */
  source: 'console' | 'whatsapp' | 'web' | 'app';
  /** 0666 — the chat a WhatsApp ticket's replies go to. */
  whatsapp_number: string | null;
  requester_phone: string | null;
  /** 0702 — who is asking, from the web or app chat. */
  requester_profile_id: string | null;
  requester_role: string | null;
  /** 0702 — where they are: path, title, screen, userAgent, platform, appVersion, children… */
  context: Json;
  /** 0702 — 1–5 and a sentence, given after the chat closed. */
  rating: number | null;
  feedback: string | null;
  rated_at: string | null;
  rating_asked_at: string | null;
  assigned_to: string | null;
  /** Stamped by the first non-internal reply from our side, never by a note. */
  first_response_at: string | null;
  /** When the ball was last handed back; the SLA clock pauses from here. */
  pending_since: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type PlatformSupportMessageRow = {
  id: string;
  ticket_id: string;
  body: string;
  /** A property of the message, so it cannot be sent to a customer by accident. */
  is_internal: boolean;
  from_school: boolean;
  author_id: string | null;
  author_name: string | null;
  /** 0666 — a reply on a WhatsApp ticket: whether it was sent to them. */
  whatsapp_status: 'sent' | 'failed' | 'skipped' | null;
  whatsapp_error: string | null;
  /** 0666 — when the CRM told the support team about it. */
  crm_notified_at: string | null;
  /** 0702 — the page a chat message was sent from. */
  context: Json | null;
  created_at: string;
}

export type BillingPaymentRow = {
  id: string;
  number: string | null;
  invoice_id: string | null;
  billing_account_id: string;
  school_id: string | null;
  amount: number;
  currency: string;
  method: string;
  status: string;
  gateway: string | null;
  gateway_payment_id: string | null;
  reference: string | null;
  failure_reason: string | null;
  received_at: string;
  reconciled_at: string | null;
  recorded_by: string | null;
  meta: Json;
  created_at: string;
}

export type BillingCreditNoteRow = {
  id: string;
  number: string | null;
  kind: string;
  invoice_id: string | null;
  billing_account_id: string;
  school_id: string | null;
  reason_code: string;
  reason: string | null;
  currency: string;
  subtotal: number;
  tax_total: number;
  total: number;
  status: string;
  issued_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export type BillingDunningAttemptRow = {
  id: string;
  invoice_id: string;
  school_id: string | null;
  stage: string;
  channel: string | null;
  note: string | null;
  acted_by: string | null;
  created_at: string;
}

/* -------------------------------------------------------------------------- */
/* Audit trail (0011)                                                          */
/* -------------------------------------------------------------------------- */

/** Only the keys that actually differed, as computed by `log_audit()`. */
export type AuditChanges = {
  before?: Record<string, Json | undefined>;
  after?: Record<string, Json | undefined>;
}

export type AuditLogRow = {
  id: string;
  school_id: string;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  action: AuditAction;
  entity_type: string;
  entity_id: string | null;
  entity_label: string | null;
  changes: AuditChanges;
  summary: string | null;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export type ActivityLogRow = {
  id: string;
  school_id: string;
  actor_id: string | null;
  actor_name: string | null;
  action: ActivityAction;
  page_key: string | null;
  detail: string | null;
  meta: Record<string, Json | undefined>;
  ip_address: string | null;
  user_agent: string | null;
  created_at: string;
}

export type ChatActivityLogRow = {
  id: string;
  school_id: string;
  conversation_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  event_type: string;
  entity_id: string | null;
  entity_label: string | null;
  meta: Record<string, Json | undefined>;
  created_at: string;
}

/**
 * Where a recorded failure happened. `'mobile'` is 0604 — the Flutter app had
 * no reporter of any kind before it, so a crash on a parent's phone left no
 * artefact at all. Mirrors the `app_errors_source_check` constraint; widening
 * one without the other means the insert is refused and the reporter is
 * silently dead.
 */
export type AppErrorSource = 'client' | 'server' | 'mobile';

/**
 * An error as the user met it — 0345.
 *
 * `school_id` and `actor_id` are nullable on purpose: an error on the login
 * page belongs to nobody, and that is exactly the error we could never see
 * before this table existed.
 */
export type AppErrorRow = {
  id: string;
  school_id: string | null;
  actor_id: string | null;
  actor_name: string | null;
  actor_role: string | null;
  source: AppErrorSource;
  route: string;
  url: string | null;
  digest: string | null;
  message: string;
  stack: string | null;
  context: Record<string, Json | undefined>;
  user_agent: string | null;
  ip_address: string | null;
  signature: string;
  repeat_count: number;
  created_at: string;
  last_seen_at: string;
}

/** 0383 adds 'school' — one assignment covering every conversation in the tenant. */
export type ChatMonitorScopeKind = 'section' | 'department' | 'school';

export type ChatMonitorRow = {
  id: string;
  school_id: string;
  monitor_profile_id: string;
  scope_kind: ChatMonitorScopeKind;
  section_id: string | null;
  department_id: string | null;
  is_active: boolean;
  /** 0383 — whether this assignment also reaches the one-to-one chats of the people inside its scope, not only the scope's own group. */
  include_direct: boolean;
  /** 0383 — whether this monitor may also send into what they watch, through `chat_monitor_intervene`. Watching and speaking are separate grants. */
  can_intervene: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * 0385 — a message written now and sent later.
 *
 * Nobody else's business until it is sent, including the administrator's: RLS
 * scopes every row to its own sender. `client_token` is carried into the
 * `messages` row it becomes, so a sweep that runs twice — or dies between the
 * insert and the status update — cannot post it twice.
 */
export type ChatScheduledMessageRow = {
  id: string;
  school_id: string;
  conversation_id: string;
  sender_id: string;
  body: string;
  send_at: string;
  status: ChatScheduledStatus;
  client_token: string;
  sent_message_id: string | null;
  /** Why it never went — the sender left the group, or the group went admins-only. */
  failure_reason: string | null;
  created_at: string;
  updated_at: string;
  sent_at: string | null;
  cancelled_at: string | null;
}

export type ChatScheduledStatus = 'pending' | 'sent' | 'cancelled' | 'failed';

/**
 * 0385 — a sentence a school says every week.
 *
 * `owner_profile_id is null` means shared with the whole school (the office's
 * standard replies — anyone may use them, only a chat administrator may change
 * them). A row with an owner is private to that person.
 */
export type ChatTemplateRow = {
  id: string;
  school_id: string;
  owner_profile_id: string | null;
  title: string;
  body: string;
  /** Typed as `/name` in the composer. Unique per owner when set. */
  shortcut: string | null;
  usage_count: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

/**
 * 0296 — who may START a conversation, by relationship rather than by role.
 * Every flag defaults false, but the gate ABSTAINS entirely until a school has
 * a row, so an unconfigured school behaves exactly as it did before 0296.
 */
export type ChatSettingsRow = {
  school_id: string;
  staff_group_creation: boolean;
  staff_direct_messages: boolean;
  teacher_parent_group_creation: boolean;
  class_teacher_initiates: boolean;
  subject_teacher_initiates: boolean;
  parent_initiates_class_teacher: boolean;
  parent_initiates_subject_teacher: boolean;
  additional_class_teacher: boolean;
  additional_subject_teacher: boolean;
  /** 0631 — staff may create class groups for the sections they teach. Admins always may. */
  staff_class_group_creation: boolean;
  /** 0632 — staff with edit access to Transport may create transport groups. Admins always may. */
  staff_transport_group_creation: boolean;
  updated_at: string;
  updated_by: string | null;
}

export type ChatBlockRow = {
  school_id: string;
  profile_id: string;
  blocked_profile_id: string;
  created_at: string;
}

export type ChatReportStatus = 'open' | 'resolved' | 'dismissed';

export type ChatReportRow = {
  id: string;
  school_id: string;
  message_id: string;
  conversation_id: string;
  /** Null = system/keyword-flagged, not a human report. */
  reporter_id: string | null;
  reason: string;
  /** Snapshot at report time — see 0157's header for why this isn't a live join. */
  message_preview: string | null;
  conversation_name: string | null;
  /** Who wrote the flagged message. Snapshotted by 0379's trigger, both paths. */
  sender_id: string | null;
  sender_name: string | null;
  status: ChatReportStatus;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_note: string | null;
  /** Set when a moderator cleared the message itself, not just the report (0379). */
  taken_down_at: string | null;
  created_at: string;
}

export type ChatKeywordFilterAction = 'flag' | 'block';

export type ChatKeywordFilterRow = {
  id: string;
  school_id: string;
  keyword: string;
  action: ChatKeywordFilterAction;
  /**
   * Match the keyword only where it stands as a word of its own (0379).
   * Off — the original behaviour — is a plain substring match, which is why a
   * filter on "hi" flags "this".
   */
  whole_word: boolean;
  created_at: string;
}

export type LoginHistoryRow = {
  id: string;
  user_id: string | null;
  school_id: string | null;
  email: string | null;
  school_code: string | null;
  status: LoginStatus;
  reason: string | null;
  ip_address: string | null;
  user_agent: string | null;
  device_id: string | null;
  created_at: string;
}

export type UserDeviceRow = {
  id: string;
  user_id: string;
  school_id: string | null;
  device_id: string;
  label: string | null;
  platform: string | null;
  ip_address: string | null;
  user_agent: string | null;
  is_current: boolean;
  last_seen_at: string;
  revoked_at: string | null;
  revoked_by: string | null;
  created_at: string;
}

/* -------------------------------------------------------------------------- */
/* Notification centre (0012)                                                  */
/* -------------------------------------------------------------------------- */

export type NotificationRow = {
  id: string;
  school_id: string;
  /**
   * The academic year this was filed under (0509) — the one containing its own
   * `created_at`, stamped on insert by the database. Null only where the school
   * has declared no year covering that date.
   */
  academic_session_id: string | null;
  user_id: string;
  title: string;
  body: string | null;
  kind: NotificationKind;
  category: string | null;
  link: string | null;
  entity_type: string | null;
  entity_id: string | null;
  actor_id: string | null;
  read_at: string | null;
  created_at: string;
}

/* -------------------------------------------------------------------------- */
/* Global search (0013)                                                        */
/* -------------------------------------------------------------------------- */

export type SearchResult = {
  kind: SearchKind;
  id: string;
  title: string;
  subtitle: string | null;
  meta: string | null;
  url: string;
  rank: number;
}

/* -------------------------------------------------------------------------- */
/* Inventory rows (0070)                                                       */
/* -------------------------------------------------------------------------- */

export type InventoryCategoryRow = {
  id: string;
  school_id: string;
  code: string;
  name: string;
  category_type: InventoryCategoryType;
  description: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type InventorySubCategoryRow = {
  id: string;
  school_id: string;
  category_id: string;
  code: string;
  name: string;
  default_reorder_level: number | null;
  default_reorder_qty: number | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

/** `vw_inventory_item_transfers` (0189). One row per transfer LINE, not per transfer. */
export type InventoryItemTransferViewRow = {
  id: string;
  school_id: string;
  transfer_number: string;
  transfer_date: string;
  from_store_id: string;
  from_store_name: string;
  to_store_id: string;
  to_store_name: string;
  status: string;
  requested_by: string | null;
  requested_by_name: string | null;
  approved_by: string | null;
  approved_by_name: string | null;
  item_id: string;
  item_code: string;
  item_name: string;
  category_id: string | null;
  category_name: string | null;
  sub_category_id: string | null;
  quantity: number;
  unit: string;
  transfer_value: number;
};

/** `vw_inventory_stock_audit` (0189). Stock on hand beside what was adjusted away from it. */
export type InventoryStockAuditViewRow = {
  school_id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  category_id: string | null;
  category_name: string | null;
  sub_category_id: string | null;
  store_id: string;
  store_name: string;
  available_stock: number;
  damaged: number;
  lost: number;
  donated: number;
  scrapped: number;
  audit_variance: number;
  last_audit_date: string | null;
};

export type InventoryItemRow = {
  id: string;
  school_id: string;
  category_id: string;
  sub_category_id: string | null;
  code: string;
  name: string;
  uom: string;
  secondary_uom: string | null;
  conversion_factor: number | null;
  hsn_sac: string | null;
  tax_percent: number;
  item_type: InventoryItemType;
  reorder_level: number | null;
  reorder_qty: number | null;
  min_stock: number | null;
  max_stock: number | null;
  purchase_rate: number | null;
  barcode: string | null;
  is_perishable: boolean;
  shelf_life_days: number | null;
  image_url: string | null;
  is_active: boolean;
  /** 0096 */
  description: string | null;
  show_online: boolean;
  /** 0097 */
  asset_type: 'saleable' | 'fixed' | 'consumable' | null;
  grade_id: string | null;
  selling_price: number | null;
  tax_applicable: boolean;
  tax_rate_id: string | null;
  autonumber_enabled: boolean;
  autonumber_prefix: string | null;
  autonumber_variable: string | null;
  autonumber_suffix: string | null;
  allow_zero_stock_transaction: boolean;
  created_at: string;
  updated_at: string;
};

export type InventoryStoreRow = {
  id: string;
  school_id: string;
  code: string;
  name: string;
  store_type: InventoryStoreType;
  location: string | null;
  incharge_staff_id: string | null;
  allow_negative_stock: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type InventoryStoreCategoryRow = {
  id: string;
  school_id: string;
  store_id: string;
  category_id: string;
  created_at: string;
};

export type InventoryItemStoreRow = {
  id: string;
  school_id: string;
  item_id: string;
  store_id: string;
  opening_qty: number;
  opening_rate: number;
  opening_value: number;
  reorder_level: number | null;
  reorder_qty: number | null;
  batch_no: string | null;
  expiry_date: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

/* -------------------------------------------------------------------------- */
/* Inventory rows (0071 — kits and recipes)                                   */
/* -------------------------------------------------------------------------- */

export type InventoryKitAssemblyType = 'de_kit' | 'pre_assembled';

export type InventoryKitRow = {
  id: string;
  school_id: string;
  code: string;
  name: string;
  description: string | null;
  assembly_type: InventoryKitAssemblyType;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type InventoryKitItemRow = {
  id: string;
  school_id: string;
  kit_id: string;
  item_id: string;
  quantity: number;
  created_at: string;
};

export type InventoryRecipeRow = {
  id: string;
  school_id: string;
  category_id: string | null;
  code: string;
  name: string;
  yield_qty: number;
  yield_uom: string;
  preparation_instructions: string | null;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type InventoryRecipeIngredientRow = {
  id: string;
  school_id: string;
  recipe_id: string;
  item_id: string;
  quantity: number;
  created_at: string;
};

/* -------------------------------------------------------------------------- */
/* Inventory rows (0074 — stock movement ledger)                              */
/* -------------------------------------------------------------------------- */

export type InventoryStockTransactionType = 'transfer_in' | 'transfer_out' | 'adjustment' | 'grn_in';

export type InventoryStockTransactionRow = {
  id: string;
  school_id: string;
  item_id: string;
  store_id: string;
  transaction_type: InventoryStockTransactionType;
  /** Signed: positive adds to stock, negative removes. */
  quantity: number;
  reason: string | null;
  /** Shared by a transfer's transfer_out/transfer_in pair. Null for an adjustment. */
  reference_id: string | null;
  created_by: string | null;
  created_at: string;
};

/** `inventory_item_stores.opening_qty` plus every ledger movement since — see the view's own comment in 0074. */
export type InventoryCurrentStockRow = {
  school_id: string;
  item_id: string;
  store_id: string;
  quantity: number;
  opening_rate: number;
  reorder_level: number | null;
};

export type InventoryStockStatusRow = {
  school_id: string;
  item_id: string;
  item_code: string;
  item_name: string;
  category_id: string;
  category_name: string;
  store_id: string;
  store_name: string;
  opening_stock: number;
  purchased: number;
  transferred_in: number;
  transferred_out: number;
  issued: number;
  adjusted: number;
  current_stock: number;
  minimum_stock: number | null;
  maximum_stock: number | null;
  stock_value: number;
  status: 'out_of_stock' | 'low_stock' | 'in_stock';
};

/* -------------------------------------------------------------------------- */
/* Inventory rows (0075 — purchase requests)                                  */
/* -------------------------------------------------------------------------- */

export type InventoryPurchaseRequestStatus = 'pending' | 'approved' | 'rejected';

export type InventoryPurchaseRequestRow = {
  id: string;
  school_id: string;
  code: string;
  store_id: string;
  requested_by: string | null;
  notes: string | null;
  status: InventoryPurchaseRequestStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_notes: string | null;
  created_at: string;
  updated_at: string;
};

export type InventoryPurchaseRequestItemRow = {
  id: string;
  school_id: string;
  request_id: string;
  item_id: string;
  quantity: number;
  created_at: string;
};

/* -------------------------------------------------------------------------- */
/* Inventory rows (0085/0086/0098 — suppliers, purchasing workflow, GRN)      */
/*                                                                             */
/* Replaces a stale "0076" vendors/purchase-orders/GRN block: that schema was */
/* explicitly retired by 0076_inventory_procurement.sql in favour of this one */
/* (0085_purchasing_tables.sql) — `inventory_vendors`/`inventory_grns` never  */
/* existed as real tables, this file's old types for them just never caught  */
/* up. See 0085/0086/0098 for the source of truth.                           */
/* -------------------------------------------------------------------------- */

/**
 * A store-side login for the inventory module (0138).
 *
 * Typed here so `inventory_users` can be reached without `(supabase as any)`,
 * which is what it was reached with until 2026-08-21. That cast does not merely
 * silence a lint rule: it turns the type check off for the WHOLE query, so a
 * misspelt column or a table that was never created reads as valid code. This
 * repository has already lost eleven tables to exactly that blindness.
 */
export type InventoryUserRow = {
  id: string;
  school_id: string;
  name: string;
  email: string | null;
  phone: string | null;
  /** Never selected into the client. Present because the column is. */
  password_hash: string | null;
  role: string;
  permissions: string[] | null;
  status: string;
  created_at: string;
  updated_at: string;
}

export type InventorySupplierRow = {
  id: string;
  school_id: string;
  company_name: string;
  contact_person: string | null;
  email_id: string | null;
  phone_no: string | null;
  head_office_address: string | null;
  gst_no: string | null;
  status: boolean;
  company_website: string | null;
  display_name: string | null;
  supplier_reg_no: string | null;
  authorized_signatory: string | null;
  pan_no: string | null;
  name_on_pan_card: string | null;
  supplier_code: string | null;
  registration_no: string | null;
  contact_no: string | null;
  contract_start_date: string | null;
  contract_end_date: string | null;
  bank_account_id: string | null;
  mobile_no: string | null;
  fax_no: string | null;
  same_as_head_office: boolean | null;
  branch_address: string | null;
  branch_phone_no: string | null;
  branch_mobile_no: string | null;
  branch_fax_no: string | null;
  branch_email_id: string | null;
  created_at: string;
  updated_at: string;
};

export type InventorySupplierItemRow = {
  id: string;
  school_id: string;
  supplier_id: string;
  item_id: string;
  created_at: string;
};

export type InventorySupplierAttachmentRow = {
  id: string;
  school_id: string;
  supplier_id: string;
  file_name: string;
  file_path: string;
  file_type: string;
  file_size: number;
  uploaded_by: string | null;
  created_at: string;
};

export type InventoryPurchaseRequirementStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'rejected'
  | 'fulfilled'
  | 'cancelled';

export type InventoryPurchaseRequirementRow = {
  id: string;
  school_id: string;
  store_id: string;
  requirement_number: string;
  requester_id: string | null;
  expected_date: string | null;
  reason: string | null;
  status: InventoryPurchaseRequirementStatus;
  created_at: string;
  updated_at: string;
};

export type InventoryPurchaseRequirementItemRow = {
  id: string;
  requirement_id: string;
  item_id: string;
  quantity: number;
  notes: string | null;
  created_at: string;
};

export type InventoryQuotationStatus = 'draft' | 'requested' | 'received' | 'selected' | 'rejected';

export type InventoryQuotationRow = {
  id: string;
  school_id: string;
  requirement_id: string | null;
  supplier_id: string;
  quotation_number: string;
  valid_until: string | null;
  subtotal: number | null;
  tax: number | null;
  discount: number | null;
  total: number | null;
  status: InventoryQuotationStatus;
  created_at: string;
  updated_at: string;
};

export type InventoryQuotationItemRow = {
  id: string;
  quotation_id: string;
  item_id: string;
  quantity: number;
  unit_price: number;
  tax_rate: number | null;
  discount_amount: number | null;
  total_price: number;
  created_at: string;
};

export type InventoryPurchaseOrderStatus =
  | 'draft'
  | 'pending_approval'
  | 'approved'
  | 'in_progress'
  | 'completed'
  | 'cancelled';

/**
 * The money columns are `numeric DEFAULT 0` without a NOT NULL, so a row
 * written outside `inventory_create_purchase_order` can genuinely carry a
 * null total — hence `number | null` rather than a comfortable `number`.
 */
export type InventoryPurchaseOrderRow = {
  id: string;
  school_id: string;
  store_id: string;
  supplier_id: string;
  quotation_id: string | null;
  requirement_id: string | null;
  order_number: string;
  expected_delivery_date: string | null;
  payment_terms: string | null;
  delivery_terms: string | null;
  notes: string | null;
  subtotal: number | null;
  tax: number | null;
  discount: number | null;
  total: number | null;
  status: InventoryPurchaseOrderStatus;
  created_at: string;
  updated_at: string;
  /* --- folded in from the retired 0077 --- */
  currency: string;
  shipping: number | null;
  reference_number: string | null;
  created_by: string | null;
};

export type InventoryPurchaseOrderItemRow = {
  id: string;
  purchase_order_id: string;
  item_id: string;
  ordered_quantity: number;
  /** Maintained only by inventory_process_grn. */
  received_quantity: number;
  unit_price: number;
  tax_rate: number | null;
  discount_amount: number | null;
  total_price: number;
  created_at: string;
};

export type InventoryPurchaseGrnStatus = 'draft' | 'processed' | 'cancelled';

export type InventoryPurchaseGrnRow = {
  id: string;
  school_id: string;
  store_id: string;
  purchase_order_id: string;
  supplier_id: string;
  grn_number: string;
  received_by: string | null;
  supplier_challan_number: string | null;
  notes: string | null;
  status: InventoryPurchaseGrnStatus;
  created_at: string;
  updated_at: string;
};

export type InventoryPurchaseGrnItemRow = {
  id: string;
  grn_id: string;
  item_id: string;
  purchase_order_item_id: string | null;
  received_quantity: number;
  accepted_quantity: number;
  rejected_quantity: number;
  unit_price: number;
  created_at: string;
};

export type InventoryPurchaseBillStatus = 'draft' | 'pending_payment' | 'partially_paid' | 'paid' | 'cancelled';

export type InventoryPurchaseBillRow = {
  id: string;
  school_id: string;
  purchase_order_id: string | null;
  grn_id: string | null;
  supplier_id: string;
  bill_number: string;
  supplier_invoice_number: string | null;
  bill_date: string;
  due_date: string | null;
  subtotal: number | null;
  tax: number | null;
  discount: number | null;
  additional_charges: number | null;
  total: number | null;
  status: InventoryPurchaseBillStatus;
  created_at: string;
  updated_at: string;
};

export type InventoryPurchaseBillItemRow = {
  id: string;
  bill_id: string;
  item_id: string;
  quantity: number;
  unit_price: number;
  tax_rate: number | null;
  discount_amount: number | null;
  total_price: number;
  created_at: string;
};

export type InventoryPurchaseReturnStatus = 'draft' | 'processed' | 'cancelled';

export type InventoryPurchaseReturnRow = {
  id: string;
  school_id: string;
  store_id: string;
  purchase_order_id: string | null;
  grn_id: string | null;
  supplier_id: string;
  return_number: string;
  reason: string | null;
  returned_by: string | null;
  status: InventoryPurchaseReturnStatus;
  created_at: string;
  updated_at: string;
};

export type InventoryPurchaseReturnItemRow = {
  id: string;
  return_id: string;
  item_id: string;
  grn_item_id: string | null;
  returned_quantity: number;
  unit_price: number;
  created_at: string;
};

export type InventoryPoSequenceRow = {
  id: string;
  school_id: string;
  year_label: string;
  next_number: number;
  updated_at: string;
};

/* -------------------------------------------------------------------------- */
/* Inventory rows (0097 — grades, tax rates, item variants/tags)              */
/* -------------------------------------------------------------------------- */

export type InventoryGradeRow = {
  id: string;
  school_id: string;
  name: string;
  status: boolean;
  created_at: string;
  updated_at: string;
};

export type InventoryTaxRateRow = {
  id: string;
  school_id: string;
  name: string;
  percentage: number;
  status: boolean;
  created_at: string;
  updated_at: string;
};

export type InventoryItemVariantRow = {
  id: string;
  school_id: string;
  item_id: string;
  variant_name: string;
  sku: string;
  attribute_name: string;
  attribute_value: string;
  price: number;
  stock: number;
  created_at: string;
  updated_at: string;
};

export type InventoryItemTagRow = {
  id: string;
  school_id: string;
  item_id: string;
  tag: string;
  created_at: string;
};

/* -------------------------------------------------------------------------- */
/* Procurement settings rows (0099)                                          */
/* -------------------------------------------------------------------------- */

export type ProcurementApprovalType = 'issue' | 'purchase_order' | 'quotation' | 'requirement';

export type ProcurementAutoNumberingRow = {
  id: string;
  school_id: string;
  entity_type: string;
  prefix: string | null;
  starting_number: number;
  number_length: number;
  separator: string;
  is_system_generated: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type ProcurementApproverRow = {
  id: string;
  school_id: string;
  user_id: string;
  department_id: string | null;
  approval_type: ProcurementApprovalType;
  min_amount: number | null;
  max_amount: number | null;
  created_at: string;
  updated_at: string;
};

export type ProcurementPurchaseConfigRow = {
  id: string;
  school_id: string;
  require_purchase_request: boolean;
  require_purchase_request_approval: boolean;
  require_quotation_request: boolean;
  require_quotation_request_approval: boolean;
  require_purchase_order: boolean;
  require_purchase_bill: boolean;
  created_at: string;
  updated_at: string;
};

export type ProcurementTransactionType = 'sales' | 'issue' | 'grn' | 'transfer';

export type ProcurementTransactionDateRow = {
  id: string;
  school_id: string;
  transaction_type: ProcurementTransactionType;
  no_limit: boolean;
  past_days: number;
  future_days: number;
  created_at: string;
  updated_at: string;
};

/* -------------------------------------------------------------------------- */
/* Inventory rows (0078 — item transfer)                                      */
/* -------------------------------------------------------------------------- */

export type InventoryTransferStatus =
  | 'draft'
  | 'pending'
  | 'approved'
  | 'in_transit'
  | 'completed'
  | 'cancelled'
  | 'rejected';
export type InventoryTransferPriority = 'normal' | 'high' | 'urgent';

export type InventoryTransferRow = {
  id: string;
  school_id: string;
  transfer_number: string;
  from_store_id: string;
  to_store_id: string;
  transfer_date: string;
  priority: InventoryTransferPriority;
  status: InventoryTransferStatus;
  notes: string | null;
  rejection_reason: string | null;
  cancellation_reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  submitted_at: string | null;
  submitted_by: string | null;
  approved_at: string | null;
  approved_by: string | null;
  in_transit_at: string | null;
  in_transit_by: string | null;
  completed_at: string | null;
  completed_by: string | null;
  cancelled_at: string | null;
  cancelled_by: string | null;
  rejected_at: string | null;
  rejected_by: string | null;
};

export type InventoryTransferItemRow = {
  id: string;
  school_id: string;
  transfer_id: string;
  item_id: string;
  quantity: number;
  unit: string | null;
  batch_number: string | null;
  expiry_date: string | null;
  notes: string | null;
  created_at: string;
};

/* -------------------------------------------------------------------------- */
/* Inventory rows (0080 — generate barcode)                                   */
/* -------------------------------------------------------------------------- */

export type InventoryBarcodeAction = 'generated' | 'regenerated' | 'custom';

export type InventoryBarcodeEventRow = {
  id: string;
  school_id: string;
  item_id: string;
  barcode_value: string;
  previous_barcode_value: string | null;
  barcode_type: string;
  action: InventoryBarcodeAction;
  reason: string | null;
  created_by: string | null;
  created_at: string;
};

export type InventoryAdjustmentRow = {
  id: string;
  school_id: string;
  adjustment_number: string;
  store_id: string;
  adjustment_type: string;
  reason: string;
  adjustment_date: string;
  status: string;
  notes: string | null;
  reference_number: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type InventoryAdjustmentItemRow = {
  id: string;
  school_id: string;
  adjustment_id: string;
  item_id: string;
  previous_quantity: number;
  adjustment_quantity: number;
  new_quantity: number;
  reason: string | null;
  created_at: string;
};

export type AssetLocationRow = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  status: 'active' | 'inactive';
  created_at: string;
  updated_at: string;
};

export type AssetCategoryRow = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  status: 'active' | 'inactive';
  created_at: string;
  updated_at: string;
};

export type FixedAssetRow = {
  id: string;
  school_id: string;
  asset_code: string;
  asset_name: string;
  category_id: string | null;
  serial_number: string | null;
  asset_tag: string | null;
  purchase_date: string | null;
  purchase_cost: number | null;
  current_book_value: number | null;
  location_id: string | null;
  custodian_id: string | null;
  condition: 'new' | 'good' | 'fair' | 'poor' | 'damaged' | null;
  status: 'active' | 'under_repair' | 'disposed' | 'lost';
  created_at: string;
  updated_at: string;
};

/**
 * A physical asset verification (0139).
 *
 * `school_id`, not `organization_id`. Both of these types said the latter until
 * 2026-08-21 and the database has always said the former — a template's
 * vocabulary that never matched this schema. It went unnoticed because both
 * tables were reached through `(supabase as any)`, which turns the check off
 * for the whole statement, so the column that does not exist and the NOT NULL
 * column that was never supplied were equally invisible.
 */
export type AssetVerificationRow = {
  id: string;
  school_id: string;
  fixed_asset_id: string;
  verification_date: string;
  verification_type: string;
  status: string;
  expected_location_id: string | null;
  observed_location_id: string | null;
  expected_custodian_id: string | null;
  observed_custodian_id: string | null;
  expected_serial_number: string | null;
  observed_serial_number: string | null;
  expected_asset_tag: string | null;
  observed_asset_tag: string | null;
  expected_condition: string | null;
  observed_condition: string | null;
  notes: string | null;
  verified_by: string | null;
  created_at: string;
  updated_at: string;
};

export type AssetVerificationDiscrepancyRow = {
  id: string;
  school_id: string;
  verification_id: string;
  discrepancy_type: string;
  expected_value: string | null;
  observed_value: string | null;
  description: string | null;
  status: string;
  resolved_by: string | null;
  resolved_at: string | null;
  resolution_notes: string | null;
  created_at: string;
};

export type TransportServiceRow = {
  id: string;
  school_id: string;
  route_id: string;
  /** 0551. Held equal to the route's year by a composite foreign key. */
  academic_session_id: string | null;
  code: string | null;
  name: string;
  shift: 'morning' | 'afternoon' | 'evening';
  applicable_days: string[];
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type TransportServiceStopRow = {
  id: string;
  school_id: string;
  service_id: string;
  stop_id: string;
  sequence_no: number;
  pickup_time: string | null;
  drop_time: string | null;
  created_at: string;
  updated_at: string;
};

export type TransportServiceAssignmentRow = {
  id: string;
  school_id: string;
  service_id: string;
  vehicle_id: string | null;
  driver_id: string | null;
  attendant_id: string | null;
  effective_from: string;
  effective_to: string | null;
  is_substitution: boolean;
  substitution_reason: string | null;
  created_at: string;
  updated_at: string;
};

export type TransportComplianceDocumentRow = {
  id: string;
  school_id: string;
  owner_type: 'vehicle' | 'driver';
  owner_id: string;
  document_type: 'rc' | 'insurance' | 'fitness' | 'pollution' | 'route_permit' | 'road_tax' | 'driving_license' | 'police_verification' | 'medical_fitness';
  document_number: string;
  issue_date: string;
  expiry_date: string;
  status: 'valid' | 'expiring_soon' | 'expired';
  /** Storage path inside the private `transport-docs` bucket (0289). */
  file_path: string | null;
  file_name: string | null;
  file_size: number | null;
  file_mime: string | null;
  /** Days of notice this renewal wants, 0-365. */
  reminder_days: number;
  /** Generated: `expiry_date - reminder_days`. Read-only. */
  remind_from: string;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type TransportComplianceDocumentVersionRow = {
  id: string;
  school_id: string;
  document_id: string;
  document_number: string;
  issue_date: string;
  expiry_date: string;
  file_url: string;
  uploaded_by: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

export type TransportFeeSlabRow = {
  id: string;
  school_id: string;
  fee_type_id: string | null;
  route_id: string | null;
  amount: number;
  academic_year_id: string | null;
  effective_from: string;
  installment_type: 'monthly' | 'term' | 'annual';
  /** The one-time joining charge, separate from the recurring fare — 0186. */
  registration_fee: number;
  created_at: string;
  updated_at: string;
};

export type TransportFuelLogRow = {
  id: string;
  school_id: string;
  vehicle_id: string | null;
  fuel_quantity: number;
  fuel_cost: number;
  fueling_date: string;
  refill_station: string;
  odometer_reading: number | null;
  bill_no: string | null;
  not_documented: boolean;
  receipt_url: string | null;
  created_at: string;
  updated_at: string;
};

/**
 * A visit to the workshop — 0185.
 *
 * `document_url` holds an object PATH in the private `transport-docs` bucket,
 * never a URL; the screen mints a signed link per view.
 */
export type TransportServiceLogRow = {
  id: string;
  school_id: string;
  vehicle_id: string | null;
  log_no: string | null;
  service_date: string;
  odometer_reading: number | null;
  service_type: string;
  cost: number;
  service_station: string;
  description: string | null;
  document_url: string | null;
  created_at: string;
  updated_at: string;
};

export type TransportTripRow = {
  id: string;
  school_id: string;
  /** Null for a run marked on a route that has no service set up — 0663. */
  service_id: string | null;
  /** 0663. With `trip_date` and `kind`, the run this trip is. */
  route_id: string | null;
  kind: 'pickup' | 'drop' | null;
  vehicle_id: string | null;
  driver_id: string | null;
  attendant_id: string | null;
  started_by: string | null;
  completed_by: string | null;
  trip_date: string;
  start_time: string | null;
  end_time: string | null;
  status: 'scheduled' | 'started' | 'completed' | 'cancelled';
  created_at: string;
  updated_at: string;
};

export type TransportAttendanceRow = {
  id: string;
  school_id: string;
  trip_id: string;
  student_id: string;
  stop_id: string;
  /** `absent` since 0663: waited for and did not come. */
  event_type: 'board' | 'deboard' | 'absent';
  scan_method: 'rfid' | 'biometric' | 'app' | 'web' | 'upload';
  scanned_at: string;
  marked_by: string | null;
  created_at: string;
};

/** 0664 — a different bus / driver / attendant on one run on one day. */
export type TransportRunOverrideRow = {
  id: string;
  school_id: string;
  route_id: string;
  kind: 'pickup' | 'drop';
  run_date: string;
  vehicle_id: string | null;
  driver_id: string | null;
  attendant_id: string | null;
  reason: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/** One row per school — 0663. The transport manager parents are told to ring. */
export type TransportSettingsRow = {
  school_id: string;
  manager_staff_id: string | null;
  updated_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TransportMissedPickupAlertRow = {
  id: string;
  school_id: string;
  trip_id: string;
  student_id: string;
  stop_id: string;
  alert_sent_at: string;
  status: 'pending' | 'resolved';
  resolved_at: string | null;
  resolved_by: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
};

/* -------------------------------------------------------------------------- */
/* Library — foundation & masters (0182, 0183). See docs/architecture/20-    */
/* library-module.md. Catalogue, members and circulation land in later      */
/* increments.                                                              */
/* -------------------------------------------------------------------------- */

/** A physical library a school runs — a school may have more than one. See 0183. */
export type LibraryRow = {
  id: string;
  school_id: string;
  library_name: string;
  library_code: string;
  branch: string | null;
  librarian_id: string | null;
  contact_number: string | null;
  email: string | null;
  working_days: number[];
  opening_time: string | null;
  closing_time: string | null;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string | null;
};

export type LibraryMembershipTypeRow = {
  id: string;
  school_id: string;
  name: string;
  max_books: number;
  loan_period_days: number;
  renewal_allowed: boolean;
  max_renewals: number;
  reservation_allowed: boolean;
  fine_applicable: boolean;
  overdue_restriction: boolean;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string | null;
};

export type LibraryCategoryRow = {
  id: string;
  school_id: string;
  name: string;
  code: string | null;
  subcategory: string | null;
  description: string | null;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string | null;
};

export type LibraryBookTypeRow = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string | null;
};

export type LibraryAuthorRow = {
  id: string;
  school_id: string;
  name: string;
  biography: string | null;
  nationality: string | null;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string | null;
};

export type LibraryPublisherRow = {
  id: string;
  school_id: string;
  name: string;
  address: string | null;
  city: string | null;
  state: string | null;
  country: string | null;
  website: string | null;
  email: string | null;
  contact_number: string | null;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string | null;
};

export type LibraryLanguageRow = {
  id: string;
  school_id: string;
  name: string;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string | null;
};

export type LibraryLocationType =
  | 'building'
  | 'floor'
  | 'room'
  | 'rack'
  | 'shelf'
  | 'bin';

export type LibraryLocationRow = {
  id: string;
  school_id: string;
  /** Which physical library this location belongs to. See 0183. */
  library_id: string;
  parent_id: string | null;
  location_type: LibraryLocationType;
  name: string;
  code: string;
  capacity: number | null;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
  archived_by: string | null;
};

export type LibraryFineType = 'per_day' | 'fixed' | 'percentage' | 'replacement_cost';
export type LibraryLostDamagedFineType = 'replacement_cost' | 'fixed_amount';

/** One row per school. See 0182. */
export type LibraryFineSettingsRow = {
  id: string;
  school_id: string;
  fine_type: LibraryFineType;
  grace_period_days: number;
  fine_per_day: number;
  maximum_fine: number | null;
  lost_book_fine_type: LibraryLostDamagedFineType;
  lost_book_fixed_amount: number | null;
  damaged_book_fine_type: LibraryLostDamagedFineType;
  damaged_book_fixed_amount: number | null;
  status: RecordStatus;
  created_at: string;
  updated_at: string;
};

/** One row per school — the defaults a membership type falls back to. See 0182. */
export type LibraryIssueRulesRow = {
  id: string;
  school_id: string;
  default_max_books: number;
  default_loan_period_days: number;
  renewal_allowed: boolean;
  max_renewal_count: number;
  reservation_allowed: boolean;
  overdue_restriction: boolean;
  pending_fine_restriction: boolean;
  reference_only_restriction: boolean;
  created_at: string;
  updated_at: string;
};

/** Digital Library resource — an uploaded file or an external link (0218, L12b). */
export type LibraryDigitalResourceType =
  | 'ebook'
  | 'pdf'
  | 'study_material'
  | 'reference'
  | 'video'
  | 'external_link';

export type LibraryDigitalResourceRow = {
  id: string;
  school_id: string;
  title: string;
  description: string | null;
  resource_type: LibraryDigitalResourceType;
  book_id: string | null;
  file_path: string | null;
  file_name: string | null;
  file_size: number | null;
  mime_type: string | null;
  external_url: string | null;
  access_scope: 'all' | 'class';
  class_ids: string[];
  audience: 'all' | 'students' | 'staff';
  published: boolean;
  archived_at: string | null;
  archived_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/* -------------------------------------------------------------------------- */
/* Library — book catalogue (0184). See docs/architecture/20-library-       */
/* module.md. Members and circulation land in later increments.             */
/* -------------------------------------------------------------------------- */

export type LibraryLanguageType = 'original' | 'translated' | 'bilingual' | 'multilingual';

export type LibraryBookRow = {
  id: string;
  school_id: string;
  book_code: string | null;
  title: string;
  subtitle: string | null;
  short_title: string | null;
  book_type_id: string;
  category_id: string;
  status: RecordStatus;
  isbn_10: string | null;
  isbn_13: string | null;
  issn: string | null;
  series_name: string | null;
  series_number: string | null;
  volume_number: string | null;
  edition: string | null;
  edition_number: string | null;
  publication_year: number | null;
  publication_date: string | null;
  description: string | null;
  keywords: string | null;
  publisher_id: string | null;
  primary_language_id: string;
  language_type: LibraryLanguageType;
  genre: string | null;
  call_number: string | null;
  classification_number: string | null;
  class_id: string | null;
  board: string | null;
  curriculum: string | null;
  number_of_pages: number | null;
  binding_type: string | null;
  cover_type: string | null;
  cover_image_url: string | null;
  can_issue: boolean;
  can_renew: boolean;
  can_reserve: boolean;
  reference_only: boolean;
  librarian_remarks: string | null;
  /* --- 0219 book master depth (brief §5.2–§5.16) --- */
  doi: string | null;
  part_number: string | null;
  table_of_contents: string | null;
  collection: string | null;
  dewey_decimal: string | null;
  lc_number: string | null;
  section_id: string | null;
  academic_year: string | null;
  reprint_number: string | null;
  reprint_year: number | null;
  copyright_year: number | null;
  original_publication_year: number | null;
  publication_place: string | null;
  additional_language_ids: string[];
  height_cm: number | null;
  width_cm: number | null;
  thickness_cm: number | null;
  weight_g: number | null;
  paper_type: string | null;
  illustrations_included: boolean | null;
  maps_included: boolean | null;
  index_included: boolean | null;
  bibliography_included: boolean | null;
  acquisition_type:
    | 'purchase'
    | 'donation'
    | 'gift'
    | 'transfer'
    | 'subscription'
    | 'other'
    | null;
  vendor_id: string | null;
  invoice_number: string | null;
  purchase_date: string | null;
  unit_price: number | null;
  discount: number | null;
  tax: number | null;
  funding_source: string | null;
  donor: string | null;
  donation_date: string | null;
  donation_value: number | null;
  attachments: LibraryBookAttachment[];
  digital_available: boolean;
  ebook_url: string | null;
  preview_url: string | null;
  digital_access_type: string | null;
  license_info: string | null;
  digital_expiry_date: string | null;
  max_loan_days: number | null;
  special_fine_note: string | null;
  member_restrictions_note: string | null;
  internal_remarks: string | null;
  special_instructions: string | null;
  source: string | null;
  replacement_info: string | null;
  notes: string | null;
  archived_at: string | null;
  archived_by: string | null;
  created_at: string;
  updated_at: string;
};

export type LibraryBookAttachmentKind =
  | 'cover_front'
  | 'cover_back'
  | 'spine'
  | 'invoice'
  | 'po'
  | 'publisher_doc'
  | 'donation_letter'
  | 'copyright_doc'
  | 'other';

export type LibraryBookAttachment = {
  kind: LibraryBookAttachmentKind;
  path: string;
  name: string;
  size: number | null;
  type: string | null;
};

export type LibraryBookAuthorRole =
  | 'main_author'
  | 'co_author'
  | 'editor'
  | 'translator'
  | 'illustrator'
  | 'contributor';

export type LibraryBookAuthorRow = {
  id: string;
  school_id: string;
  book_id: string;
  author_id: string;
  role: LibraryBookAuthorRole;
  sort_order: number;
  created_at: string;
};

export type LibraryBookSubjectRow = {
  id: string;
  school_id: string;
  book_id: string;
  subject_id: string;
  created_at: string;
};

export type LibraryBookCondition = 'new' | 'good' | 'fair' | 'poor' | 'damaged' | 'under_repair';
export type LibraryBookCopyStatus =
  | 'available'
  | 'issued'
  | 'reserved'
  | 'overdue'
  | 'lost'
  | 'damaged'
  | 'repair'
  | 'archived'
  | 'withdrawn'
  /** Not found during a stock verification (0215) — no member fault, not final. */
  | 'missing';

export type LibraryBookCopyRow = {
  id: string;
  school_id: string;
  book_id: string;
  library_id: string;
  copy_number: number;
  accession_number: string | null;
  barcode: string | null;
  qr_code: string | null;
  location_id: string | null;
  condition: LibraryBookCondition;
  status: LibraryBookCopyStatus;
  acquisition_date: string | null;
  purchase_price: number | null;
  current_value: number | null;
  remarks: string | null;
  /** For RFID-enabled schools (0219, brief §5.11). */
  rfid_tag_id: string | null;
  /** Set by library_resolve_lost_damaged_copy (0214) when this copy was replaced, not just written off. */
  replaced_by_copy_id: string | null;
  created_at: string;
  updated_at: string;
};

/** `vw_library_book_catalogue` — one row per book, pre-joined for search/list. */
export type LibraryBookCatalogueRow = {
  id: string;
  school_id: string;
  book_code: string | null;
  title: string;
  subtitle: string | null;
  status: RecordStatus;
  cover_image_url: string | null;
  publication_year: number | null;
  reference_only: boolean;
  category_id: string;
  category_name: string | null;
  book_type_id: string;
  book_type_name: string | null;
  publisher_id: string | null;
  publisher_name: string | null;
  primary_language_id: string;
  language_name: string | null;
  class_id: string | null;
  class_name: string | null;
  /* --- 0219: columns Book Search & Filters needs --- */
  isbn_10: string | null;
  isbn_13: string | null;
  issn: string | null;
  acquisition_type: LibraryBookRow['acquisition_type'];
  digital_available: boolean;
  subject_ids: string[];
  subject_names: string;
  /** Space-joined accession numbers + barcodes + RFID ids of every copy — for the search box. */
  copy_codes: string;
  archived_at: string | null;
  authors: string;
  total_copies: number;
  available_copies: number;
};

/** One row per school. See 0221. */
export type LibraryBarcodeSettingsRow = {
  id: string;
  school_id: string;
  barcode_format: 'CODE128' | 'CODE39' | 'EAN13';
  qr_enabled: boolean;
  label_size: 'small' | 'medium' | 'large';
  show_school_name: boolean;
  show_book_title: boolean;
  show_accession_number: boolean;
  show_rack_shelf: boolean;
  created_at: string;
  updated_at: string;
};

/** One row per school. See 0221. Read by the L11 dispatch route. */
export type LibraryNotificationSettingsRow = {
  id: string;
  school_id: string;
  due_reminder_enabled: boolean;
  due_reminder_lead_days: number;
  overdue_enabled: boolean;
  reservation_ready_enabled: boolean;
  fine_due_enabled: boolean;
  stock_verification_enabled: boolean;
  channel_sms: boolean;
  channel_whatsapp: boolean;
  channel_email: boolean;
  created_at: string;
  updated_at: string;
};

/* -------------------------------------------------------------------------- */
/* Library — members (0185). See docs/architecture/20-library-module.md.    */
/* Circulation lands in a later increment.                                  */
/* -------------------------------------------------------------------------- */

export type LibraryMemberType = 'student' | 'staff';
export type LibraryMemberStatus = 'active' | 'inactive' | 'blocked';

export type LibraryMemberRow = {
  id: string;
  school_id: string;
  member_type: LibraryMemberType;
  member_id: string;
  membership_type_id: string;
  status: LibraryMemberStatus;
  issued_at: string;
  blocked_reason: string | null;
  created_at: string;
  updated_at: string;
};

/** `vw_library_members` — one row per member, resolved from students/staff. */
export type LibraryMemberCatalogueRow = {
  id: string;
  school_id: string;
  member_type: LibraryMemberType;
  member_id: string;
  membership_type_id: string;
  membership_type_name: string;
  status: LibraryMemberStatus;
  issued_at: string;
  blocked_reason: string | null;
  display_name: string | null;
  identifier: string | null;
  class_name: string | null;
  section: string | null;
  department: string | null;
  designation: string | null;
  photo_url: string | null;
  person_missing: boolean;
};

/* -------------------------------------------------------------------------- */
/* Library — circulation (0186). See docs/architecture/20-library-module.md.*/
/* -------------------------------------------------------------------------- */

/** Return of library_report_damaged (0214) — loan_id/member_id are null for a shelf copy with no return history. */
export type LibraryReportDamagedResult = {
  transaction_id: string;
  loan_id: string | null;
  member_id: string | null;
  amount: number;
};

export type LibraryLoanStatus = 'issued' | 'returned' | 'lost';

export type LibraryLoanRow = {
  id: string;
  school_id: string;
  copy_id: string;
  book_id: string;
  member_id: string;
  issued_at: string;
  due_date: string;
  returned_at: string | null;
  return_condition: LibraryBookCondition | null;
  renewal_count: number;
  status: LibraryLoanStatus;
  issued_by: string | null;
  returned_by: string | null;
  created_at: string;
  updated_at: string;
};

/** `vw_library_loans` — one row per loan, book/copy/member resolved for display. */
export type LibraryLoanCatalogueRow = {
  id: string;
  school_id: string;
  copy_id: string;
  book_id: string;
  member_id: string;
  issued_at: string;
  due_date: string;
  returned_at: string | null;
  return_condition: LibraryBookCondition | null;
  renewal_count: number;
  status: LibraryLoanStatus;
  book_title: string;
  book_code: string | null;
  accession_number: string | null;
  barcode: string | null;
  member_type: LibraryMemberType;
  member_name: string | null;
  member_identifier: string | null;
  is_overdue: boolean;
  overdue_days: number;
  /** Computed (0187): final once returned, an estimate while still issued. Never stored. */
  fine_amount: number;
  fine_paid: number;
  fine_waived: number;
  /** 0 while the loan is still issued — collectible only after return. */
  fine_outstanding: number;
};

export type LibraryReservationStatus = 'active' | 'available' | 'collected' | 'expired' | 'cancelled';

export type LibraryReservationRow = {
  id: string;
  school_id: string;
  book_id: string;
  member_id: string;
  reservation_date: string;
  queue_number: number;
  held_copy_id: string | null;
  available_date: string | null;
  expiry_date: string | null;
  status: LibraryReservationStatus;
  created_at: string;
  updated_at: string;
};

/** `vw_library_reservations` — one row per reservation, resolved for display. */
export type LibraryReservationCatalogueRow = {
  id: string;
  school_id: string;
  book_id: string;
  member_id: string;
  reservation_date: string;
  queue_number: number;
  held_copy_id: string | null;
  available_date: string | null;
  expiry_date: string | null;
  status: LibraryReservationStatus;
  book_title: string;
  book_code: string | null;
  member_type: LibraryMemberType;
  member_name: string | null;
  member_identifier: string | null;
};

export type LibraryTransactionType =
  | 'issue'
  | 'return'
  | 'renewal'
  | 'reservation'
  | 'fine'
  | 'fine_payment'
  | 'lost'
  | 'damaged'
  | 'transfer'
  | 'stock_adjustment'
  | 'acquisition';

export type LibraryTransactionRow = {
  id: string;
  school_id: string;
  transaction_no: string;
  transaction_type: LibraryTransactionType;
  member_id: string | null;
  copy_id: string | null;
  book_id: string | null;
  loan_id: string | null;
  reservation_id: string | null;
  amount: number | null;
  notes: string | null;
  performed_by: string | null;
  occurred_at: string;
};

/** `vw_library_transactions` (0188) — one row per transaction, resolved for display. */
export type LibraryTransactionCatalogueRow = {
  id: string;
  school_id: string;
  transaction_no: string;
  transaction_type: LibraryTransactionType;
  member_id: string | null;
  copy_id: string | null;
  book_id: string | null;
  loan_id: string | null;
  reservation_id: string | null;
  amount: number | null;
  notes: string | null;
  performed_by: string | null;
  occurred_at: string;
  book_title: string | null;
  book_code: string | null;
  accession_number: string | null;
  barcode: string | null;
  member_type: LibraryMemberType | null;
  member_name: string | null;
  member_identifier: string | null;
  performed_by_name: string | null;
};

export type LibraryFineWaiverStatus = 'pending' | 'approved' | 'rejected' | 'withdrawn';

/** `library_fine_waivers` (0187) — mirrors `FeeWaiverRow` exactly. */
export type LibraryFineWaiverRow = {
  id: string;
  school_id: string;
  loan_id: string;
  member_id: string;
  amount: number;
  reason: string;
  status: LibraryFineWaiverStatus;
  requested_by: string | null;
  requested_at: string;
  /** Set on rejection too — read it with `status`. */
  decided_by: string | null;
  decided_at: string | null;
  decision_remark: string | null;
  created_at: string;
};

/* -------------------------------------------------------------------------- */
/* Library — acquisition (0213). Purchase Request -> Purchase Order ->      */
/* Receiving, keyed to library_books. See docs/architecture/20-library-module.md. */
/* -------------------------------------------------------------------------- */

export type LibraryPurchaseRequestStatus = 'pending' | 'approved' | 'rejected';

export type LibraryPurchaseRequestRow = {
  id: string;
  school_id: string;
  library_id: string;
  request_no: string;
  requested_by: string | null;
  notes: string | null;
  status: LibraryPurchaseRequestStatus;
  decided_by: string | null;
  decided_at: string | null;
  decision_remark: string | null;
  created_at: string;
  updated_at: string;
};

export type LibraryPurchaseRequestItemRow = {
  id: string;
  school_id: string;
  request_id: string;
  book_id: string;
  quantity: number;
  notes: string | null;
  created_at: string;
};

export type LibraryPurchaseOrderStatus = 'ordered' | 'partially_received' | 'completed' | 'cancelled';

export type LibraryPurchaseOrderRow = {
  id: string;
  school_id: string;
  library_id: string;
  supplier_id: string;
  request_id: string | null;
  order_no: string;
  expected_delivery_date: string | null;
  notes: string | null;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  status: LibraryPurchaseOrderStatus;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type LibraryPurchaseOrderItemRow = {
  id: string;
  school_id: string;
  purchase_order_id: string;
  book_id: string;
  ordered_quantity: number;
  received_quantity: number;
  unit_price: number;
  total_price: number;
  created_at: string;
};

export type LibraryPurchaseGrnStatus = 'processed' | 'cancelled';

export type LibraryPurchaseGrnRow = {
  id: string;
  school_id: string;
  purchase_order_id: string;
  grn_no: string;
  received_by: string | null;
  supplier_challan_number: string | null;
  notes: string | null;
  status: LibraryPurchaseGrnStatus;
  created_at: string;
};

export type LibraryPurchaseGrnItemRow = {
  id: string;
  school_id: string;
  grn_id: string;
  purchase_order_item_id: string;
  book_id: string;
  received_quantity: number;
  accepted_quantity: number;
  rejected_quantity: number;
  unit_price: number;
  created_at: string;
};

/** `vw_library_purchase_workflow` (0213) — one row per PO, resolved for display. */
export type LibraryPurchaseWorkflowRow = {
  id: string;
  school_id: string;
  library_id: string;
  order_no: string;
  status: LibraryPurchaseOrderStatus;
  expected_delivery_date: string | null;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  created_at: string;
  supplier_name: string;
  library_name: string;
  request_no: string | null;
  line_count: number;
  ordered_quantity: number;
  received_quantity: number;
  grns: { id: string; grn_no: string; received_at: string; supplier_challan_number: string | null }[];
};

/* -------------------------------------------------------------------------- */
/* Library — stock verification (0215). See docs/architecture/20-library-module.md. */
/* -------------------------------------------------------------------------- */

export type LibrarySVSessionStatus = 'open' | 'pending_approval' | 'approved' | 'rejected' | 'cancelled';

export type LibraryStockVerificationSessionRow = {
  id: string;
  school_id: string;
  session_number: string;
  library_id: string;
  location_id: string | null;
  status: LibrarySVSessionStatus;
  notes: string | null;
  started_at: string;
  started_by: string | null;
  completed_at: string | null;
  completed_by: string | null;
  decided_at: string | null;
  decided_by: string | null;
  decision_remark: string | null;
  created_at: string;
  updated_at: string;
};

/** `vw_library_stock_verification_sessions` — one row per session, resolved for the list screen. */
export type LibrarySVSessionCatalogueRow = LibraryStockVerificationSessionRow & {
  library_name: string;
  location_name: string | null;
  scan_count: number;
  discrepancy_count: number;
};

export type LibraryStockVerificationScanRow = {
  id: string;
  school_id: string;
  session_id: string;
  scanned_code: string;
  copy_id: string | null;
  scanned_at: string;
  scanned_by: string | null;
};

export type LibrarySVDiscrepancyType =
  | 'missing'
  | 'unexpected_location'
  | 'recovered'
  | 'wrong_library'
  | 'unexpected_issued'
  | 'unexpected_lost_damaged'
  | 'unrecognized_code';

export type LibraryStockVerificationDiscrepancyRow = {
  id: string;
  school_id: string;
  session_id: string;
  discrepancy_type: LibrarySVDiscrepancyType;
  copy_id: string | null;
  book_id: string | null;
  expected_location_id: string | null;
  observed_location_id: string | null;
  notes: string | null;
  created_at: string;
};

/** Return of library_scan_stock_verification (0215) — live feedback for the scan panel, not stored beyond the scan row itself. */
export type LibraryStockVerificationScanResult = {
  matched: boolean;
  copy_id: string | null;
  book_title: string | null;
  status: LibraryBookCopyStatus | null;
  same_library: boolean;
};

/* -------------------------------------------------------------------------- */
/* Library — notifications (0216). See docs/architecture/20-library-module.md. */
/* -------------------------------------------------------------------------- */

export type LibraryNotificationCategory =
  | 'due_reminder'
  | 'overdue'
  | 'reservation_ready'
  | 'fine_due'
  | 'stock_verification';

/** Written only by the dispatch route (`/api/library/notifications-dispatch`), never through RLS-scoped user actions. */
export type LibraryNotificationLogRow = {
  id: string;
  school_id: string;
  category: LibraryNotificationCategory;
  loan_id: string | null;
  reservation_id: string | null;
  /** 0221 — set for the stock_verification category. */
  session_id: string | null;
  member_id: string | null;
  sent_at: string;
  created_at: string;
};

/* -------------------------------------------------------------------------- */
/* Terms (0225)                                                                */
/* -------------------------------------------------------------------------- */

/** Which classes a term applies to. A term with no rows here applies to all. */
export type TermClassRow = {
  id: string;
  school_id: string;
  term_id: string;
  class_id: string;
  academic_session_id: string;
  created_at: string;
};

/* -------------------------------------------------------------------------- */
/* Admission siblings (0228, rematched by 0229)                                */
/* -------------------------------------------------------------------------- */

/**
 * Why the matcher thinks two children are siblings. `mobile` and `email` are
 * strong on their own; the name signals need each other (0228, line 191).
 */
export type SiblingMatchSignal = 'mobile' | 'email' | 'father' | 'mother' | 'parent';

export type AdmissionEnquirySiblingRow = {
  id: string;
  school_id: string;
  enquiry_id: string;
  student_id: string;
  /** Never empty — the table checks `cardinality(matched_on) > 0`. */
  matched_on: SiblingMatchSignal[];
  confidence: 'strong' | 'possible';
  matched_at: string;
};

/* -------------------------------------------------------------------------- */
/* Admission family links (0259)                                               */
/* -------------------------------------------------------------------------- */

/**
 * Why the matcher thinks a member of staff is an applicant's parent.
 *
 * The same five as the sibling matcher plus `spouse` — the other half of the
 * couple, matched against the spouse named on the staff record. A staff member
 * cannot be both parents, so where two names match one student and make the
 * claim strong (0228), it is a name plus the spouse that does it here.
 */
export type StaffParentMatchSignal = SiblingMatchSignal | 'spouse';

/** Which parent a staff member appears to be, where the record said so. */
export type FamilyRelation = 'father' | 'mother' | 'parent';

export type AdmissionEnquiryStaffParentRow = {
  id: string;
  school_id: string;
  enquiry_id: string;
  staff_id: string;
  /** Never empty — the table checks `cardinality(matched_on) > 0`. */
  matched_on: StaffParentMatchSignal[];
  relation: FamilyRelation | null;
  confidence: 'strong' | 'possible';
  matched_at: string;
};

/**
 * A person's answer about a family match, which is the thing the guess tables
 * cannot hold: they are cleared and rewritten whenever the record's parent
 * fields are saved, and a registrar's confirmation must outlive that.
 *
 * `rejected` rows are kept rather than deleted. A dismissed guess that
 * reappears the next morning was never really dismissed.
 */
export type AdmissionFamilyLinkRow = {
  id: string;
  school_id: string;
  enquiry_id: string;
  kind: 'sibling' | 'staff_child';
  /** Set for `sibling`; null for `staff_child`. The table checks the pairing. */
  student_id: string | null;
  /** Set for `staff_child`; null for `sibling`. */
  staff_id: string | null;
  /**
   * `coalesce(student_id, staff_id)`, generated by the database and never
   * written. It exists so `(enquiry_id, kind, target_id)` can be a real unique
   * constraint — which is what an upsert needs, and what two partial indexes
   * could not give it. See 0259.
   */
  target_id: string;
  relation: FamilyRelation | null;
  decision: 'confirmed' | 'rejected';
  /** What the matcher claimed at the moment somebody answered it. */
  matched_on: string[] | null;
  note: string | null;
  decided_by: string | null;
  decided_at: string;
};

/**
 * Confirmed family facts per applicant — never the guesses.
 *
 * Fees, concessions and the reports read this and nothing else, so a
 * concession is never granted on the strength of a shared surname.
 */
export type AdmissionFamilyFlagsRow = {
  enquiry_id: string;
  school_id: string;
  sibling_count: number;
  staff_parent_count: number;
  is_sibling: boolean;
  is_staff_child: boolean;
};

/* -------------------------------------------------------------------------- */
/* Student family links (0260)                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The same two matchers as the admission side, asked about an enrolled student
 * instead of an applicant — for the children who never came through the
 * admission desk at all. Recomputed on demand, never on a write: see 0260 for
 * why a trigger on `students` would make every bulk upload pay for a scan of
 * the roll.
 */
export type StudentSiblingMatchRow = {
  id: string;
  school_id: string;
  student_id: string;
  sibling_id: string;
  matched_on: SiblingMatchSignal[];
  confidence: 'strong' | 'possible';
  matched_at: string;
};

export type StudentStaffParentRow = {
  id: string;
  school_id: string;
  student_id: string;
  staff_id: string;
  matched_on: StaffParentMatchSignal[];
  relation: FamilyRelation | null;
  confidence: 'strong' | 'possible';
  matched_at: string;
};

/**
 * A person's answer about an enrolled student's family.
 *
 * Confirming a sibling here produces the `student_siblings` row (0068) that the
 * student record's own tab already reads — the decision is the answer, that
 * table is the fact. Rejecting removes it again.
 */
export type StudentFamilyLinkRow = {
  id: string;
  school_id: string;
  student_id: string;
  kind: 'sibling' | 'staff_child';
  sibling_id: string | null;
  staff_id: string | null;
  /** `coalesce(sibling_id, staff_id)`, generated. Never written. See 0260. */
  target_id: string;
  relation: FamilyRelation | null;
  decision: 'confirmed' | 'rejected';
  matched_on: string[] | null;
  note: string | null;
  decided_by: string | null;
  decided_at: string;
};

/** Confirmed family facts per enrolled student — never the guesses. */
export type StudentFamilyFlagsRow = {
  student_id: string;
  school_id: string;
  sibling_count: number;
  staff_parent_count: number;
  is_staff_child: boolean;
};

/* -------------------------------------------------------------------------- */
/* Admission evaluation (0232)                                                 */
/* -------------------------------------------------------------------------- */

/** The pass mark for a class's entrance test. */
export type AdmissionExamRuleRow = {
  id: string;
  school_id: string;
  class_name: string;
  pass_percent: number | null;
  require_each_subject: boolean;
  updated_at: string;
};

/**
 * `not_started` and `in_progress` are verdicts too — the badge has to say
 * something before the marks are in. See EVALUATION_VERDICT.
 */
export type AdmissionEvaluationVerdict = 'not_started' | 'in_progress' | 'pass' | 'fail';

/**
 * One candidate's entrance-test standing (0232).
 *
 * Only `pass_percent` is nullable, and Postgres would call every column so.
 * The counts are `count()`, the money-like sums and `require_each_subject` are
 * `COALESCE`d, and `percent` and `verdict` are CASEs with an ELSE — none of
 * them can come back null. `pass_percent` alone comes from the LEFT JOIN to
 * `admission_exam_rules`, and IS null for a class whose pass mark nobody set.
 */
export type AdmissionEvaluationRow = {
  enquiry_id: string;
  school_id: string;
  class_name: string;
  papers: number;
  entered: number;
  obtained: number;
  total_marks: number;
  failed_papers: number;
  percent: number;
  /** Null when no rule exists for the class — then only per-paper failure counts. */
  pass_percent: number | null;
  require_each_subject: boolean;
  verdict: AdmissionEvaluationVerdict;
};

/* -------------------------------------------------------------------------- */
/* Application fees (0233, priced per class by 0233, paid by 0249)             */
/* -------------------------------------------------------------------------- */

/** Which classes a fee is charged for. 0233 moved this off `application_fees`. */
export type ApplicationFeeClassRow = {
  id: string;
  school_id: string;
  application_fee_id: string;
  class_id: string;
  academic_session_id: string;
  created_at: string;
};

/* -------------------------------------------------------------------------- */
/* Admission fee receipt designs (0235)                                        */
/* -------------------------------------------------------------------------- */

/** Which receipt design prints for which fee. */
export type DocumentTemplateApplicationFeeRow = {
  id: string;
  school_id: string;
  template_id: string;
  application_fee_id: string;
  created_at: string;
};

/* -------------------------------------------------------------------------- */
/* Template library (0240)                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Platform-owned starting points, copied into a school's own templates rather
 * than referenced by them — so editing a copy cannot change the original, and
 * retiring an original cannot change a school's paperwork. No `school_id`:
 * these belong to nobody's school.
 */
export type TemplateLibraryRow = {
  id: string;
  kind: TemplateKind;
  name: string;
  description: string | null;
  html: string;
  page_size: PageSize;
  is_active: boolean;
  sort_order: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

/* -------------------------------------------------------------------------- */
/* Help desk — tickets (0547)                                                  */
/*                                                                            */
/* Three doors on one table. `raised_as` says which one a row came through,    */
/* because that is what decides whether the internal notes are hidden from the */
/* person reading it and which portal path a notification should point at.     */
/* -------------------------------------------------------------------------- */

export type TicketPriority = 'low' | 'medium' | 'high' | 'urgent';

/** Which door raised it. `office` is a clerk logging a phoned-in complaint. */
export type TicketRaisedAs = 'staff' | 'parent' | 'student' | 'office';

export type TicketQueueRow = {
  id: string;
  school_id: string;
  code: string;
  name: string;
  description: string | null;
  default_priority: TicketPriority;
  /** Whether the staff desk may raise into this queue. */
  open_to_staff: boolean;
  /** Whether a family may. IT Support is staff-only; Transport is both. */
  open_to_parents: boolean;
  /*
   * There is no `department_id` here — 0551 dropped it. A queue's departments are
   * roster seats (`ticket_queue_members` with a `department_id`), because that is
   * already where "which department works this queue" is recorded, with the three
   * grants attached. `tickets.department_id` resolves from the roster when a queue
   * names exactly one.
   */
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type TicketCategoryRow = {
  id: string;
  school_id: string;
  queue_id: string;
  name: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

/**
 * One seat on one queue, held by a role, a department or a person — exactly one
 * of the three, enforced by a CHECK.
 *
 * An EMPTY roster for a queue is meaningful: `can_raise_ticket_in_queue()` and
 * its siblings read it as "whoever holds the module grant", so a school that
 * never opens this screen still has a working desk.
 */
export type TicketQueueMemberRow = {
  id: string;
  school_id: string;
  queue_id: string;
  role_id: string | null;
  department_id: string | null;
  staff_id: string | null;
  can_create: boolean;
  can_respond: boolean;
  can_manage: boolean;
  created_at: string;
  updated_at: string;
};

/**
 * Which classes a queue serves, BY NAME.
 *
 * `classes` is year-scoped — one row per class per academic session — so a queue
 * pinned to a class ID would serve nobody the moment the year turned. Matched
 * against `students.class_name`, which is free text on both sides.
 *
 * No rows for a queue means every class, the same convention the roster uses.
 */
export type TicketQueueClassRow = {
  id: string;
  school_id: string;
  queue_id: string;
  class_name: string;
  created_at: string;
};

export type TicketSlaPolicyRow = {
  id: string;
  school_id: string;
  queue_id: string;
  priority: TicketPriority;
  response_minutes: number;
  resolution_minutes: number;
  created_at: string;
  updated_at: string;
};

/**
 * The lifecycle, configured per school.
 *
 * Only two facts are read by code: `is_default` (what a ticket is raised in,
 * exactly one per school) and `is_terminal` (finished here — pinned to 100%,
 * out of the open counts, and leaving it is a reopen). Nothing compares a
 * status against a literal, so a school renaming Resolved to "Signed Off" gets
 * the same behaviour.
 */
export type TicketStatusRow = {
  id: string;
  school_id: string;
  slug: string;
  name: string;
  /** `#rrggbb`. The chip is tinted from it, never filled. */
  color: string | null;
  is_default: boolean;
  is_terminal: boolean;
  /** The least this status can mean, 0-100. The agent's own number wins above it. */
  progress_floor: number;
  sort_order: number;
  is_active: boolean;
  created_at: string;
  updated_at: string;
};

export type TicketRow = {
  id: string;
  school_id: string;
  /** TKT2026-0001. Drawn by a trigger, never sent by the app. */
  ticket_no: string;
  subject: string;
  description: string | null;
  queue_id: string;
  category_id: string | null;
  priority: TicketPriority;
  /** A `ticket_statuses.slug`, deliberately not a foreign key — see 0547. */
  status: string;
  progress: number;
  raised_by: string | null;
  raised_as: TicketRaisedAs;
  student_id: string | null;
  guardian_id: string | null;
  staff_id: string | null;
  contact_name: string | null;
  contact_phone: string | null;
  contact_email: string | null;
  /** A `staff` row, not a profile: half the staff in a tenant have no login. */
  assigned_to: string | null;
  /** Denormalised from the assignee, or the queue when nobody owns it yet. */
  department_id: string | null;
  academic_session_id: string | null;
  first_responded_at: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  response_due_at: string | null;
  resolution_due_at: string | null;
  reopened_count: number;
  /** 0665 — the WhatsApp number it was raised from; its updates go there. */
  whatsapp_number: string | null;
  created_at: string;
  updated_at: string;
};

export type TicketMessageRow = {
  id: string;
  school_id: string;
  ticket_id: string;
  author_id: string | null;
  body: string;
  created_at: string;
};

/** Agent-only. A separate table, not a flag — see 0547's comment on it. */
export type TicketInternalNoteRow = {
  id: string;
  school_id: string;
  ticket_id: string;
  author_id: string | null;
  body: string;
  created_at: string;
};

export type TicketAttachmentRow = {
  id: string;
  school_id: string;
  ticket_id: string;
  /** Set when the file came with an internal note, inheriting its invisibility. */
  note_id: string | null;
  label: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  created_at: string;
};

/**
 * A document on a leave application — 0593.
 *
 * Exactly one of `leave_request_id` / `student_leave_request_id` is set; the
 * `leave_attachments_one_parent` CHECK refuses a row belonging to both or to
 * neither. A row per file is what makes "several documents" possible.
 */
export type LeaveAttachmentRow = {
  id: string;
  school_id: string;
  /** Set for a staff application. Null on a child's. */
  leave_request_id: string | null;
  /** Set for a child's application. Null on a staff one. */
  student_leave_request_id: string | null;
  label: string;
  storage_path: string;
  mime_type: string | null;
  size_bytes: number | null;
  uploaded_by: string | null;
  created_at: string;
};

/** Written only by `tickets_audit_write()`. There is no insert policy. */
export type TicketStatusHistoryRow = {
  id: string;
  school_id: string;
  ticket_id: string;
  from_status: string | null;
  to_status: string;
  changed_by: string | null;
  created_at: string;
};

/** Written only by the 0547 triggers. There is no insert policy. */
export type TicketActivityLogRow = {
  id: string;
  school_id: string;
  ticket_id: string;
  action: string;
  changes: Json;
  actor_id: string | null;
  created_at: string;
};

/* -------------------------------------------------------------------------- */
/* The assistant — 0619                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Which shell asked, and therefore which tool list the model was given.
 *
 * Stored on the thread rather than re-derived per request: the same person can
 * hold a staff login and a parent login, and a conversation started in the
 * portal must not continue with the desk's tools.
 */
export type AssistantAudience = 'staff' | 'family' | 'operator';

export type AssistantEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

export type AssistantSettingsRow = {
  school_id: string;
  is_enabled: boolean;
  model: string;
  effort: AssistantEffort;
  /** Questions ONE person may ask in a day — see 0619 for why it is per profile. */
  daily_message_cap: number;
  memory_enabled: boolean;
  updated_by: string | null;
  updated_at: string;
  created_at: string;
};

export type AssistantThreadRow = {
  id: string;
  /** Null only for an operator's thread — an operator holds no school. */
  school_id: string | null;
  profile_id: string;
  audience: AssistantAudience;
  title: string;
  message_count: number;
  last_message_at: string | null;
  archived_at: string | null;
  created_at: string;
};

/** One tool the model ran for an answer, as recorded on the message. */
export type AssistantToolCall = {
  name: string;
  input: Record<string, Json | undefined>;
  ok: boolean;
  ms: number;
  /** How many rows came back, when the tool returns a list. */
  rows?: number;
  /** The refusal or failure sentence, when `ok` is false. */
  error?: string;
};

export type AssistantMessageRow = {
  id: string;
  thread_id: string;
  school_id: string | null;
  profile_id: string;
  /** 1-based position in the thread. Replay order, and not a timestamp sort. */
  seq: number;
  role: 'user' | 'assistant';
  body: string;
  /** The SUMMARY of the model's reasoning, never the raw chain of thought. */
  reasoning: string | null;
  tool_calls: AssistantToolCall[];
  model: string | null;
  effort: string | null;
  stop_reason: string | null;
  input_tokens: number;
  output_tokens: number;
  cache_read_tokens: number;
  latency_ms: number | null;
  error: string | null;
  page_path: string | null;
  created_at: string;
};

export type AssistantMemoryKind = 'preference' | 'fact' | 'workflow';

export type AssistantMemoryRow = {
  id: string;
  school_id: string | null;
  profile_id: string;
  kind: AssistantMemoryKind;
  subject: string;
  detail: string;
  source_message_id: string | null;
  uses: number;
  last_used_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AssistantFeedbackRow = {
  id: string;
  message_id: string;
  school_id: string | null;
  profile_id: string;
  verdict: 'up' | 'down';
  note: string | null;
  created_at: string;
};

/** `vw_assistant_usage` — per school, per day. security_invoker. */
export type AssistantUsageRow = {
  school_id: string | null;
  day: string;
  questions: number;
  answers: number;
  failures: number;
  refusals: number;
  people: number;
  input_tokens: number | null;
  output_tokens: number | null;
  cache_read_tokens: number | null;
};

/* -------------------------------------------------------------------------- */
/* Table map                                                                   */
/* -------------------------------------------------------------------------- */

/** Columns the database fills in for every row. */
/* --- 0644 staff hand each other tasks --- */

/**
 * The Tasks module's tables. Function-only: RLS is on with no policies and no
 * table grants, so a session client reads nothing here directly — the web and
 * the app call `task_*` (see Functions). These rows are typed for the service
 * role, which `features/tasks/notify.ts` reads them with.
 */
export type TaskStatusRow = {
  id: string;
  school_id: string;
  label: string;
  /** What the label MEANS: the dashboards and "overdue" read this, never the label. */
  stage: 'todo' | 'doing' | 'waiting' | 'done' | 'dropped';
  sort_order: number;
  is_default: boolean;
  is_active: boolean;
  created_at: string;
};

export type TaskProjectRow = {
  id: string;
  school_id: string;
  name: string;
  description: string | null;
  hue: number;
  starts_on: string | null;
  ends_on: string | null;
  is_archived: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type TaskProjectMemberRow = {
  project_id: string;
  staff_id: string;
  school_id: string;
  role: 'coordinator' | 'member';
  added_at: string;
};

export type StaffTaskRow = {
  id: string;
  school_id: string;
  /** "T-12", per school. */
  task_no: number;
  project_id: string | null;
  title: string;
  details: string | null;
  status_id: string;
  priority: 'low' | 'normal' | 'high' | 'urgent';
  progress: number;
  start_on: string | null;
  due_on: string | null;
  /** A STAFF row — work can be given to somebody whose login comes later. */
  assigned_to: string | null;
  /** A PROFILE — whoever created it, staff row or not. */
  created_by: string | null;
  completed_at: string | null;
  created_at: string;
  updated_at: string;
  /** 0647: days between the updates the holder should post; null asks for none. */
  report_every: number | null;
  /** 0647: the school day the frequency was set — the earliest the count starts. */
  report_since: string | null;
  /** 0647: the school day the holder was last reminded. Written by the sweep only. */
  report_reminded_on: string | null;
  /** 0647: the missed due date the assigner was last told about. */
  report_flagged_for: string | null;
};

export type StaffTaskUpdateRow = {
  id: string;
  school_id: string;
  task_id: string;
  /** A profile. */
  author: string | null;
  kind: 'created' | 'note' | 'status' | 'progress' | 'assigned' | 'edited';
  note: string | null;
  from_status_id: string | null;
  to_status_id: string | null;
  progress: number | null;
  /** A staff row, on `created` and `assigned`. */
  assignee_id: string | null;
  created_at: string;
};


type Generated = 'id' | 'created_at' | 'updated_at';

/** Nullable columns are always optional on insert — omitting one writes NULL. */
type NullableKeys<Row> = {
  [K in keyof Row]-?: null extends Row[K] ? K : never;
}[keyof Row];

/**
 * `Optional` names the columns that are NOT NULL but carry a database default,
 * so the app may omit them. Everything else that is NOT NULL is required.
 */
/** A SchoolDemo employee allowed to sign in with Google (0707). Kept from the CRM. */
export type InternalStaffRow = {
  email: string;
  full_name: string | null;
  can_sign_in: boolean;
  access_level: 'read' | 'write';
  /** With `access_level` 'write': null = always, otherwise write access ends then. */
  write_until: string | null;
  last_sign_in_at: string | null;
  created_at: string;
  updated_at: string;
  updated_by: string | null;
};

/** One time an employee opened a school (0707). */
export type InternalStaffVisitRow = {
  id: number;
  school_id: string;
  user_id: string | null;
  email: string;
  full_name: string | null;
  mode: 'read' | 'write';
  entered_at: string;
};

type TableDef<Row, Optional extends keyof Row = never> = {
  Row: Row;
  Insert: Omit<Row, Extract<Generated, keyof Row> | Optional | NullableKeys<Row>> &
    Partial<Pick<Row, Extract<Generated | Optional | NullableKeys<Row>, keyof Row>>>;
  Update: Partial<Omit<Row, 'id'>>;
  Relationships: [];
};

export type Database = {
  public: {
    Tables: {
      schools: TableDef<SchoolRow, 'is_active' | 'boards'>;
      profiles: TableDef<ProfileRow, 'role' | 'is_active'>;
      internal_staff: TableDef<InternalStaffRow, 'can_sign_in' | 'access_level'>;
      internal_staff_visits: TableDef<InternalStaffVisitRow, 'entered_at'>;
      roles: TableDef<RoleRow, 'is_system' | 'scope'>;
      school_members: TableDef<
        SchoolMemberRow,
        'coarse_role' | 'is_active' | 'created_by'
      >;
      school_member_roles: TableDef<SchoolMemberRoleRow, never>;
      password_reset_challenges: TableDef<PasswordResetChallengeRow, 'attempts' | 'purpose'>;
      role_permissions: TableDef<
        RolePermissionRow,
        'can_view' | 'can_edit' | 'can_approve' | 'can_export' | 'can_print'
      >;
      guardians: TableDef<
        GuardianRow,
        'relation' | 'login_enabled' | 'is_active'
      >;
      guardian_students: TableDef<GuardianStudentRow, 'relation' | 'is_primary'>;
      role_screen_denials: TableDef<RoleScreenDenialRow>;
      permission_groups: TableDef<PermissionGroupRow, 'is_system'>;
      permission_group_items: TableDef<
        PermissionGroupItemRow,
        'can_view' | 'can_edit' | 'can_approve' | 'can_export' | 'can_print'
      >;
      academic_sessions: TableDef<AcademicSessionRow, 'is_active' | 'admission_enabled'>;
      classes: TableDef<ClassRow, 'admission_open' | 'sort_order'>;
      sections: TableDef<SectionRow, 'sort_order'>;
      branches: TableDef<BranchRow, 'is_main'>;
      departments: TableDef<DepartmentRow>;
      designations: TableDef<DesignationRow>;
      custom_field_definitions: TableDef<CustomFieldDefinitionRow, 'options' | 'is_active'>;
      custom_field_placements: TableDef<
        CustomFieldPlacementRow,
        'is_required' | 'sort_order'
      >;
      students: TableDef<
        StudentRow,
        | 'status' | 'promoted' | 'login_enabled' | 'details' | 'custom_fields'
        | 'promoted_from_id' | 'promotion_run_id' | 'promotion_kind'
        | 'provisional_reason' | 'provisional_cleared_at'
        | 'provisional_cleared_by' | 'provisional_cleared_note'
      >;
      staff: TableDef<
        StaffRow,
        'status' | 'login_enabled' | 'documents' | 'details' | 'custom_fields'
      >;
      staff_groups: TableDef<StaffGroupRow, 'is_active'>;
      staff_group_members: TableDef<StaffGroupMemberRow>;
      staff_remark_categories: TableDef<
        StaffRemarkCategoryRow,
        'status' | 'description' | 'created_by' | 'created_at' | 'updated_at'
      >;
      /** Written only by `encash_leave` / `compute_settlement`. */
      leave_encashments: TableDef<LeaveEncashmentRow, 'status'>;
      staff_settlements: TableDef<StaffSettlementRow, 'status' | 'gross' | 'deductions' | 'net'>;
      /** Only `source = 'manual'` rows may be written directly. */
      staff_settlement_lines: TableDef<StaffSettlementLineRow, 'amount' | 'source' | 'sort_order'>;
      face_settings: TableDef<
        FaceSettingsRow,
        | 'is_enabled'
        | 'match_threshold'
        | 'require_liveness'
        | 'retention_days'
        | 'consent_version'
        | 'required_samples'
        | 'capture_min_quality'
        | 'front_min_quality'
        | 'enrolment_min_agreement'
        | 'web_punch_allowed'
        | 'location_required'
        | 'campus_radius_m'
        | 'max_accuracy_m'
      >;
      /** No insert/update policy — 0646's functions are the way in. */
      face_enrolments: TableDef<FaceEnrolmentRow, 'consent_given_at' | 'status'>;
      face_enrolment_samples: TableDef<FaceEnrolmentSampleRow, 'angle' | 'captured_at'>;
      /** Written only by `verify_face` / the kiosk (0646). */
      face_verifications: TableDef<FaceVerificationRow, 'result' | 'captured_at' | 'surface'>;
      /** 0646. Written only through `set_face_staff_option`. */
      face_staff_options: TableDef<FaceStaffOptionRow, 'web_punch' | 'use_kiosk'>;
      staff_loans: TableDef<StaffLoanRow, 'kind' | 'status'>;
      /** Built by `grant_staff_loan`; no direct write policy. */
      staff_loan_instalments: TableDef<StaffLoanInstalmentRow, 'status'>;
      payroll_components: TableDef<
        PayrollComponentRow,
        | 'calc'
        | 'value'
        | 'prorate'
        | 'in_gross'
        | 'in_encashment_base'
        | 'taxable'
        | 'is_active'
        | 'sort_order'
      >;
      payroll_component_slabs: TableDef<PayrollComponentSlabRow, 'from_amount'>;
      payroll_settings: TableDef<
        PayrollSettingsRow,
        | 'lop_mode'
        | 'lop_percent'
        | 'period_basis'
        | 'rounding'
        | 'round_to'
        | 'pay_day'
        | 'encashment_days_basis'
        | 'gratuity_enabled'
        | 'gratuity_min_years'
        | 'gratuity_days_basis'
      >;
      /** Written only by `save_salary_structure` — no insert/update policy. */
      salary_structures: TableDef<SalaryStructureRow, 'effective_from' | 'basic'>;
      salary_structure_lines: TableDef<SalaryStructureLineRow>;
      payroll_cycles: TableDef<PayrollCycleRow, 'status'>;
      /** Every figure here is written by the run; no direct write policy. */
      payroll_items: TableDef<
        PayrollItemRow,
        'working_days' | 'payable_days' | 'lop_days' | 'lop_waived' | 'gross' | 'deductions' | 'net'
      >;
      /** Only `is_manual` rows may be written directly. */
      payroll_item_lines: TableDef<PayrollItemLineRow, 'amount' | 'in_gross' | 'is_manual' | 'sort_order'>;
      leave_types: TableDef<
        LeaveTypeRow,
        | 'color' | 'is_paid' | 'counts_toward_balance' | 'is_active' | 'sort_order'
        | 'assign_cycle' | 'lapse_on_cycle_end' | 'lapse_on_year_end' | 'pro_rata'
        | 'restrict_day_after_holiday' | 'restrict_day_before_holiday'
        | 'allow_encashment' | 'allow_accumulation' | 'requires_document' | 'exclusive_with'
        // 0514: moved up from the entitlement, and DB-defaulted.
        | 'min_days_per_request' | 'carry_forward_max'
      >;
      leave_policies: TableDef<
        LeavePolicyRow,
        | 'is_default'
        | 'is_active'
        | 'requires_reporting_head_approval'
        | 'requires_department_head_approval'
        | 'requires_hr_approval'
        | 'min_notice_days'
        | 'allow_half_day'
        | 'allow_negative_balance'
      >;
      leave_policy_approvers: TableDef<
        LeavePolicyApproverRow,
        'level' | 'on_unresolved' | 'is_active'
      >;
      leave_policy_entitlements: TableDef<
        LeavePolicyEntitlementRow,
        | 'annual_days' | 'accrual' | 'carry_forward_max' | 'min_days_per_request' | 'is_active'
        | 'calendar_id'
      >;
      leave_calendars: TableDef<LeaveCalendarRow, 'is_closed' | 'is_current'>;
      comp_off_department_settings: TableDef<CompOffDepartmentSettingRow, 'is_enabled'>;
      /** Written only by `grant_comp_off`, which also credits the ledger. */
      comp_off_credits: TableDef<CompOffCreditRow, 'days'>;
      leave_grants: TableDef<LeaveGrantRow, 'annual_days' | 'is_active' | 'scope'>;
      leave_approval_levels: TableDef<
        LeaveApprovalLevelRow,
        'scope' | 'on_unresolved' | 'is_active'
      >;

      leave_settings: TableDef<
        LeaveSettingsRow,
        | 'leave_year_start_month' | 'leave_year_start_day'
        | 'sandwich_rule' | 'notify_head_on_apply' | 'notify_hr_on_apply'
        // 0514: moved off leave_policies, and DB-defaulted.
        | 'allow_half_day' | 'allow_negative_balance' | 'min_notice_days'
        | 'holiday_preceding_leave' | 'holiday_succeeding_leave' | 'holiday_between_leave'
        | 'allow_without_balance' | 'between_holidays_as_lwp'
      >;
      leave_policy_assignments: TableDef<LeavePolicyAssignmentRow, 'effective_from'>;
      /**
       * Insert/Update are typed, but no RLS policy permits either: 0161 routes
       * every write through `generate_leave_balances`, `adjust_leave_balance`
       * and the approval landing, so each column keeps exactly one writer.
       */
      staff_leave_balances: TableDef<
        StaffLeaveBalanceRow,
        'entitled' | 'carried_forward' | 'adjusted' | 'availed' | 'encashed' | 'opening_availed'
      >;
      leave_request_approvals: TableDef<LeaveRequestApprovalRow, 'status'>;
      /**
       * Read-only from the app's side. 0162 dropped the insert and update
       * policies: `submit_leave_request`, `decide_leave_approval` and
       * `cancel_leave_request` are the only ways in, because an insert policy
       * that permits `staff_id = me` also permits `status = 'approved'`.
       */
      leave_requests: TableDef<LeaveRequestRow, 'status'>;
      student_leave_requests: TableDef<StudentLeaveRequestRow, 'status'>;
      admission_settings: TableDef<
        AdmissionSettingsRow,
        | 'portal_enabled'
        | 'portal_requires_approval'
        | 'portal_login_days'
        | 'enquiry_prefix' | 'enquiry_next' | 'application_prefix' | 'application_next'
        | 'admission_prefix' | 'admission_next' | 'receipt_prefix' | 'receipt_next'
        | 'number_padding'
        | 'skipped_stages' | 'entry_stages' | 'validations' | 'options' | 'quick_add_fields' | 'portal_opens_on'
        | 'direct_entry_enabled'
      >;
      admission_enquiries: TableDef<
        AdmissionEnquiryRow,
        | 'status' | 'source' | 'details' | 'custom_fields' | 'enquiry_no' | 'application_no'
        // Defaults to '{}' in the database (0499). Declared here so an insert
        // that has no opinion about optional fees is not forced to state one.
        | 'submitted_online' | 'optional_fee_type_ids'
      >;
      admission_documents: TableDef<
        AdmissionDocumentRow,
        'is_required' | 'class_names' | 'sort_order'
      >;
      admission_form_answers: TableDef<
        AdmissionFormAnswerRow,
        'fields' | 'updated_by' | 'updated_at'
      >;
      biometric_devices: TableDef<
        BiometricDeviceRow,
        | 'label'
        | 'secret'
        | 'is_active'
        | 'last_seen_at'
        | 'last_punch_at'
        | 'punch_count'
        | 'poll_seconds'
        | 'error_delay_seconds'
        | 'realtime'
        | 'accept_user_sync'
        | 'transaction_interval'
      >;
      biometric_enrolments: TableDef<BiometricEnrolmentRow, 'device_pin'>;
      biometric_device_connections: TableDef<
        BiometricDeviceConnectionRow,
        'offline_at' | 'ended_by' | 'polls'
      >;
      biometric_sync_settings: TableDef<
        BiometricSyncSettingsRow,
        | 'auto_enrol' | 'revoke_on_exit' | 'pin_start'
        | 'fingerprint_limit' | 'enforce_fingerprint_limit'
      >;
      biometric_commands: TableDef<BiometricCommandRow, 'cmd_no' | 'status' | 'attempts'>;
      biometric_device_users: TableDef<
        BiometricDeviceUserRow,
        'has_password' | 'fingerprints' | 'faces' | 'palms' | 'photos'
      >;
      biometric_credentials: TableDef<
        BiometricCredentialRow,
        'finger_index' | 'valid' | 'captured_at'
      >;
      student_attendance_punches: TableDef<
        StudentAttendancePunchRow,
        'note' | 'received_at' | 'punch_type' | 'source' | 'attendance_id' | 'attendance_date'
      >;
      staff_attendance_days: TableDef<
        StaffAttendanceDayRow,
        'status' | 'remark' | 'first_in' | 'last_out' | 'punches' | 'is_weekly_off'
      >;
      staff_shifts: TableDef<
        StaffShiftRow,
        | 'grace_in_minutes'
        | 'grace_out_minutes'
        | 'break_minutes'
        | 'weekly_offs'
        | 'is_active'
        | 'is_default'
      >;
      staff_shift_assignments: TableDef<StaffShiftAssignmentRow, never>;
      staff_attendance_punches: TableDef<
        StaffAttendancePunchRow,
        'note' | 'received_at' | 'punch_type' | 'source' | 'day_id' | 'day_date'
      >;
      admission_age_criteria: TableDef<
        AdmissionAgeCriteriaRow,
        'dob_from' | 'dob_to' | 'min_age' | 'max_age'
      >;
      admission_enquiry_documents: TableDef<AdmissionEnquiryDocumentRow, 'status'>;
      admission_enquiry_followups: TableDef<AdmissionFollowupRow, 'followed_on'>;
      admission_exam_subjects: TableDef<
        AdmissionExamSubjectRow,
        'max_marks' | 'pass_marks' | 'sort_order'
      >;
      admission_exam_marks: TableDef<
        AdmissionExamMarkRow,
        'is_absent' | 'entered_at' | 'updated_at'
      >;
      admission_enquiry_history: TableDef<AdmissionHistoryRow>;
      admission_portal_credentials: TableDef<
        AdmissionPortalCredentialRow,
        'issued_at' | 'failed_attempts'
      >;
      admission_portal_sessions: TableDef<AdmissionPortalSessionRow, 'created_at'>;
      application_fees: TableDef<ApplicationFeeRow, 'amount' | 'bank_account_id'>;
      fee_receipts: TableDef<
        FeeReceiptRow,
        | 'receipt_no'
        | 'fee_for'
        | 'payment_mode'
        | 'deleted_at'
        | 'deleted_by'
        | 'fine_amount'
        // Zero and empty on every receipt a school with no concessions takes,
        // and on every receipt written before 0542.
        | 'concession_amount'
        | 'concession_names'
        // Written by trg_cancellation_no, never by the application (0276).
        | 'cancellation_no'
        // Defaults to `current_date`, so an insert that does not name it is a
        // payment taken today — which is nearly all of them (0277).
        | 'paid_on'
        // Null on cash, and on every receipt written before 0278.
        | 'instrument_date'
        | 'instrument_bank'
        // Null unless the payment was drawn on a pooled cheque (0279).
        | 'instrument_id'
        // Zero unless the clerk is parking money on account (0281), which is
        // every receipt written before it and nearly all of them since.
        | 'wallet_credit'
        // Stamped by trg_wallet_no on a pure deposit, never by the application.
        | 'wallet_no'
        // Set by an UPDATE after the upload's history row exists, never by the
        // insert that writes the receipt — the run has no id yet (0381).
        | 'bulk_run_id'
      >;
      fee_instruments: TableDef<
        FeeInstrumentRow,
        // Stamped by trg_fee_instruments_reco_no, never by the application.
        | 'reco_no'
        // Recomputed from the receipts; `balance_amount` is generated from it.
        | 'utilised_amount'
        | 'balance_amount'
      >;
      fee_types: TableDef<
        FeeTypeRow,
        | 'is_recurring'
        | 'is_active'
        | 'sort_order'
        | 'colour'
        | 'nature'
        | 'show_in_parent_portal'
        | 'payable_online'
        | 'is_refundable_deposit'
        | 'tax_mode'
      >;
      fee_ledgers: TableDef<FeeLedgerRow, 'ledger_group' | 'is_active' | 'sort_order'>;
      fee_type_classes: TableDef<FeeTypeClassRow>;
      fee_type_categories: TableDef<FeeTypeCategoryRow>;
      student_fee_categories: TableDef<StudentFeeCategoryRow, 'colour' | 'is_rte'>;
      fee_category_classes: TableDef<FeeCategoryClassRow>;
      student_optional_fees: TableDef<StudentOptionalFeeRow, 'starts_on' | 'class_id'>;
      fee_structures: TableDef<FeeStructureRow, 'is_active'>;
      fee_structure_items: TableDef<
        FeeStructureItemRow,
        'amount' | 'sort_order' | 'is_active'
      >;
      fee_schedules: TableDef<FeeScheduleRow, 'is_active'>;
      fee_schedule_classes: TableDef<FeeScheduleClassRow>;
      fee_schedule_installments: TableDef<FeeScheduleInstallmentRow>;
      fee_structure_item_installments: TableDef<FeeStructureItemInstallmentRow, 'amount'>;
      fee_due_date_changes: TableDef<FeeDueDateChangeRow>;
      student_fee_category_changes: TableDef<StudentFeeCategoryChangeRow>;
      student_fee_category_change_lines: TableDef<StudentFeeCategoryChangeLineRow>;
      student_fee_category_change_refunds: TableDef<StudentFeeCategoryChangeRefundRow>;
      student_fee_category_change_moves: TableDef<StudentFeeCategoryChangeMoveRow>;
      fee_concessions: TableDef<
        FeeConcessionRow,
        | 'concession_type'
        | 'value'
        | 'is_active'
        | 'kind'
        | 'applies_to'
        // Both default to "a catalogue scheme", which is what every row written
        // before 0334 is.
        | 'is_adhoc'
        | 'adhoc_student_id'
        | 'adhoc_original_value'
      >;
      fee_concession_targets: TableDef<FeeConcessionTargetRow>;
      fee_discount_limits: TableDef<FeeDiscountLimitRow, 'is_active'>;
      fee_discount_limit_members: TableDef<FeeDiscountLimitMemberRow>;
      student_fee_concessions: TableDef<StudentFeeConcessionRow, 'status'>;
      fee_waivers: TableDef<FeeWaiverRow, 'status' | 'requested_at' | 'kind'>;
      fee_approval_bands: TableDef<FeeApprovalBandRow, 'approver_ids' | 'updated_at'>;
      fee_approval_steps: TableDef<
        FeeApprovalStepRow,
        'status' | 'decided_by' | 'decided_at' | 'remark'
      >;
      payment_gateways: TableDef<
        PaymentGatewayRow,
        'mode' | 'config' | 'secrets' | 'is_active' | 'sort_order'
      >;
      payment_linked_accounts: TableDef<
        PaymentLinkedAccountRow,
        'status' | 'is_active' | 'note'
      >;
      gateway_settlements: TableDef<
        GatewaySettlementRow,
        | 'gross_amount'
        | 'fee_amount'
        | 'tax_amount'
        | 'adjustment_amount'
        | 'net_amount'
        | 'status'
        | 'source'
      >;
      gateway_adjustments: TableDef<GatewayAdjustmentRow, 'source'>;
      fee_payment_routes: TableDef<FeePaymentRouteRow, 'sort_order'>;
      fee_receipt_allocations: TableDef<
        FeeReceiptAllocationRow,
        | 'fine_amount'
        | 'concession_amount'
        | 'adhoc_charge_id'
        | 'academic_session_id'
        | 'remark'
      >;
      fee_receipt_tenders: TableDef<
        FeeReceiptTenderRow,
        'reference_no' | 'instrument_date' | 'instrument_bank' | 'bank_account_id'
      >;
      fee_adhoc_charges: TableDef<FeeAdhocChargeRow, 'charged_on'>;
      fee_payment_orders: TableDef<FeePaymentOrderRow, 'status' | 'intent' | 'convenience_fee'>;
      fee_fines: TableDef<
        FeeFineRow,
        | 'fine_type'
        | 'value'
        | 'grace_days'
        | 'is_active'
        | 'mapping_mode'
        | 'fine_kind'
        | 'slab_mode'
      >;
      fee_bounce_charges: TableDef<FeeBounceChargeRow>;
      fee_fine_targets: TableDef<FeeFineTargetRow>;
      fee_fine_class_rates: TableDef<FeeFineClassRateRow, 'is_exempt'>;
      fee_fine_heads: TableDef<FeeFineHeadRow>;
      fee_fine_due_dates: TableDef<FeeFineDueDateRow>;
      fee_fine_slabs: TableDef<FeeFineSlabRow, 'slab_type' | 'value'>;
      bank_accounts: TableDef<BankAccountRow, 'is_default' | 'is_active'>;
      fee_settings: TableDef<FeeSettingsRow, 'tax' | 'numbering' | 'options'>;
      document_templates: TableDef<
        DocumentTemplateRow,
        'kind' | 'page_size' | 'stage' | 'html' | 'is_active' | 'sequence_id'
        | 'term_id' | 'exam_id'
        | 'show_marks' | 'show_grade' | 'show_rank' | 'show_result'
        // Null on every template that is not block-built (0324, 0326).
        | 'design_blocks'
        | 'design_theme'
        // Defaults to `{}` — a design that has never been asked which of its
        // lines may be typed on behaves exactly as it did before 0503.
        | 'fill_rules'
      >;
      fee_challans: TableDef<
        FeeChallanRow,
        | 'challan_no'
        | 'valid_till'
        | 'bank_account_id'
        | 'lines'
        | 'status'
        | 'settled_receipt_id'
        | 'settled_at'
        | 'settled_by'
        | 'closed_at'
        | 'closed_by'
        | 'close_reason'
      >;
      fee_refunds: TableDef<
        FeeRefundRow,
        | 'refund_no'
        | 'mode'
        | 'status'
        | 'reference_no'
        | 'bank_account_id'
        | 'requested_at'
        // One or the other, never both — see the row type (0281).
        | 'receipt_id'
        | 'wallet_id'
      >;
      student_fee_wallets: TableDef<
        StudentFeeWalletRow,
        // Recomputed from the passbook; `balance_amount` is generated from them.
        | 'credited_amount'
        | 'debited_amount'
        | 'balance_amount'
        | 'closed_at'
        | 'closed_by'
        | 'close_reason'
      >;
      student_wallet_entries: TableDef<
        StudentWalletEntryRow,
        | 'academic_session_id'
        | 'receipt_id'
        | 'refund_id'
        | 'reverses_id'
        | 'transfer_id'
        | 'note'
      >;
      fee_refund_allocations: TableDef<
        FeeRefundAllocationRow,
        'fine_amount' | 'adhoc_charge_id' | 'academic_session_id'
      >;
      fee_cancellation_requests: TableDef<
        FeeCancellationRequestRow,
        | 'student_id'
        | 'status'
        | 'requested_by'
        | 'requested_at'
        | 'decided_by'
        | 'decided_at'
        | 'decision_note'
      >;
      number_series: TableDef<
        NumberSeriesRow,
        | 'id'
        | 'name'
        // Generated in the database from `name`. Listed as optional so a row
        // can be inserted without it; writing it is refused by Postgres.
        | 'name_key'
        | 'prefix'
        | 'suffix'
        | 'padding'
        | 'start_number'
        | 'by_template'
        | 'by_class'
        | 'by_fee_type'
        | 'by_fee_category'
        | 'reset_period'
        | 'sort_order'
        | 'updated_at'
      >;
      number_series_targets: TableDef<NumberSeriesTargetRow>;
      document_counters: TableDef<DocumentCounterRow, 'next'>;
      fee_number_sequences: TableDef<
        FeeNumberSequenceRow,
        'prefix' | 'next_number' | 'padding' | 'is_default'
      >;
      document_template_classes: TableDef<DocumentTemplateClassRow>;
      document_template_terms: TableDef<DocumentTemplateTermRow>;
      document_template_exams: TableDef<DocumentTemplateExamRow>;
      document_template_departments: TableDef<DocumentTemplateDepartmentRow>;
      document_template_heads: TableDef<DocumentTemplateHeadRow>;
      document_template_versions: TableDef<DocumentTemplateVersionRow, 'page_size' | 'html'>;
      template_merge_fields: TableDef<TemplateMergeFieldRow, 'category' | 'sort_order'>;
      report_card_comment_fields: TableDef<
        ReportCardCommentFieldRow,
        'field_type' | 'sort_order' | 'is_active'
      >;
      exam_remark_phrases: TableDef<
        ExamRemarkPhraseRow,
        'sort_order' | 'is_active' | 'created_at' | 'updated_at'
      >;
      exam_timetable_slots: TableDef<
        ExamTimetableSlotRow,
        'starts_at' | 'ends_at' | 'created_by' | 'created_at' | 'updated_at'
      >;
      exam_timetable_releases: TableDef<ExamTimetableReleaseRow, 'released_at'>;
      student_letters: TableDef<StudentLetterRow, 'section'>;
      student_documents: TableDef<StudentDocumentRow, 'status' | 'created_at' | 'updated_at'>;
      student_document_types: TableDef<
        StudentDocumentTypeRow,
        'is_required' | 'class_names' | 'sort_order'
      >;
      // `Optional` names only the NOT NULL columns carrying a database
      // default. `id`, `created_at` and the nullable ones are already optional
      // through `Generated` and `NullableKeys`, and naming them again is not
      // free: every entry widens a union the select-string parser walks, and
      // this table was enough to push a long `select()` elsewhere in the
      // product past the compiler's instantiation depth.
      bulk_upload_runs: TableDef<
        BulkUploadRunRow,
        | 'total_rows'
        | 'created_count'
        | 'updated_count'
        | 'failed_count'
        | 'skipped_count'
        | 'flagged_count'
        | 'details'
      >;
      student_health_checkups: TableDef<
        StudentHealthCheckupRow,
        'checked_on' | 'uses_glasses' | 'uses_hearing_aid' | 'created_at' | 'updated_at'
      >;
      student_incidents: TableDef<
        StudentIncidentRow,
        | 'occurred_on'
        | 'category'
        | 'severity'
        | 'parents_informed'
        | 'status'
        | 'created_at'
        | 'updated_at'
      >;
      student_notes: TableDef<StudentNoteRow, 'noted_on' | 'category' | 'created_at' | 'updated_at'>;
      incident_follow_ups: TableDef<IncidentFollowUpRow, 'noted_on'>;
      nurse_visits: TableDef<
        NurseVisitRow,
        'visited_at' | 'rest_given' | 'sent_back_to_class' | 'severity'
      >;
      nurse_visit_medicines: TableDef<NurseVisitMedicineRow>;
      health_medicines: TableDef<HealthMedicineRow, 'stock_qty' | 'reorder_level' | 'is_active'>;
      immunization_schedule: TableDef<ImmunizationScheduleRow, 'sort_order' | 'is_active'>;
      student_immunizations: TableDef<StudentImmunizationRow, 'date_given'>;
      student_settings: TableDef<StudentSettingsRow, 'exit_approval_required' | 'options'>;
      approval_routes: TableDef<ApprovalRouteRow, 'approver_ids' | 'updated_at'>;
      staff_exits: TableDef<
        StaffExitRow,
        'status' | 'certificate_fields' | 'requested_at' | 'created_at'
      >;
      document_batches: TableDef<DocumentBatchRow, 'scope_label' | 'count'>;
      issued_documents: TableDef<IssuedDocumentRow, 'fields' | 'issued_at'>;
      student_siblings: TableDef<StudentSiblingRow>;
      exams: TableDef<
        ExamRow,
        | 'code'
        | 'starts_on'
        | 'ends_on'
        | 'weightage'
        | 'status'
        | 'published_on'
        | 'created_by'
        // Filled by a trigger from the session's default term when omitted.
        | 'term_id'
        | 'assessment_type'
        | 'sort_order'
        // Defaults to all three, which is what every exam accepted before 0323.
        | 'remark_types'
        // 0341 — what a new subject starts as. Null means "ask the school".
        | 'default_entry_mode'
        | 'default_grade_scale_id'
        // 0372 — every one of these has a default; an insert need not say them.
        | 'scholastic_type'
        | 'is_mandatory'
        | 'max_marks'
        | 'cut_off_percent'
        | 'hyphen_for_absentees'
      >;
      exam_publications: TableDef<
        ExamPublicationRow,
        | 'section_id'
        | 'template_id'
        | 'status'
        | 'published_by'
        | 'published_at'
        | 'unpublished_by'
        | 'unpublished_at'
        | 'reason'
        | 'notified_at'
        | 'release_at'
        | 'release_until'
      >;
      exam_result_runs: TableDef<
        ExamResultRunRow,
        | 'academic_session_id'
        | 'section_id'
        | 'release_from'
        | 'release_until'
        | 'status'
        | 'template_id'
        | 'publication_id'
        | 'file_path'
        | 'file_name'
        | 'file_size'
        | 'card_count'
        | 'roll_count'
        | 'generated_at'
        | 'generated_by'
        | 'error'
        | 'published_at'
        | 'published_by'
        | 'created_by'
        | 'created_by_name'
      >;
      exam_notifications: TableDef<
        ExamNotificationRow,
        | 'channels'
        | 'include_marks'
        | 'attach_card'
        | 'status'
        | 'scheduled_for'
        | 'families'
        | 'sent_count'
        | 'failed_count'
        | 'skipped_count'
        | 'error'
        | 'requested_by'
        | 'completed_at'
      >;
      exam_remarks: TableDef<
        ExamRemarkRow,
        'class_id' | 'section_id' | 'subject_map_id' | 'version' | 'entered_by'
      >;
      exam_rank_configs: TableDef<
        ExamRankConfigRow,
        | 'exam_id'
        | 'class_id'
        | 'enabled'
        | 'scope'
        | 'exclude_co_scholastic'
        | 'tie_break_subject_id'
        | 'subject_rank'
        | 'marks_source'
        | 'measure'
        | 'include_failed'
        | 'passed_first'
        | 'skip_ranks'
      >;
      exam_graph_configs: TableDef<
        ExamGraphConfigRow,
        | 'academic_session_id'
        | 'class_id'
        | 'chart_type'
        | 'level'
        | 'term_ids'
        | 'exam_ids'
        | 'include_total'
        | 'x_label'
        | 'x_basis'
        | 'subject_types'
        | 'y_label'
        | 'y_measure'
        | 'series'
        | 'is_active'
        | 'sort_order'
        | 'created_by'
      >;
      exam_grade_scale_rules: TableDef<
        ExamGradeScaleRuleRow,
        'term_id' | 'class_id' | 'exam_id'
      >;
      exam_passfail_configs: TableDef<
        ExamPassFailConfigRow,
        | 'exam_id'
        | 'class_id'
        | 'mode'
        | 'min_subject_percent'
        | 'min_aggregate_percent'
        | 'grace_max_marks'
        | 'grace_max_subjects'
        | 'compartment_max_subjects'
        | 'label_pass'
        | 'label_fail'
        | 'label_compartment'
        | 'round_mode'
        | 'round_decimals'
      >;
      exam_subject_maps: TableDef<
        ExamSubjectMapRow,
        // Filled by trigger from the class-subject allocation (0126).
        | 'class_id'
        | 'calc_method'
        | 'best_of_n'
        | 'custom_formula'
        | 'custom_out_of'
        | 'grade_scale_id'
        | 'pass_marks'
        | 'counts_to_total'
        | 'entry_mode'
        | 'sort_order'
        // 0372
        | 'max_marks'
        | 'cut_off_percent'
        | 'is_mandatory'
        | 'add_distinction'
        | 'hyphen_for_absentees'
      >;
      exam_rubrics: TableDef<ExamRubricRow, 'serial_no'>;
      exam_rubric_grades: TableDef<
        ExamRubricGradeRow,
        // Filled by trigger from the rubric and the child's record.
        | 'activity_id'
        | 'subject_map_id'
        | 'exam_id'
        | 'class_id'
        | 'section_id'
        | 'grade'
        | 'remark'
        | 'entered_by'
      >;
      exam_activities: TableDef<
        ExamActivityRow,
        | 'min_pass_marks'
        | 'converts_to'
        | 'grade_scale_id'
        | 'entry_mode'
        | 'parent_id'
        | 'calc_included'
        // 0372
        | 'is_mandatory'
        | 'cut_off_percent'
      >;
      grade_scales: TableDef<
        GradeScaleRow,
        | 'description'
        | 'scale_kind'
        | 'round_mode'
        | 'round_decimals'
        | 'is_default'
        | 'is_active'
        | 'sort_order'
      >;
      exam_marks: TableDef<
        ExamMarkRow,
        | 'class_id'
        | 'section_id'
        | 'pass_marks'
        | 'marks_obtained'
        | 'is_absent'
        | 'remark'
        | 'entered_by'
        | 'class_subject_id'
        | 'subject_map_id'
        | 'source'
        | 'grade'
        | 'grade_source'
      >;
      exam_activity_marks: TableDef<
        ExamActivityMarkRow,
        // Filled by trigger from the activity and the child's record.
        | 'subject_map_id'
        | 'exam_id'
        | 'class_id'
        | 'section_id'
        | 'marks_obtained'
        | 'grade'
        | 'grade_source'
        | 'presence'
        | 'remark'
        | 'entered_by'
      >;
      exam_mark_batches: TableDef<
        ExamMarkBatchRow,
        | 'class_id'
        | 'section_id'
        | 'status'
        | 'submitted_by'
        | 'submitted_at'
        | 'reviewed_by'
        | 'reviewed_at'
        | 'review_note'
        | 'unlocked_by'
        | 'unlocked_at'
        | 'unlock_reason'
      >;
      exam_approval_settings: TableDef<
        ExamApprovalSettingsRow,
        | 'mode'
        | 'approver_ids'
        | 'allow_self_approval'
        | 'lock_on_approval'
        | 'rc_publish_mode'
        | 'updated_at'
        | 'updated_by'
      >;
      grade_bands: TableDef<
        GradeBandRow,
        // An ordinal band supplies no range at all, so both are optional on
        // insert and 0192's trigger decides which shape the scale requires.
        | 'min_percent'
        | 'max_percent'
        | 'grade_point'
        | 'remark'
        | 'is_pass'
        | 'description'
        | 'color'
        | 'sort_order'
      >;
      student_exits: TableDef<
        StudentExitRow,
        | 'status'
        | 'certificate_fields'
        | 'destination'
        | 'tc_no'
        | 'issued_on'
        | 'dues_at_issue'
        | 'dues_waived_reason'
        | 'requested_at'
        | 'decided_by'
        | 'decided_at'
        | 'decision_note'
        | 'issued_by'
      >;
      student_external_siblings: TableDef<
        StudentExternalSiblingRow,
        'gender' | 'dob' | 'institution' | 'course'
      >;
      attendance: TableDef<AttendanceRow, 'status' | 'punches' | 'source'>;
      student_attendance_status_types: TableDef<
        StudentAttendanceStatusTypeRow,
        'is_active' | 'sort_order' | 'attendance_value'
      >;
      staff_attendance_status_types: TableDef<
        StaffAttendanceStatusTypeRow,
        'is_active' | 'sort_order' | 'attendance_value'
      >;
      attendance_report_schedules: TableDef<
        AttendanceReportScheduleRow,
        'recipients' | 'day_of_month' | 'is_enabled'
      >;
      promotion_runs: TableDef<PromotionRunRow, 'student_count' | 'action' | 'kind'>;
      communications: TableDef<
        CommunicationRow,
        | 'channel' | 'audience' | 'status' | 'delivered_count' | 'failed_count'
        // 0481 — defaults to 0, and is only written when a campaign is queued.
        | 'unreachable_count'
        | 'class_id' | 'section_id' | 'scheduled_for' | 'template_id'
        // 0143 — not null, but every one carries a default, so a campaign
        // composed under the old model may still be inserted without them.
        | 'mode' | 'channels' | 'segments' | 'priority' | 'attachments'
        // 0303 — a campaign is composed with no approval yet decided, and the
        // column defaults to 'not_required' for exactly that reason.
        | 'approval_status' | 'approval_note' | 'approval_by' | 'approval_at'
        | 'submitted_at' | 'submitted_by'
      >;
      communication_approval_settings: TableDef<
        CommunicationApprovalSettingsRow,
        | 'is_enabled' | 'channels' | 'exempt_admins' | 'allow_self_approval'
        | 'allow_approver_edit' | 'require_reject_remark' | 'updated_at' | 'updated_by'
      >;
      communication_approval_events: TableDef<
        CommunicationApprovalEventRow,
        'remark' | 'title' | 'body' | 'actor_id' | 'created_at'
      >;
      communication_reads: TableDef<CommunicationReadRow, 'read_at'>;
      communication_likes: TableDef<CommunicationLikeRow, 'liked_at'>;

      /* 0308 — the forms a school issues to families through the parent portal. */
      parent_forms: TableDef<
        ParentFormRow,
        | 'description' | 'status' | 'opens_on' | 'closes_on' | 'audience'
        | 'allow_edit' | 'published_at' | 'closed_at' | 'created_by'
      >;
      parent_form_questions: TableDef<
        ParentFormQuestionRow,
        | 'help_text' | 'is_required' | 'options' | 'settings'
        | 'show_when_question_id' | 'show_when_values'
      >;
      parent_form_recipients: TableDef<ParentFormRecipientRow, 'class_at_issue' | 'issued_at'>;
      parent_form_responses: TableDef<
        ParentFormResponseRow,
        'status' | 'submitted_by' | 'submitted_at'
      >;
      parent_form_answers: TableDef<
        ParentFormAnswerRow,
        | 'answer_text' | 'answer_number' | 'answer_date' | 'answer_options' | 'files'
      >;
      transport_vehicles: TableDef<
        TransportVehicleRow,
        | 'name' | 'make_model' | 'capacity' | 'fitness_expiry' | 'insurance_expiry'
        | 'permit_expiry' | 'pollution_expiry' | 'is_active' | 'notes'
      >;
      transport_drivers: TableDef<
        TransportDriverRow,
        'licence_expiry' | 'is_attendant' | 'is_active'
      >;
      transport_routes: TableDef<
        TransportRouteRow,
        | 'code' | 'vehicle_id' | 'driver_id' | 'attendant_id' | 'direction'
        | 'is_active' | 'notes' | 'academic_session_id'
      >;
      transport_stops: TableDef<
        TransportStopRow,
        'landmark' | 'pickup_time' | 'drop_time' | 'fee_type_id' | 'is_active'
      >;
      transport_assignments: TableDef<
        TransportAssignmentRow,
        | 'class_id' | 'section_id' | 'direction' | 'starts_on' | 'ends_on'
        | 'notes' | 'created_by'
        | 'fee_schedule_id' | 'fee_effective_installment_id' | 'change_reason'
      >;
      transport_staff_assignments: TableDef<
        TransportStaffAssignmentRow,
        | 'direction' | 'starts_on' | 'ends_on'
        | 'change_reason' | 'notes' | 'created_by'
      >;
      transport_services: TableDef<
        TransportServiceRow,
        'applicable_days' | 'is_active' | 'academic_session_id'
      >;
      transport_service_stops: TableDef<TransportServiceStopRow>;
      transport_service_assignments: TableDef<
        TransportServiceAssignmentRow,
        'effective_from' | 'is_substitution'
      >;
      transport_compliance_documents: TableDef<
        TransportComplianceDocumentRow,
        'status' | 'reminder_days' | 'remind_from'
      >;
      transport_compliance_document_versions: TableDef<TransportComplianceDocumentVersionRow>;
      transport_fee_slabs: TableDef<TransportFeeSlabRow, 'effective_from' | 'registration_fee'>;
      transport_fuel_logs: TableDef<
        TransportFuelLogRow,
        'fueling_date' | 'not_documented'
      >;
      transport_service_logs: TableDef<
        TransportServiceLogRow,
        | 'log_no' | 'service_date' | 'odometer_reading'
        | 'description' | 'document_url'
      >;
      transport_trips: TableDef<TransportTripRow, 'trip_date' | 'status'>;
      transport_attendance: TableDef<TransportAttendanceRow, 'scanned_at'>;
      transport_settings: TableDef<TransportSettingsRow>;
      transport_run_overrides: TableDef<TransportRunOverrideRow>;
      transport_missed_pickup_alerts: TableDef<
        TransportMissedPickupAlertRow,
        'alert_sent_at' | 'status'
      >;
      front_office_visitors: TableDef<
        FrontOfficeVisitorRow,
        'id_proof_type' | 'id_proof_no' | 'photo_url' | 'vehicle_number' | 'is_blacklisted'
      >;
      front_office_visitor_logs: TableDef<
        FrontOfficeVisitorLogRow,
        | 'host_id' | 'department_id' | 'expected_duration_minutes' | 'badge_no'
        | 'check_in_at' | 'check_out_at' | 'status' | 'created_by'
      >;
      front_office_gate_passes: TableDef<
        FrontOfficeGatePassRow,
        | 'status' | 'is_emergency' | 'emergency_reason' | 'requested_by'
        | 'exit_verified_by' | 'exit_at' | 'qr_token'
      >;
      front_office_gate_pass_approvals: TableDef<
        FrontOfficeGatePassApprovalRow,
        'approver_id' | 'decision' | 'decided_at' | 'reason'
      >;
      front_office_blacklist: TableDef<
        FrontOfficeBlacklistRow,
        'id_proof_no' | 'visitor_id' | 'added_by' | 'added_at' | 'removed_by' | 'removed_at'
      >;
      front_office_enquiries: TableDef<
        FrontOfficeEnquiryRow,
        | 'type' | 'contact' | 'details' | 'assigned_to' | 'status' | 'sla_due_at'
        | 'courier_item' | 'courier_received_from' | 'courier_addressed_to'
        | 'courier_collected_by' | 'courier_collected_at' | 'created_by'
      >;
      front_office_settings: TableDef<
        FrontOfficeSettingsRow,
        | 'gate_pass_types' | 'gate_pass_workflow' | 'emergency_override_roles' | 'require_qr'
        | 'visitor_required_fields' | 'visitor_badge_fields' | 'expected_visit_duration_minutes'
        | 'overdue_threshold_minutes' | 'blacklist_match_fields' | 'block_on_blacklist_match'
        | 'blacklist_alert_admin' | 'blacklist_alert_security' | 'enquiry_types'
        | 'default_sla_hours' | 'sla_reminder_enabled' | 'sla_escalation_enabled'
        | 'notify_host_on_registration'
      >;
      discipline_incident_types: TableDef<
        DisciplineIncidentTypeRow,
        'description' | 'is_active' | 'sort_order'
      >;
      discipline_incidents: TableDef<
        DisciplineIncidentRow,
        | 'status' | 'location' | 'reported_by' | 'witnesses' | 'attachments'
        | 'notify_parents' | 'visible_to_parents'
        | 'counseling_recommended' | 'counseling_recommended_by' | 'counseling_recommended_note'
        | 'counseling_referred' | 'counseling_case_id' | 'escalation_triggered'
        | 'escalation_rule_label' | 'reviewed_by' | 'reviewed_at' | 'closed_at'
      >;
      discipline_incident_students: TableDef<DisciplineIncidentStudentRow, 'severity_override'>;
      discipline_incident_actions: TableDef<
        DisciplineIncidentActionRow,
        | 'notes' | 'approval_status' | 'approved_by' | 'approved_at' | 'decision_reason'
        | 'recorded_by' | 'recorded_at'
      >;
      discipline_settings: TableDef<
        DisciplineSettingsRow,
        | 'escalation_rules' | 'principal_review_role_id' | 'parent_counseling_visibility'
        | 'notify_reporter_on_status_change' | 'notify_on_escalation'
      >;
      discipline_counseling_cases: TableDef<
        DisciplineCounselingCaseRow,
        | 'counselor_id' | 'incident_id' | 'status' | 'opened_at' | 'closed_at'
        | 'closure_summary' | 'created_by'
      >;
      discipline_counseling_sessions: TableDef<
        DisciplineCounselingSessionRow,
        | 'duration_minutes' | 'topics' | 'observations' | 'notes' | 'follow_up_plan'
        | 'next_session_date' | 'created_by'
      >;
      discipline_counseling_followups: TableDef<
        DisciplineCounselingFollowupRow,
        | 'session_id' | 'counselor_id' | 'status' | 'completed_at' | 'notes' | 'created_by'
      >;
      discipline_counseling_access_logs: TableDef<
        DisciplineCounselingAccessLogRow,
        'session_id'
      >;
      communication_templates: TableDef<
        CommunicationTemplateRow,
        | 'channel' | 'channels' | 'audience' | 'audiences' | 'dlt_template_id' | 'is_active' | 'sort_order' | 'created_by'
        // Every column 0298 added carries a database default or is nullable;
        // omitting them from this list would have the typed client reject an
        // insert that the database itself is perfectly happy with.
        | 'category' | 'event_key' | 'sender_id'
        | 'approval_status' | 'approval_date' | 'approval_note'
      >;
      communication_alert_rules: TableDef<
        CommunicationAlertRuleRow,
        | 'is_enabled' | 'channels' | 'audience' | 'lead_days' | 'send_hour'
        | 'note' | 'updated_by'
        | 'class_ids' | 'section_ids' | 'department_ids' | 'staff_ids'
      >;
      communication_alert_log: TableDef<
        CommunicationAlertLogRow,
        | 'fired_at' | 'channels' | 'recipients' | 'queued' | 'sent' | 'failed' | 'skipped'
      >;
      device_tokens: TableDef<DeviceTokenRow, 'platform' | 'audience' | 'last_seen'>;
      conversations: TableDef<ConversationRow, 'kind' | 'send_policy' | 'is_broadcast'>;
      conversation_participants: TableDef<ConversationParticipantRow, 'role' | 'is_synced' | 'joined_at'>;
      conversation_state: TableDef<
        ConversationStateRow,
        // `notification_preference` carries a database default too (0163) and
        // was never declared here, so every insert that let it fall to the
        // default was rejected by the typed client. `updated_at` (0397) is
        // trigger-maintained — app code must never be asked to supply it.
        'muted' | 'archived' | 'notification_preference' | 'updated_at'
      >;
      messages: TableDef<MessageRow, 'is_forwarded' | 'is_monitor_note'>;
      message_attachments: TableDef<MessageAttachmentRow>;
      message_stars: TableDef<MessageStarRow>;
      message_reactions: TableDef<MessageReactionRow, 'conversation_id'>;
      message_mentions: TableDef<MessageMentionRow>;
      link_previews: TableDef<LinkPreviewRow, 'fetched_at' | 'fetch_failed'>;
      chat_permission_matrix: TableDef<ChatPermissionMatrixRow>;
      // Append-only: writes go through log_chat_activity() (SECURITY
      // DEFINER) or the Smart Group sync functions — `Insert` is never used
      // by app code, same as audit_logs/activity_logs above.
      chat_activity_log: TableDef<ChatActivityLogRow, 'meta'>;
      chat_monitors: TableDef<ChatMonitorRow, 'is_active' | 'include_direct' | 'can_intervene'>;
      chat_scheduled_messages: TableDef<
        ChatScheduledMessageRow,
        'status' | 'client_token' | 'created_at' | 'updated_at'
      >;
      chat_templates: TableDef<ChatTemplateRow, 'usage_count' | 'created_at' | 'updated_at'>;
      chat_blocks: TableDef<ChatBlockRow>;
      chat_settings: TableDef<ChatSettingsRow, 'updated_at'>;
      chat_reports: TableDef<ChatReportRow, 'status'>;
      chat_keyword_filters: TableDef<ChatKeywordFilterRow, 'action' | 'whole_word'>;
      school_settings: TableDef<
        SchoolSettingsRow,
        | 'timezone' | 'locale' | 'date_format' | 'currency' | 'currency_symbol'
        | 'week_start' | 'session_start_month' | 'theme' | 'branding' | 'features'
        | 'licensed_modules' | 'storage_quota_mb' | 'storage_used_mb' | 'whatsapp_ticket_menu'
      >;
      school_integrations: TableDef<
        SchoolIntegrationRow,
        'is_enabled' | 'is_verified' | 'config' | 'secrets'
      >;
      platform_integrations: TableDef<
        PlatformIntegrationRow,
        'is_enabled' | 'is_verified' | 'config' | 'secrets'
      >;
      message_log: TableDef<MessageLogRow, 'status'>;
      /** 0660 — see `WhatsappInboundRow`. Written by the service role only. */
      whatsapp_inbound: TableDef<WhatsappInboundRow, 'media' | 'media_path' | 'media_error' | 'ticket_id' | 'ticket_attached_at'>;
      /** 0661 — see `WhatsappRoutingRow`. Service role only. */
      whatsapp_routing: TableDef<
        WhatsappRoutingRow,
        'candidate_school_ids' | 'attempts' | 'verified_number'
      >;
      /** 0665 — see `WhatsappDeskRow`. Service role only. */
      whatsapp_desk: TableDef<WhatsappDeskRow, 'draft' | 'options' | 'attempts' | 'created_at'>;
      /** 0430 — see `MessageOutboxRow`. Written by the service role only. */
      /** 0525 — per-person channel opt-outs. Absence means enabled. */
      notification_preferences: TableDef<
        NotificationPreferenceRow,
        'is_enabled' | 'created_at' | 'updated_at'
      >;
      /** 0529 — one intent, one claim. Service role only; no RLS policy. */
      notification_idempotency: TableDef<
        NotificationIdempotencyRow,
        'outbox_id' | 'created_at'
      >;
      message_outbox: TableDef<
        MessageOutboxRow,
        'priority' | 'status' | 'attempts'
      >;
      /** 0440 — per-school channel policy. No row = off = yesterday's behaviour. */
      message_routing_settings: TableDef<
        MessageRoutingSettingsRow,
        | 'is_enabled' | 'preferred_channel' | 'fallback_channel'
        | 'urgent_up_to' | 'urgent_channel' | 'updated_at'
      >;
      /** 0440 — numbers a channel cannot reach. Service role only. */
      channel_unreachable: TableDef<
        ChannelUnreachableRow,
        'occurrences' | 'first_seen_at' | 'last_seen_at'
      >;
      mail_identities: TableDef<MailIdentityRow, 'identity_type' | 'verified' | 'dkim_tokens'>;
      mail_suppressions: TableDef<MailSuppressionRow, 'occurrences'>;
      mail_events: TableDef<MailEventRow, 'occurred_at'>;
      subscription_plans: TableDef<
        SubscriptionPlanRow,
        | 'price_monthly' | 'price_half_yearly' | 'price_yearly' | 'storage_quota_mb' | 'sms_quota'
        | 'email_quota' | 'modules' | 'is_active' | 'sort_order'
      >;
      school_subscriptions: TableDef<
        SchoolSubscriptionRow,
        'status' | 'billing_cycle' | 'started_on' | 'amount'
      >;
      tenant_usage: TableDef<
        TenantUsageRow,
        'sms_count' | 'email_count' | 'push_count' | 'storage_mb' | 'active_users'
      >;
      /* --- 0582 platform billing --- */
      billing_settings: TableDef<
        BillingSettingsRow,
        | 'id' | 'seller_legal_name' | 'currency' | 'gst_enabled' | 'gst_rate'
        | 'hsn_sac' | 'payment_terms_days' | 'invoice_prefix' | 'auto_issue'
      >;
      billing_number_series: TableDef<BillingNumberSeriesRow, 'next_number' | 'padding'>;
      billing_tax_rules: TableDef<
        BillingTaxRuleRow,
        'country' | 'components' | 'effective_from'
      >;
      billing_accounts: TableDef<
        BillingAccountRow,
        | 'tax_country' | 'cc_emails' | 'currency' | 'payment_terms_days'
        | 'credit_balance' | 'is_tax_exempt'
      >;
      billing_invoices: TableDef<
        BillingInvoiceRow,
        | 'kind' | 'status' | 'currency' | 'subtotal' | 'discount_total'
        | 'tax_total' | 'total' | 'amount_paid' | 'balance'
      >;
      billing_invoice_lines: TableDef<
        BillingInvoiceLineRow,
        'quantity' | 'discount' | 'tax_components' | 'tax_amount'
      >;
      billing_payments: TableDef<
        BillingPaymentRow,
        'currency' | 'status' | 'received_at' | 'meta'
      >;
      billing_credit_notes: TableDef<
        BillingCreditNoteRow,
        'kind' | 'currency' | 'subtotal' | 'tax_total' | 'total' | 'status'
      >;
      billing_dunning_attempts: TableDef<BillingDunningAttemptRow>;
      /* --- 0588 onboarding and purchase orders --- */
      school_applications: TableDef<
        SchoolApplicationRow,
        'status' | 'boards' | 'country'
      >;
      school_application_documents: TableDef<SchoolApplicationDocumentRow, 'kind' | 'uploaded_at'>;
      platform_purchase_orders: TableDef<
        PlatformPurchaseOrderRow,
        | 'status' | 'billing_model' | 'currency' | 'rate_per_student'
        | 'minimum_students' | 'billing_cycle' | 'payment_terms_days'
      >;
      platform_purchase_order_documents: TableDef<PlatformPurchaseOrderDocumentRow, 'kind' | 'uploaded_at'>;
      /* --- 0620: the rate card, and what each order bought off it --- */
      platform_service_rates: TableDef<
        PlatformServiceRateRow,
        | 'kind' | 'unit_label' | 'default_rate' | 'included_free'
        | 'is_active' | 'bill_by_default' | 'sort_order'
      >;
      /* --- 0622: features, licences, broadcasts, security, support --- */
      platform_feature_flags: TableDef<
        PlatformFeatureFlagRow,
        'status' | 'rollout_percent' | 'target_plans' | 'is_archived'
      >;
      platform_feature_overrides: TableDef<PlatformFeatureOverrideRow>;
      platform_licenses: TableDef<
        PlatformLicenseRow,
        'status' | 'seats' | 'over_seat_policy' | 'issued_on' | 'grace_days'
      >;
      platform_license_events: TableDef<PlatformLicenseEventRow>;
      platform_broadcasts: TableDef<
        PlatformBroadcastRow,
        'channel' | 'audience' | 'audience_schools' | 'status'
      >;
      platform_broadcast_recipients: TableDef<PlatformBroadcastRecipientRow, 'status'>;
      platform_api_keys: TableDef<PlatformApiKeyRow, 'scopes' | 'status'>;
      platform_ip_rules: TableDef<PlatformIpRuleRow, 'is_active'>;
      platform_secret_rotations: TableDef<PlatformSecretRotationRow>;
      platform_support_tickets: TableDef<
        PlatformSupportTicketRow,
        | 'category' | 'priority' | 'status' | 'source' | 'whatsapp_number' | 'requester_phone'
        | 'requester_profile_id' | 'requester_role' | 'context' | 'rating' | 'feedback' | 'rated_at' | 'rating_asked_at'
      >;
      platform_support_messages: TableDef<
        PlatformSupportMessageRow,
        'is_internal' | 'from_school' | 'whatsapp_status' | 'whatsapp_error' | 'crm_notified_at' | 'context'
      >;
      platform_purchase_order_services: TableDef<
        PlatformPurchaseOrderServiceRow,
        'rate' | 'included_free' | 'agreed_at' | 'is_addendum'
      >;
      /* --- 0603 channel partners and their monthly share --- */
      platform_partners: TableDef<
        PlatformPartnerRow,
        | 'kind' | 'status' | 'tds_percent'
        | 'default_commission_kind' | 'default_commission_value'
      >;
      platform_partner_commissions: TableDef<
        PlatformPartnerCommissionRow,
        | 'status' | 'currency' | 'basis_value' | 'amount'
        | 'invoice_subtotal' | 'invoice_total'
      >;
      platform_partner_payouts: TableDef<
        PlatformPartnerPayoutRow,
        | 'status' | 'currency' | 'gross_amount' | 'tds_amount' | 'net_amount'
      >;
      // Audit tables are append-only: writes go through the SECURITY DEFINER
      // recorders, so `Insert` is never used by app code.
      audit_logs: TableDef<AuditLogRow, 'changes'>;
      activity_logs: TableDef<ActivityLogRow, 'meta'>;
      app_errors: TableDef<AppErrorRow, 'context' | 'route' | 'repeat_count' | 'last_seen_at'>;
      login_history: TableDef<LoginHistoryRow>;
      user_devices: TableDef<UserDeviceRow, 'is_current' | 'last_seen_at'>;
      notifications: TableDef<NotificationRow, 'kind'>;

      /* --- 0015 academic setup --- */
      terms: TableDef<TermRow, 'sort_order' | 'weightage' | 'is_active'>;
      /* --- 0346 term-level assessment groups --- */
      exam_assessment_groups: TableDef<
        ExamAssessmentGroupRow,
        | 'sort_order'
        | 'is_active'
        | 'created_by'
        | 'short_name'
        | 'calc_method'
        | 'best_of_n'
        | 'rounding'
        | 'decimals'
        | 'cut_off_percent'
        | 'grade_scale_id'
      >;
      exam_assessment_group_members: TableDef<ExamAssessmentGroupMemberRow, 'sort_order'>;
      exam_term_configs: TableDef<
        ExamTermConfigRow,
        'is_mandatory' | 'hyphen_for_absentees' | 'created_by'
      >;
      exam_term_groups: TableDef<
        ExamTermGroupRow,
        | 'short_name'
        | 'converts_to'
        | 'calc_method'
        | 'best_of_n'
        | 'rounding'
        | 'decimals'
        | 'cut_off_percent'
        | 'grade_scale_id'
        | 'is_session_level'
        | 'sort_order'
        | 'is_active'
        | 'created_by'
      >;
      exam_term_group_members: TableDef<ExamTermGroupMemberRow, 'sort_order'>;
      exam_total_methods: TableDef<ExamTotalMethodRow, 'class_id' | 'method' | 'updated_by'>;
      student_subjects: TableDef<
        StudentSubjectRow,
        'class_id' | 'section_id' | 'starts_on' | 'ends_on' | 'created_by'
      >;
      houses: TableDef<HouseRow, 'color' | 'sort_order'>;
      streams: TableDef<StreamRow, 'sort_order'>;
      curricula: TableDef<CurriculumRow, 'is_active'>;
      subjects: TableDef<
        SubjectRow,
        'subject_type' | 'is_graded' | 'is_active' | 'sort_order'
      >;
      subject_groups: TableDef<SubjectGroupRow, 'min_choices'>;
      subject_group_subjects: TableDef<SubjectGroupSubjectRow, 'is_elective' | 'sort_order'>;
      class_subjects: TableDef<
        ClassSubjectRow,
        'is_elective' | 'max_marks' | 'pass_marks' | 'weekly_periods' | 'sort_order'
      >;
      class_subject_teachers: TableDef<
        ClassSubjectTeacherRow,
        'is_primary' | 'note' | 'created_by'
      >;
      periods: TableDef<PeriodRow, 'is_break' | 'sort_order'>;
      working_days: TableDef<WorkingDayRow, 'is_working' | 'is_half_day'>;
      holidays: TableDef<
        HolidayRow,
        | 'holiday_type'
        | 'closes_school'
        | 'color'
        | 'recurrence'
        | 'recurrence_until'
        | 'recurrence_parent_id'
        | 'is_school_wide'
        | 'created_by'
        | 'updated_at'
      >;
      /* --- 0322 school calendar --- */
      holiday_classes: TableDef<HolidayClassRow>;
      holiday_departments: TableDef<HolidayDepartmentRow>;
      timetable_entries: TableDef<TimetableEntryRow>;

      /* --- 0070 inventory --- */
      inventory_categories: TableDef<InventoryCategoryRow, 'is_active' | 'category_type'>;
      inventory_sub_categories: TableDef<InventorySubCategoryRow, 'is_active'>;
      inventory_items: TableDef<
        InventoryItemRow,
        'is_active' | 'uom' | 'tax_percent' | 'item_type' | 'is_perishable'
      >;
      inventory_stores: TableDef<InventoryStoreRow, 'is_active' | 'store_type' | 'allow_negative_stock'>;
      inventory_store_categories: TableDef<InventoryStoreCategoryRow>;
      inventory_item_stores: TableDef<
        InventoryItemStoreRow,
        'is_active' | 'opening_qty' | 'opening_rate' | 'opening_value'
      >;

      /* --- 0071 inventory kits & recipes --- */
      inventory_kits: TableDef<InventoryKitRow, 'is_active' | 'assembly_type'>;
      inventory_kit_items: TableDef<InventoryKitItemRow, 'quantity'>;
      inventory_recipes: TableDef<InventoryRecipeRow, 'is_active' | 'yield_qty' | 'yield_uom'>;
      inventory_recipe_ingredients: TableDef<InventoryRecipeIngredientRow, 'quantity'>;

      /* --- 0074 inventory stock ledger --- */
      // Written only through inventory_adjust_stock and
      // inventory_transition_item_transfer's complete action (see Functions
      // below); app code never inserts into this table directly.
      inventory_stock_transactions: TableDef<InventoryStockTransactionRow>;

      /* --- 0075 inventory purchase requests --- */
      inventory_purchase_requests: TableDef<InventoryPurchaseRequestRow, 'status'>;
      inventory_purchase_request_items: TableDef<InventoryPurchaseRequestItemRow>;

      /* --- 0085/0086/0098 procurement: suppliers, purchasing workflow, GRN, bills, returns --- */
      inventory_suppliers: TableDef<InventorySupplierRow, 'status'>;
      inventory_users: TableDef<
        InventoryUserRow,
        'email' | 'phone' | 'password_hash' | 'permissions' | 'status'
      >;
      inventory_supplier_items: TableDef<InventorySupplierItemRow>;
      inventory_supplier_attachments: TableDef<InventorySupplierAttachmentRow>;
      inventory_purchase_requirements: TableDef<InventoryPurchaseRequirementRow, 'status'>;
      inventory_purchase_requirement_items: TableDef<InventoryPurchaseRequirementItemRow>;
      inventory_quotations: TableDef<InventoryQuotationRow, 'status'>;
      inventory_quotation_items: TableDef<InventoryQuotationItemRow, 'unit_price' | 'total_price'>;
      // Written only through inventory_create_purchase_order (0085) — app code
      // never inserts a PO header/line directly.
      inventory_purchase_orders: TableDef<InventoryPurchaseOrderRow, 'status' | 'currency'>;
      // received_quantity is Optional here purely so the Insert type doesn't
      // demand it — app code never sets it; inventory_process_grn does.
      inventory_purchase_order_items: TableDef<
        InventoryPurchaseOrderItemRow,
        'received_quantity' | 'unit_price' | 'total_price'
      >;
      inventory_purchase_grns: TableDef<InventoryPurchaseGrnRow, 'status'>;
      inventory_purchase_grn_items: TableDef<InventoryPurchaseGrnItemRow, 'rejected_quantity' | 'unit_price'>;
      inventory_purchase_bills: TableDef<InventoryPurchaseBillRow, 'status'>;
      inventory_purchase_bill_items: TableDef<InventoryPurchaseBillItemRow, 'unit_price' | 'total_price'>;
      inventory_purchase_returns: TableDef<InventoryPurchaseReturnRow, 'status'>;
      inventory_purchase_return_items: TableDef<InventoryPurchaseReturnItemRow, 'unit_price'>;
      inventory_po_sequences: TableDef<InventoryPoSequenceRow, 'next_number'>;

      /* --- 0097 item configuration: grades, tax rates, variants, tags --- */
      inventory_grades: TableDef<InventoryGradeRow, 'status'>;
      inventory_tax_rates: TableDef<InventoryTaxRateRow, 'status'>;
      inventory_item_variants: TableDef<InventoryItemVariantRow, 'stock'>;
      inventory_item_tags: TableDef<InventoryItemTagRow>;

      /* --- 0099 procurement settings --- */
      procurement_auto_numbering: TableDef<
        ProcurementAutoNumberingRow,
        'starting_number' | 'number_length' | 'separator' | 'is_system_generated' | 'is_active'
      >;
      procurement_approvers: TableDef<ProcurementApproverRow>;
      procurement_purchase_config: TableDef<
        ProcurementPurchaseConfigRow,
        | 'require_purchase_request'
        | 'require_purchase_request_approval'
        | 'require_quotation_request'
        | 'require_quotation_request_approval'
        | 'require_purchase_order'
        | 'require_purchase_bill'
      >;
      procurement_transaction_dates: TableDef<
        ProcurementTransactionDateRow,
        'no_limit' | 'past_days' | 'future_days'
      >;

      /* --- 0078 inventory item transfer --- */
      // Written only through inventory_create_item_transfer /
      // inventory_update_item_transfer_draft / inventory_transition_item_transfer.
      inventory_transfers: TableDef<InventoryTransferRow, 'transfer_date' | 'priority' | 'status'>;
      inventory_transfer_items: TableDef<InventoryTransferItemRow>;

      /* --- 0080 inventory adjustments --- */
      inventory_adjustments: TableDef<InventoryAdjustmentRow>;
      inventory_adjustment_items: TableDef<InventoryAdjustmentItemRow>;

      /* --- 0079 fixed assets --- */
      asset_locations: TableDef<AssetLocationRow>;
      asset_categories: TableDef<AssetCategoryRow>;
      fixed_assets: TableDef<FixedAssetRow>;
      // The optional lists are the columns the DATABASE defaults, not the ones
      // that felt optional: `verification_date` defaults to now() and
      // `status` to 'open'. Omitting them here made both inserts look wrong
      // even after they were fixed.
      asset_verifications: TableDef<AssetVerificationRow, 'verification_date'>;
      asset_verification_discrepancies: TableDef<
        AssetVerificationDiscrepancyRow,
        'status'
      >;
      libraries: TableDef<LibraryRow, 'working_days' | 'status'>;
      library_membership_types: TableDef<
        LibraryMembershipTypeRow,
        | 'max_books'
        | 'loan_period_days'
        | 'renewal_allowed'
        | 'max_renewals'
        | 'reservation_allowed'
        | 'fine_applicable'
        | 'overdue_restriction'
        | 'status'
      >;
      library_categories: TableDef<LibraryCategoryRow, 'status'>;
      library_book_types: TableDef<LibraryBookTypeRow, 'status'>;
      library_authors: TableDef<LibraryAuthorRow, 'status'>;
      library_publishers: TableDef<LibraryPublisherRow, 'status'>;
      library_languages: TableDef<LibraryLanguageRow, 'status'>;
      library_locations: TableDef<LibraryLocationRow, 'status'>;
      library_fine_settings: TableDef<
        LibraryFineSettingsRow,
        | 'fine_type'
        | 'grace_period_days'
        | 'fine_per_day'
        | 'lost_book_fine_type'
        | 'damaged_book_fine_type'
        | 'status'
      >;
      library_issue_rules: TableDef<
        LibraryIssueRulesRow,
        | 'default_max_books'
        | 'default_loan_period_days'
        | 'renewal_allowed'
        | 'max_renewal_count'
        | 'reservation_allowed'
        | 'overdue_restriction'
        | 'pending_fine_restriction'
        | 'reference_only_restriction'
      >;
      library_barcode_settings: TableDef<
        LibraryBarcodeSettingsRow,
        | 'barcode_format'
        | 'qr_enabled'
        | 'label_size'
        | 'show_school_name'
        | 'show_book_title'
        | 'show_accession_number'
        | 'show_rack_shelf'
      >;
      library_notification_settings: TableDef<
        LibraryNotificationSettingsRow,
        | 'due_reminder_enabled'
        | 'due_reminder_lead_days'
        | 'overdue_enabled'
        | 'reservation_ready_enabled'
        | 'fine_due_enabled'
        | 'stock_verification_enabled'
        | 'channel_sms'
        | 'channel_whatsapp'
        | 'channel_email'
      >;
      library_books: TableDef<
        LibraryBookRow,
        | 'book_code'
        | 'status'
        | 'language_type'
        | 'can_issue'
        | 'can_renew'
        | 'can_reserve'
        | 'reference_only'
        | 'additional_language_ids'
        | 'attachments'
        | 'digital_available'
      >;
      library_book_authors: TableDef<LibraryBookAuthorRow, 'role' | 'sort_order'>;
      library_book_subjects: TableDef<LibraryBookSubjectRow>;
      library_book_copies: TableDef<
        LibraryBookCopyRow,
        'copy_number' | 'accession_number' | 'barcode' | 'condition' | 'status' | 'replaced_by_copy_id'
      >;
      library_members: TableDef<LibraryMemberRow, 'status' | 'issued_at'>;
      library_loans: TableDef<
        LibraryLoanRow,
        | 'issued_at'
        | 'returned_at'
        | 'return_condition'
        | 'renewal_count'
        | 'status'
        | 'issued_by'
        | 'returned_by'
      >;
      library_reservations: TableDef<
        LibraryReservationRow,
        'reservation_date' | 'held_copy_id' | 'available_date' | 'expiry_date' | 'status'
      >;
      library_transactions: TableDef<
        LibraryTransactionRow,
        'member_id' | 'copy_id' | 'book_id' | 'loan_id' | 'reservation_id' | 'amount' | 'notes' | 'performed_by' | 'occurred_at'
      >;
      library_fine_waivers: TableDef<
        LibraryFineWaiverRow,
        'status' | 'requested_by' | 'requested_at' | 'decided_by' | 'decided_at' | 'decision_remark'
      >;
      library_purchase_requests: TableDef<
        LibraryPurchaseRequestRow,
        'requested_by' | 'notes' | 'status' | 'decided_by' | 'decided_at' | 'decision_remark'
      >;
      library_purchase_request_items: TableDef<LibraryPurchaseRequestItemRow, 'notes'>;
      library_purchase_orders: TableDef<
        LibraryPurchaseOrderRow,
        | 'request_id' | 'expected_delivery_date' | 'notes' | 'subtotal' | 'tax' | 'discount' | 'total'
        | 'status' | 'created_by'
      >;
      library_purchase_order_items: TableDef<
        LibraryPurchaseOrderItemRow,
        'received_quantity' | 'unit_price' | 'total_price'
      >;
      library_purchase_grns: TableDef<
        LibraryPurchaseGrnRow,
        'received_by' | 'supplier_challan_number' | 'notes' | 'status'
      >;
      library_purchase_grn_items: TableDef<LibraryPurchaseGrnItemRow, 'rejected_quantity' | 'unit_price'>;

      /* --- 0215 stock verification: written only through the session RPCs --- */
      library_stock_verification_sessions: TableDef<
        LibraryStockVerificationSessionRow,
        | 'location_id' | 'status' | 'notes'
        | 'started_by' | 'completed_at' | 'completed_by'
        | 'decided_at' | 'decided_by' | 'decision_remark'
      >;
      library_stock_verification_scans: TableDef<LibraryStockVerificationScanRow, 'copy_id' | 'scanned_by'>;
      library_stock_verification_discrepancies: TableDef<
        LibraryStockVerificationDiscrepancyRow,
        'copy_id' | 'book_id' | 'expected_location_id' | 'observed_location_id' | 'notes'
      >;

      /* --- 0218 digital library (L12b) --- */
      library_digital_resources: TableDef<
        LibraryDigitalResourceRow,
        | 'description'
        | 'book_id'
        | 'file_path'
        | 'file_name'
        | 'file_size'
        | 'mime_type'
        | 'external_url'
        | 'access_scope'
        | 'class_ids'
        | 'audience'
        | 'published'
        | 'archived_at'
        | 'archived_by'
        | 'created_by'
      >;

      /* --- 0216 notifications: written only by the dispatch route --- */
      library_notification_log: TableDef<
        LibraryNotificationLogRow,
        'loan_id' | 'reservation_id' | 'session_id' | 'member_id' | 'sent_at'
      >;

      /* --- 0083 sales, issues, returns (0087 adds the sales payment fields) --- */
      inventory_sales_orders: TableDef<
        InventorySalesOrderRow,
        'total_amount' | 'paid_amount' | 'payment_status' | 'delivery_status' | 'sales_type'
      >;
      inventory_sales_order_items: TableDef<InventorySalesOrderItemRow, 'unit_price' | 'total_price'>;
      inventory_issues: TableDef<InventoryIssueRow>;
      inventory_issue_items: TableDef<InventoryIssueItemRow>;

      /* --- 0080 generate barcode --- */
      // Written only through inventory_generate_item_barcodes / inventory_set_item_barcode.
      inventory_barcode_events: TableDef<InventoryBarcodeEventRow, 'barcode_type'>;
      inventory_returns: TableDef<InventoryReturnRow>;
      inventory_return_items: TableDef<InventoryReturnItemRow, 'unit_price' | 'total_price'>;

      /* --- 0225 terms --- */
      term_classes: TableDef<TermClassRow>;

      /* --- 0228 sibling mapping, rematched by 0229 --- */
      // Written only through recheck_admission_siblings.
      admission_enquiry_siblings: TableDef<AdmissionEnquirySiblingRow, 'matched_at'>;

      /* --- 0259 staff children, and the decision about either kind --- */
      // Written only through recheck_admission_staff_parents.
      admission_enquiry_staff_parents: TableDef<
        AdmissionEnquiryStaffParentRow,
        'matched_at' | 'relation'
      >;
      admission_family_links: TableDef<
        AdmissionFamilyLinkRow,
        | 'decided_at'
        | 'relation'
        | 'matched_on'
        | 'note'
        | 'decided_by'
        | 'student_id'
        | 'staff_id'
        // Generated by the database. Optional here because it must be absent
        // from every write, not because a caller may choose to send it.
        | 'target_id'
      >;

      /* --- 0260 the same two questions, asked about an enrolled student --- */
      // Written only through the recheck_student_family RPCs.
      student_sibling_matches: TableDef<StudentSiblingMatchRow, 'matched_at'>;
      student_staff_parents: TableDef<StudentStaffParentRow, 'matched_at' | 'relation'>;
      student_family_links: TableDef<
        StudentFamilyLinkRow,
        | 'decided_at'
        | 'relation'
        | 'matched_on'
        | 'note'
        | 'decided_by'
        | 'sibling_id'
        | 'staff_id'
        // Generated by the database — absent from every write.
        | 'target_id'
      >;

      /* --- 0232 evaluation rules --- */
      admission_exam_rules: TableDef<AdmissionExamRuleRow, 'require_each_subject'>;

      /* --- 0233 application fee masters --- */
      application_fee_classes: TableDef<ApplicationFeeClassRow>;

      /* --- 0235 admission fee receipt designs --- */
      document_template_application_fees: TableDef<DocumentTemplateApplicationFeeRow>;

      /* --- 0547 help desk --- */
      ticket_queues: TableDef<
        TicketQueueRow,
        'default_priority' | 'open_to_staff' | 'open_to_parents' | 'sort_order' | 'is_active'
      >;
      ticket_categories: TableDef<TicketCategoryRow, 'sort_order' | 'is_active'>;
      ticket_queue_members: TableDef<
        TicketQueueMemberRow,
        'can_create' | 'can_respond' | 'can_manage'
      >;
      ticket_queue_classes: TableDef<TicketQueueClassRow>;
      ticket_sla_policies: TableDef<TicketSlaPolicyRow>;
      ticket_statuses: TableDef<
        TicketStatusRow,
        'is_default' | 'is_terminal' | 'progress_floor' | 'sort_order' | 'is_active'
      >;
      tickets: TableDef<
        TicketRow,
        // Drawn by `tickets_assign_number()` before the NOT NULL is checked, so
        // the app never sends it.
        | 'ticket_no'
        | 'priority'
        | 'status'
        | 'progress'
        | 'raised_as'
        | 'reopened_count'
        | 'whatsapp_number'
      >;
      ticket_messages: TableDef<TicketMessageRow>;
      ticket_internal_notes: TableDef<TicketInternalNoteRow>;
      ticket_attachments: TableDef<TicketAttachmentRow>;
      leave_attachments: TableDef<LeaveAttachmentRow>;
      // Trigger-written, read-only to every caller. `Insert: never` would be
      // truer, but TableDef is the shape every other table uses and the absent
      // insert POLICY is the thing that actually refuses.
      ticket_status_history: TableDef<TicketStatusHistoryRow>;
      ticket_activity_logs: TableDef<TicketActivityLogRow, 'changes'>;

      /* --- 0240 template library (platform-owned, no school_id) --- */
      template_library: TableDef<
        TemplateLibraryRow,
        'html' | 'page_size' | 'is_active' | 'sort_order'
      >;

      /* --- 0639 the password the school issued, until it is changed --- */
      issued_passwords: TableDef<IssuedPasswordRow, 'source' | 'must_change' | 'issued_at'>;

      /* --- 0638 common SMS wording on the company header (no school_id) --- */
      platform_sms_templates: TableDef<
        PlatformSmsTemplateRow,
        'category' | 'audience' | 'is_active' | 'sort_order'
      >;

      /* --- 0619 the assistant --- */
      assistant_settings: TableDef<
        AssistantSettingsRow,
        'is_enabled' | 'model' | 'effort' | 'daily_message_cap' | 'memory_enabled'
      >;
      assistant_threads: TableDef<
        AssistantThreadRow,
        'title' | 'message_count'
      >;
      // `seq` is the app's to choose — it is the replay order, and the thread's
      // owner is the only writer. Everything else here carries a default.
      assistant_messages: TableDef<
        AssistantMessageRow,
        | 'body'
        | 'tool_calls'
        | 'input_tokens'
        | 'output_tokens'
        | 'cache_read_tokens'
      >;
      assistant_memories: TableDef<AssistantMemoryRow, 'uses'>;
      assistant_feedback: TableDef<AssistantFeedbackRow>;
      /* --- 0644 tasks: function-only, typed for the service role --- */
      task_statuses: TableDef<TaskStatusRow, 'sort_order' | 'is_default' | 'is_active'>;
      task_projects: TableDef<TaskProjectRow, 'hue' | 'is_archived'>;
      task_project_members: TableDef<TaskProjectMemberRow, 'role' | 'added_at'>;
      staff_tasks: TableDef<StaffTaskRow, 'priority' | 'progress'>;
      staff_task_updates: TableDef<StaffTaskUpdateRow>;
    };
    Views: {
      /* --- 0265 --- */
      biometric_finger_surplus: {
        Row: BiometricFingerSurplusRow; Insert: never; Update: never; Relationships: [];
      };
      /* --- 0232 --- */
      vw_admission_evaluation: {
        Row: AdmissionEvaluationRow; Insert: never; Update: never; Relationships: [];
      };
      /* --- 0259 --- */
      vw_admission_family_flags: {
        Row: AdmissionFamilyFlagsRow; Insert: never; Update: never; Relationships: [];
      };
      /* --- 0260 --- */
      vw_student_family_flags: {
        Row: StudentFamilyFlagsRow; Insert: never; Update: never; Relationships: [];
      };
      vw_library_book_catalogue: {
        Row: LibraryBookCatalogueRow; Insert: never; Update: never; Relationships: [];
      };
      vw_library_members: {
        Row: LibraryMemberCatalogueRow; Insert: never; Update: never; Relationships: [];
      };
      vw_library_loans: {
        Row: LibraryLoanCatalogueRow; Insert: never; Update: never; Relationships: [];
      };
      vw_library_reservations: {
        Row: LibraryReservationCatalogueRow; Insert: never; Update: never; Relationships: [];
      };
      vw_library_transactions: {
        Row: LibraryTransactionCatalogueRow; Insert: never; Update: never; Relationships: [];
      };
      vw_library_purchase_workflow: {
        Row: LibraryPurchaseWorkflowRow; Insert: never; Update: never; Relationships: [];
      };
      vw_library_stock_verification_sessions: {
        Row: LibrarySVSessionCatalogueRow; Insert: never; Update: never; Relationships: [];
      };
      vw_staff_loan_outstanding: {
        Row: StaffLoanOutstandingView; Insert: never; Update: never; Relationships: [];
      };
      vw_staff_leave_balances: {
        Row: StaffLeaveBalanceView; Insert: never; Update: never; Relationships: [];
      };
      vw_transport_route_load: {
        Row: TransportRouteLoadRow; Insert: never; Update: never; Relationships: [];
      };
      vw_communication_reach: {
        Row: CommunicationReachRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_mark_sheet: { Row: ExamMarkSheetRow; Insert: never; Update: never; Relationships: [] };
      vw_exam_term_result: {
        Row: ExamTermResultRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_subject_performance: {
        Row: ExamSubjectPerformanceRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_activity_analysis: {
        Row: ExamActivityAnalysisRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_rank_list: { Row: ExamRankListRow; Insert: never; Update: never; Relationships: [] };
      vw_exam_subject_rank_list: {
        Row: ExamSubjectRankListRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_student_result: {
        Row: ExamStudentResultRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_class_comparison: {
        Row: ExamClassComparisonRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_section_comparison: {
        Row: ExamSectionComparisonRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_stream_comparison: {
        Row: ExamStreamComparisonRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_passfail_summary: {
        Row: ExamPassFailSummaryRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_grade_distribution: {
        Row: ExamGradeDistributionRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_entry_status: {
        Row: ExamEntryStatusRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_publish_status: {
        Row: ExamPublishStatusRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_student_progress: {
        Row: ExamStudentProgressRow; Insert: never; Update: never; Relationships: [];
      };
      vw_exam_audit: { Row: ExamAuditRow; Insert: never; Update: never; Relationships: [] };
      school_integration_status: {
        Row: SchoolIntegrationStatusRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      inventory_current_stock: {
        Row: InventoryCurrentStockRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      // A view, and read-only on purpose: see IssuedDocumentRow.
      student_certificates: {
        Row: StudentCertificateRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      /* --- 0619 — per school, per day. security_invoker. --- */
      vw_assistant_usage: {
        Row: AssistantUsageRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      // 0085 — one row per PO, with its GRNs/bills/returns and workflow_stage.
      vw_purchase_workflow: {
        Row: VwPurchaseWorkflowRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      /* --- 0082 inventory report views --- */
      vw_inventory_stock_status: {
        Row: InventoryStockStatusRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      /* --- 0189 inventory report views (was 0182, whose number was taken) --- */
      vw_inventory_item_transfers: {
        Row: InventoryItemTransferViewRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
      vw_inventory_stock_audit: {
        Row: InventoryStockAuditViewRow;
        Insert: never;
        Update: never;
        Relationships: [];
      };
    };
    Functions: {
      /* ---- 0663: the bus register ---------------------------------------- */
      transport_my_runs: {
        Args: { p_date: string; p_session?: string | null };
        Returns: unknown;
      };
      transport_run_roster: {
        Args: { p_route: string; p_kind: string; p_date: string };
        Returns: unknown;
      };
      transport_mark_run: {
        Args: {
          p_route: string;
          p_kind: string;
          p_date: string;
          p_marks: { student_id: string; status: 'present' | 'absent' | null }[];
          p_method?: 'app' | 'web' | 'upload';
        };
        Returns: unknown;
      };
      transport_set_trip_status: {
        Args: { p_route: string; p_kind: string; p_status: 'started' | 'completed' };
        Returns: unknown;
      };
      my_child_transport_today: {
        Args: { p_student_id: string };
        Returns: unknown;
      };
      /* ---- 0664: swaps --------------------------------------------------- */
      transport_set_run_override: {
        Args: {
          p_route: string;
          p_kind: string;
          p_from: string;
          p_to: string | null;
          p_vehicle: string | null;
          p_driver: string | null;
          p_attendant: string | null;
          p_reason?: string | null;
        };
        Returns: number;
      };
      transport_clear_run_override: {
        Args: { p_route: string; p_kind: string; p_from: string; p_to?: string | null };
        Returns: number;
      };
      transport_set_usual_crew: {
        Args: {
          p_route: string;
          p_kind: string;
          p_from: string;
          p_vehicle: string | null;
          p_driver: string | null;
          p_attendant: string | null;
        };
        Returns: number;
      };
      /* --- 0653 same-day notice edit --- */
      /* --- 0656 a parent named by their child --- */
      family_labels: {
        Args: { p_profiles: string[] };
        Returns: { profile_id: string; label: string }[];
      };
      /* --- 0654 the menu's unread counts --- */
      my_nav_badges: {
        Args: Record<string, never>;
        Returns: { chat: number; notices: number; inbox: number }[];
      };
      edit_my_notice: {
        Args: { p_id: string; p_title: string; p_body: string };
        Returns: string;
      };
      /* --- 0651 notice likes and views --- */
      toggle_notice_like: {
        Args: { p_id: string };
        Returns: { liked: boolean; like_count: number }[];
      };
      notice_engagement: {
        Args: { p_ids: string[] };
        Returns: {
          communication_id: string;
          view_count: number;
          like_count: number;
          liked_by_me: boolean;
        }[];
      };
      /* --- 0582 platform billing --- */
      generate_due_invoices: { Args: { p_as_of?: string }; Returns: number };
      billing_recalc_invoice: { Args: { p_invoice: string }; Returns: undefined };
      /* --- 0588 --- */
      generate_po_invoices: {
        Args: { p_as_of?: string; p_school?: string | null; p_purchase_order?: string | null };
        Returns: number;
      };
      /* --- 0620 service rate card, usage metering and the GST split --- */
      billing_gst_split: {
        Args: { p_amount: number; p_rate: number; p_intra: boolean };
        /** `{ tax, kind, components: [{ name, rate, amount }] }` */
        Returns: Json;
      };
      platform_po_service_terms: {
        Args: { p_purchase_order: string };
        Returns: PlatformPoServiceTerms[];
      };
      platform_service_usage: {
        Args: { p_school: string; p_from: string; p_to: string };
        Returns: { metric: PlatformServiceMetric; quantity: number }[];
      };
      sync_tenant_usage: { Args: { p_period?: string | null }; Returns: number };
      platform_po_seed_services: { Args: { p_purchase_order: string }; Returns: number };
      /* --- 0621 replacing an invoice taxed wrongly --- */
      billing_invoice_tax_verdict: {
        Args: { p_invoice: string };
        /** `{ known, is, should_be, correctable, wrong, buyer_state, home_state }` */
        Returns: Json;
      };
      reissue_invoice_for_tax: {
        Args: { p_invoice: string; p_actor?: string | null; p_note?: string | null };
        /** The replacement invoice's id. */
        Returns: string;
      };
      /* --- 0622 the console's last five modules --- */
      feature_enabled: {
        Args: { p_key: string; p_school?: string | null };
        /** `{ on: boolean, because: string }` — the reason is the point. */
        Returns: Json;
      };
      license_standing: {
        Args: { p_license: string };
        /** `{ known, seats, used, over_by, days_to_expiry, phase }` */
        Returns: Json;
      };
      mint_license_key: { Args: Record<string, never>; Returns: string };
      resolve_broadcast_audience: {
        Args: { p_broadcast: string; p_commit?: boolean };
        Returns: number;
      };
      /* --- 0603 channel-partner commission --- */
      accrue_partner_commissions: {
        Args: { p_as_of?: string; p_partner?: string | null; p_school?: string | null };
        Returns: number;
      };
      build_partner_payout: { Args: { p_partner: string; p_month: string }; Returns: string };
      mark_partner_payout_paid: {
        Args: { p_payout: string; p_paid_on: string; p_method: string; p_reference?: string | null };
        Returns: undefined;
      };
      next_partner_payout_reference: { Args: { p_on?: string }; Returns: string };
      build_due_partner_payouts: { Args: { p_month?: string }; Returns: number };
      submit_school_application: {
        Args: { p_application: string; p_actor?: string | null };
        Returns: string;
      };
      review_school_application: {
        Args: { p_application: string; p_approve: boolean; p_note?: string | null; p_actor?: string | null };
        Returns: undefined;
      };
      review_purchase_order: {
        Args: { p_po: string; p_approve: boolean; p_note?: string | null; p_actor?: string | null };
        Returns: string | null;
      };
      assert_application_provisionable: { Args: { p_application: string }; Returns: string };
      complete_application_provisioning: {
        Args: { p_application: string; p_school: string; p_purchase_order?: string | null };
        Returns: undefined;
      };
      /** 0702 — the signed-in user's own support chat. */
      support_chat_mine: { Args: Record<string, never>; Returns: Json };
      support_chat_send: { Args: { p_body: string; p_context?: Json; p_source?: string; p_attachments?: Json }; Returns: string };
      support_chat_end: { Args: { p_ticket: string }; Returns: undefined };
      support_chat_rate: { Args: { p_ticket: string; p_rating: number; p_feedback?: string | null }; Returns: undefined };
      close_purchase_order: {
        Args: { p_po: string; p_cancel?: boolean; p_reason?: string | null; p_actor?: string | null };
        Returns: undefined;
      };
      review_platform_invoice: {
        Args: { p_invoice: string; p_approve: boolean; p_reason?: string | null; p_actor?: string | null };
        Returns: string | null;
      };
      billing_next_number: { Args: { p_kind: string; p_fy?: string | null }; Returns: string };
      billing_fy: { Args: { p_on?: string }; Returns: string };


      /**
       * The help desk's four shared answers — 0547.
       *
       * Hand-written, and deliberately so: the PAGES call them to decide what to
       * render and the POLICIES call them to decide what to accept, which is the
       * whole reason they exist as functions rather than as two copies of the
       * same rule. None takes a school id — each derives it from
       * `current_school_id()`, because a `p_school uuid` argument on a
       * `security definer` function is the shape that has leaked across this
       * schema five times.
       */
      can_see_ticket: { Args: { p_ticket_id: string }; Returns: boolean };
      can_respond_ticket: { Args: { p_ticket_id: string }; Returns: boolean };
      can_manage_ticket: { Args: { p_ticket_id: string }; Returns: boolean };
      /** Own it, or be a guardian of the child it is about. */
      ticket_is_mine: { Args: { p_ticket_id: string }; Returns: boolean };
      /** Both doors: `helpdesk:edit` on a staff-open queue, or `parent_helpdesk:edit` on a family-open one. */
      can_raise_ticket_in_queue: { Args: { p_queue_id: string }; Returns: boolean };
      /** The same question as `can_manage_ticket`, asked of a queue before the ticket exists. */
      can_manage_ticket_queue: { Args: { p_queue_id: string }; Returns: boolean };
      /**
       * The class scope — 0551. Empty scope means every class, so all three
       * answer true for a queue nobody has narrowed.
       */
      ticket_queue_admits_class: { Args: { p_queue_id: string; p_class_name: string }; Returns: boolean };
      ticket_queue_admits_student: { Args: { p_queue_id: string; p_student_id: string }; Returns: boolean };
      ticket_queue_admits_my_children: { Args: { p_queue_id: string }; Returns: boolean };

      /**
       * First-run: create a school and bind the signed-in founder to it as its
       * administrator, in one transaction (0389).
       *
       * Replaces an `insert(…).select('id')`, which RLS refused — the founder
       * is not bound to the school until the next statement, so `schools_read`
       * would not hand the new row back and the refused read took the insert
       * with it. Returns the new school's id.
       */
      /**
       * How far a role can see, and setting it (0400).
       *
       * Hand-written like the one below: the grants live in the `iam` schema,
       * which the type generator does not read, so these two are the only way
       * the application can reach them.
       */
      /**
       * The four cross-tenant operations reports — 0413.
       *
       * Hand-written for the same reason as the two below: they are read by the
       * platform console with the service role, and the generator has no way to
       * know that the gate inside each of them admits exactly that caller and
       * an operator session, and nobody else.
       *
       * Grouping happens in SQL because PostgREST cannot GROUP BY, and folding
       * a million message rows in TypeScript to reach four numbers is the exact
       * shape this plan exists to remove.
       */
      ops_delivery: {
        Args: { p_hours?: number };
        Returns: {
          school_id: string;
          channel: 'sms' | 'email' | 'push' | 'whatsapp';
          status: 'sent' | 'failed' | 'skipped';
          messages: number;
        }[];
      };

      /**
       * Messages per school, channel, status and purpose between two dates
       * (inclusive), with the SMS credits they used — 0633. The same window
       * `platform_service_usage` bills, so the two agree on a month.
       */
      ops_message_counts: {
        Args: { p_from: string; p_to: string };
        Returns: {
          school_id: string;
          channel: 'sms' | 'email' | 'push' | 'whatsapp';
          status: 'sent' | 'failed' | 'skipped';
          purpose: string;
          messages: number;
          sms_credits: number;
          delivered: number;
        }[];
      };

      ops_delivery_failures: {
        Args: { p_hours?: number; p_limit?: number };
        Returns: {
          channel: 'sms' | 'email' | 'push' | 'whatsapp';
          provider: string;
          /** The provider's own sentence, cut to sixty characters and grouped. */
          reason: string;
          messages: number;
          schools: number;
        }[];
      };

      /**
       * The portal notice board for one classroom, with no reference to any
       * viewer — 0450. That is what makes it cacheable; see
       * `features/communication/portal-notices-cache.ts`.
       */
      portal_notice_board: {
        Args: {
          p_school: string;
          p_class?: string | null;
          p_section?: string | null;
          p_limit?: number;
        };
        Returns: {
          id: string;
          title: string;
          body: string;
          audience: string;
          sent_at: string | null;
          /**
           * The campaign's attachment manifest — 0608.
           *
           * `[{path,name,size,type}]` exactly as 0150 stores it, and `[]` for a
           * notice with no files: the column is `not null default '[]'` and the
           * function coalesces, so a reader never has to tell an empty board
           * item from a null one.
           *
           * PATHS, never URLs. A signed URL expires, so the one stored on an
           * archived campaign is a dead link on precisely the circular somebody
           * is digging up to prove it went out — see
           * `features/communication/attachments.ts`. Each page signs them at
           * read time, which is also why the cached board may hold them at all.
           *
           * Typed as `Json` rather than the shape, because that is what
           * PostgREST hands back for a `jsonb` column and `readAttachments`
           * is the one place allowed to decide a malformed row is empty.
           */
          attachments: Json;
        }[];
      };

      /* ---- The outbox worker (0431) ------------------------------------- */
      /**
       * Takes up to `p_limit` pending messages — for one school when
       * `p_school` is given — marks them `sending` under a lease, and returns
       * them. Committed before anything is sent, which is what stops two
       * workers holding the same message.
       */
      /** 0436 — the alert finders, moved into SQL. Each replaces a read that
       *  PostgREST truncated at 1,000 rows and a fold in TypeScript over
       *  whatever happened to arrive. Service role only. */
      alerts_student_birthdays: {
        Args: { p_school: string; p_on: string };
        Returns: { id: string; name: string }[];
      };

      alerts_staff_birthdays: {
        Args: { p_school: string; p_on: string };
        Returns: { id: string; name: string }[];
      };

      alerts_continuous_absence: {
        Args: { p_school: string; p_threshold: number; p_today: string };
        Returns: { student_id: string; days: number; student_name: string }[];
      };

      alerts_monthly_attendance: {
        Args: { p_school: string; p_month: string };
        Returns: {
          student_id: string;
          student_name: string;
          present: number;
          total: number;
          percentage: number;
        }[];
      };

      alerts_student_documents_pending: {
        Args: { p_school: string };
        Returns: { id: string; student_id: string; student_name: string; document: string }[];
      };

      alerts_admission_documents_pending: {
        Args: { p_school: string };
        Returns: {
          id: string;
          enquiry_id: string;
          student_name: string;
          contact: string;
          application_no: string;
          document: string;
        }[];
      };

      /** Takes the scheduled campaigns that are due and marks them as being
       *  sent, in one statement (0511). What comes back belongs to this sweep
       *  alone — an overlapping sweep gets the rows this one did not. */
      claim_due_campaigns: {
        Args: { p_limit?: number };
        Returns: CommunicationRow[];
      };

      /** 0530 — stop what has not gone. Returns what was stopped AND what was
       *  already gone, which must never be added together on a screen. */
      cancel_queued_messages: {
        Args: { p_school: string; p_entity_type: string; p_entity_id: string };
        Returns: { stopped: number; already_gone: number }[];
      };

      claim_outbox_batch: {
        Args: { p_limit?: number; p_worker?: string; p_school?: string | null };
        Returns: MessageOutboxRow[];
      };

      /** Closes a whole claimed batch in one statement. Anything neither sent
       *  nor skipped goes back to `pending` with a backoff; a channel that
       *  refuses the recipient outright swaps the row onto its fallback (0441). */
      finish_outbox_batch: {
        Args: { p_results: Json; p_max_attempts?: number };
        Returns: {
          sent: number;
          retried: number;
          failed: number;
          skipped: number;
          /** Moved to their fallback channel rather than retried or failed. */
          fellback: number;
        }[];
      };

      /**
       * Recomputes a campaign's delivered/failed counts from its queued messages
       * (0481). Idempotent — it counts rather than increments. Returns how many
       * campaign rows it actually changed. Called by the drain, never a screen.
       */
      refresh_campaign_delivery: {
        Args: { p_ids: string[] };
        Returns: number;
      };

      /** Records that a channel could not reach a number (0440). True = first time. */
      note_channel_unreachable: {
        Args: {
          p_channel: string;
          p_recipient: string;
          p_reason: string;
          p_detail?: string | null;
        };
        Returns: boolean;
      };

      /** Brings back rows a worker claimed and never finished. Returns how many. */
      requeue_stale_outbox_claims: {
        Args: { p_lease?: string };
        Returns: number;
      };

      /** Which schools have something waiting, most urgent and oldest first. */
      outbox_pending_schools: {
        Args: { p_limit?: number };
        Returns: {
          school_id: string;
          pending: number;
          top_priority: number;
          oldest: string;
        }[];
      };

      ops_job_runs: {
        Args: { p_hours?: number };
        Returns: {
          school_id: string;
          runs: number;
          /** Includes `nothing_sent`: the sweep ran and had nothing to say. */
          succeeded: number;
          errored: number;
          /** Had something to say and no way to say it — a setup gap. */
          unsendable: number;
          recipients: number;
          sent: number;
          failed: number;
          last_run: string;
        }[];
      };

      /**
       * Bounce and complaint rates per school — 0427.
       *
       * The denominator is `message_log` sends, not delivery events: SES emits
       * a delivery event only where an event destination is configured and a
       * bounce regardless, so counting deliveries would read 100% bounces on a
       * perfectly healthy account that simply has no delivery destination.
       */
      ops_mail_reputation: {
        Args: { p_hours?: number };
        Returns: {
          school_id: string;
          sent: number;
          delivered: number;
          hard_bounce: number;
          soft_bounce: number;
          complaint: number;
          suppressed: number;
        }[];
      };

      /** The only writer of `mail_suppressions`. Returns null on a non-address. */
      suppress_mail_address: {
        Args: {
          p_address: string;
          p_reason: 'hard_bounce' | 'complaint' | 'manual';
          p_school?: string | null;
          p_detail?: string | null;
        };
        Returns: string | null;
      };

      ops_slow_queries: {
        Args: { p_limit?: number };
        Returns: {
          statement: string;
          calls: number;
          mean_ms: number;
          total_ms: number;
          max_ms: number;
          rows_touched: number;
        }[];
      };

      role_data_scope: {
        Args: { p_role_id: string };
        Returns: string | null;
      };

      set_role_data_scope: {
        Args: { p_role_id: string; p_scope: string };
        Returns: number;
      };

      create_school_for_current_user: {
        Args: {
          p_name: string;
          p_code: string;
          p_board?: string | null;
          p_address?: string | null;
          p_phone?: string | null;
          p_email?: string | null;
        };
        Returns: string;
      };

      /**
       * Recompute the derived half of a stretch of attendance days (0382) —
       * `shift_id`, the expected times, late, early, worked and `day_value`.
       *
       * A no-op update whose point is the BEFORE trigger it fires. Bounded by
       * dates the caller names: "recompute everything" is how a mistyped shift
       * quietly rewrites four years. Returns the number of days touched.
       */
      resync_staff_shift_days: {
        Args: { p_from: string; p_to: string; p_staff?: string | null };
        Returns: number;
      };

      /**
       * Which grading scale one assessment-and-class grades against (0338):
       * the assessment's rule, then the class's, then the term's, then the
       * school's. Null means nothing was stated, which `grade_for` already
       * reads as the scale marked `is_default`.
       */
      /**
       * Whether the caller may release one class-section's report cards
       * (0578): the office always, and the section's own class teacher when
       * the school has set `rc_publish_mode` to `class_teacher`.
       */
      exam_may_publish: {
        Args: { p_class_id: string; p_section_id?: string | null };
        Returns: boolean;
      };

      exam_grade_scale: {
        /* Both are genuinely nullable in SQL — `exam_grade_scale(null, null)`
           is how a caller asks for the SCHOOL's scale, which is the whole
           point of the cascade. The hand-kept type said otherwise and made
           that legitimate call a type error. */
        Args: { p_exam_id: string | null; p_class_id: string | null };
        Returns: string | null;
      };

      /**
       * One row per subject for an assessment group (0346, 0347): the member
       * assessments' marks combined by the group's own method and scaled into
       * its maximum. Null `marks_obtained` means nothing has been keyed for
       * that subject yet — a blank on a card, never a nought.
       */
      exam_group_subject_lines: {
        Args: { p_group_id: string; p_student_id: string };
        Returns: {
          subject: string;
          sort_order: number;
          max_marks: number;
          marks_obtained: number | null;
          raw_obtained: number | null;
          raw_out_of: number | null;
          counted: number;
          in_group: number;
        }[];
      };

      /**
       * The register for one class-section, one row per child (0361) — a class
       * of forty over a 220-day year is 8,800 rows, well past the cap an
       * unranged select is silently truncated at.
       *
       * Composes `register-data.ts`'s arithmetic rather than restating it:
       * late counts as present, holidays are excluded from both sides, and a
       * child's window opens at their admission date.
       */
      exam_card_attendance: {
        Args: {
          p_class_id: string;
          p_section_id?: string | null;
          p_from?: string | null;
          p_to?: string | null;
        };
        Returns: {
          student_id: string;
          present_days: number;
          absent_days: number;
          leave_days: number;
          working_days: number;
        }[];
      };

      /**
       * The same question for a whole roll (0357) — one round trip per group
       * instead of one per group per child. Ordered by student, so a caller
       * walks the result once. `exam_group_subject_lines` remains for the
       * genuinely single-child callers.
       */
      exam_group_subject_lines_for_roll: {
        Args: { p_group_id: string; p_student_ids: string[] };
        Returns: {
          student_id: string;
          subject: string;
          sort_order: number;
          max_marks: number;
          marks_obtained: number | null;
          raw_obtained: number | null;
          raw_out_of: number | null;
          counted: number;
          in_group: number;
        }[];
      };

      /**
       * How much is keyed against each assessment in a session (0356) — one
       * row per assessment per class, so the payload follows the timetable
       * rather than the roll. Replaced counting a `select` of every mark row,
       * which PostgREST silently capped at a thousand.
       *
       * SECURITY INVOKER: the figures describe the classes the caller's
       * `exam_marks` policy lets them see.
       */
      exam_session_mark_counts: {
        Args: { p_session_id: string };
        Returns: {
          exam_id: string;
          class_id: string | null;
          marks: number;
          subjects: number;
        }[];
      };

      /** The same question for a whole term, which has no assessment to ask through. */
      term_grade_scale: {
        Args: { p_term_id: string; p_class_id: string };
        Returns: string | null;
      };

      /**
       * Whether a form still accepts answers (0308). The SINGLE opinion — the
       * portal, the submit action and the RLS write policies all read this one,
       * so a form closed at 4pm cannot still be taking answers at 5.
       */
      parent_form_is_open: { Args: { p_form_id: string }; Returns: boolean };

      /**
       * Turn the chosen audience into frozen recipient rows and open the form
       * (0308). Additive and re-runnable: the same call re-issues to children
       * admitted since. Returns how many were newly added.
       */
      parent_form_publish: {
        Args: { p_form_id: string; p_audience?: Json };
        Returns: number;
      };

      /** Issued / submitted / drafted per form, for a whole list screen (0308). */
      parent_form_counts: {
        Args: { p_form_ids: string[] };
        Returns: {
          form_id: string;
          issued: number;
          submitted: number;
          drafted: number;
        }[];
      };
      current_school_id: { Args: Record<never, never>; Returns: string | null };

      /**
       * Every school a person belongs to, with the roles they hold in each
       * (0195, extended for parents by 0197). Read before a school is chosen,
       * so it cannot be a `school_members` select — no active school exists yet
       * for the policy to scope by.
       */
      memberships_for: {
        Args: { p_user: string };
        Returns: {
          school_id: string;
          school_code: string;
          school_name: string;
          coarse_role: string;
          role_ids: string[];
          role_names: string[];
        }[];
      };

      /**
       * Point a parent at one of their children's schools (0224). Returns false
       * when no child of theirs is enrolled there — a parent's door is the
       * child, not a membership row.
       */
      enter_parent_door: {
        Args: { p_user: string; p_school: string; p_session?: string | null };
        Returns: boolean;
      };

      /**
       * Re-run the sibling matcher for one enquiry (0228). Returns how many
       * matches it wrote.
       */
      recheck_admission_siblings: { Args: { p_enquiry_id: string }; Returns: number };
      /**
       * Copy one academic year's fee SETUP into another of the same school
       * (0405) — ledgers, heads, categories, their mapping, concessions, fines
       * with their slabs and heads, numbering and settings. Returns a count per
       * kind. Idempotent by `carried_from_id`; raises a reader-facing sentence
       * when the two years belong to different schools.
       */
      carry_fee_setup_forward: {
        Args: { p_from_session: string; p_to_session: string };
        Returns: Json;
      };

      /**
       * The same sweep across the caller's whole school (0229), for when the
       * matching rules themselves changed. Returns how many matches it wrote.
       */
      recheck_school_admission_siblings: { Args: Record<never, never>; Returns: number };

      /**
       * The same two sweeps for staff children (0259). Separate functions
       * rather than an argument, because they are gated by two different
       * settings and a school may well want one without the other.
       */
      recheck_admission_staff_parents: { Args: { p_enquiry_id: string }; Returns: number };
      recheck_school_admission_staff_parents: { Args: Record<never, never>; Returns: number };

      /**
       * The student-side matchers (0260). One student, or the whole roll —
       * there is no trigger on `students`, so these are the only two ways the
       * answer is ever recomputed.
       */
      recheck_student_family: { Args: { p_student_id: string }; Returns: number };
      recheck_school_student_family: {
        Args: { p_kind: 'sibling' | 'staff_child' | 'both' };
        Returns: number;
      };

      /**
       * The receipt design that prints for a class's application fee (0237).
       * Falls back from the fee-specific design to the school's default, which
       * is why the app asks the database rather than joining for it.
       */
      admission_receipt_template_for: {
        Args: { p_school_id: string; p_class_id: string | null; p_application_fee?: string | null };
        Returns: string | null;
      };

      /**
       * Point a profile at one of the schools it belongs to (0195). Returns
       * false when the person holds no active membership there, which is the
       * refusal sign-in turns into "does not belong to that school".
       */
      activate_membership: {
        Args: { p_user: string; p_school: string; p_session?: string | null };
        Returns: boolean;
      };

      /** 0707: open a school as a SchoolDemo employee. `read`, `write`, or null when refused. */
      enter_school_as_internal_staff: {
        Args: { p_user: string; p_school: string; p_session: string };
        Returns: 'read' | 'write' | null;
      };

      /**
       * The one role a membership holds — written to `school_member_roles` AND
       * `profiles.role_id` inside a single transaction (0496).
       *
       * `p_role_id: null` means "no role". Splitting the two writes across
       * round trips leaves a window in which `activate_membership` adopts the
       * role being removed and writes it back, so this is the only supported
       * way to change one. Raises rather than matching zero rows.
       */
      set_member_role: {
        Args: { p_profile: string; p_role_id?: string | null };
        Returns: boolean;
      };

      /**
       * Names of every role held in the caller's ACTIVE school (0198).
       *
       * A definer function rather than a `roles` read, because `roles_select`
       * admits only the row `profiles.role_id` points at — one name for a
       * person holding two.
       */
      my_active_roles: {
        Args: Record<never, never>;
        Returns: { role_id: string; role_name: string }[];
      };

      /**
       * The middleware's gate in one call (0377).
       *
       * The three profile columns it routes on — role, school_id, is_active —
       * plus session identity. Composes `my_session_context()`. Shaped
       * `{ profile, context }`; narrowed at the single call site in
       * `@/lib/supabase/middleware`, which is why this is `unknown` rather
       * than a second declaration of the same jsonb.
       */
      my_session_gate: {
        Args: Record<never, never>;
        Returns: unknown;
      };

      /**
       * Everything a page needs about the caller, in one round trip (0376).
       *
       * Composes `my_session_context()`, `my_active_roles()` and
       * `iam_my_permissions()` server-side so `getSession()` costs one request
       * instead of five sequential ones. `grants` arrives already OR-ed across
       * every role the caller holds, which is the same union `can_access()`
       * applies in RLS. `null` means no session — the function carries a
       * `where auth.uid() is not null` guard so that stays distinct from a
       * failed call.
       *
       * Typed as `unknown` on purpose: the real shape lives in
       * `PageSessionPayload` in `@/lib/auth/page-session`, which is where it is
       * narrowed. Restating a nine-key jsonb object here would give two
       * declarations to keep in step.
       */
      my_page_session: {
        Args: Record<never, never>;
        Returns: unknown;
      };

      /**
       * Everything the PARENT PORTAL's session needs, in one round trip (0401).
       *
       * The portal's half of what 0376 did for staff: `profiles`, then
       * `guardians` ‖ `my_children()` ‖ `role_permissions`, was two sequential
       * waves paid by every family-facing page. This composes them.
       *
       * Typed as `unknown` for the same reason as `my_page_session`: the real
       * shape is `ParentSessionPayload` in `@/lib/auth/parent-session`, which is
       * where it is narrowed. Restating the object here would give two
       * declarations to keep in step.
       */
      my_parent_session: {
        Args: Record<never, never>;
        Returns: unknown;
      };

      /**
       * The school's fee configuration in one read instead of eleven (0403).
       *
       * Security INVOKER, so RLS narrows it exactly as it narrowed the eleven
       * selects it replaces. Typed `unknown` for the same reason as the session
       * RPCs above: the shape is `FeeConfigPayload` in
       * `@/features/fees/student-fee-data`, which is where it is narrowed.
       */
      fee_config: {
        Args: { p_session_id: string | null; p_class_id?: string | null };
        Returns: unknown;
      };

      /**
       * Where this SESSION is standing — school, coarse role and role id (0343).
       *
       * `is_pinned` says which of the two sources answered: `true` is a
       * `session_identity` row, `false` is the fallback to the profile columns,
       * which is what every session issued before 0343 still resolves through.
       * The middleware adopts on `false`; nothing else needs to care.
       */
      my_session_context: {
        Args: Record<never, never>;
        Returns: {
          school_id: string | null;
          role: string | null;
          role_id: string | null;
          is_pinned: boolean;
        }[];
      };

      /**
       * Pin an in-flight session to the school its profile already names (0343).
       * Takes no arguments on purpose: user and session both come from the
       * verified JWT, so it can only ever freeze the caller where they are.
       */
      adopt_session_identity: { Args: Record<never, never>; Returns: boolean };

      /**
       * Renumber one sibling group into the order given, in one transaction
       * (0199). Row by row the unique serial index refuses the first write, so
       * a drag applied from the client leaves the order half-changed.
       */
      exam_reorder_activities: { Args: { p_ids: string[] }; Returns: number };
      exam_reorder_subject_maps: { Args: { p_ids: string[] }; Returns: number };
      exam_reorder_assessments: { Args: { p_ids: string[] }; Returns: number };

      /**
       * Build a whole assessment — the exam, its subject maps and their
       * activities — in ONE transaction (0321). The wizard collects four levels
       * that mean nothing apart, so committing them separately is what leaves
       * an exam whose subjects have no columns to key marks into.
       *
       * Returns the new exam's id. Invoker-security: the school comes from
       * `current_school_id()`, never from the payload.
       */
      exam_build_from_wizard: { Args: { p_payload: unknown }; Returns: string };

      /** True when the status scores a zero and stays in the total (0201). */
      exam_presence_scores_zero: { Args: { p_presence: string }; Returns: boolean };

      /**
       * Copy an assessment's SETUP — never its marks, and always as a draft
       * (0200). Across sessions every allocation is re-resolved by class name,
       * subject and section name; a subject with no allocation in the target
       * session comes back in `skipped` rather than being dropped silently.
       */
      exam_clone: {
        Args: {
          p_exam_id: string;
          p_name: string;
          p_session_id?: string | null;
          p_term_id?: string | null;
        };
        Returns: {
          exam_id: string;
          subjects: number;
          activities: number;
          skipped: string[];
        };
      };

      /* ---------------------------------------------------------------- */
      /* Library circulation (0186).                                       */
      /* ---------------------------------------------------------------- */

      library_issue_book: {
        Args: { p_school_id: string; p_copy_id: string; p_member_id: string; p_performed_by: string | null };
        Returns: string;
      };
      library_return_book: {
        Args: { p_school_id: string; p_copy_id: string; p_condition: string; p_performed_by: string | null };
        Returns: string;
      };
      library_renew_loan: {
        Args: { p_school_id: string; p_loan_id: string; p_performed_by: string | null };
        Returns: string;
      };
      library_create_reservation: {
        Args: { p_school_id: string; p_book_id: string; p_member_id: string; p_performed_by: string | null };
        Returns: string;
      };

      /* ---------------------------------------------------------------- */
      /* Library fines & overdue (0187).                                    */
      /* ---------------------------------------------------------------- */

      library_collect_fine: {
        Args: { p_school_id: string; p_loan_id: string; p_amount: number; p_performed_by: string | null };
        Returns: string;
      };

      /* ---------------------------------------------------------------- */
      /* Library lost/damaged + copy transfer (0214).                      */
      /* ---------------------------------------------------------------- */

      library_report_lost: {
        Args: {
          p_school_id: string;
          p_loan_id: string;
          p_amount: number | null;
          p_notes: string | null;
          p_performed_by: string | null;
        };
        Returns: string;
      };
      library_report_damaged: {
        Args: {
          p_school_id: string;
          p_copy_id: string;
          p_loan_id: string | null;
          p_amount: number | null;
          p_notes: string | null;
          p_performed_by: string | null;
        };
        Returns: LibraryReportDamagedResult;
      };
      library_resolve_lost_damaged_copy: {
        Args: {
          p_school_id: string;
          p_copy_id: string;
          p_action: 'write_off' | 'replace';
          p_notes: string | null;
          p_performed_by: string | null;
        };
        /** The new copy's id if replaced, otherwise the same copy id (now withdrawn). */
        Returns: string;
      };
      library_transfer_copies: {
        Args: {
          p_school_id: string;
          p_copy_ids: string[];
          p_library_id: string | null;
          p_location_id: string | null;
          p_notes: string | null;
          p_performed_by: string | null;
        };
        /** Count of copies moved. */
        Returns: number;
      };

      /* ---------------------------------------------------------------- */
      /* Library stock verification (0215).                                */
      /* ---------------------------------------------------------------- */

      library_start_stock_verification_session: {
        Args: {
          p_school_id: string;
          p_library_id: string;
          p_location_id: string | null;
          p_notes: string | null;
          p_performed_by: string | null;
        };
        Returns: string;
      };
      library_scan_stock_verification: {
        Args: { p_session_id: string; p_school_id: string; p_code: string; p_performed_by: string | null };
        Returns: LibraryStockVerificationScanResult;
      };
      library_complete_stock_verification_scan: {
        Args: { p_session_id: string; p_school_id: string; p_performed_by: string | null };
        Returns: string;
      };
      library_decide_stock_verification: {
        Args: {
          p_session_id: string;
          p_school_id: string;
          p_decision: 'approved' | 'rejected';
          p_performed_by: string | null;
          p_remark: string | null;
        };
        Returns: undefined;
      };
      library_cancel_stock_verification_session: {
        Args: { p_session_id: string; p_school_id: string; p_performed_by: string | null; p_reason: string };
        Returns: undefined;
      };

      /* ---------------------------------------------------------------- */
      /* Library student/parent portal (0217, L12a). security definer —    */
      /* a family login holds no `library` grant, so this scopes itself.   */
      /* ---------------------------------------------------------------- */

      library_portal_summary: {
        Args: { p_student_id: string };
        Returns: LibraryPortalSummary;
      };

      /** 0219 — duplicate detection for Add Book (brief §29). */
      library_find_duplicate_books: {
        Args: {
          p_isbn_13: string | null;
          p_isbn_10: string | null;
          p_edition: string | null;
          p_publisher_id: string | null;
        };
        Returns: {
          id: string;
          title: string;
          edition: string | null;
          book_code: string | null;
          publisher_id: string | null;
        }[];
      };

      /* ---------------------------------------------------------------- */
      /* Library acquisition (0213).                                       */
      /* ---------------------------------------------------------------- */

      library_create_purchase_request: {
        Args: {
          p_school_id: string;
          p_library_id: string;
          p_requested_by: string | null;
          p_notes: string | null;
          /** Array of { book_id, quantity, notes? }. */
          p_items: unknown;
        };
        Returns: string;
      };
      library_create_purchase_order: {
        Args: {
          p_school_id: string;
          p_library_id: string;
          p_supplier_id: string;
          p_request_id: string | null;
          p_expected_delivery_date: string | null;
          p_notes: string | null;
          p_created_by: string | null;
          /** Array of { book_id, quantity, unit_price }. */
          p_items: unknown;
        };
        Returns: string;
      };
      library_receive_grn: {
        Args: {
          p_school_id: string;
          p_po_id: string;
          p_supplier_challan_number: string | null;
          p_notes: string | null;
          p_performed_by: string | null;
          /** Array of { purchase_order_item_id, received_quantity, accepted_quantity, rejected_quantity?, unit_price? }. */
          p_items: unknown;
        };
        Returns: string;
      };

      /* ---------------------------------------------------------------- */
      /* Payroll (0163-0164). The run is the only writer of a payslip.     */
      /* ---------------------------------------------------------------- */

      /* ---------------------------------------------------------------- */
      /* Face attendance (0166).                                          */
      /* ---------------------------------------------------------------- */

      /** What one day of pay is worth — the base for encashment and gratuity. */
      daily_pay_rate: {
        Args: { p_staff: string; p_date?: string; p_basis?: number | null };
        Returns: number;
      };
      /** The only writer of `staff_leave_balances.encashed`. */
      encash_leave: {
        Args: {
          p_staff: string;
          p_type: string;
          p_days: number;
          p_year?: number | null;
          p_note?: string | null;
        };
        Returns: LeaveEncashmentRow;
      };
      open_settlement: { Args: { p_exit: string }; Returns: StaffSettlementRow };
      /** Rebuilds every computed line; refuses once approved. */
      compute_settlement: { Args: { p_settlement: string }; Returns: StaffSettlementRow };
      set_settlement_status: {
        Args: { p_settlement: string; p_status: string };
        Returns: StaffSettlementRow;
      };
      /**
       * 0646: three poses (front, left, right), each with its 192 numbers, in
       * one submit. Returns the ROW, not jsonb. Refuses a pose under the
       * school's quality floors in words that name the pose to retake.
       */
      submit_face_enrolment: {
        Args: {
          p_consent_version: string;
          p_model: string;
          p_samples: {
            angle: 'front' | 'left' | 'right';
            descriptor: number[];
            selfie_path: string | null;
            quality: number | null;
            captured_at?: string | null;
          }[];
        };
        Returns: FaceEnrolmentRow;
      };
      /** Refuses the subject, a reason-less rejection, and (0646) poses that disagree. */
      decide_face_enrolment: {
        Args: { p_enrolment: string; p_approve: boolean; p_note?: string | null };
        Returns: FaceEnrolmentRow;
      };
      /** The subject's own lever — no grant needed to withdraw your own. */
      withdraw_face_consent: {
        Args: { p_staff?: string | null; p_reason?: string | null };
        Returns: number;
      };
      /**
       * What a phone or a dashboard may know about its own user (0646, jsonb).
       * Carries no threshold and no score. Parsed by `features/face/status.ts`.
       */
      my_face_status: {
        Args: Record<never, never>;
        Returns: Json;
      };
      /**
       * 0646: the decision, made on the server. Returns
       * `{verification_id, matched, result}` — never the score or the bar.
       */
      verify_face: {
        Args: {
          p_descriptor?: number[] | null;
          p_model?: string | null;
          p_selfie_path?: string | null;
          p_liveness_passed?: boolean | null;
          p_faces_found?: number | null;
          p_latitude?: number | null;
          p_longitude?: number | null;
          p_accuracy_m?: number | null;
          p_device_hash?: string | null;
          p_device_label?: string | null;
          p_surface?: 'handset' | 'web';
        };
        Returns: Json;
      };
      /**
       * 0646: one matched check, spent on one punch within 120 seconds, on the
       * surface that took it. Returns `{punch_id, punch_type, punched_at,
       * replayed, first_in, last_out, punches, distance_m}`.
       */
      face_punch: {
        Args: {
          p_verification: string;
          p_punch_type?: 'in' | 'out' | null;
          p_latitude?: number | null;
          p_longitude?: number | null;
          p_accuracy_m?: number | null;
          p_surface?: 'handset' | 'web';
        };
        Returns: Json;
      };
      /** 0646: a glasses look, right after a match. Returns `{sample_id, looks}`. */
      add_face_look: {
        Args: {
          p_verification: string;
          p_descriptor: number[];
          p_model?: string | null;
          p_selfie_path?: string | null;
          p_quality?: number | null;
        };
        Returns: Json;
      };
      /** 0646: per live enrolment, what the approval queue judges by. `attendance:view`. */
      face_enrolment_review: {
        Args: Record<never, never>;
        Returns: FaceEnrolmentReviewRow[];
      };
      /** 0646: the office's per-person override. `attendance:edit`. Null keeps a field. */
      set_face_staff_option: {
        Args: {
          p_staff: string;
          p_web_punch?: 'default' | 'always' | 'never' | null;
          p_use_kiosk?: boolean | null;
        };
        Returns: FaceStaffOptionRow;
      };
      /** Returns the storage paths it orphaned, for the caller to delete. */
      purge_expired_face_data: {
        Args: Record<never, never>;
        Returns: { selfie_path: string }[];
      };
      /**
       * 0649, service role only: `face-captures` object paths more than a day
       * old that no enrolment, sample or check names, oldest first (≤ 1,000).
       */
      face_unreferenced_photos: { Args: { p_limit?: number }; Returns: string[] };
      grant_staff_loan: {
        Args: {
          p_staff: string;
          p_principal: number;
          p_instalment: number;
          p_start_month: string;
          p_kind?: string;
          p_reason?: string | null;
        };
        Returns: StaffLoanRow;
      };
      waive_loan_instalment: { Args: { p_instalment: string }; Returns: StaffLoanInstalmentRow };
      close_staff_loan: { Args: { p_loan: string }; Returns: StaffLoanRow };
      payroll_period: {
        Args: { p_month: string; p_school: string };
        Returns: { period_start: string; period_end: string }[];
      };
      payroll_round: { Args: { p_amount: number; p_school: string }; Returns: number };
      payroll_slab_amount: { Args: { p_component: string; p_gross: number }; Returns: number };
      salary_structure_for: { Args: { p_staff: string; p_month: string }; Returns: string | null };
      /** Working, lost and payable days per employee — where attendance and leave become money. */
      payroll_days: {
        Args: { p_from: string; p_to: string; p_school: string };
        Returns: {
          staff_id: string;
          working_days: number;
          lop_days: number;
          payable_days: number;
        }[];
      };
      save_salary_structure: {
        Args: { p_staff: string; p_basic: number; p_effective_from?: string; p_note?: string | null };
        Returns: SalaryStructureRow;
      };
      /** Idempotent over a draft; refuses a locked cycle. Returns rows written. */
      generate_payroll_cycle: { Args: { p_cycle: string }; Returns: number };
      set_payroll_cycle_status: {
        Args: { p_cycle: string; p_status: string };
        Returns: PayrollCycleRow;
      };
      waive_payroll_lop: { Args: { p_item: string; p_days: number }; Returns: PayrollItemRow };

      /* ---------------------------------------------------------------- */
      /* Leave (0161-0162). Every write to a leave request or a balance   */
      /* goes through one of these — there is no insert or update policy  */
      /* on either table, by design.                                      */
      /* ---------------------------------------------------------------- */

      /**
       * The leave year a date falls in, labelled by the calendar year it
       * OPENS in: under an April start, 2026-02-10 is leave year 2025.
       */
      leave_year_for: { Args: { p_school: string; p_date?: string }; Returns: number };
      /**
       * Which leave types one person may apply for, and how many days of each.
       * Walks staff → department → school and prefers the leave year's own
       * number over the standing one. See 0514.
       */
      /**
       * State how many days somebody had already taken before this system.
       * Sets, not adds — an opening position is a statement, not a movement.
       */
      set_leave_opening: {
        Args: { p_staff: string; p_type: string; p_year: number; p_used: number };
        Returns: StaffLeaveBalanceRow;
      };
      my_leave_types: {
        Args: { p_school: string; p_staff: string; p_date?: string };
        Returns: {
          leave_type_id: string;
          annual_days: number;
          carry_forward_max: number;
          scope: LeaveGrantScope;
        }[];
      };
      /**
       * The signed-in login's own `staff.id`. 0583.
       *
       * No argument, so it can only ever answer for the caller — `staff_select`
       * wants the `staff` page key, which a Teacher does not hold, so reading
       * the table for her OWN row comes back empty.
       */
      my_staff_id: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      /**
       * What the caller may apply for, with what is left of each. 0584.
       *
       * Caller-scoped, gender restriction already applied — serves the apply
       * form without the `leave_management` key.
       */
      my_leave_kinds: {
        Args: { p_date?: string };
        Returns: {
          leave_type_id: string;
          code: string;
          name: string;
          color: string;
          counts_toward_balance: boolean;
          entitled: number;
          available: number;
        }[];
      };
      /**
       * The half-day and notice rules in force for the caller's school. 0584.
       *
       * `configured` false means there is no `leave_settings` row at all, which
       * is a different sentence from "you have been granted nothing".
       */
      /**
       * A class teacher's own student-leave queue, with the child's name and
       * class on it — 0585. Definer, because `students` selects behind a page
       * grant the Teacher role does not hold while the request row already
       * names her. Caller-scoped: no argument.
       */
      leave_queue_students: {
        Args: Record<string, never>;
        Returns: {
          id: string;
          student_id: string;
          student_name: string | null;
          student_class: string | null;
          leave_type: string;
          start_date: string;
          end_date: string;
          days: number;
          reason: string | null;
          status: string;
          decision_note: string | null;
          decided_at: string | null;
          created_at: string;
          /**
           * "The request names ME as its class teacher" — 0591.
           *
           * The office reads this queue too, as the override
           * `decide_student_leave` has always accepted, so a screen has to be
           * able to head "yours" apart from "waiting on somebody, and you may
           * step in". Merging them invites an administrator to answer a request
           * the class teacher is halfway through.
           */
          is_mine: boolean;
        }[];
      };

      /**
       * The staff-leave queue, with the applicant NAMED — 0585, widened 0591.
       *
       * ── Why any approver screen needs it ─────────────────────────────────
       * `staff` selects behind the `staff` page key and
       * `starting_role_grants()` gives a Teacher none, so a named approver
       * reading `leave_requests` directly gets the dates, the reason and the
       * certificate — and "Unknown staff" where the applicant should be. This
       * definer returns `staff_name` and `staff_sub` for precisely the rows the
       * caller may see, which is what the phone has always read.
       *
       * Caller-scoped: no argument, so it cannot be pointed at a colleague.
       * `actionable` is "the level this request stands on is still open AND it
       * is not the caller's own leave" — exactly what `decide_leave_approval`
       * will accept, so a button drawn from it is a button that works.
       * `is_mine` is "the chain names me, or stands at an `hr` level", which
       * names nobody and is the HR holder's to answer.
       */
      leave_queue_staff: {
        Args: Record<string, never>;
        Returns: {
          id: string;
          staff_id: string;
          /** Null when the staff row has no name on it at all. */
          staff_name: string | null;
          /** "Senior Teacher · Science" — designation and department. */
          staff_sub: string | null;
          leave_type: string;
          start_date: string;
          end_date: string;
          /** `total_days`, which is fractional for a half day. */
          days: number;
          is_half_day: boolean;
          reason: string | null;
          status: string;
          current_level: number | null;
          /** How many levels the chain has, i.e. the "of 3" in "level 2 of 3". */
          levels: number | null;
          actionable: boolean;
          created_at: string;
          is_mine: boolean;
        }[];
      };
      /**
       * The caller's OWN attendance days, bounded by a date range — 0587.
       *
       * ── Why it exists ────────────────────────────────────────────────────
       * `staff_attendance_days` selects behind `can_access('staff')`, the key
       * HR holds to administer the module, and the starting role template
       * gives a Teacher none of it. So reading what the school recorded ABOUT
       * YOU needed the key to read it about everybody — which is why the
       * personal dashboard told a teacher she had no staff record at all.
       *
       * Caller-scoped: there is no staff argument, so it cannot be pointed at
       * a colleague. `iam.current_staff_id()` is the whole of the
       * authorisation.
       */
      my_attendance_days: {
        Args: { p_from: string; p_to: string };
        Returns: {
          /** 'YYYY-MM-DD'. */
          date: string;
          status: string;
          /** 'HH:MM:SS' — when the person was first seen, not every punch. */
          first_in: string | null;
          last_out: string | null;
          late_minutes: number;
          early_minutes: number;
          is_weekly_off: boolean;
          remark: string | null;
          /** How much of a day it came to (0382, 0630). Null is a whole day or not a working day. */
          day_value: number | null;
        }[];
      };

      /**
       * The caller's OWN payslips, from LOCKED cycles only — 0587.
       *
       * Definer because `payroll_items` selects behind the payroll module's
       * key; the row's own `staff_id` is the authorisation. The month and the
       * period come off `payroll_cycles`, which has no self-read arm — which
       * is why `/payroll/payslip/<id>` can show the figures to their owner and
       * not name the month they are for without this.
       *
       * An open cycle is a draft and is not returned: the figures move while
       * it is being worked on, and a draft net pay shown as a payslip is a
       * wrong number told confidently.
       */
      my_payslips: {
        Args: Record<string, never>;
        Returns: {
          id: string;
          cycle_id: string;
          /** The cycle's month, as text — 'YYYY-MM-DD' for its first day. */
          month: string;
          period_start: string | null;
          period_end: string | null;
          cycle_status: string;
          paid_at: string | null;
          working_days: number;
          payable_days: number;
          lop_days: number;
          gross: number;
          deductions: number;
          net: number;
          note: string | null;
        }[];
      };

      my_leave_rules: {
        Args: Record<string, never>;
        Returns: {
          configured: boolean;
          allow_half_day: boolean;
          min_notice_days: number;
          leave_year: number;
        }[];
      };
      /** The chain one person's request would take. 0516 — no policy needed. */
      /**
       * The caller's OWN approval chain, named — 0594.
       *
       * No argument, so it cannot be pointed at a colleague. Use this on any
       * applicant-facing screen: `preview_leave_chain_for` below keeps its
       * `leave_management` guard and raises without it, which the apply form
       * silently read as "nobody has to approve this".
       */
      my_leave_chain: {
        Args: Record<string, never>;
        Returns: {
          level: number;
          strategy: LeaveApproverStrategy;
          approver_id: string | null;
          approver_name: string | null;
          detail: string | null;
        }[];
      };
      preview_leave_chain_for: {
        Args: { p_staff: string };
        Returns: {
          level: number;
          strategy: LeaveApproverStrategy;
          approver_id: string | null;
          approver_name: string | null;
          detail: string | null;
        }[];
      };
      preview_leave_chain: {
        Args: { p_policy: string; p_staff: string };
        Returns: {
          level: number;
          strategy: LeaveApproverStrategy;
          approver_id: string | null;
          approver_name: string | null;
          detail: string | null;
        }[];
      };
      leave_year_bounds: {
        Args: { p_school: string; p_year: number };
        Returns: { starts_on: string; ends_on: string }[];
      };
      /** 'working' | 'holiday' | 'weekly_off'. */
      leave_day_class: { Args: { p_school: string; p_date: string }; Returns: string };
      /** Chargeable days in a range, honouring the school's sandwich rule. */
      count_leave_days: {
        Args: { p_school: string; p_start: string; p_end: string; p_half_day?: boolean };
        Returns: number;
      };
      effective_leave_policy: {
        Args: { p_school: string; p_staff: string; p_date?: string };
        Returns: string | null;
      };
      assign_leave_policy: {
        Args: { p_staff: string; p_policy: string; p_effective_from?: string };
        Returns: LeavePolicyAssignmentRow;
      };
      /** Places everybody with no open assignment on the school default. */
      assign_default_leave_policy: { Args: Record<never, never>; Returns: number };
      /** Writes `entitled` and `carried_forward` only. Safe to re-run. */
      generate_leave_balances: {
        Args: { p_year?: number; p_staff?: string };
        Returns: number;
      };
      /** The only writer of `adjusted`. Signed and additive. */
      adjust_leave_balance: {
        Args: { p_staff: string; p_type: string; p_delta: number; p_year?: number };
        Returns: StaffLeaveBalanceRow;
      };
      submit_leave_request: {
        Args: {
          p_leave_type: string;
          p_start_date: string;
          p_end_date: string;
          p_is_half_day?: boolean;
          p_half_day_session?: string | null;
          p_reason?: string | null;
        };
        Returns: LeaveRequestRow;
      };
      decide_leave_approval: {
        Args: { p_request: string; p_approve: boolean; p_note?: string | null };
        Returns: LeaveRequestRow;
      };
      cancel_leave_request: {
        Args: { p_request: string; p_reason?: string | null };
        Returns: LeaveRequestRow;
      };
      /**
       * Cancel a child's leave request: a pending one any time, an approved one
       * up to and including its first day, taking back the register's
       * pre-filled `leave` rows (0645).
       */
      cancel_student_leave: {
        Args: { p_id: string; p_reason?: string | null };
        Returns: StudentLeaveRequestRow;
      };
      /**
       * The applicant's balance behind each staff leave request the caller may
       * see (the `leave_requests_select` rule), for the approval queues (0645).
       */
      leave_request_balances: {
        Args: { p_ids: string[] };
        Returns: {
          request_id: string;
          counts_toward_balance: boolean;
          entitled: number;
          available: number;
          pending_elsewhere: number;
        }[];
      };
      /**
       * The counts a school-wide attendance report is built from, tallied in
       * the database because PostgREST caps a response at 1000 rows and a month
       * is several thousand. Returns counts, never percentages — see 0086.
       *
       * Typed as `unknown` on purpose: the shape is asserted at the call site
       * in `features/attendance/reports.ts`, which is the only reader and the
       * place that documents the payload.
       */
      attendance_month_facts: {
        Args: {
          p_from: string;
          p_to: string;
          p_school_id?: string | null;
          /**
           * The academic year to count, or null for every year — 0546. The
           * window of dates does not imply it: two sessions may overlap, and
           * a school preparing next year marks days in a session the reader
           * has not selected. The `staff` half of the payload ignores this,
           * because `staff_attendance_days` has no session to be filed under.
           */
          p_session_id?: string | null;
        };
        Returns: unknown;
      };
      attendance_consecutive_absences: {
        Args: {
          p_from: string;
          p_to: string;
          p_min_days?: number;
          p_school_id?: string | null;
          /** See `attendance_month_facts.p_session_id` — 0546. */
          p_session_id?: string | null;
        };
        Returns: unknown;
      };
      /**
       * Mark everyone who never punched as absent for a day that is over.
       * Returns how many absences were written. See 0086 for why this is a
       * call and not a trigger.
       */
      close_attendance_day: {
        Args: {
          p_date: string;
          p_class_name?: string | null;
          p_section?: string | null;
          /**
           * The academic year to sweep — 0546. Defaulted in SQL so earlier
           * migrations' own calls still resolve, but `closeDaySchema` makes it
           * required of the application: this call WRITES, and a class name
           * repeats across years, so an unscoped sweep invents absences in a
           * year the child has not started.
           */
          p_session_id?: string | null;
        };
        Returns: number;
      };
      /**
       * Declare a day a holiday for the children — 0612. Returns how many
       * register rows were written. A child a terminal saw that day is skipped
       * rather than overwritten, so the count can legitimately be lower than
       * the roll, and zero on a day every child punched.
       */
      mark_attendance_holiday: {
        Args: {
          p_date: string;
          /** Null is every class. A school-wide holiday sends neither this nor the section. */
          p_class_name?: string | null;
          p_section?: string | null;
          /** The academic year being declared on — 0546's rule, same reason. */
          p_session_id?: string | null;
        };
        Returns: number;
      };
      /**
       * Ask a terminal to re-upload what it holds (`check`), or to describe
       * itself (`info`). Returns the queued command's number. The device does
       * not act until its next poll — see 0090 for why nothing here is a call.
       */
      queue_biometric_command: {
        Args: { p_device: string; p_kind: 'check' | 'info' };
        Returns: number;
      };
      /**
       * Queue every mapped person onto one terminal, or all of them when
       * `p_device` is null. Returns how many commands were queued.
       */
      push_biometric_roll: {
        Args: { p_device: string | null };
        Returns: number;
      };
      /**
       * Send one person again and ask the terminals what they actually hold
       * for that PIN. Returns how many push commands were queued.
       */
      resync_biometric_person: {
        Args: { p_enrolment: string };
        Returns: number;
      };
      /**
       * Reboot a terminal, set its clock, or erase it — the three that are not
       * routine, kept behind their own grant. See 0097.
       */
      queue_biometric_admin_command: {
        Args: { p_device: string; p_kind: 'reboot' | 'set_clock' | 'clear_users' };
        Returns: number;
      };
      /**
       * Queue every stored fingerprint and face that this terminal is missing
       * but another one holds — the replacement-unit case. Only PINs a current
       * enrolment claims are restored. Returns how many templates were queued.
       */
      restore_biometric_templates: {
        Args: { p_device: string };
        Returns: number;
      };
      /**
       * Bring every person down to the school's fingerprint limit — one finger
       * each by default — queueing the removal of the surplus to the terminal
       * that holds it. Faces are untouched. `p_device` null means every
       * terminal. Returns how many templates were removed. See 0265.
       */
      enforce_fingerprint_limit: {
        Args: { p_device?: string | null };
        Returns: number;
      };
      /**
       * Enrol everybody the sync rule covers who is not on the terminals yet,
       * allocating each a free PIN. `p_group` overrides the saved rule for this
       * call; `p_all` runs it against the whole active roll. See 0264.
       */
      sync_biometric_staff: {
        Args: { p_group?: string | null; p_all?: boolean };
        Returns: { added: number; already: number; devices: number; queued: number };
      };
      /**
       * The lowest PIN free on both this school's enrolments and on what the
       * hardware reports holding. Allocated rather than typed since 0264.
       */
      next_biometric_pin: {
        Args: { p_school: string };
        Returns: string;
      };
      current_role: { Args: Record<never, never>; Returns: string | null };
      is_super_admin: { Args: Record<never, never>; Returns: boolean };
      is_school_admin: { Args: Record<never, never>; Returns: boolean };
      can_access: { Args: { p_page_key: string; p_need_edit?: boolean }; Returns: boolean };
      can_do: { Args: { p_page_key: string; p_action?: string }; Returns: boolean };
      apply_permission_group: {
        Args: { p_role_id: string; p_group_id: string; p_replace?: boolean };
        Returns: number;
      };
      school_by_code: {
        Args: { p_code: string };
        Returns: Array<
          Pick<
            SchoolRow,
            'id' | 'name' | 'code' | 'logo_url' | 'address' | 'phone' | 'email' | 'board'
          >
        >;
      };
      next_tc_no: { Args: { p_school_id: string }; Returns: string };
      grade_for: { Args: { p_school_id: string; p_percent: number }; Returns: string | null };
      next_admission_number: { Args: { p_school_id: string; p_kind: string }; Returns: string };
      /** Which receipt template applies to a class — the single copy of that rule. */
      receipt_template_for: {
        Args: { p_school_id: string; p_class_id: string | null; p_fee_type?: string | null };
        Returns: string | null;
      };
      next_fee_receipt_no: {
        Args: { p_school_id: string; p_class_id: string | null; p_fee_type?: string | null };
        Returns: string;
      };
      /**
       * The gateway and bank one billable line settles into.
       *
       * Returns zero or one row: zero when nothing is routed, which the caller
       * treats as "use the school default" rather than as an error.
       */
      resolve_payment_route: {
        Args: {
          p_school_id: string;
          p_session_id: string;
          p_class_id: string | null;
          p_fee_type: string | null;
          p_installment: string | null;
        };
        Returns: {
          /** Null when the route names only a bank — see migration 0268. */
          gateway_id: string | null;
          bank_account_id: string | null;
          route_id: string;
        }[];
      };
      /**
       * Merchant accounts as a picker needs them.
       *
       * Exists because the routing screen answers to `fees` while the gateway
       * table answers to `integrations` — a bursar must be able to NAME an
       * account without being able to read its keys. Never returns `secrets`.
       */
      payment_gateway_options: {
        Args: Record<string, never>;
        Returns: {
          id: string;
          name: string;
          provider: string;
          is_active: boolean;
          bank_account_id: string | null;
        }[];
      };
      /**
       * Settlement destinations as the banking screen needs them.
       *
       * The same door `payment_gateway_options` opens, one level down: a bursar
       * mapping a fee to a bank must be able to SEE that the bank has a live
       * destination attached, without holding the merchant account it belongs
       * to. Carries no credentials.
       */
      payment_linked_account_options: {
        Args: Record<string, never>;
        Returns: {
          id: string;
          gateway_id: string;
          bank_account_id: string;
          name: string;
          provider_account_id: string;
          status: 'pending' | 'active' | 'suspended';
          is_active: boolean;
        }[];
      };
      /**
       * A tenant's bank accounts, for the platform console — see migration 0311.
       *
       * Operators have no `school_id`, so `bank_accounts_select` (which requires
       * `school_id = current_school_id()`) admits nothing for them and the
       * master console rendered every tenant as having no accounts. Authorised
       * by `is_super_admin()` INSIDE the function: `p_school` selects which
       * tenant to read, it does not authorise reading one.
       */
      tenant_bank_accounts: {
        Args: { p_school: string };
        Returns: {
          id: string;
          name: string;
          account_number: string | null;
          ifsc: string | null;
          is_default: boolean;
          is_active: boolean;
          archived_at: string | null;
        }[];
      };
      /**
       * Create or edit one of a tenant's bank accounts — see migration 0313.
       *
       * `p_id` null inserts. Authorised by `is_super_admin()` inside the
       * function; an update is additionally scoped by school, so a stale form
       * cannot reach a neighbouring tenant's row. Enforces one default per
       * school, matching what the school's own screen does in app code.
       */
      tenant_save_bank_account: {
        Args: {
          p_school: string;
          p_id: string | null;
          p_name: string;
          p_account_number?: string | null;
          p_ifsc?: string | null;
          p_branch?: string | null;
          p_is_default?: boolean;
          p_is_active?: boolean;
        };
        Returns: string;
      };
      /**
       * Retire a tenant's bank account from the master console (0313).
       *
       * Archives rather than deletes, and REFUSES while a live linked
       * settlement account still pays into it — a destination goes on receiving
       * whatever this system calls the bank.
       */
      tenant_archive_bank_account: {
        Args: { p_school: string; p_id: string };
        Returns: void;
      };
      /** Removes a school and everything cascading from it, past the fee guards. */
      purge_school: { Args: { p_school: string }; Returns: void };
      /** The same ranking as receipt_template_for, for any fee document kind. */
      fee_document_template_for: {
        Args: { p_school_id: string; p_class_id: string | null; p_kind: string };
        Returns: string | null;
      };
      /**
       * Superseded by `next_document_no` in 0084, which counts forward instead
       * of counting rows. Kept because the old letters table still carries the
       * numbers it issued.
       */
      next_letter_no: {
        Args: { p_school_id: string; p_template_name: string; p_class_name: string };
        Returns: string;
      };
      /** People holding the approve grant on one page. See 0087. */
      approval_candidates: {
        Args: { p_school_id: string; p_page_key: string };
        Returns: { id: string; full_name: string | null; email: string | null; is_admin: boolean }[];
      };
      /**
       * 0563. Does this caller answer for every class's marks — an
       * administrator, or the exam cell holding `exams:approve`?
       */
      exam_keys_whole_school: {
        Args: Record<string, never>;
        Returns: boolean;
      };
      /** 0563. May this caller key this subject, for this section? */
      exam_may_key: {
        Args: { p_map_id: string; p_section_id: string | null };
        Returns: boolean;
      };
      /** 0563. The same question for the signature, read from the school's mode. */
      exam_may_approve: {
        Args: { p_map_id: string; p_section_id: string | null };
        Returns: boolean;
      };
      /**
       * 0565. The caller's own `staff.id`, or null.
       *
       * `staff` answers to the `staff` page key, so a teacher granted only
       * Examinations cannot read their own employee row — and that id is what
       * `sections.class_teacher_id` is compared against.
       */
      exam_my_staff_id: {
        Args: Record<string, never>;
        Returns: string | null;
      };
      /** 0565. Who holds these sections — names only, for a "waiting on" line. */
      exam_section_signers: {
        Args: { p_section_ids: string[] };
        Returns: { section_id: string; staff_id: string; full_name: string }[];
      };
      /**
       * 0564. What the CALLER teaches, and the sections they hold.
       *
       * No argument on purpose — it cannot be asked about anybody else. It
       * exists because `class_subjects` and `sections` answer to the `subjects`
       * and `classes` page keys, so a teacher holding only Examinations reads
       * nothing from them and their own timetable came back empty.
       */
      exam_my_scope: {
        Args: Record<string, never>;
        Returns: {
          kind: 'allocation' | 'section';
          id: string;
          class_id: string;
          section_id: string | null;
        }[];
      };
      /**
       * The ceiling on what one person may give away, or no rows (0336).
       *
       * No rows is "unlimited": the restriction is opt-in, so somebody in no
       * group — which is everybody until a school opens the screen — is
       * unaffected.
       */
      fee_discount_ceiling: {
        Args: { p_profile: string; p_session: string | null };
        Returns: {
          limit_name: string;
          max_amount: number | string | null;
          max_percent: number | string | null;
        }[];
      };
      /** The people a school routes one act to, or an empty array. See 0087. */
      approval_route: {
        Args: { p_school_id: string; p_action: string };
        Returns: string[];
      };
      /**
       * The one allocator behind every document number. Consumes the counter,
       * so nothing that merely displays a number may call it — see
       * `preview_series_no`. See 0089.
       */
      next_series_no: {
        Args: {
          p_school_id: string;
          p_doc_type: NumberSeriesDocType;
          p_template?: string | null;
          p_class?: string | null;
          /**
           * 0094's four extra arguments. Supply ALL of them or NONE: two
           * functions of this name exist, and PostgREST picks between them by
           * the argument names given, so a partial set resolves to the
           * four-argument one and the fee dimensions are silently dropped.
           */
          p_fee_type?: string | null;
          p_fee_category?: string | null;
          p_template_id?: string | null;
          p_class_id?: string | null;
        };
        Returns: string;
      };
      /** What `next_series_no` would return, without taking it. See 0089, 0094. */
      preview_series_no: {
        Args: {
          p_school_id: string;
          p_doc_type: NumberSeriesDocType;
          p_template?: string | null;
          p_class?: string | null;
          /** All four, or none — see `next_series_no`. */
          p_fee_type?: string | null;
          p_fee_category?: string | null;
          p_template_id?: string | null;
          p_class_id?: string | null;
          /**
           * The academic year the document belongs to (0505). Selects the
           * nine-argument overload, which resolves a run targeted at one year
           * — the allocator has taken this since 0241 and the preview could
           * not, so the two could name different runs.
           */
          p_session_id?: string | null;
        };
        Returns: string;
      };
      /**
       * The highest number already issued of one kind, under a prefix and
       * width. Zero when none — and zero for a prefix carrying a token, which
       * spans more than one run. See 0089.
       */
      series_highest_issued: {
        Args: {
          p_school_id: string;
          p_doc_type: NumberSeriesDocType;
          p_prefix: string;
          p_suffix: string;
          p_pad: number;
        };
        Returns: number;
      };
      /**
       * Number a fee certificate and record it in the register, in one
       * transaction — so a counter can never move without a row saying what it
       * moved for. Definer, so a school that grants `print` without `edit` can
       * still produce the document its cashier prints today. See 0093.
       */
      issue_fee_certificate_no: {
        Args: {
          p_student_id: string;
          p_kind: 'fee_paid_certificate' | 'fee_due_certificate';
          p_template_id: string | null;
          p_template_name: string | null;
        };
        Returns: string;
      };
      /**
       * What ONE run will produce next, asked by its id.
       *
       * `preview_series_no` answers "what will this document get", which is the
       * wrong question on a settings screen: there the school is looking at a
       * run it has just described, and a run with no targets yet matches no
       * document that could be invented for it. See 0094.
       */
      preview_series_run: {
        Args: {
          p_series_id: string;
          p_template: string | null;
          p_class: string | null;
          p_fee_type: string | null;
          p_fee_category: string | null;
        };
        Returns: string | null;
      };
      /**
       * Designs, classes, fee heads and student fee categories a run may be
       * pointed at. Definer, because the numbering screen holds `settings` and
       * these are read under `academics` and `fees`. See 0094.
       */
      numbering_target_options: {
        Args: { p_school_id: string };
        Returns: {
          kind: NumberSeriesTargetKind;
          id: string;
          name: string;
          detail: string | null;
        }[];
      };
      /**
       * The named runs a design of one kind may be put on, and what each would
       * produce for it. The mirror of `numbering_target_options`, read from the
       * design's side: definer, and gated on the grant that design's own
       * gallery answers to rather than on `settings`. See 0101.
       */
      template_number_runs: {
        Args: { p_school_id: string; p_kind: TemplateKind; p_template_id?: string | null };
        Returns: {
          id: string;
          name: string;
          sort_order: number;
          preview: string | null;
          /** How many OTHER things the run claims — designs, classes, fee heads. */
          claims: number;
        }[];
      };
      /** Which named run currently claims each design of one kind. See 0101. */
      template_number_claims: {
        Args: { p_school_id: string; p_kind: TemplateKind };
        Returns: { template_id: string; series_id: string; series_name: string }[];
      };
      /**
       * Put one design on one named run, or back on the default run with null.
       * Writes the same `number_series_targets` row the numbering screen
       * writes, so the two screens cannot disagree. See 0101.
       */
      set_template_series: {
        Args: { p_template_id: string; p_series_id: string | null };
        /** The run's name, or null where the design was returned to the default. */
        Returns: string | null;
      };
      /**
       * Which series numbers a design of this kind — the SQL copy of
       * SERIES_FOR_TEMPLATE_KIND. Called by G14 to prove the two agree. See 0101.
       */
      template_series_doc_type: {
        Args: { p_kind: TemplateKind };
        Returns: NumberSeriesDocType | null;
      };
      /**
       * The page grant a design of this kind answers to — the SQL copy of
       * PAGE_FOR_KIND. Called by G14 to prove the two agree. See 0101.
       */
      template_page_key: { Args: { p_kind: TemplateKind }; Returns: string };
      /**
       * Every design the school holds, for the numbering screen to say which
       * papers each series numbers. Definer, because that screen is reached
       * with `settings` and the designs are read under `admission_forms` or
       * `fees`. See 0093.
       */
      numbering_designs: {
        Args: { p_school_id: string };
        Returns: { kind: TemplateKind; name: string; is_active: boolean }[];
      };
      /** The active academic session as a school writes it: `2025-26`. */
      school_session_token: { Args: { p_school_id: string }; Returns: string };
      /**
       * The next number in a raw counter series, consumed atomically (0084).
       *
       * Nothing in the application calls it since 0089: a caller passing its
       * own series key and prefix is a second copy of a formatting rule, which
       * is what let letters and staff letters drift apart from every other
       * number in the product. Use `next_series_no` — it takes a document type
       * and reads the school's configuration. This stays declared because the
       * function is still there and the numbers it issued are still in use.
       */
      next_document_no: {
        Args: { p_school_id: string; p_series: string; p_prefix: string; p_pad?: number };
        Returns: string;
      };
      confirm_admission: {
        Args: {
          p_enquiry_id: string;
          p_admission_no: string;
          p_section?: string | null;
          p_session_id?: string | null;
          p_date_of_admission?: string | null;
          /** 0499. The price list the child joins; the RPC refuses without one
           *  wherever the school has any category configured. */
          p_fee_category_id?: string | null;
        };
        Returns: string;
      };
      promote_students: {
        Args: {
          p_student_ids: string[];
          p_to_session_id: string;
          p_to_class_name: string;
          /* --- 0103 --- */
          p_kind?: PromotionKind;
          p_reason?: string | null;
        };
        Returns: number;
      };
      /* --- 0625 whole-school promotion --- */
      promote_school: {
        Args: {
          p_from_session_id: string;
          p_to_session_id: string;
          p_plan: SchoolPromotionPlanEntry[];
          p_kind?: PromotionKind;
          p_reason?: string | null;
        };
        Returns: PromoteSchoolResult;
      };
      /* --- 0626 whole-school undo --- */
      preview_school_revert: {
        Args: { p_session_id: string };
        Returns: SchoolRevertPreview;
      };
      revert_school: {
        Args: { p_session_id: string; p_classes: string[] };
        Returns: RevertSchoolResult;
      };

      /* --- 0103 provisional promotion --- */
      clear_provisional_promotions: {
        Args: { p_student_ids: string[]; p_note?: string | null };
        Returns: number;
      };
      /**
       * Undoes a promotion. Never fails the batch: children holding records in
       * the new year are reported back rather than deleted along with them.
       */
      revert_promotions: {
        Args: { p_student_ids: string[] };
        Returns: RevertPromotionsResult;
      };
      /* --- 0275 fee arrears carry forward --- */
      /**
       * Every `students` row that is the same child, walked both ways along
       * `promoted_from_id`. One round trip instead of one per year — see the
       * migration for why both directions are needed.
       */
      student_lineage: {
        Args: { p_student_id: string };
        Returns: Array<{ id: string; academic_session_id: string | null }>;
      };
      /**
       * The student's fee wallet, opened on first use (0281).
       *
       * A function rather than "insert one first" because three triggers and
       * two server actions all need the same answer, and `on conflict` makes it
       * safe for two windows to ask at once.
       */
      student_wallet_id: {
        Args: { p_school: string; p_student: string; p_actor?: string | null };
        Returns: string;
      };
      /**
       * Move a balance from one student's wallet to another's, as one act
       * (0286).
       *
       * A function and not two inserts from the action, because both lines have
       * to be written together or neither: the failure mode of a gap between
       * them is a family's money that has left one wallet and arrived nowhere.
       * Returns the shared `transfer_id`.
       */
      transfer_student_wallet: {
        Args: {
          p_school: string;
          p_from: string;
          p_to: string;
          p_amount: number;
          p_note: string;
          p_actor: string | null;
          p_session?: string | null;
        };
        Returns: string;
      };
      dashboard_stats: { Args: { p_session_id?: string | null }; Returns: DashboardStats };
      seed_school_defaults: { Args: { p_school_id: string }; Returns: undefined };

      /* --- 0010 tenant settings --- */
      seed_tenant_settings: { Args: { p_school_id: string }; Returns: undefined };
      school_by_subdomain: {
        Args: { p_subdomain: string };
        Returns: Array<
          Pick<
            SchoolRow,
            'id' | 'name' | 'code' | 'logo_url' | 'address' | 'phone' | 'email' | 'board'
          >
        >;
      };
      record_usage: { Args: { p_kind: UsageKind; p_count?: number }; Returns: undefined };
      usage_remaining: { Args: { p_kind: UsageKind }; Returns: number };

      /* --- 0011 audit trail --- */
      exam_publish: {
        Args: {
          p_exam_id: string;
          p_class_id: string;
          p_section_id?: string | null;
          p_publish?: boolean;
          p_reason?: string | null;
          p_template_id?: string | null;
          /** Empty means now. A past time is refused by the function (0140). */
          p_release_at?: string | null;
          /**
           * When the card stops being readable in the portal (0572). Empty
           * means for ever, which is what a report card usually is. A time
           * already past is refused — it would write a publication that reads
           * `published` on the office's screen and shows the families nothing.
           */
          p_release_until?: string | null;
        };
        Returns: string;
      };
      /**
       * Every family to tell about one publication, one row per guardian per
       * child. Tenant-scoped and permission-gated inside the function, which is
       * why the sender does not build this list itself.
       */
      exam_publication_recipients: {
        Args: { p_exam_id: string; p_class_id: string; p_section_id?: string | null };
        Returns: {
          student_id: string;
          student_name: string;
          admission_no: string | null;
          guardian_name: string | null;
          phone: string | null;
          email: string | null;
          profile_id: string | null;
          /** Whether this child's card is actually visible yet. */
          released: boolean;
        }[];
      };
      /**
       * One child's own line out of the class result, for a family login.
       *
       * `exam_results` is staff-only since 0140 — it returns the whole class and
       * used to be callable by anyone signed in. This is the family's doorway
       * onto the same arithmetic, narrowed to their own child.
       */
      my_child_result_summary: {
        Args: { p_student_id: string; p_exam_id: string };
        Returns: {
          exam_id: string;
          subjects_counted: number;
          subjects_failed: number;
          total: number | null;
          out_of: number | null;
          percent: number | null;
          grade: string | null;
          grace_marks: number | null;
          result_status: string | null;
          rank: number | null;
          rank_of: number | null;
        }[];
      };
      /**
       * One child's lines with what a CARD needs and a list does not — each
       * subject's scale, pass mark and whether it counts toward the total (0141).
       */
      my_child_result_lines: {
        Args: { p_student_id: string; p_exam_id: string };
        Returns: {
          subject: string;
          sort_order: number;
          max_marks: number;
          marks_obtained: number | null;
          is_absent: boolean;
          pass_marks: number | null;
          graded: boolean;
          scale_id: string | null;
          /** A grade entered by hand (0193). Null means "derive it from the percentage". */
          grade: string | null;
        }[];
      };
      /** The school's grading scales, so a family can read its own child's grade. */
      my_grade_bands: {
        Args: Record<string, never>;
        Returns: {
          scale_id: string;
          scale_name: string;
          is_default: boolean;
          grade: string;
          /** Null on an ordinal band (0192) — it covers no range of marks. */
          min_percent: number | null;
          max_percent: number | null;
        }[];
      };
      /** The card design the school stamped on this publication (0140 §5). */
      my_child_report_design: {
        Args: { p_student_id: string; p_exam_id: string };
        Returns: {
          template_id: string;
          name: string;
          page_size: PageSize;
          html: string;
          show_marks: boolean;
          show_grade: boolean;
          show_rank: boolean;
          show_result: boolean;
        }[];
      };
      /*
        0567 — the six doors the family's own report card reads. Each serves
        BOTH audiences (staff on `exams`, a family on their own released child),
        so the office's card and the portal's cannot be given different answers
        by a later edit to one of them.
      */
      my_child_card_components: {
        Args: { p_student_id: string; p_exam_id: string };
        Returns: {
          subject: string;
          sort_order: number;
          component_id: string;
          component_name: string;
          serial_no: number;
          max_marks: number;
          /** Null where the component has not been keyed yet — not a nought. */
          marks_obtained: number | null;
          grade: string | null;
          presence: string;
          /** Null on a component with no rubrics, which is every marks card. */
          rubric_id: string | null;
          rubric_name: string | null;
          rubric_serial: number | null;
          rubric_grade: string | null;
        }[];
      };
      my_child_card_terms: {
        Args: { p_student_id: string; p_exam_id: string };
        Returns: {
          term_name: string;
          sort_order: number;
          percent: number | null;
          grade: string | null;
          result_status: string | null;
          rank: number | null;
          rank_of: number;
          /** The class-section's average that term — an aggregate, not a roll. */
          class_percent: number | null;
        }[];
      };
      my_child_card_assessments: {
        Args: { p_student_id: string; p_exam_id: string };
        Returns: {
          exam_id: string;
          exam_name: string;
          term_name: string;
          term_order: number;
          exam_order: number;
          /** What a mark here is worth on the card — the group's `converts_to`. */
          scale: number | null;
          /** Null where nobody has sat it: nought out of nought is not a result. */
          total: number | null;
          out_of: number | null;
          percent: number | null;
          grade: string | null;
          result_status: string | null;
        }[];
      };
      my_child_card_assessment_lines: {
        Args: { p_student_id: string; p_exam_id: string };
        Returns: {
          exam_id: string;
          subject: string;
          sort_order: number;
          marks_obtained: number | null;
          max_marks: number;
          is_absent: boolean;
          grade: string | null;
          scale_id: string | null;
          /** A co-scholastic subject: the grade IS the answer, there is no mark. */
          grade_only: boolean;
        }[];
      };
      my_child_card_attendance: {
        Args: { p_student_id: string; p_exam_id: string };
        Returns: {
          present_days: number;
          absent_days: number;
          leave_days: number;
          working_days: number;
        }[];
      };
      my_child_card_subject_stats: {
        Args: { p_student_id: string; p_exam_id: string };
        Returns: {
          subject: string;
          class_percent: number | null;
          highest_mark: number | null;
        }[];
      };
      exam_result_published: {
        Args: { p_exam_id: string; p_student_id: string };
        Returns: boolean;
      };
      exam_save_remark: {
        Args: {
          p_exam_id: string;
          p_student_id: string;
          p_remark_type: ExamRemarkKind;
          p_text: string;
          p_subject_map_id?: string | null;
        };
        Returns: string;
      };
      exam_current_remarks: {
        Args: { p_exam_id: string; p_student_id: string };
        Returns: ExamCurrentRemark[];
      };
      exam_results: {
        Args: { p_exam_id: string; p_class_id: string; p_section_id?: string | null };
        Returns: ExamResultRow[];
      };
      exam_subject_ranks: {
        Args: { p_exam_id: string; p_class_id: string; p_section_id?: string | null };
        Returns: ExamSubjectRankRow[];
      };
      exam_term_results: {
        Args: { p_term_id: string; p_class_id: string; p_section_id?: string | null };
        Returns: ExamTermResultRow[];
      };
      exam_final_results: {
        Args: { p_session_id: string; p_class_id: string; p_section_id?: string | null };
        Returns: ExamFinalResultRow[];
      };
      exam_eval_formula: {
        Args: { p_formula: string; p_vars: Json };
        Returns: number | null;
      };
      /**
       * Moves a student to another fee category and re-attaches every payment
       * they have made to the new price list, refunding whatever it has no room
       * for — all in one transaction. See 0274.
       */
      apply_fee_category_reallocation: {
        Args: {
          p_student: string;
          p_to_category: string | null;
          p_allocations?: Json;
          p_refunds?: Json;
          p_lines?: Json;
          p_totals?: Json;
          p_reason?: string | null;
          p_refund_status?: string;
          p_refund_mode?: string;
          p_refund_reason?: string | null;
        };
        /** `{ change_id, refunds: [{ id, refund_no, amount }] }`. */
        Returns: Json;
      };
      /** One receipt per student at a time, lapsing after 60s — see 0682. */
      claim_fee_collection_lock: {
        Args: { p_student: string };
        Returns: boolean;
      };
      release_fee_collection_lock: {
        Args: { p_student: string };
        Returns: undefined;
      };
      record_fee_due_date_change: {
        Args: {
          p_installment: string;
          p_previous_due_start: string;
          p_previous_due_end: string;
          p_reason?: string | null;
        };
        /** Null when the dates did not actually move — see 0273. */
        Returns: string | null;
      };
      log_audit: {
        Args: {
          p_action: AuditAction;
          p_entity_type: string;
          p_entity_id?: string | null;
          p_entity_label?: string | null;
          p_before?: Json | null;
          p_after?: Json | null;
          p_summary?: string | null;
          p_ip?: string | null;
          p_user_agent?: string | null;
          /** The school the change is about. Platform operators only — 0147. */
          p_school_id?: string | null;
        };
        Returns: string | null;
      };
      log_activity: {
        Args: {
          p_action: ActivityAction;
          p_page_key?: string | null;
          p_detail?: string | null;
          p_meta?: Json | null;
          p_ip?: string | null;
          p_user_agent?: string | null;
        };
        Returns: string | null;
      };
      log_chat_activity: {
        Args: {
          p_conversation_id?: string | null;
          p_event_type?: string | null;
          p_entity_id?: string | null;
          p_entity_label?: string | null;
          p_meta?: Json | null;
        };
        Returns: string | null;
      };
      /* --- 0345 error reporting --- */
      record_app_error: {
        Args: {
          p_source: AppErrorSource;
          p_message: string;
          p_route?: string | null;
          p_url?: string | null;
          p_digest?: string | null;
          p_stack?: string | null;
          p_context?: Json | null;
          p_user_agent?: string | null;
          p_ip?: string | null;
        };
        /** Null when there was nothing worth recording. Never throws. */
        Returns: string | null;
      };
      purge_app_errors: { Args: { p_days?: number }; Returns: number };

      /* --- 0619 the assistant --- */
      // Counts one of the caller's OWN notes as used. The row id is not the
      // authorisation — see the function's comment in 0619.
      assistant_memory_used: { Args: { p_id: string; p_at?: string }; Returns: undefined };

      record_login: {
        Args: {
          p_email: string;
          p_status: LoginStatus;
          p_school_code?: string | null;
          p_reason?: string | null;
          p_ip?: string | null;
          p_user_agent?: string | null;
          p_device_id?: string | null;
        };
        Returns: undefined;
      };
      touch_device: {
        Args: {
          p_device_id: string;
          p_label?: string | null;
          p_platform?: string | null;
          p_ip?: string | null;
          p_user_agent?: string | null;
        };
        Returns: undefined;
      };
      revoke_device: { Args: { p_device_row_id: string }; Returns: undefined };

      /* --- 0012 notifications --- */
      notify_users: {
        Args: {
          p_user_ids: string[];
          p_title: string;
          p_body?: string | null;
          p_kind?: NotificationKind;
          p_category?: string | null;
          p_link?: string | null;
          p_entity_type?: string | null;
          p_entity_id?: string | null;
        };
        Returns: number;
      };
      notify_role: {
        Args: {
          p_role?: string | null;
          p_role_id?: string | null;
          p_title?: string;
          p_body?: string | null;
          p_kind?: NotificationKind;
          p_category?: string | null;
          p_link?: string | null;
          p_entity_type?: string | null;
          p_entity_id?: string | null;
        };
        Returns: number;
      };
      mark_notifications_read: { Args: { p_ids?: string[] | null }; Returns: number };
      unread_notification_count: { Args: Record<never, never>; Returns: number };

      /* --- 0013 global search --- */
      global_search: {
        Args: { p_query: string; p_limit?: number };
        Returns: SearchResult[];
      };

      /* --- 0015 academic setup --- */
      is_working_day: { Args: { p_date: string }; Returns: boolean };
      generate_roll_numbers: {
        Args: {
          p_class_name: string;
          p_section: string;
          p_session_id?: string | null;
          p_order?: RollNumberOrder;
        };
        Returns: number;
      };
      next_employee_no: { Args: { p_prefix?: string }; Returns: string };

      /* --- 0111 student document compliance ---
       *
       * Both aggregates are `security invoker` ON PURPOSE: they read `students`
       * and `student_documents`, whose narrowing policies are the only thing
       * stopping a class teacher counting the whole school. Do not "fix" them
       * to definer to make a permission error go away. */
      student_document_compliance: {
        Args: { p_session_id?: string | null; p_class_name?: string | null };
        Returns: DocumentComplianceRow[];
      };
      /* --- 0253 both masters, for anybody who may see a student ---
       *
       * `security definer` ON PURPOSE, and the mirror image of the note above:
       * `admission_documents` demands the `admissions` grant, which the clerk
       * chasing a birth certificate does not hold. Read straight from the table
       * instead and the child's file shows an empty checklist for exactly the
       * people it is for, with no error to explain why. Carries no per-child
       * data — see 0111. */
      student_document_checklist: {
        Args: Record<string, never>;
        Returns: DocumentChecklistRow[];
      };
      students_missing_document: {
        Args: { p_document_id: string; p_session_id?: string | null; p_class_name?: string | null };
        Returns: MissingDocumentRow[];
      };
      timetable_grid: { Args: { p_section_id: string }; Returns: TimetableGridRow[] };

      /* --- 0033 admission structure ---
       *
       * Both are `security invoker`: RLS decides which classes the caller sees.
       * As definer they would report capacity and merit across every tenant. */
      admission_seat_matrix: {
        Args: { p_session_id?: string | null };
        Returns: SeatMatrixRow[];
      };
      admission_merit_list: {
        Args: { p_class_id?: string | null; p_session_id?: string | null };
        Returns: MeritListRow[];
      };

      /* --- 0035 admission portal ---
       *
       * The whole anon surface. All three are `security definer` and granted to
       * `anon`, so each re-derives what RLS would have enforced: `portal_config`
       * returns nothing for a closed portal, `portal_submit_enquiry` refuses to
       * write into one, and `portal_enquiry_status` needs the reference AND the
       * phone it was submitted with. No table is reachable by `anon` at all. */
      portal_config: { Args: { p_school_id: string }; Returns: PortalConfigRow[] };
      portal_submit_enquiry: {
        Args: { p_school_id: string; p_payload: PortalEnquiryPayload; p_ip_hash?: string | null };
        /** `requires_approval` since 0248 — what the parent may do next. */
        Returns: { reference: string; duplicate: boolean; requires_approval: boolean };
      };
      portal_enquiry_status: {
        Args: { p_school_id: string; p_reference: string; p_phone: string };
        Returns: PortalStatusRow[];
      };

      /* --- 0247 the mobile number is the key ---
       *
       * `portal_enquiry_status` above is the stricter pair and is still what
       * the acknowledgement link uses. These exist because a reference number
       * is a thing to lose, and a parent who has lost theirs was left with the
       * phone call the portal was built to prevent.
       *
       * The trade is stated in the migration and is real: the phone alone now
       * reveals that its owner applied here. What bounds it is that the answer
       * stayed as small as it was, and that every lookup is logged and rate
       * limited — which is why the lookup RETURNS its refusals. A raise would
       * roll back the row the limit is counted from.
       *
       * Writing did NOT get easier. `portal_update_enquiry` still demands the
       * reference as well as the phone, refuses the name, class, phone and
       * session outright, and stops entirely once the school is evaluating or
       * has decided. */
      school_takes_payments_online: { Args: { p_school_id: string }; Returns: boolean };
      portal_school_card: { Args: { p_school_id: string }; Returns: PortalSchoolCardRow[] };
      portal_applications_by_phone: {
        Args: { p_school_id: string; p_phone: string; p_ip_hash?: string | null };
        Returns: PortalPhoneLookup;
      };
      portal_enquiry_form: {
        Args: { p_school_id: string; p_phone: string; p_reference: string };
        Returns: PortalEnquiryFormRow | null;
      };
      portal_update_enquiry: {
        Args: {
          p_school_id: string;
          p_phone: string;
          p_reference: string;
          p_payload: Partial<PortalEnquiryPayload> & {
            /* `| undefined` because a form sends a key for every input it has
             * drawn, answered or not; `JSON.stringify` drops those before the
             * wire and the function reads only the three primitives. */
            custom_fields?: Record<string, string | number | boolean | undefined>;
          };
          /* 0498: which of the two parent-facing forms was on screen. The
           * refusal for an unanswered required box is scoped to that form, so a
           * save is never turned back for a field the parent was not shown. */
          p_form?: 'portal' | 'application';
        };
        Returns: { reference: string; updated: boolean };
      };

      /* --- 0248 the form is a journey ---
       *
       * `portal_journey` is one call on purpose: stage, approval gate, fee and
       * documents render together or the page reads as broken.
       *
       * `portal_record_document` is NOT granted to `anon`. The file itself is
       * written with the service role by a server action that has checked the
       * reference and the phone first — `storage.objects` has no way to know
       * that an anonymous caller is the parent of a given application. */
      portal_submit_application: {
        Args: {
          p_school_id: string;
          p_phone: string;
          p_reference: string;
          p_payload: Partial<PortalEnquiryPayload> & {
            /* `| undefined` because a form sends a key for every input it has
             * drawn, answered or not; `JSON.stringify` drops those before the
             * wire and the function reads only the three primitives. */
            custom_fields?: Record<string, string | number | boolean | undefined>;
          };
          /* 0498 — carried through to `portal_update_enquiry`. */
          p_form?: 'portal' | 'application';
        };
        Returns: { reference: string; advanced: boolean; stage: AdmissionStage };
      };
      /* --- 0250 --- The application form, for the family filling it in.
       *
       * The SAME `form_key = 'application'` layout the office's own screens
       * render. Two lists of fields would drift: a school adding a question in
       * March would find the parents filling it in online never saw it. */
      portal_application_form: { Args: { p_school_id: string }; Returns: FormLayout | null };
      /* --- 0251 --- The family's own copy.
       *
       * This is the gate, and the only thing that decides anything: the render
       * itself runs with the service role, because `document_templates` and
       * `admission_enquiries` are denied to `anon` — correctly — and the
       * permission question has already been answered here. */
      portal_printable: {
        Args: { p_school_id: string; p_phone: string; p_reference: string };
        Returns: PortalPrintableRow | null;
      };
      portal_journey: {
        Args: { p_school_id: string; p_phone: string; p_reference: string };
        Returns: PortalJourney | null;
      };
      portal_record_document: {
        Args: {
          p_school_id: string;
          p_phone: string;
          p_reference: string;
          p_document_id: string;
          p_file_url: string;
        };
        Returns: { name: string; status: DocumentStatus };
      };

      /* --- 0037/0038 the applicant's own sign-in ---
       *
       * `portal_issue_credential` is the one function in this group NOT granted
       * to `anon` — a stranger has no business issuing themselves a login. It
       * returns the passcode exactly once; only a bcrypt hash is stored.
       *
       * `portal_sign_in` RETURNS its refusals rather than raising them. 0037
       * raised, which rolled back the failed-attempt counter in the same
       * transaction, so the lockout could never fire; 0038 is that fix. A
       * refusal is therefore `{ ok: false, message }`, not an error. */
      portal_issue_credential: {
        Args: { p_enquiry_id: string };
        Returns: {
          login_id: string;
          passcode: string;
          student_name: string;
          phone: string | null;
          /** 0046: returned so the school can tell the family when it lapses. */
          email: string | null;
          expires_on: string | null;
        };
      };
      /* --- 0046 --- Approval: the stage move and the login, one transaction. */
      portal_approve_enquiry: {
        Args: { p_enquiry_id: string };
        Returns: {
          login_id: string;
          passcode: string;
          student_name: string;
          phone: string | null;
          email: string | null;
          expires_on: string | null;
        };
      };
      /* --- 0057 --- The payment page.
       *
       * Readable by `anon`, because the whole point is a link a parent can
       * open without an account. Returns nothing once the order is no longer
       * payable, so a paid link cannot be paid twice. `key_id` is the
       * publishable half of the gateway credential — the secret half lives in
       * `secrets` and this function never reads that column. */
      payment_link: {
        Args: { p_order: string };
        Returns: {
          order_id: string;
          amount: number;
          description: string | null;
          student_name: string;
          class_name: string | null;
          school_name: string;
          school_logo: string | null;
          provider: string;
          provider_order_id: string;
          key_id: string | null;
          /** The adapter's own checkout payload. Opaque by design. */
          checkout: Json | null;
          status: string;
        }[];
      };
      /* --- 0049 --- Apply, and be let in.
       *
       * Wraps `portal_submit_enquiry` and, unless the school reviews enquiries
       * first, issues the family their login in the same transaction. `login`
       * is null when approval is required, when the submission folded onto an
       * existing application, or when that application already has one — the
       * screen says which. `portal_issue_credential_raw` is deliberately absent
       * from this list: it is granted to nobody and is not callable from here.
       */
      portal_apply: {
        Args: { p_school_id: string; p_payload: PortalEnquiryPayload; p_ip_hash?: string | null };
        Returns: {
          reference: string;
          duplicate: boolean;
          requires_approval: boolean;
          login: {
            login_id: string;
            passcode: string;
            student_name: string;
            phone: string | null;
            email: string | null;
            expires_on: string | null;
            /** 0052: so a delivery can be filed against the record it belongs to. */
            enquiry_id: string;
          } | null;
        };
      };
      /* --- 0045 --- Readable anonymously: the public form has to tell a
       * parent whether they may carry on or must wait to be approved. */
      portal_requires_approval: { Args: { p_school_id: string }; Returns: boolean };
      portal_sign_in: {
        Args: {
          p_school_id: string;
          p_login_id: string;
          p_secret: string;
          p_ip_hash?: string | null;
        };
        Returns: { ok: boolean; token?: string; message?: string };
      };
      portal_my_application: {
        Args: { p_token: string };
        Returns: PortalApplicationRow[];
      };
      portal_sign_out: { Args: { p_token: string }; Returns: undefined };

      /* --- 0034 custom fields ---
       *
       * All three are `security invoker`, so RLS decides the tenant. `_save`
       * exists because a definition and its placements are one decision and
       * PostgREST cannot put two writes in one transaction: through the client
       * the failure mode is a field saved with no placement, which renders
       * nowhere and gives the administrator nothing to diagnose. */
      custom_fields_for_form: {
        Args: { p_form_keys: FormKey[] };
        Returns: CustomFieldForForm[];
      };
      custom_field_catalog: { Args: Record<never, never>; Returns: CustomFieldCatalogRow[] };
      custom_field_save: {
        Args: {
          p_id: string | null;
          p_field_key: string;
          p_label: string;
          p_field_type: FieldType;
          p_options: string[];
          p_help_text: string | null;
          /** A set since 0244; the singular argument went with the column. */
          p_stakeholders: Stakeholder[];
          p_is_active: boolean;
          p_placements: CustomFieldPlacementInput[];
        };
        Returns: string;
      };

      /* --- 0039 form layout ---
       *
       * `form_layout` returns one JSON object rather than three result sets:
       * a form that painted with its groups but not its overrides would show a
       * visible flash of the wrong arrangement on every load.
       */
      form_layout: {
        Args: { p_form_keys: FormKey[] };
        Returns: FormLayout;
      };
      /**
       * The whole arrangement, in one transaction — 0040 folded custom
       * placements in. Two writers for one order meant an interrupted save
       * could renumber the built-ins and leave the custom fields behind.
       */
      form_layout_save: {
        Args: {
          p_form_key: FormKey;
          p_groups: FormLayoutGroupInput[];
          p_builtins: FormLayoutBuiltinInput[];
          p_custom: FormLayoutCustomInput[];
        };
        Returns: FormLayout & { custom_updated: number };
      };
      /**
       * The public application form's layout, for a caller with no session.
       * `security definer`, gated on the same conditions as `portal_config`.
       */
      portal_form_layout: {
        Args: { p_school_id: string };
        Returns: FormLayout | null;
      };
      form_field_locked: {
        Args: { p_form_key: FormKey; p_source: FieldSource; p_field_key: string };
        Returns: boolean;
      };

      /* --- 0017–0021 IAM spine (phase I-1) ---
       *
       * The `iam` schema is deliberately not exposed over the Data API, so
       * these `public` wrappers are the whole surface the app has onto it.
       * `iam_contract_matrix`, `iam_shadow_report`, `iam_vocabulary`,
       * `iam_legacy_map` and `iam_tree_summary` are service-role only and are
       * called by scripts/ci, never by the application. */
      iam_can: { Args: { p_path: string; p_action?: string }; Returns: boolean };
      /* Returns ONE grouped object, not a set. Migration 0032: the `setof`
       * shape was truncated at PostgREST's 1000-row cap for anyone holding
       * wildcard grants, which silently gave administrators a partial map. */
      iam_my_permissions: {
        Args: Record<never, never>;
        Returns: CompiledPermissionsPayload;
      };
      iam_record_shadow: {
        Args: {
          p_resource_path: string;
          p_action: string;
          p_legacy_says: boolean;
          p_iam_says: boolean;
          p_legacy_page?: string | null;
          p_route?: string | null;
        };
        Returns: undefined;
      };
      iam_contract_matrix: { Args: Record<never, never>; Returns: IamContractRow[] };
      iam_shadow_report: { Args: Record<never, never>; Returns: IamShadowRow[] };
      iam_vocabulary: { Args: Record<never, never>; Returns: IamVocabularyRow[] };
      iam_legacy_map: { Args: Record<never, never>; Returns: IamLegacyMapRow[] };
      iam_tree_summary: { Args: Record<never, never>; Returns: IamTreeSummaryRow[] };

      /* --- 0092 module dashboards ---
       *
       * One per module overview screen. Unlike `dashboard_stats` above these are
       * SECURITY INVOKER, so what they count is what the caller's row-level
       * scope already lets them see. */
      fees_dashboard: { Args: { p_session_id?: string | null }; Returns: FeesDashboard };
      /** 0655: the same board narrowed by date range, class, mode and collector. */
      fees_dashboard_filtered: {
        Args: {
          p_session_id?: string | null;
          p_from?: string | null;
          p_to?: string | null;
          p_class_id?: string | null;
          p_mode?: string | null;
          p_collector?: string | null;
        };
        Returns: FeesDashboard & {
          by_collector: { id: string | null; name: string; n: number; value: number }[];
          applied: {
            from: string | null;
            to: string | null;
            class_id: string | null;
            mode: string | null;
            collector: string | null;
          };
        };
      };
      /** 0655: what the filtered board's filter sheet offers. */
      fees_dashboard_filter_options: {
        Args: { p_session_id?: string | null };
        Returns: {
          classes: { id: string; name: string }[];
          modes: string[];
          collectors: { id: string; name: string }[];
        };
      };
      students_dashboard: { Args: { p_session_id?: string | null }; Returns: StudentsDashboard };
      staff_dashboard: { Args: Record<never, never>; Returns: StaffDashboard };
      attendance_dashboard: {
        Args: { p_session_id?: string | null };
        Returns: AttendanceDashboard;
      };
      admission_dashboard: { Args: { p_session_id?: string | null }; Returns: AdmissionDashboard };
      exams_dashboard: { Args: { p_session_id?: string | null }; Returns: ExamsDashboard };
      inventory_dashboard: { Args: Record<never, never>; Returns: InventoryDashboard };
      /** 0188 — SECURITY INVOKER like every other module dashboard above. */
      library_dashboard: { Args: Record<never, never>; Returns: LibraryDashboard };
      communication_dashboard: {
        /** 0509 — null counts every year, which is what a school with none sees. */
        Args: { p_session_id?: string | null };
        Returns: CommunicationDashboard;
      };
      /* --- 0074 inventory stock ledger --- */
      inventory_adjust_stock: {
        Args: { p_item_id: string; p_store_id: string; p_quantity: number; p_reason: string };
        Returns: string;
      };

      inventory_submit_adjustment: {
        Args: {
          p_store_id: string;
          p_type: string;
          p_reason: string;
          p_date: string;
          p_notes: string | null;
          p_reference: string | null;
          /**
           * Read by `jsonb_array_elements` in 0080 as `item_id`, `quantity`
           * and `reason` — those three keys and no others. Typed as `any[]`
           * until 2026-08-21, which meant a renamed key type-checked and then
           * arrived at the function as null.
           */
          p_items: { item_id: string; quantity: number; reason?: string | null }[];
        };
        Returns: string;
      };

      /* --- 0078 inventory item transfer --- */
      next_inventory_transfer_no: { Args: { p_school_id: string }; Returns: string };
      inventory_create_item_transfer: {
        Args: {
          p_from_store_id: string;
          p_to_store_id: string;
          p_transfer_date: string;
          p_priority: string;
          p_notes?: string | null;
          /** 'draft' or 'pending' only. */
          p_status: string;
          /** Array of { item_id, quantity, unit?, batch_number?, expiry_date?, notes? }. */
          p_items: unknown;
        };
        /** The new transfer's id. */
        Returns: string;
      };
      inventory_update_item_transfer_draft: {
        Args: {
          p_id: string;
          p_from_store_id: string;
          p_to_store_id: string;
          p_transfer_date: string;
          p_priority: string;
          p_notes?: string | null;
          p_status: string;
          p_items: unknown;
        };
        Returns: undefined;
      };
      inventory_transition_item_transfer: {
        Args: { p_id: string; p_action: string; p_reason?: string | null };
        Returns: undefined;
      };

      /* --- 0080 generate barcode --- */
      next_inventory_barcode_value: { Args: { p_school_id: string }; Returns: string };
      inventory_generate_item_barcodes: {
        Args: { p_item_ids: string[]; p_force?: boolean };
        /** { generated: [...], skipped: [...], failed: [...] }, each entry { item_id, code?, barcode?, error? }. */
        Returns: unknown;
      };
      inventory_set_item_barcode: {
        Args: { p_item_id: string; p_barcode_value: string; p_reason?: string | null };
        Returns: undefined;
      };

      /* --- 0085 purchasing --- */
      /**
       * Writes a purchase order and its lines in one transaction. It assigns
       * the PO number itself (from the per-school sequence) and derives
       * subtotal/tax/discount/total from the lines, so neither is an argument:
       * a client that sent its own would only be sending a number the function
       * is about to overwrite. School comes from `current_school_id()`.
       */
      inventory_create_purchase_order: {
        Args: {
          p_store_id: string;
          p_supplier_id: string;
          p_quotation_id: string | null;
          p_requirement_id: string | null;
          p_expected_delivery_date: string | null;
          p_payment_terms: string | null;
          p_delivery_terms: string | null;
          p_reference_number: string | null;
          p_currency: string | null;
          p_notes: string | null;
          /** Array of { item_id, ordered_quantity, unit_price, tax_rate?, discount_amount? }. */
          p_items: unknown;
        };
        /** The new purchase order's id. */
        Returns: string;
      };
      next_inventory_po_number: { Args: { p_school_id: string }; Returns: string };

      /* --- 0154 front office --- */
      next_front_office_number: {
        Args: { p_school_id: string; p_doc_type: 'gate_pass' | 'enquiry' | 'visitor_badge' };
        Returns: string;
      };

      /* --- 0176 discipline & counseling --- */
      next_discipline_number: {
        Args: { p_school_id: string; p_doc_type: 'incident' | 'counseling_case' };
        Returns: string;
      };
      /** Security-definer bridge: incident metadata for a counselor's referral queue, without a `discipline` grant. */
      discipline_referral_queue: {
        Args: Record<string, never>;
        Returns: {
          incident_id: string;
          student_id: string;
          incident_type: string;
          severity: DisciplineSeverity;
          occurred_at: string;
          recommended_note: string | null;
        }[];
      };
      /** Security-definer bridge: case status only, for a verified guardian, never a session row. */
      get_counseling_summary_for_student: {
        Args: { p_student_id: string };
        Returns: {
          case_no: string;
          status: DisciplineCaseStatus;
          opened_at: string;
          closed_at: string | null;
          closure_summary: string | null;
        }[];
      };

      /* --- 0093 student leave --- */
      decide_student_leave: {
        Args: { p_id: string; p_decision: string; p_note?: string | null };
        Returns: undefined;
      };

      /* --- 0095 student portal self-read --- */
      class_teacher_for_student: {
        Args: { p_student_id: string };
        Returns: { id: string; first_name: string; last_name: string | null }[];
      };

      /* --- 0133 parent portal --- */
      /**
       * Derives guardian rows from `students.guardian_phone`, grouping every
       * child that shares a number under one parent. Re-runnable — a second
       * call adds the children admitted since the first and touches nothing
       * else. Requires `accounts.edit`.
       */
      sync_guardians_from_students: {
        Args: { p_school_id?: string | null; p_relations?: GuardianRelation[] };
        Returns: {
          guardians_created: number;
          links_created: number;
          students_skipped: number;
          fathers_created: number;
          mothers_created: number;
          wards_created: number;
          phones_shared: number;
        }[];
      };
      /**
       * The children behind the signed-in portal login — guardian links and
       * 0093's direct `students.profile_id` link, unioned. Empty for everybody
       * who is not a parent or a student, which is what makes it safe to be
       * SECURITY DEFINER.
       */
      my_children: {
        Args: Record<never, never>;
        Returns: {
          id: string;
          first_name: string;
          last_name: string | null;
          admission_no: string | null;
          class_name: string | null;
          section: string | null;
          section_id: string | null;
          class_id: string | null;
          photo_url: string | null;
          roll_no: number | null;
          relation: string;
          is_primary: boolean;
          academic_session_id: string | null;
          session_name: string | null;
          session_start: string | null;
          is_current_session: boolean;
          is_closed: boolean;
        }[];
      };
      /** Creates (or adopts) this school's system Parent role and its defaults. */
      ensure_parent_role: {
        Args: { p_school_id: string };
        Returns: string;
      };
      /**
       * One child's published results, with the exam and subject NAMES that
       * live on tables a family holds no page grant on. Re-applies the same two
       * gates the `exam_marks` policy applies, so it can return nothing the
       * caller could not already read.
       */
      my_child_results: {
        Args: { p_student_id: string };
        Returns: {
          exam_id: string;
          exam_name: string;
          starts_on: string | null;
          published_on: string | null;
          subject_label: string;
          /** Nought on a co-scholastic subject, which is graded and not marked. */
          max_marks: number;
          marks_obtained: number | null;
          is_absent: boolean;
          /** 0352 — the only answer a grade-only subject has. */
          grade: string | null;
          sort_order: number;
        }[];
      };
      my_child_remarks: {
        Args: { p_student_id: string };
        Returns: { exam_id: string; remark_type: string; text: string; version: number }[];
      };
      /**
       * Every SMS, email, WhatsApp and push this school sent the CALLER, newest
       * first (0568). Read by `/parent/messages`.
       *
       * Definer, and it takes no school and no ids — the school is
       * `current_school_id()` and the person is `auth.uid()`, so there is no
       * argument to lie about. `message_log` itself is a staff grant
       * (`communication`), and this is the projection a family may see of their
       * own half of it.
       */
      my_message_history: {
        Args: { p_limit?: number };
        Returns: {
          id: string;
          channel: 'sms' | 'email' | 'push' | 'whatsapp';
          /** sent = the provider accepted it, never that it arrived. */
          status: 'sent' | 'failed' | 'skipped';
          purpose: string;
          /** The address that was dialled — this family's own number or mailbox. */
          recipient: string;
          /** A redacted first line, which for most alerts IS the whole message. */
          preview: string | null;
          error: string | null;
          created_at: string;
          /** Set where the message was one person's copy of a campaign. */
          campaign_id: string | null;
          campaign_title: string | null;
          /** The child the alert was about, where it named one of this login's. */
          about: string | null;
          /**
           * What the office filed the campaign under — "Fee reminder", "PTM"
           * (0589). Null for an automatic alert, which nobody filed, and for
           * every campaign sent before the composer surfaced the tag chips.
           * The portal's message list narrows by it.
           */
          campaign_tag: string | null;
          /**
           * Who pressed Send — the staff member's name, where a person did
           * (0590). Null for an automatic alert, which nobody composed.
           *
           * The detail page shows it as "Sent by": a family opening a circular
           * they did not expect asks who sent it, and `campaign_title` answers
           * what it is and not who it is from.
           */
          campaign_sender: string | null;
        }[];
      };
      /**
       * The staff half of `my_message_history` (0589).
       *
       * Everything this system sent the CALLER — gateway deliveries from
       * `message_log` and in-app alerts from `notifications`, merged, because
       * a person does not have two inboxes. Takes no school and no ids: the
       * school is `current_school_id()` and the person is `auth.uid()`.
       *
       * Not the same question as `my_message_history`, which deliberately
       * refuses staff rows — a circular to a teacher sharing a parent's phone
       * number is the school's internal mail and not that family's. This one
       * resolves its addresses from the `staff` record, which is where a
       * campaign to staff was actually addressed.
       *
       * Read by the phone's Communication inbox.
       */
      my_staff_inbox: {
        Args: { p_limit?: number };
        Returns: {
          id: string;
          /** 'log' — a gateway delivery. 'bell' — an in-app notification. */
          source: 'log' | 'bell';
          channel: 'sms' | 'email' | 'push' | 'whatsapp';
          /** The log's own word, or 'unread'/'read' for a bell row. */
          status: string;
          purpose: string;
          /** The campaign's title, or the notification's. Null for an alert. */
          title: string | null;
          preview: string | null;
          body: string | null;
          tag: string | null;
          /** Where a bell row points. Null for a gateway delivery. */
          link: string | null;
          /** The address that was dialled. Null for a bell row. */
          recipient: string | null;
          error: string | null;
          /** Only a bell row has one: a gateway has no read receipt. */
          read_at: string | null;
          campaign_id: string | null;
          created_at: string;
        }[];
      };
      /**
       * One child's online payment attempts (0340). Definer, because
       * `fee_payment_orders` carries the gateway id, the bank account, the
       * linked account and the raw webhook event — none of which is a family's
       * business. This is the projection they may see.
       */
      my_child_payment_orders: {
        Args: { p_student_id: string };
        Returns: {
          id: string;
          amount: number;
          convenience_fee: number;
          status: string;
          description: string | null;
          provider: string;
          provider_order_id: string | null;
          failure_reason: string | null;
          created_at: string;
          settled_at: string | null;
          receipt_id: string | null;
          receipt_no: string | null;
        }[];
      };
      /** Route, stop and times for one child — `transport_*` is a staff grant. */
      my_child_transport: {
        Args: { p_student_id: string };
        Returns: {
          assignment_id: string;
          route_name: string;
          vehicle_no: string | null;
          stop_name: string;
          landmark: string | null;
          pickup_time: string | null;
          drop_time: string | null;
          direction: string;
          starts_on: string;
          ends_on: string | null;
        }[];
      };
      /**
       * The released date sheets for the caller's children (0580, latched by
       * 0628). Every linked child at once; the portal filters to the one on
       * screen. The mobile app reads the same shape.
       */
      my_exam_timetable: {
        Args: Record<never, never>;
        Returns: {
          student_id: string;
          class_id: string;
          exam_id: string;
          exam_name: string;
          subject_name: string;
          exam_date: string;
          starts_at: string | null;
          ends_at: string | null;
        }[];
      };

      /* --- 0111 chat --- */
      find_or_create_conversation: {
        Args: { p_other_profile_id: string };
        Returns: string;
      };
      mark_conversation_delivered: {
        Args: { p_conversation_id: string };
        Returns: undefined;
      };
      mark_conversation_read: {
        Args: { p_conversation_id: string };
        Returns: undefined;
      };

      /* --- 0116/0117 chat groups --- */
      create_group_conversation: {
        Args: {
          p_name: string;
          p_description: string | null;
          p_member_ids: string[];
          /** 0158 — forces send_policy='admins_only' server-side when true. */
          p_is_broadcast?: boolean | null;
        };
        Returns: string;
      };
      add_group_member: {
        Args: { p_conversation_id: string; p_profile_id: string };
        Returns: undefined;
      };
      remove_group_member: {
        Args: { p_conversation_id: string; p_profile_id: string };
        Returns: undefined;
      };
      set_group_admin: {
        Args: { p_conversation_id: string; p_profile_id: string; p_is_admin: boolean };
        Returns: undefined;
      };
      save_chat_settings: {
        Args: { p_settings: Record<string, boolean> };
        Returns: undefined;
      };
      update_group_conversation: {
        Args: {
          p_conversation_id: string;
          p_name?: string | null;
          p_description?: string | null;
          p_send_policy?: string | null;
          p_add_policy?: string | null;
          p_edit_policy?: string | null;
        };
        Returns: undefined;
      };
      is_conversation_participant: {
        Args: { p_conversation_id: string };
        Returns: boolean;
      };
      is_conversation_admin: {
        Args: { p_conversation_id: string };
        Returns: boolean;
      };

      /* --- 0156 chat monitoring --- */
      is_conversation_monitor: {
        Args: { p_conversation_id: string };
        Returns: boolean;
      };

      /* --- 0385 chat search, scheduling, templates, receipts --- */
      chat_search_messages: {
        Args: { p_query: string; p_limit?: number | null };
        Returns: {
          message_id: string;
          conversation_id: string;
          conversation_kind: 'dm' | 'group';
          group_kind: string | null;
          /** A group's name, or the other side of a DM — the row itself has no name for a DM. */
          conversation_name: string | null;
          sender_id: string;
          sender_name: string | null;
          body: string | null;
          created_at: string;
          total_matches: number;
        }[];
      };

      chat_message_receipts: {
        Args: { p_message_id: string };
        /** `read_at` null means "has not opened the conversation since this was sent" — which is all `conversation_state` can honestly say. */
        Returns: {
          profile_id: string;
          full_name: string;
          role: string;
          is_sender: boolean;
          read_at: string | null;
        }[];
      };

      chat_template_used: {
        Args: { p_template_id: string };
        Returns: undefined;
      };

      /** The sweeper's. Deliberately NOT executable by `authenticated` — it sends on other people's behalf, in every tenant. */
      chat_dispatch_scheduled: {
        Args: { p_limit?: number | null };
        Returns: { scheduled_id: string; message_id: string | null; outcome: string }[];
      };

      /* --- 0384 chat oversight console --- */
      chat_monitored_conversations: {
        Args: { p_search?: string | null; p_limit?: number | null };
        Returns: {
          conversation_id: string;
          kind: 'dm' | 'group';
          group_kind: string | null;
          name: string | null;
          last_message_at: string | null;
          last_message_preview: string | null;
          member_count: number;
          /** Why this conversation is on the caller's list — which assignment (or being an administrator) reached it. */
          reach: 'administrator' | 'school' | 'section' | 'department';
          can_intervene: boolean;
          /** Matches BEFORE the limit, so the screen can say what it is not showing. */
          total_matches: number;
        }[];
      };

      /* --- 0383 chat oversight --- */
      chat_monitor_grants: {
        Args: { p_conversation_id: string };
        /** Every assignment of the CALLER's that reaches this conversation — empty for an administrator, whose reach is not stored as rows. */
        Returns: { monitor_id: string; scope_kind: 'section' | 'department' | 'school'; can_intervene: boolean }[];
      };

      chat_monitor_can_intervene: {
        Args: { p_conversation_id: string };
        Returns: boolean;
      };

      chat_monitor_intervene: {
        Args: { p_conversation_id: string; p_body: string; p_client_token?: string | null };
        /** The message's id — the one just written, or the one a retry with this same token already wrote. */
        Returns: string;
      };

      /* --- 0160 chat --- */
      chat_conversation_send_blocked: {
        Args: { p_conversation_id: string };
        Returns: boolean;
      };

      /* --- 0121 chat group sync --- */
      sync_section_chat_group: {
        Args: { p_section_id: string };
        Returns: undefined;
      };
      sync_department_chat_group: {
        Args: { p_department_id: string };
        Returns: undefined;
      };

      /* --- 0122 chat message actions --- */
      edit_message: {
        Args: { p_message_id: string; p_body: string };
        Returns: undefined;
      };
      delete_message_for_everyone: {
        Args: { p_message_id: string };
        Returns: undefined;
      };
      /** 0379 — a moderator clears a flagged message. Returns its storage paths to sweep. */
      moderate_take_down_message: {
        Args: { p_message_id: string; p_note?: string | null };
        Returns: string[];
      };
      /** 0379 — the few messages either side of a flagged one, for a reader who isn't a participant. */
      moderation_message_context: {
        Args: { p_message_id: string; p_span?: number };
        Returns: {
          id: string;
          body: string | null;
          created_at: string;
          sender_name: string;
          is_target: boolean;
          is_deleted: boolean;
        }[];
      };
      pin_message: {
        Args: { p_conversation_id: string; p_message_id: string };
        Returns: undefined;
      };
      unpin_message: {
        Args: { p_conversation_id: string; p_message_id: string };
        Returns: undefined;
      };

      /* --- 0126 chat mentions/reactions/link previews --- */
      set_message_link_preview: {
        Args: { p_message_id: string; p_link_preview: Json };
        Returns: undefined;
      };

      /* --- 0125 chat permission matrix --- */
      chat_search_contacts: {
        Args: { p_query: string };
        Returns: {
          id: string;
          full_name: string | null;
          role: string;
          avatar_url: string | null;
          last_seen_at: string | null;
        }[];
      };

      /* --- 0300 browsable recipient directory --- */
      chat_directory: {
        Args: { p_query: string; p_group: string | null };
        Returns: {
          id: string;
          full_name: string | null;
          role: string;
          avatar_url: string | null;
          last_seen_at: string | null;
          group_key: string;
        }[];
      };

      /* --- 0404 the parent portal's own, labelled directory --- */
      chat_parent_directory: {
        Args: { p_query: string };
        Returns: {
          id: string;
          full_name: string | null;
          role: string;
          avatar_url: string | null;
          last_seen_at: string | null;
          group_key: string;
          group_label: string;
          detail: string | null;
        }[];
      };

      /* --- 0631 the staff picker's parent rows, and class groups made when asked --- */
      chat_family_directory: {
        Args: {
          p_query: string;
          p_class_id: string | null;
          p_section_id: string | null;
          p_relation: string | null;
          p_limit: number;
        };
        Returns: {
          id: string;
          full_name: string | null;
          role: string;
          avatar_url: string | null;
          last_seen_at: string | null;
          relation: string;
          student_id: string;
          student_name: string;
          class_id: string;
          class_name: string;
          section_id: string;
          section_name: string;
          roll_no: number | null;
          admission_no: string | null;
        }[];
      };
      chat_class_group_overview: {
        Args: Record<string, never>;
        Returns: {
          section_id: string;
          class_id: string;
          class_name: string;
          section_name: string;
          conversation_id: string | null;
          member_count: number;
          parent_count: number;
          teacher_count: number;
          class_teacher_name: string | null;
        }[];
      };
      create_class_chat_groups: {
        Args: { p_section_ids: string[] };
        Returns: { section_id: string; conversation_id: string; created: boolean }[];
      };

      /* --- 0632 a bus route gets a group of its own --- */
      chat_transport_group_overview: {
        Args: Record<string, never>;
        Returns: {
          route_id: string;
          route_name: string;
          route_code: string | null;
          vehicle_label: string | null;
          driver_name: string | null;
          conversation_id: string | null;
          member_count: number;
          student_count: number;
          parent_count: number;
          crew_count: number;
          staff_rider_count: number;
        }[];
      };
      create_transport_chat_groups: {
        Args: { p_route_ids: string[] };
        Returns: { route_id: string; conversation_id: string; created: boolean }[];
      };

      /* --- 0158 broadcast lists --- */
      chat_broadcast_candidates: {
        Args: { p_section_ids: string[]; p_department_ids: string[] };
        Returns: { profile_id: string; full_name: string | null; role: string }[];
      };

      /*
       * --- 0644 tasks ---
       *
       * Every read returns one JSON document whose shape is `Raw*` in
       * `features/tasks/types.ts`; they are typed `Json` here so this file does
       * not import from a feature. The Flutter app calls the same functions by
       * name, so their arguments are a contract.
       */
      task_setup: { Args: Record<string, never>; Returns: Json };
      task_list: {
        Args: {
          p_box?: 'mine' | 'assigned' | 'project' | 'all';
          p_stage?: string | null;
          p_status?: string | null;
          p_priority?: string | null;
          p_project?: string | null;
          p_assignee?: string | null;
          /** A PROFILE id — the creator. */
          p_assigner?: string | null;
          /** `report` (0647): the holder's next update is due today or overdue. */
          p_due?: 'overdue' | 'today' | 'week' | 'none' | 'report' | null;
          p_search?: string | null;
          p_limit?: number;
        };
        Returns: Json;
      };
      /** Null when the task is not the caller's to see. */
      task_detail: { Args: { p_task: string }; Returns: Json };
      task_dashboard: { Args: { p_scope?: 'me' | 'school' }; Returns: Json };
      task_create: {
        Args: {
          p_title: string;
          p_assignee: string;
          p_details?: string | null;
          p_priority?: string;
          p_due_on?: string | null;
          p_start_on?: string | null;
          p_project?: string | null;
          p_status?: string | null;
          /** 0647: days between updates; null or 0 asks for none. */
          p_report_every?: number | null;
        };
        Returns: { id: string; task_no: number; update_id: string };
      };
      task_post_update: {
        Args: { p_task: string; p_status?: string | null; p_progress?: number | null; p_note?: string | null };
        Returns: { update_id: string; stage: string; progress: number };
      };
      /** The whole form is sent back; a null date means "no date". */
      task_edit: {
        Args: {
          p_task: string;
          p_title: string;
          p_assignee: string;
          p_details?: string | null;
          p_priority?: string;
          p_due_on?: string | null;
          p_start_on?: string | null;
          p_project?: string | null;
          /** 0647: null keeps what the task has, 0 stops asking, 1–30 sets it. */
          p_report_every?: number | null;
        };
        Returns: { update_id: string; reassigned: boolean };
      };
      task_delete: { Args: { p_task: string }; Returns: undefined };
      /**
       * 0647, service role only: the tasks whose holder should be reminded to
       * post an update now, each claimed for the day as it is returned.
       */
      task_claim_report_reminders: { Args: { p_hour?: number }; Returns: Json };
      task_status_save: {
        Args: {
          p_id: string | null;
          p_label: string;
          p_stage: string;
          p_sort_order?: number | null;
          p_is_active?: boolean;
          p_is_default?: boolean;
        };
        Returns: string;
      };
      task_status_delete: { Args: { p_id: string }; Returns: undefined };
      task_project_save: {
        Args: {
          p_id: string | null;
          p_name: string;
          p_coordinators: string[];
          p_members?: string[];
          p_description?: string | null;
          p_hue?: number;
          p_starts_on?: string | null;
          p_ends_on?: string | null;
          p_is_archived?: boolean;
        };
        Returns: string;
      };
      task_project_delete: { Args: { p_id: string }; Returns: undefined };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
}

/* -------------------------------------------------------------------------- */
/* IAM (phase I-1)                                                             */
/* -------------------------------------------------------------------------- */

/** One row of `iam.effective_permissions`. */
export type CompiledPermissionRow = {
  resource_path: string;
  action: string;
  scope: string;
};

/** `iam_my_permissions()`: `{ resource_path: { action: scope } }`. */
export type CompiledPermissionsPayload = Record<string, Record<string, string>>;

/** One row of `admission_seat_matrix()`. `section_id` is null for a class with no sections. */
export type SeatMatrixRow = {
  class_id: string;
  class_name: string;
  section_id: string | null;
  section_name: string | null;
  capacity: number | null;
  enrolled: number;
  confirmed: number;
  in_pipeline: number;
  available: number | null;
};

/** One row of `admission_merit_list()`. Ties share a rank. */
export type MeritListRow = {
  enquiry_id: string;
  student_name: string;
  application_no: string | null;
  class_id: string;
  class_name: string;
  subjects: number;
  absent: number;
  total: number;
  max_total: number;
  percentage: number | null;
  merit_rank: number;
};

/* -------------------------------------------------------------------------- */
/* Admission portal (0035)                                                     */
/* -------------------------------------------------------------------------- */

/** What the public admission form renders. Absent entirely when it is closed. */
export type PortalConfigRow = {
  school_id: string;
  school_name: string;
  logo_url: string | null;
  board: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  intro: string | null;
  thank_you: string | null;
  /** Inclusive both ends. Outside the window the function returns no row. */
  opens_on: string | null;
  closes_on: string | null;
  /** The school's switches for this form — see migration 0079. */
  options: Record<string, unknown>;
  session_id: string | null;
  session_name: string | null;
  classes: { id: string; name: string }[];
};

/**
 * The school's identity for the status page (0247).
 *
 * Readable while the portal switch is on regardless of the open window, because
 * an application filed in June is still being decided in July and the parent
 * checking on it must not be told the school does not exist. It publishes
 * strictly less than `portal_config`: no classes, no options — so a page
 * holding one of these cannot submit anything.
 */
export type PortalSchoolCardRow = {
  school_id: string;
  school_name: string;
  logo_url: string | null;
  board: string | null;
  address: string | null;
  phone: string | null;
  email: string | null;
  session_name: string | null;
  /** Whether the form itself is open, so the page knows to offer "apply". */
  accepting: boolean;
};

/** One application, as the phone-number lookup answers (0247). */
export type PortalApplicationSummary = {
  reference: string;
  student_name: string;
  class_applied: string | null;
  stage: AdmissionStage;
  outcome: AdmissionOutcome | null;
  fee_paid: boolean;
  submitted_on: string | null;
  updated_on: string | null;
  /** How many of the fields this school shows are still blank. */
  pending: number;
  /** False once the office is evaluating or has decided. */
  can_continue: boolean;
};

/**
 * The phone-number lookup's answer.
 *
 * A refusal is RETURNED rather than raised, like `portal_sign_in` since 0038:
 * the function logs the attempt for its rate limit, and a raise would roll that
 * row back along with the refusal it was recording.
 */
export type PortalPhoneLookup =
  | { ok: true; applications: PortalApplicationSummary[] }
  | { ok: false; message: string };

/**
 * The answers already on one application, for prefilling the form when a parent
 * comes back to finish it (0247). Keyed on the reference AND the phone — this
 * opens a specific record, which is a stronger act than reading a stage.
 *
 * A field the school has hidden is absent rather than null: it stopped being
 * asked, and showing the old answer in a box invites an edit to a question that
 * is no longer on the form.
 */
export type PortalEnquiryFormRow = {
  reference: string;
  student_name: string;
  class_applied: string | null;
  stage: AdmissionStage;
  can_continue: boolean;
  custom_fields: Record<string, string | number | boolean>;
  /**
   * The application form's detail answers (0250) — the JSONB bag, filtered to
   * the keys that form actually shows. A parent opening the full form must not
   * retype what the office already has.
   */
  details: Record<string, string | number | boolean>;
  parent_name?: string | null;
  email?: string | null;
  dob?: string | null;
  gender?: string | null;
  address?: string | null;
  previous_school?: string | null;
  notes?: string | null;
};

/** One document the school wants, and what has arrived against it (0248). */
export type PortalJourneyDocument = {
  id: string;
  name: string;
  is_required: boolean;
  status: DocumentStatus;
  uploaded: boolean;
};

/**
 * The parent's own page, in one answer (0248).
 *
 * `can_apply` and `awaiting_approval` are computed in the database rather than
 * derived here: whether a school reviews enquiries first is a setting no
 * browser can read, and two places deciding it is two places to disagree.
 */
export type PortalJourney = {
  reference: string;
  student_name: string;
  class_applied: string | null;
  stage: AdmissionStage;
  outcome: AdmissionOutcome | null;
  submitted_on: string | null;
  updated_on: string | null;
  requires_approval: boolean;
  can_apply: boolean;
  awaiting_approval: boolean;
  /** Null when the school has set no application fee for this class. */
  fee_amount: number | null;
  fee_paid: number;
  fee_due: number;
  /**
   * The most permissive mode among the fees that reach this child (0249). The
   * panel is one panel, so a school charging an online form fee and an offline
   * prospectus reports `both` rather than being wrong about half of it.
   */
  fee_mode: FeePaymentMode;
  /**
   * The stored mode AND a gateway that is live right now. A school whose
   * gateway lapsed must not leave a parent looking at a button that would fail,
   * so this is computed in SQL rather than inferred from `fee_mode` here.
   */
  fee_online: boolean;
  /**
   * What the school lets the family do with their own form (0251): keep a copy,
   * read it on screen, or neither. Published here so the page draws the right
   * button in its first render rather than after a second round trip.
   */
  pdf_mode: 'download' | 'preview' | 'hidden';
  documents: PortalJourneyDocument[];
};

/**
 * Whether a family may print their own admission form, and which designs apply
 * at the stage their record has reached (0251).
 *
 * Null from the RPC for three different reasons — the school has the setting
 * off, the portal is off, or the reference and phone do not match — and
 * deliberately indistinguishable to the caller.
 */
export type PortalPrintableRow = {
  enquiry_id: string;
  reference: string;
  /** `hidden` never reaches here: the function returns null instead. */
  mode: 'download' | 'preview';
  templates: { id: string; name: string; stage: string | null }[];
};

export type PortalEnquiryPayload = {
  student_name: string;
  parent_name?: string | null;
  phone: string;
  email?: string | null;
  class_applied: string;
  dob?: string | null;
  gender?: string | null;
  address?: string | null;
  previous_school?: string | null;
  notes?: string | null;
};

/**
 * A stage, not a record. Deliberately carries the first word of the name only,
 * so a parent can tell the answer is about the right child without the lookup
 * becoming a way to read one.
 */
export type PortalStatusRow = {
  reference: string;
  student_name: string;
  class_applied: string | null;
  stage: AdmissionStage;
  outcome: AdmissionOutcome | null;
  submitted_on: string;
  fee_paid: boolean;
  updated_on: string;
};

/**
 * What the applicant sees once the school has issued them a sign-in (0037).
 *
 * The column list is enumerated in the function rather than `select *`, and
 * three fields are absent on purpose: `notes` (the office's own working notes
 * about the family), `stage_change_reason` and `custom_fields`. None of those
 * were written to be read by the person they are about.
 */
export type PortalApplicationRow = {
  reference: string;
  application_no: string | null;
  student_name: string;
  parent_name: string | null;
  phone: string | null;
  email: string | null;
  class_applied: string | null;
  dob: string | null;
  gender: string | null;
  address: string | null;
  previous_school: string | null;
  stage: AdmissionStage;
  outcome: AdmissionOutcome | null;
  submitted_on: string;
  updated_on: string;
  fee_paid: boolean;
  fee_amount: number | null;
  documents: { name: string; status: DocumentStatus }[];
  /**
   * The school's own questions, but only those placed on the PORTAL form —
   * the ones this applicant answered themselves. Questions placed on the
   * office's forms stay out of this, which is `portal_my_application`'s job,
   * not the caller's. See migration 0074.
   */
  own_answers: PortalOwnAnswer[];
};

/** One custom question and the answer the applicant gave it. */
export type PortalOwnAnswer = {
  key: string;
  label: string;
  /** Named `type` because that is the key 0074's `jsonb_build_object` emits. */
  type: FieldType;
  /** The raw JSON value — a string, a number or a boolean. */
  value: string | number | boolean | null;
};

/* -------------------------------------------------------------------------- */
/* Custom fields (0034)                                                        */
/* -------------------------------------------------------------------------- */

/**
 * One row of `custom_fields_for_form()` — a definition flattened against the
 * form it is being rendered on. `is_required` and `sort_order` come from the
 * placement, not the definition, because the same field is routinely optional at
 * enquiry and mandatory on the application.
 */
export type CustomFieldForForm = {
  id: string;
  field_key: string;
  label: string;
  field_type: FieldType;
  options: string[];
  help_text: string | null;
  stakeholders: Stakeholder[];
  is_required: boolean;
  sort_order: number;
};

/** A placement as the save RPC accepts it. */
export type CustomFieldPlacementInput = {
  form_key: FormKey;
  is_required: boolean;
  is_visible?: boolean;
  group_id?: string | null;
  sort_order: number;
};

/**
 * A group as `form_layout_save()` accepts it.
 *
 * `ref` is a client-side handle: a field can be filed under a group created in
 * the same payload, which has no id until the RPC inserts it. The RPC resolves
 * `group_ref` against these before writing any field rows.
 */
export type FormLayoutGroupInput = {
  id?: string;
  ref?: string;
  title: string;
  description?: string;
  system_key?: string;
  sort_order: number;
};

/** A built-in field's overrides as `form_layout_save()` accepts them. */
export type FormLayoutBuiltinInput = {
  source: FieldSource;
  field_key: string;
  is_visible: boolean;
  is_required: boolean;
  label_override?: string;
  sort_order: number;
  group_id?: string;
  group_ref?: string;
};

/**
 * A custom field's arrangement on one form.
 *
 * Updated, never inserted: a placement is what puts a field on a form at all,
 * and that decision belongs to the field's own dialog. An unknown `field_id`
 * here is a stale screen, and the RPC ignores it rather than silently restoring
 * a field somebody removed elsewhere.
 */
export type FormLayoutCustomInput = {
  field_id: string;
  is_visible: boolean;
  is_required: boolean;
  sort_order: number;
  group_id?: string;
  group_ref?: string;
};

/** One row of `custom_field_catalog()` — every definition with its placements. */
export type CustomFieldCatalogRow = {
  id: string;
  field_key: string;
  label: string;
  field_type: FieldType;
  options: string[];
  help_text: string | null;
  stakeholders: Stakeholder[];
  is_active: boolean;
  created_at: string;
  placements: CustomFieldPlacementInput[];
};

/** G5: what each engine answers for one (role, page, action) tuple. */
export type IamContractRow = {
  school_id: string;
  role_id: string;
  role_name: string;
  page_key: string;
  action: string;
  legacy_says: boolean;
  iam_says: boolean;
};

/** A disagreement observed on real traffic during shadow mode. */
export type IamShadowRow = {
  school_id: string | null;
  role_text: string | null;
  resource_path: string;
  action: string;
  legacy_says: boolean;
  iam_says: boolean;
  users: number;
  hits: number;
  last_seen_at: string;
};

export type IamVocabularyRow = {
  kind: 'action' | 'scope';
  value: string;
  label: string;
  ordinal: number;
};

export type IamLegacyMapRow = {
  legacy_page_key: string;
  path: string;
  kind: string;
  label: string;
};

export type IamTreeSummaryRow = {
  kind: string;
  nodes: number;
  with_grants: number;
  granted_rows: number;
};

/* -------------------------------------------------------------------------- */
/* Inventory rows (0083 — sales, issues, returns)                             */
/* -------------------------------------------------------------------------- */

export type InventoryTransactionStatus = 'draft' | 'pending' | 'approved' | 'processed' | 'completed' | 'cancelled';

export type InventoryPaymentStatus = 'unpaid' | 'partial' | 'paid' | 'refunded';
export type InventoryDeliveryStatus = 'ordered' | 'pending' | 'delivered' | 'returned';
export type InventorySalesType = 'direct' | 'online' | 'offline';

export type InventorySalesOrderRow = {
  id: string;
  school_id: string;
  store_id: string;
  customer_id: string | null;
  order_number: string;
  status: InventoryTransactionStatus;
  total_amount: number;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  /* --- 0087 sales enhancements --- */
  paid_amount: number;
  payment_status: InventoryPaymentStatus;
  delivery_status: InventoryDeliveryStatus;
  sales_type: InventorySalesType;
};

export type InventoryIssueRow = {
  id: string;
  school_id: string;
  store_id: string;
  requester_id: string | null;
  issue_number: string;
  status: InventoryTransactionStatus;
  reason: string | null;
  notes: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type InventoryReturnRow = {
  id: string;
  school_id: string;
  store_id: string;
  original_transaction_id: string | null;
  original_transaction_type: string | null;
  return_number: string;
  status: InventoryTransactionStatus;
  reason: string | null;
  total_amount: number;
  created_by: string | null;
  created_at: string;
  updated_at: string;
};

export type InventorySalesOrderItemRow = {
  id: string;
  school_id: string;
  order_id: string;
  item_id: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  created_at: string;
};

export type InventoryIssueItemRow = {
  id: string;
  school_id: string;
  issue_id: string;
  item_id: string;
  quantity: number;
  created_at: string;
};

export type InventoryReturnItemRow = {
  id: string;
  school_id: string;
  return_id: string;
  item_id: string;
  quantity: number;
  unit_price: number;
  total_price: number;
  created_at: string;
};

export type MyTransactionViewRow = {
  transaction_id: string;
  school_id: string;
  store_id: string;
  transaction_number: string;
  transaction_type: string;
  person_id: string | null;
  created_by: string | null;
  created_at: string;
  status: string;
  amount: number;
};


// Note: InventorySupplierRow, InventoryPurchaseRequirementRow,
// InventoryQuotationRow, InventoryPurchaseGrnRow, InventoryPurchaseBillRow
// and InventoryPurchaseReturnRow used to be redefined here — a second,
// never-wired-into-`Tables` attempt at the same types added earlier in this
// file (search "0085/0086/0098"), and stale besides (this copy's supplier
// shape predated 0098's company_name/email_id/... rename). Removed as a
// duplicate rather than merged.

export type VwPurchaseWorkflowRow = {
  purchase_order_id: string;
  order_number: string;
  school_id: string;
  store_id: string;
  store_name: string | null;
  supplier_id: string;
  supplier_name: string | null;
  requirement_id: string | null;
  requirement_number: string | null;
  quotation_id: string | null;
  quotation_number: string | null;
  subtotal: number;
  tax: number;
  discount: number;
  total: number;
  po_status: string;
  created_at: string;
  grns: { id: string; number: string; status: string }[] | null;
  bills: { id: string; number: string; status: string }[] | null;
  returns: { id: string; number: string; status: string }[] | null;
  workflow_stage: string;
};

export type DashboardStats = {
  session_id: string | null;
  students: number;
  staff: number;
  classes: number;
  enquiries_total: number;
  enquiries_by_stage: Partial<Record<AdmissionStage, number>>;
  admissions_confirmed: number;
  fees_collected: number;
  attendance_today: Partial<Record<AttendanceStatus, number>>;
  followups_due: number;
}

/* -------------------------------------------------------------------------- */
/* Module dashboards (0092)                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Every list a dashboard function returns has this shape, so the chart
 * components take one type and no module needs an adapter.
 *
 * `value` is `number` even where SQL produced a `numeric`: PostgREST serialises
 * a numeric as a JSON number, and every one of these is a count, a rupee total
 * or a percentage — none is wide enough to lose precision as a double.
 */
export type DashSlice = {
  name: string;
  value: number;
  hint?: string;
  /** The row's own record id, where the list is meant to be linked into. */
  id?: string | null;
};

/** A point on a time axis. `label` is pre-formatted by SQL ("Mar", "04 Aug"). */
export type DashPoint = { label: string; value: number };

export type FeesDashboard = {
  collected: number;
  receipts: number;
  fines: number;
  today: number;
  today_receipts: number;
  cancelled: number;
  cancelled_amount: number;
  by_month: DashPoint[];
  by_mode: DashSlice[];
  by_class: DashSlice[];
  /** Keyed by `fee_challans.status`. */
  challans: Partial<Record<'issued' | 'paid' | 'cancelled' | 'superseded', { n: number; amount: number }>>;
  refunds: Partial<Record<RefundStatus, { n: number; amount: number }>>;
};

export type StudentsDashboard = {
  total: number;
  with_login: number;
  no_class: number;
  no_roll_no: number;
  unallocated_fee_category: number;
  inactive: number;
  by_gender: DashSlice[];
  by_class: DashSlice[];
  by_section: DashSlice[];
  admissions_by_month: DashPoint[];
  exits: Partial<Record<ExitStatus, number>>;
  siblings: number;
};

export type StaffDashboard = {
  total: number;
  active: number;
  inactive: number;
  with_login: number;
  no_department: number;
  by_department: DashSlice[];
  by_designation: DashSlice[];
  joined_by_month: DashPoint[];
  today: Partial<Record<'present' | 'absent' | 'leave' | 'holiday', number>>;
  exits: Partial<Record<'requested' | 'approved' | 'rejected' | 'relieved', number>>;
};

export type AttendanceDashboard = {
  roll: number;
  marked_today: number;
  today: Partial<Record<AttendanceStatus, number>>;
  today_by_source: Partial<Record<'manual' | 'device', number>>;
  punches_today: number;
  present_rate: DashPoint[];
  /**
   * Today's present days (0630): present and late, a half day counting half.
   * The numerator of today's rate; `today` stays the plain count per status.
   * Optional only so a database without 0630 still type-checks its reader.
   */
  today_credit?: number;
  /**
   * One row per class-section marked today, with its own absent count — and,
   * since 0630, its own present days and non-holiday count, so a section's
   * rate is the same arithmetic as the school's.
   */
  today_by_section: (DashSlice & { absent: number; present_days?: number; counted?: number })[];
  staff_today: Partial<Record<'present' | 'absent' | 'leave' | 'holiday', number>>;
  /** The staffroom's present days today (0630) — present, a half day counting half. */
  staff_today_credit?: number;
  devices: { total?: number; online?: number; enabled?: number };
};

export type AdmissionDashboard = {
  total: number;
  online: number;
  converted: number;
  /**
   * Which year these figures actually cover (0502).
   *
   * The page passes a nullable session id and the function COALESCES to the
   * active session, so the two could disagree about which year is on screen —
   * and the page, stating its own answer over the function's figures, would be
   * the one that was wrong. It is told instead.
   *
   * `from_month`/`to_month` are the window `by_month` was built over: the
   * session's own year, ending no later than the current month. Null `name`
   * and dates mean the school has no session, and `by_month` fell back to the
   * rolling twelve.
   */
  season: {
    session_id: string | null;
    name: string | null;
    starts_on: string | null;
    ends_on: string | null;
    from_month: string | null;
    to_month: string | null;
  } | null;
  by_stage: Partial<Record<AdmissionStage, number>>;
  by_outcome: Partial<Record<AdmissionOutcome, number>>;
  by_source: DashSlice[];
  by_class: DashSlice[];
  by_month: DashPoint[];
  followups_due: number;
  followups_overdue: number;
  seats: { capacity: number; enrolled: number; in_pipeline: number; available: number };
};

export type ExamsDashboard = {
  exams: number;
  marks: number;
  subjects: number;
  students: number;
  absent: number;
  by_status: Partial<Record<ExamStatus, number>>;
  /** Null until a single mark has been entered — not zero, which would read as 0%. */
  average_percent: number | null;
  pass_rate: number | null;
  average_by_exam: DashSlice[];
  average_by_class: DashSlice[];
  entry_progress: { name: string; status: ExamStatus; subjects: number; marks: number }[];
  grade_bands: number;
};

export type InventoryDashboard = {
  items: number;
  stores: number;
  categories: number;
  kits: number;
  recipes: number;
  mapped: number;
  stock_value: number;
  low_stock: number;
  out_of_stock: number;
  no_reorder_level: number;
  value_by_category: DashSlice[];
  value_by_store: DashSlice[];
  top_items: DashSlice[];
  /** `value` is the quantity on hand; `level` is what it is measured against. */
  low_stock_rows: (DashSlice & { level: number })[];
};

export type LibraryDashboard = {
  books: number;
  copies: number;
  available_copies: number;
  members: number;
  active_members: number;
  issued_today: number;
  returned_today: number;
  currently_overdue: number;
  fines_collected_month: number;
  fines_outstanding: number;
  by_day: DashPoint[];
  top_books: DashSlice[];
  by_membership_type: DashSlice[];
};

/** Return of `library_portal_summary()` (0217, L12a) — one child's library picture. */
export type LibraryPortalSummary = {
  /** True when the caller lacks the `parent_library` grant. */
  denied?: boolean;
  member:
    | {
        id: string;
        status: 'active' | 'inactive' | 'blocked';
        issued_at: string;
        membership_type: string;
        max_books: number;
        loan_period_days: number;
        renewal_allowed: boolean;
      }
    | null;
  current: {
    id: string;
    book_title: string;
    book_code: string | null;
    accession_number: string | null;
    issued_at: string;
    due_date: string;
    renewal_count: number;
    status: string;
    is_overdue: boolean;
    overdue_days: number;
    fine_amount: number;
  }[];
  history: {
    id: string;
    book_title: string;
    book_code: string | null;
    issued_at: string;
    returned_at: string | null;
    return_condition: string | null;
    status: string;
    fine_amount: number;
    fine_paid: number;
    fine_waived: number;
    fine_outstanding: number;
  }[];
  reservations: {
    id: string;
    book_title: string;
    book_code: string | null;
    reservation_date: string;
    queue_number: number;
    available_date: string | null;
    expiry_date: string | null;
    status: string;
  }[];
  pending_fine_total: number;
};

export type CommunicationDashboard = {
  total: number;
  sent: number;
  draft: number;
  failed: number;
  delivered: number;
  failures: number;
  by_channel: DashSlice[];
  by_audience: DashSlice[];
  by_month: DashPoint[];
  /** This calendar month, any year, counted live from `message_log` (0635). `sms` is SMS credits, not messages (0636). */
  usage: { sms?: number; email?: number; push?: number };
  quota: { sms?: number; email?: number };
  channels_configured: IntegrationKind[];
  /**
   * What the system sent on its own — OTPs, login details, alerts, reminders —
   * filed under the year asked for. Deliveries, one per recipient, like
   * `delivered`; never the composed messages counted by `total` (0635).
   * Absent until 0635 is applied.
   */
  automatic?: { sent: number; failed: number; skipped: number; by_channel: DashSlice[] };
  /** Every delivery attempted this calendar month, composed or automatic, any year (0635). */
  month?: { sent: number; failed: number; skipped: number };
};

export type Tables<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Row'];
export type TablesInsert<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Insert'];
export type TablesUpdate<T extends keyof Database['public']['Tables']> =
  Database['public']['Tables'][T]['Update'];

/** One line of either document master, with the list it came from. See 0253. */
export interface DocumentChecklistRow {
  id: string;
  name: string;
  is_required: boolean;
  /** Empty means every class. */
  class_names: string[];
  sort_order: number;
  kind: DocumentChecklistKind;
}

/** One checklist document, counted across the students it applies to. See 0111. */
export interface DocumentComplianceRow {
  document_id: string;
  name: string;
  is_required: boolean;
  /** Which of the two masters this line came from. See 0253. */
  kind: DocumentChecklistKind;
  applicable: number;
  /** Valid and in hand. Excludes expired — see 0114. */
  collected: number;
  soft_copy: number;
  expired: number;
  /** A SUBSET of `collected`, not a sibling: these are valid today. */
  expiring_soon: number;
  missing: number;
}

/** A student who does not have a given document in hand. See 0111. */
export interface MissingDocumentRow {
  student_id: string;
  first_name: string;
  last_name: string | null;
  admission_no: string | null;
  class_name: string | null;
  section: string | null;
  /** `expired` is not a stored status — 0114 derives it from `expires_on`. */
  current_status: DocumentStatus | 'expired' | 'missing';
  expires_on: string | null;
}
