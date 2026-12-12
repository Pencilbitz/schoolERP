import { z } from 'zod';

/**
 * The six strings 0092 hard-coded are rows in `leave_types` now, so a school can
 * add "Study Leave" without a migration. This constant is kept ONLY to name the
 * codes 0160 seeds, which the settings screen labels and the seeder relies on —
 * it is not a closed set and nothing validates against it.
 */
export const SEEDED_LEAVE_CODES = [
  'CL',
  'SL',
  'EL',
  'ML',
  'PL',
  'COMP_OFF',
  'DUTY_LEAVE',
  'LOP',
  'OTHER',
] as const;

const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a valid date');
const optionalText = (max: number) =>
  z.union([z.string().trim().max(max), z.literal('')]).optional().nullable();

/**
 * A number, or nothing at all.
 *
 * Every "limit" on this screen is a box a person may leave empty, and empty
 * means "no limit" — never zero, which is a limit of none. `z.coerce.number()`
 * turns '' into 0 silently, so the empty string is caught and mapped to null
 * before coercion ever sees it.
 */
const nullableNumber = (min: number, max: number) =>
  z
    .union([z.literal(''), z.null(), z.undefined(), z.coerce.number().min(min).max(max)])
    .transform((value) => (value === '' || value === undefined ? null : value))
    .nullable()
    /*
     * `.optional()` as well as `.nullable()`, and the union listing
     * `z.undefined()` is not a substitute for it.
     *
     * The union says "undefined is an acceptable VALUE"; only `.optional()`
     * says "the key may be ABSENT". Without it Zod v4 rejects a payload that
     * simply leaves the field out with "expected nonoptional, received
     * undefined" — which is what every caller of `saveEntitlement` did, so
     * adding a quota from the policy side failed validation every time and
     * said only "Please correct the highlighted fields" about two boxes that
     * are not on that form at all.
     */
    .optional();

/* -------------------------------------------------------------------------- */
/* Applying                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * What the apply form sends.
 *
 * Notice what is NOT here: the day count. `count_leave_days` decides it, and a
 * number the browser computed is a number the browser can edit. The form shows
 * a preview fetched from the same function so the two cannot disagree.
 */
export const applyLeaveSchema = z
  .object({
    leave_type_id: z.uuid('Choose a leave type'),
    start_date: isoDate,
    end_date: isoDate,
    is_half_day: z.boolean().optional().default(false),
    half_day_session: z.enum(['first_half', 'second_half']).optional().nullable(),
    reason: optionalText(500),
  })
  .refine((values) => values.end_date >= values.start_date, {
    message: 'End date cannot be before the start date.',
    path: ['end_date'],
  })
  .refine((values) => !values.is_half_day || values.start_date === values.end_date, {
    message: 'A half day covers a single date.',
    path: ['end_date'],
  })
  .refine((values) => !values.is_half_day || Boolean(values.half_day_session), {
    message: 'Say which half of the day.',
    path: ['half_day_session'],
  });

export type ApplyLeaveInput = z.input<typeof applyLeaveSchema>;

export const decideLeaveSchema = z
  .object({
    id: z.uuid(),
    decision: z.enum(['approved', 'rejected']),
    note: optionalText(300),
  })
  // The database refuses a reason-less rejection too; asked here as well so the
  // form can point at the field instead of surfacing it as a toast.
  .refine((values) => values.decision !== 'rejected' || Boolean(values.note?.trim()), {
    message: 'Say why it was rejected.',
    path: ['note'],
  });

export type DecideLeaveInput = z.input<typeof decideLeaveSchema>;

export const cancelLeaveSchema = z.object({
  id: z.uuid(),
  reason: optionalText(300),
});

/* -------------------------------------------------------------------------- */
/* Configuration                                                              */
/* -------------------------------------------------------------------------- */

export const leaveTypeSchema = z.object({
  code: z
    .string()
    .trim()
    .min(2, 'At least two characters')
    .max(24, 'Keep it short')
    // Uppercased on the way in so `lower(code)`'s unique index cannot be
    // defeated by typing `cl` where `CL` exists.
    .transform((value) => value.toUpperCase())
    .refine((value) => /^[A-Z0-9_]+$/.test(value), 'Letters, numbers and underscores only'),
  name: z.string().trim().min(2, 'Name the leave type').max(80),
  description: optionalText(300),
  color: z.string().trim().min(2).max(24).default('slate'),
  is_paid: z.boolean().default(true),
  counts_toward_balance: z.boolean().default(true),
  is_active: z.boolean().default(true),
  sort_order: z.coerce.number().int().min(0).max(9999).default(100),

  /* --- The rules the type carries (0263) --------------------------------- */

  /** The seeded kind this behaves as. Free text against the code vocabulary. */
  tag_to: optionalText(24),
  assign_cycle: z.enum(['monthly', 'quarterly', 'yearly', 'custom']).default('yearly'),
  lapse_on_cycle_end: z.boolean().default(false),
  lapse_on_year_end: z.boolean().default(true),
  pro_rata: z.boolean().default(false),
  /**
   * Probation, in days from joining. `nullableNumber` rather than a plain
   * number because an empty box means "credit from day one", and coercing that
   * to 0 would be the same answer by accident rather than on purpose.
   */
  credit_after_joining_days: nullableNumber(0, 730),
  restrict_day_after_holiday: z.boolean().default(false),
  restrict_day_before_holiday: z.boolean().default(false),
  allow_encashment: z.boolean().default(false),
  encashment_limit: nullableNumber(0, 400),
  allow_accumulation: z.boolean().default(false),
  accumulation_limit: nullableNumber(0, 400),
  auto_approve_upto: nullableNumber(0, 400),
  requires_document: z.boolean().default(false),
  document_required_above: nullableNumber(0, 400),
  exclusive_with: z.array(z.uuid()).max(50).default([]),
});

export type LeaveTypeInput = z.input<typeof leaveTypeSchema>;


/**
 * One level of a policy's approval chain.
 *
 * The reference a level carries depends on its strategy, and the database says
 * so too (`leave_policy_approvers_ref_check`) — so the refinement here is not
 * belt-and-braces, it is what turns a constraint violation into a message
 * pointing at the field the user left empty.
 */
export const approverLevelSchema = z
  .object({
    strategy: z.enum([
      'reporting_head',
      'department_head',
      'named_department_head',
      'role',
      'staff',
      'hr',
    ]),
    role_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    staff_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    department_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    on_unresolved: z.enum(['skip', 'block']).default('skip'),
  })
  .refine((v) => v.strategy !== 'role' || Boolean(v.role_id), {
    message: 'Choose a role.',
    path: ['role_id'],
  })
  .refine((v) => v.strategy !== 'staff' || Boolean(v.staff_id), {
    message: 'Choose a member of staff.',
    path: ['staff_id'],
  })
  .refine((v) => v.strategy !== 'named_department_head' || Boolean(v.department_id), {
    message: 'Choose a department.',
    path: ['department_id'],
  });

export type ApproverLevelInput = z.input<typeof approverLevelSchema>;


/**
 * The leave calendar, and the two notifications.
 *
 * The close is a month and a day rather than a full date because a leave
 * calendar repeats: storing "31 March 2027" would be right for one year and
 * wrong for every year after it. Left empty it is derived — one year less a day
 * after the open — which is what every school had before it could be said.
 */
export const leaveSettingsSchema = z
  .object({
    leave_year_start_month: z.coerce.number().int().min(1).max(12).default(4),
    // 1-28: an opening day of the 30th has no 30th in February, and clamping it
    // would move the year on by a month once in twelve.
    leave_year_start_day: z.coerce.number().int().min(1).max(28).default(1),
    leave_year_end_month: z.union([z.literal(''), z.null(), z.coerce.number().int().min(1).max(12)])
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .default(null),
    leave_year_end_day: z.union([z.literal(''), z.null(), z.coerce.number().int().min(1).max(31)])
      .transform((value) => (value === '' ? null : value))
      .nullable()
      .default(null),
    sandwich_rule: z.boolean().default(false),
    /*
     * The three holiday questions, each with three answers. They replace
     * `sandwich_rule`, which asked only one of them and only as a yes/no.
     */
    holiday_preceding_leave: z.enum(['holiday', 'leave', 'absent']).default('holiday'),
    holiday_succeeding_leave: z.enum(['holiday', 'leave', 'absent']).default('holiday'),
    holiday_between_leave: z.enum(['holiday', 'leave', 'absent']).default('holiday'),
    allow_without_balance: z.boolean().default(false),
    lwp_leave_type_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    between_holidays_as_lwp: z.boolean().default(false),
    between_holidays_lwp_type_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    notify_head_on_apply: z.boolean().default(true),
    notify_hr_on_apply: z.boolean().default(false),
  })
  .refine(
    (v) => (v.leave_year_end_month == null) === (v.leave_year_end_day == null),
    { message: 'Give the closing day a month as well.', path: ['leave_year_end_day'] },
  );

export type LeaveSettingsInput = z.input<typeof leaveSettingsSchema>;

/**
 * A leave calendar: the period itself, stated.
 *
 * `leave_year` is not asked for — it is the calendar year the period opens in,
 * derived from `starts_on` so the label and the dates can never disagree. The
 * ledger keys on it, which is exactly why nobody should be able to type it.
 */
export const leaveCalendarSchema = z
  .object({
    id: z.uuid().optional(),
    name: z.string().trim().min(2, 'Give the leave year a name').max(60),
    starts_on: isoDate,
    ends_on: isoDate,
  })
  .refine((v) => v.ends_on > v.starts_on, {
    message: 'The year has to close after it opens.',
    path: ['ends_on'],
  })
  .refine(
    (v) => (Date.parse(v.ends_on) - Date.parse(v.starts_on)) / 86_400_000 <= 1100,
    { message: 'That period is over three years long. Please check the dates.', path: ['ends_on'] },
  );

export type LeaveCalendarInput = z.input<typeof leaveCalendarSchema>;

export const closeLeaveCalendarSchema = z.object({
  id: z.uuid(),
  is_closed: z.boolean(),
});

/** The year a period opens in — the ledger's label for it. */
export function leaveYearOf(startsOn: string): number {
  return Number(startsOn.slice(0, 4));
}

/**
 * What to call a period nobody has named yet: "2026-27" when it crosses a new
 * year, "2026" when it does not. The same rule 0510's seed used, so a calendar
 * created in the app and one created by the migration read alike.
 */
export function suggestCalendarName(startsOn: string, endsOn: string): string {
  if (!startsOn || !endsOn) return '';
  const open = startsOn.slice(0, 4);
  const close = endsOn.slice(0, 4);
  return close > open ? `${open}-${close.slice(2)}` : open;
}


/**
 * Granting leave: who, and how many days of which types.
 *
 * One scope and one target for the whole batch, then a line per leave type —
 * because that is the sentence a school says. "The office staff get 10 casual
 * and 8 sick" is one decision, not two, and making it two dialogs is what the
 * policy screens did.
 */
export const leaveGrantBatchSchema = z
  .object({
    scope: z.enum(['school', 'department', 'staff']),
    department_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    staff_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    /** The leave year this plan sits inside. Its window must lie within it. */
    calendar_id: z.uuid(),
    /** Plan name — what the school calls this arrangement. */
    name: z.string().trim().min(1, 'Give the plan a name').max(60),
    effective_from: isoDate,
    effective_to: isoDate,
    lines: z
      .array(
        z.object({
          leave_type_id: z.uuid(),
          annual_days: z.coerce.number().min(0).max(400),
        }),
      )
      .min(1, 'Give at least one leave type a number')
      .max(50),
  })
  .refine((v) => v.effective_to >= v.effective_from, {
    message: 'The plan has to end on or after it starts.',
    path: ['effective_to'],
  })
  .refine((v) => v.scope !== 'department' || Boolean(v.department_id), {
    message: 'Choose a department.',
    path: ['department_id'],
  })
  .refine((v) => v.scope !== 'staff' || Boolean(v.staff_id), {
    message: 'Choose an employee.',
    path: ['staff_id'],
  });

export type LeaveGrantBatchInput = z.input<typeof leaveGrantBatchSchema>;


/**
 * A whole approval chain, replaced in one write.
 *
 * Levels come as an ordered array rather than one row at a time, because the
 * order IS the configuration: saving level 2 without knowing what level 1 says
 * is how a chain ends up with two level-1s or a gap where a step used to be.
 * The action renumbers from 1 on every save for the same reason.
 */
export const approvalChainSaveSchema = z
  .object({
    scope: z.enum(['school', 'department', 'staff']),
    scope_department_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    scope_staff_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
    levels: z
      .array(
        z.object({
          strategy: z.enum([
            'reporting_head',
            'department_head',
            'named_department_head',
            'role',
            'staff',
            'hr',
          ]),
          role_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
          staff_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
          target_department_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
          on_unresolved: z.enum(['skip', 'block']).default('skip'),
        }),
      )
      .max(10),
  })
  .refine((v) => v.scope !== 'department' || Boolean(v.scope_department_id), {
    message: 'Choose a department.',
    path: ['scope_department_id'],
  })
  .refine((v) => v.scope !== 'staff' || Boolean(v.scope_staff_id), {
    message: 'Choose an employee.',
    path: ['scope_staff_id'],
  })
  .refine(
    (v) =>
      v.levels.every((l) =>
        l.strategy === 'role'
          ? Boolean(l.role_id)
          : l.strategy === 'staff'
            ? Boolean(l.staff_id)
            : l.strategy === 'named_department_head'
              ? Boolean(l.target_department_id)
              : true,
      ),
    { message: 'Every level has to name who signs it.', path: ['levels'] },
  );

export type ApprovalChainSaveInput = z.input<typeof approvalChainSaveSchema>;

/** One department's comp-off answer. Saved a row at a time, as the screen edits it. */
export const compOffDepartmentSchema = z.object({
  department_id: z.uuid(),
  is_enabled: z.boolean(),
  /** Empty is "no ceiling" — distinct from 0, which means "may bank nothing". */
  max_limit: z
    .union([z.literal(''), z.null(), z.coerce.number().min(0).max(365)])
    .transform((v) => (v === '' ? null : v))
    .nullable()
    .optional(),
});

/** Which leave type earned days land in. */
export const compOffTypeSchema = z.object({
  comp_off_leave_type_id: z.union([z.uuid(), z.literal(''), z.null()]).optional(),
});

/**
 * A bulk update of what people get, read off a spreadsheet.
 *
 * Both editable figures are optional per row, because the commonest upload
 * changes a handful of people in a file listing everybody: a blank means "leave
 * this one alone", and only rows that say something are acted on.
 */
export const importLeaveCountsSchema = z.object({
  calendar_id: z.uuid(),
  rows: z
    .array(
      z.object({
        line: z.number().int().min(1),
        employee_no: z.string().trim().min(1),
        leave_type: z.string().trim().min(1),
        new_days: z.union([z.literal(''), z.coerce.number().min(0).max(400)]).optional(),
        adjust: z.union([z.literal(''), z.coerce.number().min(-400).max(400)]).optional(),
        /*
         * Days already taken elsewhere. Blank leaves it alone; an explicit 0
         * clears a figure imported in error, which is why this is not treated
         * the same as blank.
         */
        opening_used: z.union([z.literal(''), z.coerce.number().min(0).max(400)]).optional(),
      }),
    )
    .min(1)
    .max(5000),
});

export type ImportLeaveCountsInput = z.input<typeof importLeaveCountsSchema>;

export const removeLeaveGrantSchema = z.object({ id: z.uuid() });


export const adjustBalanceSchema = z
  .object({
    staff_id: z.uuid(),
    leave_type_id: z.uuid(),
    delta: z.coerce.number().min(-400).max(400),
    leave_year: z.coerce.number().int().min(2000).max(2200).optional(),
    note: optionalText(300),
  })
  .refine((values) => values.delta !== 0, {
    message: 'An adjustment of nothing is not an adjustment.',
    path: ['delta'],
  });

export type AdjustBalanceInput = z.input<typeof adjustBalanceSchema>;

/* -------------------------------------------------------------------------- */
/* Display helpers                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Inclusive CALENDAR-day count.
 *
 * NOT the chargeable figure for staff leave — `count_leave_days` is, and it
 * excludes weekly offs and holidays. This remains the right answer for STUDENT
 * leave, which has no policy, no quota and no working-day rule behind it, which
 * is why `features/student-leave` still re-exports it under its old name.
 */
export function calcCalendarDays(start: string, end: string): number {
  const s = Date.parse(`${start}T00:00:00Z`);
  const e = Date.parse(`${end}T00:00:00Z`);
  if (Number.isNaN(s) || Number.isNaN(e)) return 0;
  return Math.round((e - s) / 86_400_000) + 1;
}

/**
 * The label a leave year is shown under.
 *
 * A leave year is named by the calendar year it opens in, so an April-starting
 * 2026 has to read "2026-27" or a teacher looking at a February balance cannot
 * tell which year they are reading. A January start has no second half to name.
 */
/** The name student leave and the parent portal have always imported. */
export const calcLeaveDays = calcCalendarDays;

export function leaveYearLabel(year: number, startMonth: number): string {
  if (startMonth === 1) return String(year);
  return `${year}-${String((year + 1) % 100).padStart(2, '0')}`;
}

export const MONTH_NAMES = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
] as const;

/* -------------------------------------------------------------------------- */
/* Setting a type up and granting it in the same sitting                      */
/*                                                                            */
/* A leave type on its own grants nobody anything: until a row exists in       */
/* `leave_policy_entitlements` for some policy, the type is invisible to every */
/* applicant. That is two screens and a dialog for one thought — "the school   */
/* gives twelve days of casual leave" — so the type editor sends the type AND  */
/* its row under each policy, and one action writes both.                     */
/* -------------------------------------------------------------------------- */


/**
 * A leave type and nothing else.
 *
 * It used to carry a `rules` array — one quota per policy, saved alongside the
 * type. 0514 moved the quota onto the grant, the editor stopped sending the
 * array, and what was left was a field that always arrived empty and a branch
 * that never ran. The name stays so the action's callers do not all change.
 */
export const leaveTypeWithRulesSchema = z.object({
  type: leaveTypeSchema,
});

export type LeaveTypeWithRulesInput = z.input<typeof leaveTypeWithRulesSchema>;

/* -------------------------------------------------------------------------- */
/* Assigning a policy to more than one person                                 */
/* -------------------------------------------------------------------------- */

