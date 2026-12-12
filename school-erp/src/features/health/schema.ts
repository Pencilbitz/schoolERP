import { z } from 'zod';

/**
 * Health & Medical — nurse visits, immunization, medicine stock, and the
 * escalation fields layered onto `student_incidents` (0164).
 *
 * Deliberately its own module rather than an extension of
 * `features/students/schema.ts`: those schemas cover the four registers 0102
 * added (documents, checkups, incidents, notes) and this is a distinct set of
 * new entities that happen to reference the same student.
 */

const optionalText = (max = 500) =>
  z
    .union([z.string().trim().max(max), z.literal('')])
    .optional()
    .nullable();

const optionalDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date'), z.literal('')])
  .optional()
  .nullable();

/* -------------------------------------------------------------------------- */
/* Nurse visits                                                               */
/* -------------------------------------------------------------------------- */

export const nurseVisitMedicineSchema = z.object({
  medicine_id: z.uuid(),
  dosage: optionalText(80),
  quantity: z.coerce.number().positive('Enter a quantity greater than zero'),
});

export const nurseVisitSchema = z.object({
  student_id: z.uuid(),
  visited_at: z.string().min(1, 'Say when the visit happened'),
  referred_by: optionalText(120),
  symptoms: optionalText(1000),
  temperature: optionalText(20),
  pulse: z.union([z.coerce.number().int().positive().max(299), z.literal('')]).optional().nullable(),
  bp: optionalText(20),
  action_taken: optionalText(1000),
  rest_given: z.boolean().default(false),
  sent_back_to_class: z.boolean().default(true),
  severity: z.enum(['minor', 'moderate', 'major']).default('minor'),
  medicines: z.array(nurseVisitMedicineSchema).default([]),
});

export type NurseVisitInput = z.input<typeof nurseVisitSchema>;

/* -------------------------------------------------------------------------- */
/* Immunization                                                               */
/* -------------------------------------------------------------------------- */

export const immunizationSchema = z.object({
  student_id: z.uuid(),
  schedule_id: z.union([z.uuid(), z.literal('')]).optional().nullable(),
  vaccine_name: z.string().trim().min(1, 'Name the vaccine').max(160),
  date_given: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Say when it was given'),
  next_due_date: optionalDate,
  notes: optionalText(1000),
});

export type ImmunizationInput = z.input<typeof immunizationSchema>;

export const immunizationScheduleItemSchema = z.object({
  id: z.uuid().optional(),
  vaccine_name: z.string().trim().min(1, 'Name the vaccine').max(160),
  recommended_age_months: z
    .union([z.coerce.number().int().nonnegative(), z.literal('')])
    .optional()
    .nullable(),
  sort_order: z.coerce.number().int().default(0),
  is_active: z.boolean().default(true),
});

export type ImmunizationScheduleItemInput = z.input<typeof immunizationScheduleItemSchema>;

export const sendImmunizationRemindersSchema = z.object({
  studentIds: z.array(z.uuid()).min(1, 'Select at least one student'),
});

/* -------------------------------------------------------------------------- */
/* Medicine stock                                                             */
/* -------------------------------------------------------------------------- */

export const medicineSchema = z.object({
  id: z.uuid().optional(),
  name: z.string().trim().min(1, 'Name the medicine').max(160),
  unit: optionalText(40),
  reorder_level: z.coerce.number().nonnegative().default(0),
  is_active: z.boolean().default(true),
});

export type MedicineInput = z.input<typeof medicineSchema>;

export const adjustMedicineStockSchema = z.object({
  id: z.uuid(),
  // Positive tops up a delivery; negative corrects a miscount. The nurse
  // visit flow is what normally moves stock down — this is the manual
  // adjustment for everything a visit didn't cause.
  delta: z.coerce.number().refine((n) => n !== 0, 'Enter a non-zero amount'),
  reason: z.string().trim().min(1, 'Say why the stock is being adjusted').max(300),
});

/* -------------------------------------------------------------------------- */
/* Incident escalation (fields layered onto student_incidents by 0164)       */
/* -------------------------------------------------------------------------- */

export const incidentEscalationSchema = z.object({
  id: z.uuid(),
  location: optionalText(200),
  witnesses: optionalText(500),
  hospital_name: optionalText(200),
  transport_mode: optionalText(100),
  accompanying_staff: optionalText(200),
});

export type IncidentEscalationInput = z.input<typeof incidentEscalationSchema>;

export const incidentFollowUpSchema = z.object({
  incident_id: z.uuid(),
  noted_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Say when'),
  note: z.string().trim().min(1, 'Write the follow-up note').max(2000),
});

export type IncidentFollowUpInput = z.input<typeof incidentFollowUpSchema>;

export const notifyIncidentParentSchema = z.object({
  incident_id: z.uuid(),
  channels: z.array(z.enum(['sms', 'whatsapp', 'email'])).min(1, 'Choose at least one channel'),
});

export const acknowledgeIncidentSchema = z.object({
  incident_id: z.uuid(),
  note: z.string().trim().min(1, 'Say how the parent confirmed').max(300),
});

/* -------------------------------------------------------------------------- */
/* The child's standing medical facts                                         */
/* -------------------------------------------------------------------------- */

/**
 * Blood group, allergies, conditions — what somebody needs in the thirty
 * seconds after a child is hurt.
 *
 * `details` is a free bag of strings rather than a field-per-key schema,
 * because the keys are not written here: they come from the shared Medical
 * section (`features/health/medical-facts.ts`, reading
 * `STUDENT_DETAIL_SECTIONS`), and a school renaming or adding a question there
 * must not need a second edit in this file to make it savable. The action
 * checks each submitted key against that list before writing, so an unknown key
 * is dropped rather than trusted — validation of *which* keys is a whitelist at
 * the write, not a shape here.
 */
const optionalMeasure = (min: number, max: number, message: string) =>
  z
    .union([z.coerce.number().min(min, message).max(max, message), z.literal('')])
    .optional()
    .nullable();

export const medicalFactsSchema = z.object({
  student_id: z.uuid(),
  blood_group: optionalText(10),
  details: z.record(z.string(), z.union([z.string().trim().max(2000), z.literal('')])).default({}),

  /*
   * Height and weight are NOT standing facts and are not stored beside the
   * ones above. They are measurements true on a date, and they live in
   * `student_health_checkups` — migration 0116 moved them out of the `details`
   * bag precisely because two homes for one height meant whichever screen you
   * happened to be on won, and nothing could say which figure was current.
   *
   * They are accepted here anyway because a school asking for "the health
   * details" means blood group, height and weight, and sending somebody to a
   * second form for two of the three is how none of it gets filled in. The
   * action routes them to the register they belong to. Same numbers, same
   * table, same growth series — one more door.
   *
   * Limits match `healthCheckupSchema`, which is the schema they end up under.
   */
  height_cm: optionalMeasure(1, 299, 'Enter a height in centimetres'),
  weight_kg: optionalMeasure(1, 499, 'Enter a weight in kilograms'),
  measured_on: optionalDate,
});

export type MedicalFactsInput = z.input<typeof medicalFactsSchema>;
