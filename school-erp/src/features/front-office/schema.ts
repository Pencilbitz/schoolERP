import { z } from 'zod';

/**
 * Narrow a jsonb column to the string list it is meant to hold.
 *
 * `front_office_settings.enquiry_types`, `.gate_pass_types` and
 * `.emergency_override_roles` are all `jsonb`, so the generated type is `Json`
 * — which has no `.includes` and does not assign to `string[]`. A cast would
 * silence that and leave a runtime crash the first time a school's settings row
 * held something else; this checks, and yields an empty list rather than
 * throwing on a page that would otherwise render fine.
 */
export function asStringArray(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];
}

/**
 * Front Office — what the forms accept.
 *
 * As with transport ([transport/schema.ts]), the database holds the real
 * invariants (RLS, check constraints, the qr_token uniqueness); these shapes
 * exist so a form can mark a field instead of failing a save with a
 * constraint name.
 */

const optionalText = (max: number) =>
  z
    .union([z.string().trim().max(max), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null);

const optionalId = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);

const isoDateTime = z.string().min(1, 'Pick a date and time');

/* -------------------------------------------------------------------------- */
/* Visitors                                                                    */
/* -------------------------------------------------------------------------- */

export const VISITOR_ID_PROOF_TYPES = [
  'aadhaar',
  'pan',
  'driving_license',
  'voter_id',
  'passport',
  'other',
] as const;

export const VISITOR_ID_PROOF_LABELS: Record<(typeof VISITOR_ID_PROOF_TYPES)[number], string> = {
  aadhaar: 'Aadhaar',
  pan: 'PAN',
  driving_license: 'Driving Licence',
  voter_id: 'Voter ID',
  passport: 'Passport',
  other: 'Other',
};

/**
 * One combined form: the intake screen is Visitor Information + Visit
 * Information in a single submit, and `registerVisitor` finds-or-creates the
 * visitor master before writing the visit log — the split happens server
 * side, not in the form.
 */
export const registerVisitorSchema = z.object({
  name: z.string().trim().min(2, 'Give the visitor a name').max(120),
  contact: z.string().trim().min(7, 'Give a contact number').max(20),
  id_proof_type: z.enum(VISITOR_ID_PROOF_TYPES).optional().nullable(),
  id_proof_no: optionalText(40),
  photo_url: optionalText(500),
  vehicle_number: optionalText(20),
  purpose: z.string().trim().min(2, 'Give the purpose of visit').max(200),
  host_id: z.uuid('Pick who they are meeting'),
  department_id: optionalId,
  expected_duration_minutes: z
    .union([z.coerce.number<number>().int().min(5).max(1440), z.literal(''), z.null()])
    .optional()
    .transform((value) => (value === '' || value == null ? null : Number(value))),
});

export type RegisterVisitorInput = z.input<typeof registerVisitorSchema>;

export const checkOutVisitorSchema = z.object({
  logId: z.uuid(),
});

/* -------------------------------------------------------------------------- */
/* Gate passes                                                                 */
/* -------------------------------------------------------------------------- */

export const GATE_PASS_TYPES = ['student', 'staff', 'visitor'] as const;

export const GATE_PASS_TYPE_LABELS: Record<(typeof GATE_PASS_TYPES)[number], string> = {
  student: 'Student Gate Pass',
  staff: 'Staff Gate Pass',
  visitor: 'Visitor / Vendor Gate Pass',
};

export const gatePassSchema = z
  .object({
    person_type: z.enum(GATE_PASS_TYPES),
    person_id: z.uuid('Pick who this pass is for'),
    reason: z.string().trim().min(2, 'Give a reason').max(300),
    valid_from: isoDateTime,
    valid_to: isoDateTime,
  })
  .refine((values) => values.valid_to > values.valid_from, {
    message: 'Valid until must be after valid from',
    path: ['valid_to'],
  });

export type GatePassInput = z.input<typeof gatePassSchema>;

export const emergencyGatePassSchema = z
  .object({
    person_type: z.enum(GATE_PASS_TYPES),
    person_id: z.uuid('Pick who this pass is for'),
    reason: z.string().trim().min(2, 'Give a reason').max(300),
    emergency_reason: z.string().trim().min(2, 'An emergency pass needs a reason').max(300),
    valid_from: isoDateTime,
    valid_to: isoDateTime,
  })
  .refine((values) => values.valid_to > values.valid_from, {
    message: 'Valid until must be after valid from',
    path: ['valid_to'],
  });

export type EmergencyGatePassInput = z.input<typeof emergencyGatePassSchema>;

export const gatePassApprovalDecisionSchema = z.object({
  approvalId: z.uuid(),
  decision: z.enum(['approved', 'rejected']),
  reason: optionalText(300),
});

export const verifyGatePassExitSchema = z.object({
  passId: z.uuid(),
});

/* -------------------------------------------------------------------------- */
/* Blacklist                                                                   */
/* -------------------------------------------------------------------------- */

export const blacklistSchema = z.object({
  name: z.string().trim().min(2, 'Give a name').max(120),
  id_proof_no: optionalText(40),
  reason: z.string().trim().min(1, 'A reason is required').max(300),
  visitor_id: optionalId,
});

export type BlacklistInput = z.input<typeof blacklistSchema>;

export const removeBlacklistEntrySchema = z.object({
  id: z.uuid(),
});

/* -------------------------------------------------------------------------- */
/* Enquiries (Courier/Parcel is `type: 'courier'`, not a separate schema)      */
/* -------------------------------------------------------------------------- */

export const ENQUIRY_TYPES = ['admission', 'general', 'complaint', 'courier', 'other'] as const;

export const ENQUIRY_TYPE_LABELS: Record<(typeof ENQUIRY_TYPES)[number], string> = {
  admission: 'Admission',
  general: 'General',
  complaint: 'Complaint',
  courier: 'Courier / Parcel',
  other: 'Other',
};

export const ENQUIRY_STATUSES = ['new', 'in_progress', 'resolved', 'closed'] as const;

/** Only these moves are allowed; §45 of the requirements is explicit about it. */
export const ENQUIRY_STATUS_TRANSITIONS: Record<
  (typeof ENQUIRY_STATUSES)[number],
  (typeof ENQUIRY_STATUSES)[number][]
> = {
  new: ['in_progress'],
  in_progress: ['resolved'],
  resolved: ['closed', 'in_progress'],
  closed: [],
};

export const enquirySchema = z
  .object({
    type: z.enum(ENQUIRY_TYPES).default('general'),
    enquirer_name: z.string().trim().min(2, 'Give a name').max(120),
    contact: optionalText(20),
    details: optionalText(1000),
    assigned_to: optionalId,
    // Courier-only; validated together so a courier enquiry cannot be saved
    // without the fields the parcel desk actually needs.
    courier_item: optionalText(200),
    courier_received_from: optionalText(120),
    courier_addressed_to: optionalText(120),
  })
  .refine(
    (values) =>
      values.type !== 'courier' ||
      (values.courier_item && values.courier_addressed_to),
    {
      message: 'A courier entry needs the item and who it is addressed to',
      path: ['courier_item'],
    },
  );

export type EnquiryInput = z.input<typeof enquirySchema>;

export const assignEnquirySchema = z.object({
  id: z.uuid(),
  assigned_to: z.uuid('Pick who this goes to'),
});

export const updateEnquiryStatusSchema = z.object({
  id: z.uuid(),
  status: z.enum(ENQUIRY_STATUSES),
});

export const collectCourierSchema = z.object({
  id: z.uuid(),
  courier_collected_by: z.string().trim().min(2, 'Who collected it?').max(120),
});

/* -------------------------------------------------------------------------- */
/* Settings                                                                    */
/* -------------------------------------------------------------------------- */

export const frontOfficeSettingsSchema = z.object({
  gate_pass_types: z.array(z.enum(GATE_PASS_TYPES)).min(1, 'Keep at least one pass type'),
  gate_pass_workflow: z.record(z.string(), z.array(z.string())),
  emergency_override_roles: z.array(z.string()),
  require_qr: z.boolean(),

  visitor_required_fields: z.array(z.string()),
  visitor_badge_fields: z.array(z.string()),
  expected_visit_duration_minutes: z.coerce.number<number>().int().min(5).max(1440),
  overdue_threshold_minutes: z.coerce.number<number>().int().min(5).max(1440),

  blacklist_match_fields: z.array(z.enum(['name', 'id_proof_no'])).min(1),
  block_on_blacklist_match: z.boolean(),
  blacklist_alert_admin: z.boolean(),
  blacklist_alert_security: z.boolean(),
  security_role_id: optionalId,

  enquiry_types: z.array(z.enum(ENQUIRY_TYPES)).min(1, 'Keep at least one enquiry type'),
  default_sla_hours: z.coerce.number<number>().int().min(1).max(720),
  sla_reminder_enabled: z.boolean(),
  sla_escalation_enabled: z.boolean(),

  notify_host_on_registration: z.boolean(),
});

export type FrontOfficeSettingsInput = z.input<typeof frontOfficeSettingsSchema>;
