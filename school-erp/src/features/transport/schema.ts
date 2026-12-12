import { z } from 'zod';

/**
 * Transport — what the forms accept.
 *
 * The database holds the invariants (two stops cannot share a place in a run, a
 * child cannot be picked up from two stops on the same morning). These are the
 * shapes, restated so a form can mark a field rather than failing a save with a
 * constraint name.
 */

const optionalText = (max: number) =>
  z
    .union([z.string().trim().max(max), z.literal('')])
    .optional()
    .nullable()
    .transform((value) => value || null);

const optionalDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick a date'), z.literal('')])
  .optional()
  .nullable()
  .transform((value) => value || null);

const optionalId = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);

/**
 * An id that may be a caption instead.
 *
 * `stop_installment_pricing` is keyed by `fee_schedule_installments.id`, except
 * on a school that has mapped no schedule, where the pricing screen falls back
 * to `t-inst-1`-style labels. Both come back through the same dropdown, and
 * `optionalId` would refuse the caption — taking the whole assignment down
 * with it, so a school mid-way through configuring transport could not put a
 * child on a bus at all. A caption is not an instalment, so it stores as null
 * and the fare falls back to the date, which is the answer 0291 already gives
 * every row written before it.
 */
const captionTolerantId = z
  .union([z.string(), z.null()])
  .optional()
  .transform((value) => (value && z.uuid().safeParse(value).success ? value : null));

/**
 * A number that may be left blank.
 *
 * The order of the union is the whole point. `z.coerce.number()` turns `''`
 * into **0** and 0 passes `min(0)`, so with the coercion tried first an empty
 * box saves as a measured zero: a route nobody has measured reads "0 km", and
 * a stop with no coordinates lands at 0°N 0°E, which is in the Atlantic and
 * is drawn on the map as confidently as a real pin. Blank has to be matched
 * before the coercion ever sees it.
 */
const optionalNumber = (
  config: { int?: boolean; min?: number; max?: number } = {},
) => {
  let base = z.coerce.number<number>();
  if (config.int) base = base.int();
  if (config.min !== undefined) base = base.min(config.min);
  if (config.max !== undefined) base = base.max(config.max);

  return z
    .union([z.literal(''), z.null(), base])
    .optional()
    .transform((value) => (value === '' || value == null ? null : Number(value)));
};

const optionalTime = z
  .union([z.string().regex(/^\d{2}:\d{2}(:\d{2})?$/, 'Use HH:MM'), z.literal('')])
  .optional()
  .nullable()
  .transform((value) => value || null);

export const TRANSPORT_DIRECTIONS = ['pickup', 'drop', 'both'] as const;

export const TRANSPORT_DIRECTION_LABELS: Record<
  (typeof TRANSPORT_DIRECTIONS)[number],
  string
> = {
  pickup: 'Pick-up only',
  drop: 'Drop only',
  both: 'Both ways',
};

export const vehicleSchema = z.object({
  registration_no: z.string().trim().min(3, 'Give the registration number').max(20),
  name: optionalText(60),
  make_model: optionalText(80),
  capacity: optionalNumber({ int: true, min: 1, max: 200 }),
  /**
   * The four certificates that make a bus legal to carry children, and the four
   * a school is asked for after an accident. Dates, because "valid" is a
   * question about today and a boolean answers it wrongly from the moment it
   * is set.
   */
  fitness_expiry: optionalDate,
  insurance_expiry: optionalDate,
  permit_expiry: optionalDate,
  pollution_expiry: optionalDate,
  is_active: z.boolean().default(true),
  notes: optionalText(300),
  model: optionalText(80),
  category: z.enum(['owned', 'rented']).default('owned'),
  is_ac: z.boolean().default(false),
  gps_enabled: z.boolean().default(false),
  gps_imei: optionalText(80),
  speed_limit: optionalNumber({ min: 0 }),
});

export type VehicleInput = z.input<typeof vehicleSchema>;

export const driverSchema = z.object({
  staff_id: z.uuid('Pick the member of staff'),
  licence_no: z.string().trim().min(3, 'Give the licence number').max(40),
  licence_expiry: optionalDate,
  is_attendant: z.boolean().default(false),
  is_active: z.boolean().default(true),
  emergency_contact: optionalText(40),
});

export type DriverInput = z.input<typeof driverSchema>;

export const routeSchema = z.object({
  name: z.string().trim().min(2, 'Give the route a name').max(80),
  code: optionalText(20),
  vehicle_id: optionalId,
  driver_id: optionalId,
  attendant_id: optionalId,
  direction: z.enum(TRANSPORT_DIRECTIONS).default('both'),
  is_active: z.boolean().default(true),
  notes: optionalText(300),
  total_distance_km: optionalNumber({ min: 0 }),
});

export type RouteInput = z.input<typeof routeSchema>;

/**
 * One bus and crew for every trip a route runs — `assignRouteCrew`. Each may be
 * left empty, which takes that seat off the trips.
 */
export const routeCrewSchema = z.object({
  vehicleId: optionalId,
  driverId: optionalId,
  attendantId: optionalId,
});

export const stopSchema = z.object({
  route_id: z.uuid(),
  name: z.string().trim().min(2, 'Give the stop a name').max(80),
  landmark: optionalText(120),
  sequence_no: z.coerce.number<number>().int().min(1, 'Stops are numbered from 1').max(200),
  pickup_time: optionalTime,
  drop_time: optionalTime,
  /**
   * The fare SLAB, not the fare. The school prices "Transport Zone B" once as a
   * fee head; every stop in that zone points at it.
   */
  fee_type_id: optionalId,
  is_active: z.boolean().default(true),
  distance_km: optionalNumber({ min: 0 }),
  buffer_minutes: optionalNumber({ int: true, min: 0 }),
  /** Blank leaves the stop off the map; 0 would put it in the Atlantic. */
  latitude: optionalNumber({ min: -90, max: 90 }),
  longitude: optionalNumber({ min: -180, max: 180 }),
});

export type StopInput = z.input<typeof stopSchema>;

export const assignmentSchema = z
  .object({
    student_id: z.uuid('Pick the child'),
    stop_id: z.uuid('Pick the stop'),
    direction: z.enum(TRANSPORT_DIRECTIONS).default('both'),
    starts_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the first day'),
    ends_on: optionalDate,
    /*
     * 0291. Which instalment the fare starts at, rather than a sentence about
     * it in `notes`. `optionalId` and not `z.uuid()` because the pricing screen
     * falls back to `t-inst-1`-style captions for a school that has mapped no
     * schedule, and a caption is not an id — it is stored as null and the fare
     * falls back to the date.
     */
    fee_schedule_id: captionTolerantId,
    fee_effective_installment_id: captionTolerantId,
    change_reason: optionalText(200),
    notes: optionalText(200),
  })
  .refine((values) => !values.ends_on || values.ends_on >= values.starts_on, {
    message: 'The last day cannot be before the first',
    path: ['ends_on'],
  });

export type AssignmentInput = z.input<typeof assignmentSchema>;

/** Ending a ride, which is a different act from deleting the record of it. */
export const endAssignmentSchema = z.object({
  id: z.uuid(),
  ends_on: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the last day'),
});

export const slabSchema = z.object({
  amount: z.coerce.number().min(0, 'Amount must be positive'),
  effective_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the effective date'),
  installment_type: z.enum(['monthly', 'term', 'annual']),
  route_id: optionalId,
  fee_type_id: optionalId,
  registration_fee: z.coerce.number().min(0, 'Registration fee must be positive').default(0),
});

export type SlabInput = z.input<typeof slabSchema>;

export const fuelLogSchema = z.object({
  vehicle_id: z.uuid('Select a vehicle'),
  fuel_quantity: z.coerce.number().min(0.01, 'Quantity must be positive'),
  fuel_cost: z.coerce.number().min(0, 'Cost must be positive'),
  fueling_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the fueling date'),
  refill_station: z.string().trim().min(1, 'Refill station is required'),
  odometer_reading: optionalNumber({ min: 0 }),
  bill_no: optionalText(40),
  not_documented: z.boolean().default(false),
  receipt_url: optionalText(300),
});

export type FuelLogInput = z.input<typeof fuelLogSchema>;

export const serviceLogSchema = z.object({
  vehicle_id: z.uuid('Select a vehicle'),
  service_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the service date'),
  service_type: z.string().trim().min(1, 'Type of service is required'),
  cost: z.coerce.number().min(0, 'Cost must be positive'),
  service_station: z.string().trim().min(1, 'Service station is required'),
  log_no: optionalText(40),
  odometer_reading: optionalNumber({ min: 0 }),
  description: optionalText(500),
  document_url: optionalText(300),
});

export type ServiceLogInput = z.input<typeof serviceLogSchema>;

/**
 * A compliance certificate as the form collects it.
 *
 * `reminder_days` is the field the office actually cares about and the one
 * 0182 was missing: how far ahead of the expiry this renewal wants to be
 * raised. It is bounded at a year because a reminder further out than the
 * certificate's own life is a reminder that fires on the day it is created.
 *
 * The file is optional. A school that has the policy number but has not yet
 * scanned the cover note should still be able to record the expiry — the
 * dates are what stop a bus at the gate, the scan is what satisfies an
 * inspector afterwards.
 */
export const complianceDocumentSchema = z
  .object({
    document_type: z.string().trim().min(1, 'Pick the document type'),
    document_number: z.string().trim().min(1, 'Give the document number').max(60),
    issue_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the issue date'),
    expiry_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Pick the expiry date'),
    reminder_days: z.coerce
      .number<number>()
      .int('Give whole days')
      .min(0, 'Cannot be negative')
      .max(365, 'A year is the most notice we will hold')
      .default(30),
    file_path: optionalText(400),
    file_name: optionalText(200),
    file_size: optionalNumber({ int: true, min: 0 }),
    file_mime: optionalText(120),
    notes: optionalText(300),
  })
  .refine((values) => values.expiry_date >= values.issue_date, {
    message: 'The expiry cannot fall before the issue date',
    path: ['expiry_date'],
  });

export type ComplianceDocumentInput = z.input<typeof complianceDocumentSchema>;

