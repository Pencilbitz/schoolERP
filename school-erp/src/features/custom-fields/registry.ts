import type { Option } from '@/components/shared/form-fields';
import { STAFF_DETAIL_SECTIONS } from '@/features/staff/schema';
import {
  APPLICATION_IDENTITY_FIELDS,
  APPLICATION_NAME_FIELDS,
  STUDENT_DETAIL_SECTIONS,
  type DetailSection,
} from '@/features/students/fields';
import type { FieldSource, FormKey } from '@/types/database';

/**
 * Every built-in field the application ships, per form.
 *
 * The database cannot know that `middle_name` exists — it holds a JSONB bag, not
 * a schema for it — so `form_field_settings` stores only what a school has
 * *changed*, and this is the list those changes are merged onto. Two things
 * follow from that, and both are deliberate:
 *
 *   - A settings row for a field no longer shipped is inert rather than an
 *     error. Removing a field from this registry retires it from every form
 *     without a migration.
 *   - A field added here appears on its form immediately, at its shipped
 *     position, for every school that has not touched that form.
 *
 * `LOCKED_FIELDS` mirrors `public.form_field_locked()` in migration 0039. The
 * database is the enforcing copy; this one exists so the settings screen can
 * grey the switch out rather than let someone toggle it and be refused on save.
 * If you change one, change both.
 */

export type RegistryFieldType =
  | 'text'
  | 'multiline'
  | 'number'
  | 'date'
  | 'select'
  | 'tel'
  | 'email'
  | 'boolean';

export interface RegistryField {
  key: string;
  /** The label as shipped. A school's `label_override` wins over this. */
  label: string;
  source: FieldSource;
  type: RegistryFieldType;
  /** Cannot be hidden. See `LOCKED_FIELDS`. */
  locked?: boolean;
  /**
   * Off until a school switches it on. See `FORM_DEFAULTS`.
   *
   * The field is still SHIPPED — it is listed here, it appears on the settings
   * screen with its switch off, and one click puts it on the form. This is the
   * difference between a form that does not ask a question and a product that
   * does not have it.
   */
  hidden?: boolean;
  /** Compulsory until a school says otherwise. See `FORM_DEFAULTS`. */
  required?: boolean;
  /**
   * Everything a detail input needs to render itself. Carried through from the
   * shipped `DetailField` rather than re-derived: a dropdown without its
   * options is a dropdown with nothing in it, which is how a configurable form
   * quietly loses data a hard-coded one captured.
   */
  options?: Option[];
  placeholder?: string;
  /** Span the full row — addresses and notes. */
  wide?: boolean;
  /** The shipped section this sits in — matches a `SystemGroup.key`. */
  systemGroup: string;
  /** Shipped position, before any school reorders the form. */
  order: number;
}

export interface SystemGroup {
  /** Stable across renames — stored as `field_groups.system_key`. */
  key: string;
  title: string;
  description?: string;
  /**
   * Which step of the public form this section ships at (0248).
   *
   * Portal only, and absent means the first step. It exists because a feature
   * that requires configuration before it does anything is a feature nobody
   * finds: with every section shipping at step one, the second half of the
   * journey — the approval gate, the fuller form, the parent coming back to
   * finish it — was invisible until somebody went looking for a control they
   * had no reason to know about.
   *
   * A school's own arrangement still wins. This is only what an untouched form
   * does.
   */
  stage?: 'enquiry' | 'application';
}

/* -------------------------------------------------------------------------- */
/* Locked fields — mirrors public.form_field_locked()                          */
/* -------------------------------------------------------------------------- */

export const LOCKED_FIELDS: Record<FormKey, readonly string[]> = {
  // A student is found by name and taught in a class, on a named roll within
  // it. A student belongs to an academic session; without one the record is not
  // reachable from any year the school can select.
  student: ['first_name', 'class_name', 'section', 'status', 'academic_session_id'],
  // An employee is found by name, sits in a department, and reaches the product
  // through an access role. See `ALWAYS_REQUIRED_FIELDS` for why those two are
  // no longer optional, and every mandatory field has to be askable.
  staff: ['first_name', 'department_id', 'role_id', 'status'],
  // An enquiry with no name and no class cannot be followed up or counted
  // against a seat.
  enquiry: ['student_name', 'class_applied', 'academic_session_id'],
  application: ['student_name', 'class_applied', 'academic_session_id'],
  // `portalApplicationSchema` requires `phone` outright, so hiding it produces a
  // form that can be filled in and never submitted.
  portal: ['student_name', 'class_applied', 'phone'],
};

export function isLocked(form: FormKey, source: FieldSource, key: string): boolean {
  return source === 'column' && LOCKED_FIELDS[form].includes(key);
}

/* -------------------------------------------------------------------------- */
/* Always-mandatory fields — mirrors public.form_field_always_required()       */
/* -------------------------------------------------------------------------- */

/**
 * Fields whose requiredness is not a school's choice.
 *
 * `LOCKED_FIELDS` says what a school may not *hide*; this says what it may not
 * make *optional*. The two were one setting until now, and that is exactly how
 * a record could be created with the answer missing: `class_name` has been
 * locked since 0039, and the Mandatory switch beside it was still a switch — so
 * a school could be forced to look at the Class box and still save a child
 * without one.
 *
 * ── Why these six ───────────────────────────────────────────────────────────
 * `first_name` on both, because `studentSchema` and `staffSchema` refuse a row
 * without one whatever the layout says. Declaring it here is what stops the
 * rail printing a section with no marker above an input wearing a red asterisk.
 *
 * `class_name` and `section` on the student, because a child filed under no
 * class is missing from every list, register, mark sheet and fee structure in
 * the product, and a child in a class but on no section is missing from the
 * attendance register and the class list — a record created and immediately
 * lost. `confirm_admission` has insisted on a section since 0499 wherever the
 * class had any; this is the same rule, made whole and moved to where the
 * record is typed.
 *
 * `department_id` and `role_id` on the staff member, because the department is
 * the axis the establishment is organised on — the staff ID card design maps by
 * it (0533), leave approval walks it, and the directory groups by it — and the
 * access role is what their login will be given when it is created. A staff row
 * with neither is an employee no screen can place and no account can be minted
 * for.
 *
 * ── What this costs a school that has not set up ─────────────────────────────
 * A mandatory field a school has nothing to answer with is a dead end, so both
 * new answers are things a school creates once: sections under Settings →
 * Classes, departments under Settings → Departments. The forms name the screen
 * when the list behind a box is empty rather than leaving somebody looking at a
 * disabled select and a red asterisk.
 */
export const ALWAYS_REQUIRED_FIELDS: Record<FormKey, readonly string[]> = {
  student: ['first_name', 'class_name', 'section'],
  staff: ['first_name', 'department_id', 'role_id'],
  // The admission forms are deliberately not included. An enquiry is a
  // conversation, not a record: the office allots a section and a department has
  // nothing to do with a child. What those forms insist on stays a school's own
  // decision, shipped by `FORM_DEFAULTS` and switchable on the settings screen.
  enquiry: [],
  application: [],
  portal: [],
};

/**
 * True where a school may not make a field optional.
 *
 * Every always-required field is also locked — a mandatory field that could be
 * hidden is a form that can never be submitted and cannot say why — and
 * `scripts/ci/field-registry.ts` rule 9 is what keeps the two lists honest.
 */
export function isAlwaysRequired(form: FormKey, source: FieldSource, key: string): boolean {
  return source === 'column' && ALWAYS_REQUIRED_FIELDS[form].includes(key);
}

/* -------------------------------------------------------------------------- */
/* Column fields                                                               */
/*                                                                             */
/* Every column the form actually renders an input for has to appear here. A    */
/* form only draws what the layout lists, so a column left out of the registry  */
/* is a field silently removed from the product — which is how                  */
/* `academic_session_id` nearly vanished from the student record.               */
/* -------------------------------------------------------------------------- */

type ColumnSpec = Omit<RegistryField, 'source' | 'order'>;

const STUDENT_COLUMNS: ColumnSpec[] = [
  { key: 'admission_no', label: 'Admission number', type: 'text', systemGroup: 'core' },
  { key: 'first_name', label: 'First name', type: 'text', systemGroup: 'core', locked: true },
  { key: 'last_name', label: 'Last name', type: 'text', systemGroup: 'core' },
  { key: 'gender', label: 'Gender', type: 'select', systemGroup: 'core' },
  { key: 'dob', label: 'Date of birth', type: 'date', systemGroup: 'core' },
  { key: 'blood_group', label: 'Blood group', type: 'select', systemGroup: 'core' },
  { key: 'religion', label: 'Religion', type: 'text', systemGroup: 'core' },
  { key: 'academic_session_id', label: 'Academic session', type: 'select', systemGroup: 'academic', locked: true },
  { key: 'class_name', label: 'Class', type: 'select', systemGroup: 'academic', locked: true },
  { key: 'section', label: 'Section', type: 'select', systemGroup: 'academic' },
  // `students.roll_no` has existed since 0015 and is read by the ID card, the
  // report card, the attendance register and the exam screens — and until this
  // line there was NO WAY TO SET ONE. The bulk allotment exists in the backend
  // (`generate_roll_numbers`, wrapped by `generateRollNumbers` in
  // academic-setup/actions.ts) but no screen has ever called it, so the column
  // was read everywhere and written nowhere. The same failure `fee_category_id`
  // had below, and the same failure `photo_url` had until 0102.
  { key: 'roll_no', label: 'Roll number', type: 'number', systemGroup: 'academic' },
  { key: 'date_of_admission', label: 'Date of admission', type: 'date', systemGroup: 'academic' },
  { key: 'status', label: 'Status', type: 'select', systemGroup: 'academic', locked: true },
  // Which price list this student is charged from. `students.fee_category_id`
  // has existed since 0044 and no form ever wrote it, so every fee structure in
  // the product was unreachable: a structure is class x category, and no
  // student had a category. Exactly the failure this file's header warns about.
  { key: 'fee_category_id', label: 'Fee category', type: 'select', systemGroup: 'academic' },
  { key: 'phone', label: 'Phone', type: 'tel', systemGroup: 'contact' },
  { key: 'email', label: 'Email', type: 'email', systemGroup: 'contact' },
  // These four are columns, and the columns are what the rest of the product
  // reads — the sibling matcher (0228) compares `students.father_name`, the
  // letters merge it, the reports select it. They are grouped with the parent
  // and guardian *detail* fields rather than in a separate contact section so
  // that one person's details are asked for in one place, and so the detail
  // twins that used to shadow them (`details.father_name` and friends) can be
  // retired without leaving a section with no name in it. See
  // `SUPERSEDED_DETAILS`.
  { key: 'father_name', label: "Father's name", type: 'text', systemGroup: 'parents' },
  { key: 'mother_name', label: "Mother's name", type: 'text', systemGroup: 'parents' },
  { key: 'guardian_name', label: 'Guardian name', type: 'text', systemGroup: 'guardian' },
  { key: 'guardian_phone', label: 'Guardian phone', type: 'tel', systemGroup: 'guardian' },
];

const STAFF_COLUMNS: ColumnSpec[] = [
  { key: 'employee_no', label: 'Employee number', type: 'text', systemGroup: 'core' },
  { key: 'first_name', label: 'First name', type: 'text', systemGroup: 'core', locked: true },
  { key: 'last_name', label: 'Last name', type: 'text', systemGroup: 'core' },
  { key: 'gender', label: 'Gender', type: 'select', systemGroup: 'core' },
  { key: 'dob', label: 'Date of birth', type: 'date', systemGroup: 'core' },
  { key: 'phone', label: 'Phone', type: 'tel', systemGroup: 'core' },
  { key: 'email', label: 'Email', type: 'email', systemGroup: 'core' },
  { key: 'department_id', label: 'Department', type: 'select', systemGroup: 'role' },
  { key: 'designation_id', label: 'Designation', type: 'select', systemGroup: 'role' },
  { key: 'reporting_head_id', label: 'Reporting head', type: 'select', systemGroup: 'role' },
  { key: 'role_id', label: 'Access role', type: 'select', systemGroup: 'role' },
  { key: 'date_of_joining', label: 'Date of joining', type: 'date', systemGroup: 'role' },
  { key: 'status', label: 'Status', type: 'select', systemGroup: 'role', locked: true },
];

// `status` is absent: the stage is moved by the pipeline stepper, not typed into
// the form, so there is no input here to show, hide or reorder. Listing it would
// put a row on the settings screen that changes nothing on screen.
const ENQUIRY_COLUMNS: ColumnSpec[] = [
  { key: 'student_name', label: "Student's name", type: 'text', systemGroup: 'core', locked: true },
  { key: 'academic_session_id', label: 'Admission session', type: 'select', systemGroup: 'core', locked: true },
  { key: 'class_applied', label: 'Class applied for', type: 'select', systemGroup: 'core', locked: true },
  { key: 'section', label: 'Preferred section', type: 'select', systemGroup: 'core' },
  { key: 'dob', label: 'Date of birth', type: 'date', systemGroup: 'core' },
  { key: 'gender', label: 'Gender', type: 'select', systemGroup: 'core' },
  { key: 'parent_name', label: 'Parent or guardian', type: 'text', systemGroup: 'contact' },
  { key: 'phone', label: 'Phone', type: 'tel', systemGroup: 'contact' },
  { key: 'email', label: 'Email', type: 'email', systemGroup: 'contact' },
  { key: 'address', label: 'Address', type: 'multiline', systemGroup: 'contact' },
  { key: 'source', label: 'Enquiry source', type: 'select', systemGroup: 'followup' },
  // Sits in the Previous school section with the board, the class passed and
  // the percentage, rather than alone under Source & follow-up. The detail key
  // `prev_school_name` asked the same question a second time; see
  // `SUPERSEDED_DETAILS`.
  { key: 'previous_school', label: 'School name', type: 'text', systemGroup: 'previous' },
  { key: 'follow_up_date', label: 'Follow-up date', type: 'date', systemGroup: 'followup' },
  { key: 'notes', label: 'Notes', type: 'multiline', systemGroup: 'followup' },
];

/**
 * The public form is deliberately shorter than the counter's. It carries no
 * `details` bag at all — a stranger on a phone is asked the minimum, and the
 * long tail is filled in by the office after the application is accepted.
 */
const PORTAL_COLUMNS: ColumnSpec[] = [
  { key: 'student_name', label: "Student's full name", type: 'text', systemGroup: 'about', locked: true },
  { key: 'class_applied', label: 'Class applying for', type: 'select', systemGroup: 'about', locked: true },
  { key: 'dob', label: 'Date of birth', type: 'date', systemGroup: 'about' },
  { key: 'gender', label: 'Gender', type: 'select', systemGroup: 'about' },
  { key: 'parent_name', label: 'Parent or guardian', type: 'text', systemGroup: 'contact', },
  { key: 'phone', label: 'Mobile number', type: 'tel', systemGroup: 'contact', locked: true },
  { key: 'email', label: 'Email', type: 'email', systemGroup: 'contact' },
  { key: 'address', label: 'Address', type: 'multiline', systemGroup: 'contact' },
  { key: 'previous_school', label: 'Previous school', type: 'text', systemGroup: 'more' },
  { key: 'notes', label: 'Anything else we should know?', type: 'multiline', systemGroup: 'more' },
];

/* -------------------------------------------------------------------------- */
/* Shipped groups                                                              */
/* -------------------------------------------------------------------------- */

/** The detail sections, as groups, so a school sees one list rather than two. */
function sectionsAsGroups(sections: DetailSection[]): SystemGroup[] {
  return sections.map((section) => ({
    key: section.id,
    title: section.title,
    description: section.description,
  }));
}

const ENQUIRY_SECTIONS = STUDENT_DETAIL_SECTIONS.filter((section) => section.id !== 'admission');

/**
 * The application form is the enquiry's sections plus the four answers
 * `confirm_admission()` needs to fill columns the enquiry has no column for.
 *
 * See `APPLICATION_DETAIL_FIELDS` for why they are asked here and not at
 * enquiry. The name opens the Personal section and religion and blood group
 * close it, beside caste and category — grouping them all at the top put a
 * blood group between the last name and the middle name.
 */
const APPLICATION_SECTIONS: DetailSection[] = ENQUIRY_SECTIONS.map((section) =>
  section.id === 'personal'
    ? {
        ...section,
        fields: [
          ...APPLICATION_NAME_FIELDS,
          ...section.fields,
          ...APPLICATION_IDENTITY_FIELDS,
        ],
      }
    : section,
);

/**
 * `contact` is NOT declared here for the record forms, and that is the fix
 * rather than an omission.
 *
 * Student, enquiry and application each used to ship two groups keyed
 * `contact` — one for the columns ("Contact & family") and one from the shared
 * detail sections ("Contact & address"). `resolveLayout` indexes groups by key,
 * so the second silently won every lookup: the first collected no fields, was
 * dropped by the empty-section filter, and its title never appeared anywhere.
 * Worse, a school renaming "Contact" had one stored row keyed `contact`
 * claiming to describe both.
 *
 * The detail section supplies it now, for all three, and the contact columns
 * land in it by key exactly as they always did.
 */
export const SYSTEM_GROUPS: Record<FormKey, SystemGroup[]> = {
  student: [
    { key: 'core', title: 'Basic details' },
    { key: 'academic', title: 'Academic' },
    ...sectionsAsGroups(STUDENT_DETAIL_SECTIONS),
  ],
  staff: [
    { key: 'core', title: 'Basic details' },
    { key: 'role', title: 'Role & employment' },
    ...sectionsAsGroups(STAFF_DETAIL_SECTIONS),
  ],
  enquiry: [
    { key: 'core', title: 'About the student' },
    { key: 'followup', title: 'Source & follow-up' },
    ...sectionsAsGroups(ENQUIRY_SECTIONS),
  ],
  application: [
    { key: 'core', title: 'About the student' },
    { key: 'followup', title: 'Source & follow-up' },
    ...sectionsAsGroups(APPLICATION_SECTIONS),
  ],
  portal: [
    { key: 'about', title: 'About the student' },
    { key: 'contact', title: 'How the school can reach you' },
    // Asked AFTER the enquiry is in, from the same link. A stranger deciding
    // whether to apply is asked for a name, a class and a number they can be
    // rung on; the previous school and anything else the family wants to say
    // are a conversation, and a conversation belongs after hello.
    //
    // This is also what makes the second step exist at all for a school that
    // has never opened the settings screen — see `SystemGroup.stage`.
    { key: 'more', title: 'Anything else', stage: 'application' },
  ],
};

/* -------------------------------------------------------------------------- */
/* Assembly                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Detail fields carry the section they ship in, so a school reordering the form
 * starts from the arrangement it already knows rather than from one flat list of
 * sixty inputs.
 */
function detailFields(sections: DetailSection[], startOrder: number): RegistryField[] {
  const fields: RegistryField[] = [];
  let order = startOrder;

  for (const section of sections) {
    for (const field of section.fields) {
      fields.push({
        key: field.key,
        label: field.label,
        source: 'detail',
        type: field.type ?? 'text',
        options: field.options,
        placeholder: field.placeholder,
        wide: field.wide,
        systemGroup: section.id,
        order: (order += 10),
      });
    }
  }
  return fields;
}

function columnFields(specs: ColumnSpec[]): RegistryField[] {
  return specs.map((spec, index) => ({ ...spec, source: 'column', order: (index + 1) * 10 }));
}

/**
 * Detail keys a column already answers on the same form.
 *
 * The detail sections are shared: the student record and the admission forms
 * are deliberately built from one list, so that a question asked at enquiry is
 * the same question, spelt the same way, on the record the enquiry becomes.
 * But `students` has real columns for some of what `admission_enquiries` can
 * only keep in its `details` bag — and a shared section therefore asked for the
 * same fact twice on whichever form owned the column.
 *
 * On the student form that meant two "Father's name" boxes: one writing
 * `students.father_name`, which the sibling matcher, the letters, the reports
 * and the receipts all read, and one writing `details.father_name`, which
 * almost nothing reads. Whichever the user happened to fill in decided whether
 * the name appeared. `mergeSiblingDetails` wrote only the second, so copying a
 * father's name from a sibling changed nothing anybody could see.
 *
 * The column always wins: it is the one with the readers. Keys are listed here
 * only when they differ from the column's — an exactly equal key is caught
 * automatically below, because that case cannot be anything but a duplicate.
 *
 * Retiring a detail key does not touch stored values. `details` is an open bag
 * that a save carries through untouched, so a record already holding the shadow
 * value keeps it, and the coalescing readers (`receipt-print`, the student
 * reports) still fall back to it where the column is empty.
 */
export const SUPERSEDED_DETAILS: Record<FormKey, Record<string, string>> = {
  student: {
    // Three of these name the same key as the column they lose to, which is
    // exactly the point: `details.father_name` and `students.father_name` were
    // two boxes with one label. They are written out rather than matched on
    // automatically, so that a column added later which happens to collide with
    // a shared detail key fails the build check loudly instead of quietly
    // deleting a field from a form.
    father_name: 'father_name',
    mother_name: 'mother_name',
    guardian_name: 'guardian_name',
    // `guardian_mobile` and the `guardian_phone` column are one number.
    guardian_mobile: 'guardian_phone',
  },
  staff: {},
  // `admission_enquiries` has both columns, and unlike the student's they are
  // read straight rather than coalesced — the admission receipt prints
  // `enquiry.address`, and the dashboard's feeder-school analytic groups by
  // `enquiry.previous_school`. Migration 0251 folds each into its detail twin
  // when the record is converted, so the student still ends up with a
  // structured address and a named previous school.
  enquiry: { addr_line1: 'address', prev_school_name: 'previous_school' },
  application: { addr_line1: 'address', prev_school_name: 'previous_school' },
  portal: {},
};

/* -------------------------------------------------------------------------- */
/* What a form asks before anybody arranges it                                 */
/* -------------------------------------------------------------------------- */

/**
 * The shipped arrangement of each form — which questions it asks out of the
 * box, and which of them it insists on.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * The detail sections are shared on purpose: a question asked at enquiry should
 * be the same question, spelt the same way, on the record that enquiry becomes.
 * But "shared" was also taken to mean "asked", and the result was an enquiry
 * form of ONE HUNDRED AND SEVEN fields — a first phone call from a parent who
 * has not decided anything yet, answered by asking for the father's designation,
 * the mother's national id, the insurance policy number and the RFID card.
 *
 * It was worse than long. Since 0250 the APPLICATION form is also the form a
 * family fills in online, so an unarranged form put a hundred and eleven inputs
 * in front of a parent on a phone — a school that had carefully arranged its
 * ten-field public form still sent its parents that.
 *
 * ── What a default is and is not ───────────────────────────────────────────
 * Nothing here removes a field. Everything the product has ever shipped is
 * still in `BUILTIN_FIELDS`, still on the settings screen, still one switch
 * from the form. This decides only where that switch STARTS, for a school that
 * has not touched it — and the moment a school saves the form, its own answer
 * is stored per field and this stops applying to it.
 *
 * So a school inherits a form shaped like the process:
 *
 *   enquiry       a first contact. Who the child is, which class, how to ring
 *                 you back, and where the enquiry came from. Short enough to
 *                 take over the counter or on the telephone.
 *   application   the admission form proper — the record the student will
 *                 become, minus the operational tail (attendance codes, RFID
 *                 numbers, insurance policies) that belongs to a school
 *                 administering a child, not to a family applying.
 *
 * and then reorders, renames, hides and requires whatever it likes.
 *
 * ── Requiredness is deliberately thin ──────────────────────────────────────
 * Only the three a record cannot be worked without: a name, a class, and a
 * number to ring. Every one of them is already refused when absent by
 * `portal_submit_enquiry`, so nothing here makes a save fail that did not fail
 * before. What a school must answer beyond that is the most school-specific
 * thing on the form, and it is one click away on a screen built for it.
 */
export interface FormDefault {
  /** Sections switched off entirely — every field in them starts hidden. */
  hiddenGroups?: string[];
  /** Individual fields switched off, written `source:key`. */
  hidden?: string[];
  /** Fields a school must answer, written `source:key`. */
  required?: string[];
}

/** The parent and guardian tail: real fields, rarely asked on a form. */
const PARENT_TAIL = (who: 'father' | 'mother') => [
  `detail:${who}_salutation`,
  `detail:${who}_mobile_alt`,
  `detail:${who}_dob`,
  `detail:${who}_organization`,
  `detail:${who}_designation`,
  `detail:${who}_income`,
  `detail:${who}_addr_line1`,
  `detail:${who}_addr_line2`,
  `detail:${who}_city`,
  `detail:${who}_state`,
  `detail:${who}_country`,
  `detail:${who}_pincode`,
  `detail:${who}_cert_name`,
  `detail:${who}_national_id`,
  `detail:${who}_is_staff`,
];

/** What a school works the record with, not what a family tells it. */
const OPERATIONAL_DETAILS = [
  'detail:rfid_number',
  'detail:serial_number',
  'detail:attendance_code',
  'detail:transport_attendance_code',
  'detail:student_reg_no',
  'detail:identification_marks',
  'detail:house',
];

export const FORM_DEFAULTS: Record<FormKey, FormDefault> = {
  // The record forms are unchanged: a student's record and a staff member's
  // record are meant to hold everything, and the people filling them in are
  // the office rather than a family at a counter.
  student: {},
  staff: {},

  enquiry: {
    // An enquiry is not a record. None of this is asked before the family has
    // decided to apply, and all of it is asked on the application form that
    // follows — which is the same row, so nothing is captured twice.
    hiddenGroups: ['personal', 'parents', 'guardian', 'medical'],
    hidden: [
      // The office allots a section at admission; at enquiry there is nothing
      // to allot it from.
      'column:section',
      // One address box, not eight. A structured address belongs on the record;
      // at enquiry it is a field somebody has to fill in before they can ring
      // the family back, which is the only thing this form is for.
      'detail:addr_line2',
      'detail:city',
      'detail:state',
      'detail:country',
      'detail:pincode',
      'detail:landline',
      'detail:alt_mobile',
      'detail:primary_contact',
      // Which school, yes. Its board, the year, the percentage and why they
      // left — that is the application's conversation.
      'detail:prev_board',
      'detail:prev_passing_class',
      'detail:prev_percentage',
      'detail:prev_year',
      'detail:prev_withdrawal_reason',
    ],
    /*
     * The date of birth is asked for at first contact, not at admission.
     *
     * It was optional on both admission forms, and it is the one answer the
     * desk cannot work without: the age criteria decide which class a child is
     * eligible for, the entrance exam papers are set per class, and a record
     * carrying no date of birth cannot be checked against either. An office
     * that has to ring back to ask it has made a second telephone call out of
     * a question the first one could have answered.
     *
     * Still a default rather than a law — `ALWAYS_REQUIRED_FIELDS` is where a
     * rule the school may not relax would go, and this is not one. A school
     * that takes enquiries without it turns the switch off under Settings →
     * Form fields, and its own answer wins from then on.
     */
    required: [
      'column:student_name',
      'column:class_applied',
      'column:phone',
      'column:dob',
    ],
  },

  application: {
    hidden: [
      ...OPERATIONAL_DETAILS,
      ...PARENT_TAIL('father'),
      ...PARENT_TAIL('mother'),
      'detail:guardian_salutation',
      'detail:guardian_mobile_alt',
      'detail:guardian_addr_line1',
      'detail:guardian_addr_line2',
      'detail:guardian_city',
      'detail:guardian_state',
      'detail:guardian_country',
      'detail:guardian_pincode',
      // Asked by a school that runs a clinic or a bus insurance scheme, and by
      // nobody else. What a child is allergic to stays on the form.
      'detail:doctor_name',
      'detail:doctor_phone',
      'detail:preferred_hospital',
      'detail:insurance_provider',
      'detail:insurance_policy_no',
      // A question for the school the child is leaving, not for the family.
      'detail:disciplinary_issues',
    ],
    // As on the enquiry form, and for the same reason — see the note there.
    required: [
      'column:student_name',
      'column:class_applied',
      'column:phone',
      'column:dob',
    ],
  },

  // Ten fields, already the shape of a public form — so nothing is hidden. The
  // three required ones are the three `LOCKED_FIELDS.portal` names, and they
  // are declared here so the settings screen stops saying "must be answered:
  // 0" about a form that refuses all three. `portalApplicationSchema` requires
  // them outright and `portal_submit_enquiry` refuses a submission without
  // them by name, so this changes what the school is TOLD, not what happens.
  portal: {
    required: ['column:student_name', 'column:class_applied', 'column:phone'],
  },
};

function build(
  form: FormKey,
  columns: ColumnSpec[],
  sections: DetailSection[],
): RegistryField[] {
  const cols = columnFields(columns);
  const superseded = SUPERSEDED_DETAILS[form];

  // Details start after the columns, with room between so a school can drop a
  // field between two shipped ones without renumbering the whole form.
  //
  // Only what `SUPERSEDED_DETAILS` declares is dropped — an undeclared
  // collision is left in place so that `scripts/ci/field-registry.ts` can see
  // it and say so. Dropping it here as well would make the rule unfalsifiable:
  // the duplicate that prompted all of this would disappear from the form and
  // from the check that exists to find it.
  const details = detailFields(sections, cols.length * 10).filter(
    (field) => !(field.key in superseded),
  );

  return applyDefaults(form, [...cols, ...details]);
}

/** Stamps `FORM_DEFAULTS` onto the fields it names. */
function applyDefaults(form: FormKey, fields: RegistryField[]): RegistryField[] {
  const spec = FORM_DEFAULTS[form];
  const groups = new Set(spec.hiddenGroups ?? []);
  const hidden = new Set(spec.hidden ?? []);
  const required = new Set(spec.required ?? []);

  return fields.map((field) => {
    const uid = `${field.source}:${field.key}`;
    // A locked field cannot be hidden — `form_field_locked()` refuses to store
    // it and the settings screen greys the switch — so a default that tried to
    // would produce a form the database and the registry disagree about.
    const off = !isLocked(form, field.source, field.key)
               && (groups.has(field.systemGroup) || hidden.has(uid));

    // An always-required field is required in the registry too, not only once a
    // layout has been resolved. `BUILTIN_FIELDS` is read directly by the bulk
    // upload catalogue and by the settings screen, and a shipped answer of
    // `false` there would put an unmarked column in the template.
    const must = required.has(uid) || isAlwaysRequired(form, field.source, field.key);

    if (!off && !must) return field;
    return { ...field, ...(off ? { hidden: true } : {}), ...(must ? { required: true } : {}) };
  });
}

export const BUILTIN_FIELDS: Record<FormKey, RegistryField[]> = {
  student: build('student', STUDENT_COLUMNS, STUDENT_DETAIL_SECTIONS),
  staff: build('staff', STAFF_COLUMNS, STAFF_DETAIL_SECTIONS),
  enquiry: build('enquiry', ENQUIRY_COLUMNS, ENQUIRY_SECTIONS),
  application: build('application', ENQUIRY_COLUMNS, APPLICATION_SECTIONS),
  portal: build('portal', PORTAL_COLUMNS, []),
};

/** Lookup for a single field, used when rendering one input at a time. */
export function registryField(
  form: FormKey,
  source: FieldSource,
  key: string,
): RegistryField | undefined {
  return BUILTIN_FIELDS[form].find((field) => field.source === source && field.key === key);
}
