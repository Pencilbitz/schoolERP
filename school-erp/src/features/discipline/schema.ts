import { z } from 'zod';

/**
 * Discipline — what the forms accept.
 *
 * As with front office ([front-office/schema.ts]), the database holds the
 * real invariants (RLS, check constraints, the approval-status branching);
 * these shapes exist so a form can mark a field instead of failing a save
 * with a constraint name.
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
/* Incidents                                                                   */
/* -------------------------------------------------------------------------- */

export const SEVERITIES = ['minor', 'moderate', 'major'] as const;

export const SEVERITY_LABELS: Record<(typeof SEVERITIES)[number], string> = {
  minor: 'Minor',
  moderate: 'Moderate',
  major: 'Major / Severe',
};

export const INCIDENT_STATUSES = [
  'submitted',
  'under_review',
  'pending_approval',
  'action_recorded',
  'closed',
] as const;

export const INCIDENT_STATUS_LABELS: Record<(typeof INCIDENT_STATUSES)[number], string> = {
  submitted: 'Submitted',
  under_review: 'Under Review',
  pending_approval: 'Pending Approval',
  action_recorded: 'Action Recorded',
  closed: 'Closed',
};

/** Only these moves are allowed — enforced server-side in reviewIncident/recordIncidentAction/closeIncident. */
export const INCIDENT_STATUS_TRANSITIONS: Record<
  (typeof INCIDENT_STATUSES)[number],
  (typeof INCIDENT_STATUSES)[number][]
> = {
  submitted: ['under_review'],
  under_review: ['pending_approval', 'action_recorded'],
  pending_approval: ['action_recorded'],
  action_recorded: ['closed'],
  closed: [],
};

const witnessSchema = z.object({
  name: z.string().trim().min(1, 'Give a name').max(120),
  role: optionalText(60),
  statement: optionalText(500),
});

const attachmentSchema = z.object({
  url: z.string().trim().min(1),
  name: z.string().trim().min(1),
  uploaded_at: z.string(),
});

export const createIncidentSchema = z.object({
  incident_type_id: z.uuid('Pick an incident type'),
  severity: z.enum(SEVERITIES),
  description: z.string().trim().min(2, 'Describe what happened').max(2000),
  location: optionalText(120),
  occurred_at: isoDateTime,
  student_ids: z.array(z.uuid()).min(1, 'Add at least one student'),
  witnesses: z.array(witnessSchema).default([]),
  attachments: z.array(attachmentSchema).default([]),
  /**
   * The two things the form asks about the FAMILY — 0624.
   *
   * `.default()` rather than `.optional()`, and the difference matters on the
   * server: an old client (or the phone app, which posts this shape too) that
   * sends neither key gets today's behaviour — the alert fires, the portal
   * shows nothing — instead of a validation error naming a field its form does
   * not have. See [[zod-nullable-is-not-optional]] for the inverse trap.
   */
  notify_parents: z.boolean().default(true),
  visible_to_parents: z.boolean().default(false),
});

export type CreateIncidentInput = z.input<typeof createIncidentSchema>;

/**
 * Flipping portal visibility after the fact.
 *
 * Separate from `notify_parents`, which has no equivalent: an alert is an act
 * with a time on it, so "un-send" is not a state this can offer and pretending
 * otherwise would be worse than the absence. Visibility IS a state — a record
 * shared in haste has to be retractable, and a record held back during an
 * investigation has to be releasable when the investigation ends.
 */
export const setIncidentVisibilitySchema = z.object({
  incidentId: z.uuid(),
  visibleToParents: z.boolean(),
});

export const reviewIncidentSchema = z.object({
  incidentId: z.uuid(),
  severity: z.enum(SEVERITIES),
  /** Per-student overrides, e.g. one student in a fight is judged more harshly. */
  studentOverrides: z.array(z.object({ studentId: z.uuid(), severity: z.enum(SEVERITIES).nullable() })).default([]),
});

export type ReviewIncidentInput = z.input<typeof reviewIncidentSchema>;

export const ACTION_TYPES = [
  'verbal_warning',
  'written_warning',
  'detention',
  'parent_meeting',
  'suspension',
] as const;

export const ACTION_TYPE_LABELS: Record<(typeof ACTION_TYPES)[number], string> = {
  verbal_warning: 'Verbal Warning',
  written_warning: 'Written Warning',
  detention: 'Detention',
  parent_meeting: 'Parent Meeting',
  suspension: 'Suspension',
};

export const ACTION_APPROVAL_STATUSES = ['not_required', 'pending', 'approved', 'rejected'] as const;

export const ACTION_APPROVAL_STATUS_LABELS: Record<(typeof ACTION_APPROVAL_STATUSES)[number], string> = {
  not_required: 'Effective',
  pending: 'Awaiting Principal',
  approved: 'Approved',
  rejected: 'Rejected',
};

export const recordIncidentActionSchema = z.object({
  incidentId: z.uuid(),
  studentId: z.uuid(),
  actionType: z.enum(ACTION_TYPES),
  notes: optionalText(1000),
});

export type RecordIncidentActionInput = z.input<typeof recordIncidentActionSchema>;

export const approveIncidentActionSchema = z.object({
  actionId: z.uuid(),
  decision: z.enum(['approved', 'rejected']),
  reason: optionalText(300),
});

export const closeIncidentSchema = z.object({
  incidentId: z.uuid(),
});

/* -------------------------------------------------------------------------- */
/* Incident types (configurable lookup)                                       */
/* -------------------------------------------------------------------------- */

export const incidentTypeSchema = z.object({
  name: z.string().trim().min(2, 'Give it a name').max(80),
  description: optionalText(300),
});

export type IncidentTypeInput = z.input<typeof incidentTypeSchema>;

export const updateIncidentTypeSchema = incidentTypeSchema.extend({ id: z.uuid() });

export const deactivateIncidentTypeSchema = z.object({ id: z.uuid() });

/* -------------------------------------------------------------------------- */
/* Settings                                                                    */
/* -------------------------------------------------------------------------- */

export const ESCALATION_WINDOWS = ['term', 'session', 'all_time'] as const;

export const ESCALATION_WINDOW_LABELS: Record<(typeof ESCALATION_WINDOWS)[number], string> = {
  term: 'the same term',
  session: 'the same academic year',
  all_time: 'their whole time at the school',
};

export const escalationRuleSchema = z.object({
  count: z.coerce.number<number>().int().min(2).max(20),
  severity: z.enum(SEVERITIES),
  window: z.enum(ESCALATION_WINDOWS),
  escalate_to: z.literal('principal_review'),
});

export type EscalationRule = z.infer<typeof escalationRuleSchema>;

export const disciplineSettingsSchema = z.object({
  escalation_rules: z.array(escalationRuleSchema),
  principal_review_role_id: optionalId,
  notify_reporter_on_status_change: z.boolean(),
  notify_on_escalation: z.boolean(),
});

export type DisciplineSettingsInput = z.input<typeof disciplineSettingsSchema>;
