import { z } from 'zod';

export const decideFaceSchema = z
  .object({
    id: z.uuid(),
    decision: z.enum(['approved', 'rejected']),
    note: z.union([z.string().trim().max(300), z.literal('')]).optional().nullable(),
  })
  // 0166 refuses a reason-less rejection too; asked here so the form can point
  // at the field rather than surfacing it as a toast.
  .refine((values) => values.decision !== 'rejected' || Boolean(values.note?.trim()), {
    message: 'Say why it was rejected.',
    path: ['note'],
  });

/** A score or quality between 0 and 1, as a form sends it. */
const unit = (min: number, max: number, fallback: number) =>
  z.coerce.number().min(min).max(max).default(fallback);

/** A coordinate, or nothing — an empty box clears it. */
const coordinate = (limit: number) =>
  z.preprocess(
    (value) => (value === '' || value === undefined ? null : value),
    z.coerce.number().min(-limit).max(limit).nullable(),
  );

/**
 * The school's face settings (0174's row, grown by 0646).
 *
 * `required_samples` is gone from the form: registration is three poses,
 * front, left and right, and 0646's `submit_face_enrolment` refuses any other
 * number. The column keeps its default of 3.
 *
 * The bounds mirror 0646's check constraints, so a value the database would
 * refuse is refused here first, against the field that is wrong.
 */
export const faceSettingsSchema = z
  .object({
    is_enabled: z.boolean().default(false),
    /**
     * Bounded well away from zero on purpose. A threshold of 0 matches everybody
     * against everybody, and a school that typed it would have switched face
     * attendance off without knowing. 0.70 is the figure the CRM measured for
     * this model, and 0646's default.
     */
    match_threshold: unit(0.5, 0.95, 0.7),
    require_liveness: z.boolean().default(true),
    retention_days: z.coerce.number().int().min(1).max(3650).default(365),
    consent_version: z.string().trim().min(1).max(40).default('v1'),
    /** Each registration photo must reach this. */
    capture_min_quality: unit(0, 0.95, 0.4),
    /** The front photo, which every check is measured against first. */
    front_min_quality: unit(0, 0.95, 0.7),
    /** The front must agree with the weaker side at least this well to be approved. */
    enrolment_min_agreement: unit(0.3, 0.95, 0.55),
    web_punch_allowed: z.boolean().default(false),
    location_required: z.boolean().default(false),
    campus_latitude: coordinate(90),
    campus_longitude: coordinate(180),
    campus_radius_m: z.coerce.number().int().min(20).max(5000).default(150),
    max_accuracy_m: z.coerce.number().int().min(10).max(2000).default(100),
  })
  .refine((values) => (values.campus_latitude === null) === (values.campus_longitude === null), {
    message: 'Give both the latitude and the longitude, or neither.',
    path: ['campus_longitude'],
  })
  .refine((values) => !values.location_required || values.campus_latitude !== null, {
    message: 'Set the campus location before requiring it.',
    path: ['campus_latitude'],
  });

export type FaceSettingsInput = z.input<typeof faceSettingsSchema>;

/** The office's per-person override (0646's `set_face_staff_option`). */
export const faceStaffOptionSchema = z
  .object({
    staff_id: z.uuid(),
    web_punch: z.enum(['default', 'always', 'never']).optional(),
    use_kiosk: z.boolean().optional(),
  })
  .refine((values) => values.web_punch !== undefined || values.use_kiosk !== undefined, {
    message: 'Nothing to change.',
  });

export const RESULT_LABELS: Record<string, string> = {
  match: 'Matched',
  no_match: 'Not recognised',
  no_face: 'No face in frame',
  many_faces: 'More than one face',
  liveness_failed: 'Liveness check failed',
  poor_quality: 'Too dark or blurred',
  not_enrolled: 'Not registered',
  pending: 'Not compared',
  skipped: 'Skipped',
};

/** Which surface took the photograph (0646). */
export const SURFACE_LABELS: Record<string, string> = {
  handset: 'Phone app',
  web: 'Browser',
  kiosk: 'Door kiosk',
};

/** What carried a match (0646). */
export const MATCHED_BY_LABELS: Record<string, string> = {
  registration: 'Registration photos',
  look: 'Added look',
  auto: 'Learned look',
  kiosk: 'Door kiosk',
};

export const ENROLMENT_STATUS_LABELS: Record<string, string> = {
  pending: 'Waiting for approval',
  approved: 'Approved',
  rejected: 'Rejected',
  replaced: 'Replaced',
  withdrawn: 'Consent withdrawn',
};

export const WEB_PUNCH_LABELS: Record<'default' | 'always' | 'never', string> = {
  default: "School's setting",
  always: 'Always',
  never: 'Never',
};
