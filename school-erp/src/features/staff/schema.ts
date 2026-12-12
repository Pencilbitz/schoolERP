import { z } from 'zod';

import {
  BLOOD_GROUP_OPTIONS,
  toOptions,
  type DetailField,
  type DetailSection,
} from '@/features/students/fields';

const optionalText = (max = 120) =>
  z.union([z.string().trim().max(max), z.literal('')]).optional().nullable();

const optionalDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'), z.literal('')])
  .optional()
  .nullable();

export const staffSchema = z.object({
  employee_no: optionalText(40),
  first_name: z.string().trim().min(1, 'First name is required').max(80),
  last_name: optionalText(80),
  gender: optionalText(20),
  dob: optionalDate,
  email: z.union([z.email('Enter a valid email'), z.literal('')]).optional().nullable(),
  phone: z
    .union([
      z.string().trim().regex(/^[0-9+\-\s()]{6,20}$/, 'Enter a valid phone number'),
      z.literal(''),
    ])
    .optional()
    .nullable(),
  /**
   * The department, and the access role. Neither is optional, for any school.
   *
   * The department is the axis the establishment is organised on — the staff ID
   * card design maps by it (0533), leave approval walks it, the directory groups
   * by it and the payroll reports break down by it — so an employee without one
   * is somebody no screen can place. The access role is what their login is
   * given when it is created, and a staff row without one mints an account that
   * can sign in and reach nothing.
   *
   * A bare `z.uuid()` and not a union with `''`: an empty select is the failure
   * this is here to catch. The message is written for somebody looking at a
   * dropdown, because "Invalid UUID" is what they would otherwise be told about
   * a box they never typed into. See `ALWAYS_REQUIRED_FIELDS`.
   *
   * `designation_id` and `reporting_head_id` stay optional on purpose. A
   * designation belongs to a department and a school may not have written its
   * list yet, and a reporting head is a person who may not be on the roll at the
   * moment the record is typed.
   */
  department_id: z.uuid('Choose the department this employee belongs to'),
  designation_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  reporting_head_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
  role_id: z.uuid('Choose the access role their login will be given'),
  date_of_joining: optionalDate,
  status: z.enum(['active', 'inactive']).default('active'),
  // The value schema is itself `.optional()`: a DetailField nobody has filled
  // in yet is `undefined` in react-hook-form's value tree the moment it's
  // registered, and a union without `undefined` in it rejects that outright —
  // see the identical fix and full explanation in `features/students/schema.ts`.
  details: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]).optional())
    .default({}),
  custom_fields: z
    .record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.null()]).optional())
    .default({}),
});

export type StaffInput = z.input<typeof staffSchema>;

export const STAFF_LIST_COLUMNS =
  'id, employee_no, first_name, last_name, gender, email, phone, photo_url, department, designation, department_id, designation_id, role_id, reporting_head_id, date_of_joining, status, username, login_enabled, created_at' as const;

export const staffDocumentSchema = z.object({
  staffId: z.uuid(),
  name: z.string().trim().min(1, 'Give the document a name').max(120),
  /* A storage PATH since 0394 — these buckets are private and the uploaders
     stopped minting public links. `z.url()` here rejected every path, which
     turned a working upload into a validation failure with nothing on screen
     to explain it. A legacy full URL still parses, so old rows keep working. */
  file_url: z.string().min(1, 'Upload failed — no file was stored').max(500),
  type: optionalText(40),
});

/**
 * What a staff member types in the username box.
 *
 *  * `phone` — their mobile. Unique inside a school, and the string the office
 *    already dials.
 *  * `employee_no` — the id printed on their card, which is what most schools
 *    consider a member of staff to BE.
 *  * `email` — their real work address, used as-is. The only option that
 *    produces an account which can use the login screen's own password reset,
 *    because it is the only one whose address can receive mail. It refuses a
 *    staff member with no address on file rather than inventing one.
 *
 * The first two mint a synthetic `@{code}.staff.local` address, which is why
 * they can be a school-wide choice at all.
 */
export const STAFF_USERNAME_SOURCES = ['phone', 'employee_no', 'email'] as const;
export type StaffUsernameSource = (typeof STAFF_USERNAME_SOURCES)[number];

/**
 * How a batch of staff logins gets its passwords.
 *
 * ── Why `generated` is now the default, and `shared` had to stay ───────────
 * This screen used to have no choice at all: `password` was required and every
 * account in the batch got the same one. That is a school where any teacher can
 * sign in as any other teacher who has not changed theirs — on a system that
 * holds salaries, marks and disciplinary records — and it was not a decision
 * anybody made, it was the only thing the form could do.
 *
 * So `generated` is the default and the one to prefer: one random password per
 * person, shown once in the results table and sent to them. `shared` remains
 * because a school setting up twelve people in one room genuinely does read one
 * out — but it is now the option you have to choose, and it says what it costs.
 */
/**
 * `otp` (2026-12-02, the default): no password is issued. The account gets a
 * random one nobody sees, and the staff member is sent an OTP by SMS and email,
 * then chooses their own password on `/activate`. See `PASSWORD_MODES` in
 * `@/features/parents/schema` for why it is the default.
 */
export const STAFF_PASSWORD_MODES = ['otp', 'generated', 'shared'] as const;
export type StaffPasswordMode = (typeof STAFF_PASSWORD_MODES)[number];

export const activateAccountsSchema = z
  .object({
    staffIds: z.array(z.uuid()).min(1, 'Select at least one staff member'),
    usernameSource: z.enum(STAFF_USERNAME_SOURCES),
    passwordMode: z.enum(STAFF_PASSWORD_MODES).default('otp'),
    /** Required only when `passwordMode` is `shared`. */
    password: z.string().optional().default(''),
    /** Send the credentials by SMS as each account is created. */
    sendSms: z.boolean().default(true),
    /**
     * And by email, to the staff who have an address on file.
     *
     * Its own flag rather than a rider on `sendSms`, because the two channels
     * fail independently and a school with no SMS gateway but a working SMTP
     * sender is the common case. Both off is legitimate: the run still creates
     * the logins and the results table is the handout.
     */
    sendEmail: z.boolean().default(true),
    /**
     * Staff the administrator has agreed to LINK to an account that already
     * exists, rather than mint a new one for. Empty on the first submission:
     * the action reports the candidates it found and this comes back naming
     * the ones a human accepted.
     */
    confirmLinkIds: z.array(z.uuid()).optional(),
    /**
     * Ask them to choose their own password the next time they sign in (0639).
     * Ignored in `otp` mode, where they choose it anyway.
     */
    forceChange: z.boolean().default(false),
    /** Also tell them in the app — a bell entry and a push. Never the password. */
    sendPush: z.boolean().default(false),
  })
  .refine((values) => values.staffIds.length <= 200, {
    message: 'Activate at most 200 accounts at a time',
    path: ['staffIds'],
  })
  .refine(
    (values) => values.passwordMode !== 'shared' || values.password.length >= 8,
    { message: 'Use at least 8 characters', path: ['password'] },
  );

export type ActivateAccountsInput = z.infer<typeof activateAccountsSchema>;

/**
 * Resetting a staff password.
 *
 * A password cannot be re-sent, because nothing anywhere can read it back — it
 * is a bcrypt hash at the auth server the moment it is set, which is the point.
 * So "resend" always means "issue a new one and send that", and the schema says
 * so by not having a field for the old one. Usernames are never touched: the
 * address is fixed at the auth server when the account is created.
 */
export const resetStaffCredentialsSchema = z
  .object({
    staffIds: z.array(z.uuid()).min(1, 'Select at least one staff member'),
    passwordMode: z.enum(STAFF_PASSWORD_MODES).default('otp'),
    password: z.string().optional().default(''),
    sendSms: z.boolean().default(true),
    sendEmail: z.boolean().default(true),
    /**
     * Ask them to choose their own password the next time they sign in (0639).
     * Ignored in `otp` mode, where they choose it anyway.
     */
    forceChange: z.boolean().default(false),
    /** Also tell them in the app — a bell entry and a push. Never the password. */
    sendPush: z.boolean().default(false),
  })
  .refine((values) => values.staffIds.length <= 200, {
    message: 'Reset at most 200 passwords at a time',
    path: ['staffIds'],
  })
  .refine(
    (values) => values.passwordMode !== 'shared' || values.password.length >= 8,
    { message: 'Use at least 8 characters', path: ['password'] },
  );

export type ResetStaffCredentialsInput = z.infer<typeof resetStaffCredentialsSchema>;

/** The long-tail staff record, mirroring the reference ERP's staff profile. */
export const STAFF_DETAIL_SECTIONS: DetailSection[] = [
  {
    id: 'personal',
    title: 'Personal',
    fields: [
      { key: 'middle_name', label: 'Middle name' },
      // The same eight values the student record offers. Free text here meant
      // "O+", "O positive" and "o+ve" were three blood groups as far as any
      // report was concerned, for a fact whose entire purpose is being read
      // quickly and correctly by somebody who does not know the person.
      { key: 'blood_group', label: 'Blood group', type: 'select', options: BLOOD_GROUP_OPTIONS },
      { key: 'marital_status', label: 'Marital status', type: 'select',
        options: toOptions(['Single', 'Married', 'Other']) },
      { key: 'spouse_name', label: 'Spouse name' },
      { key: 'father_name', label: "Father's name" },
      { key: 'mother_name', label: "Mother's name" },
      { key: 'nationality', label: 'Nationality' },
      { key: 'religion', label: 'Religion' },
      { key: 'category', label: 'Category', placeholder: 'General / OBC / SC / ST' },
    ],
  },
  {
    id: 'contact',
    title: 'Contact & address',
    fields: [
      { key: 'alternate_phone', label: 'Alternate phone', type: 'tel' },
      { key: 'personal_email', label: 'Personal email', type: 'email' },
      { key: 'current_address', label: 'Current address', type: 'multiline', wide: true },
      { key: 'permanent_address', label: 'Permanent address', type: 'multiline', wide: true },
      { key: 'city', label: 'City' },
      { key: 'state', label: 'State' },
      { key: 'pincode', label: 'PIN code' },
      { key: 'emergency_contact_name', label: 'Emergency contact' },
      { key: 'emergency_contact_phone', label: 'Emergency phone', type: 'tel' },
    ],
  },
  {
    id: 'employment',
    title: 'Employment',
    fields: [
      { key: 'employment_type', label: 'Employment type', type: 'select',
        options: toOptions(['Full time', 'Part time', 'Contract', 'Visiting']) },
      { key: 'work_shift', label: 'Work shift' },
      { key: 'contract_end_date', label: 'Contract end date', type: 'date' },
      { key: 'date_of_leaving', label: 'Date of leaving', type: 'date' },
      { key: 'reason_for_leaving', label: 'Reason for leaving', type: 'multiline', wide: true },
      { key: 'previous_experience_years', label: 'Prior experience (years)', type: 'number' },
    ],
  },
  {
    id: 'qualifications',
    title: 'Qualifications',
    fields: [
      { key: 'highest_qualification', label: 'Highest qualification' },
      { key: 'specialisation', label: 'Specialisation' },
      { key: 'university', label: 'University / board' },
      { key: 'year_of_passing', label: 'Year of passing' },
      { key: 'certifications', label: 'Certifications', type: 'multiline', wide: true },
    ],
  },
  {
    id: 'payroll',
    title: 'Payroll & bank',
    fields: [
      { key: 'basic_salary', label: 'Basic salary', type: 'number' },
      { key: 'pan_number', label: 'PAN' },
      { key: 'aadhaar_number', label: 'Aadhaar' },
      { key: 'pf_number', label: 'PF number' },
      { key: 'esi_number', label: 'ESI number' },
      { key: 'bank_name', label: 'Bank name' },
      { key: 'bank_account_number', label: 'Account number' },
      { key: 'bank_ifsc', label: 'IFSC' },
    ],
  },
];

export const STAFF_DETAIL_FIELDS: DetailField[] = STAFF_DETAIL_SECTIONS.flatMap((s) => s.fields);
