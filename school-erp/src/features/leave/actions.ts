'use server';

import { revalidatePath } from 'next/cache';

import {
  describeError,
  fail,
  failed,
  guardedAction,
  invalid,
  ok,
  type ActionResult,
} from '@/lib/actions/result';
import { requirePage, requireTenant } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { notifyAlert } from '@/features/communication/alert-dispatch';
import {
  staffToTellOfCancelledLeave,
  wasApprovedBeforeCancel,
} from '@/features/leave/cancel-alert';
import type { LeaveRequestRow } from '@/types/database';
import {
  adjustBalanceSchema,
  approvalChainSaveSchema,
  applyLeaveSchema,
  cancelLeaveSchema,
  decideLeaveSchema,
  closeLeaveCalendarSchema,
  compOffDepartmentSchema,
  compOffTypeSchema,
  importLeaveCountsSchema,
  leaveCalendarSchema,
  leaveGrantBatchSchema,
  leaveSettingsSchema,
  leaveTypeSchema,
  leaveTypeWithRulesSchema,
  removeLeaveGrantSchema,
  leaveYearOf,
} from '@/features/leave/schema';

/**
 * Every table write here names the school, alongside the row's own id.
 *
 * `update … eq('id', x)` with no school means "change row x, whoever owns it",
 * and it is RLS alone that turns a forged or stale id into a silent no-op
 * rather than another tenant's leave type being renamed. Named here, the id is
 * refused on its way in, and the statement says what it is allowed to touch.
 *
 * The RPCs are the exception and stay as they are: `submit_leave_request`,
 * `decide_leave_approval`, `cancel_leave_request`, `generate_leave_balances`,
 * `adjust_leave_balance` and `set_leave_opening` all resolve the school from
 * `current_school_id()` themselves — that is the point of 0162 dropping the
 * insert and update policies on `leave_requests`. Passing a school into them
 * would be a second copy of an answer they already have, and 0287 is the
 * record of what a caller-supplied `p_school` costs when it is trusted.
 */

// The workspace's three tabs are query parameters on one path, so revalidating
// `/staff/leave` covers all of them. Approvals is still its own route.
const PATHS = ['/staff/leave', '/staff/leave/approvals', '/settings/leave'];

function refresh() {
  for (const path of PATHS) revalidatePath(path);
}

/* -------------------------------------------------------------------------- */
/* Applying, deciding, withdrawing                                            */
/*                                                                            */
/* All three are RPCs, not table writes. 0162 dropped the insert and update    */
/* policies on `leave_requests` precisely so these are the only way in: an     */
/* insert that may set `staff_id = me` may also set `status = 'approved'` in   */
/* the same statement, and no policy can tell those apart.                    */
/*                                                                            */
/* Each one therefore surfaces the database's own message. The RAISE text in   */
/* 0162 is written for the person reading it — "Not enough Casual Leave        */
/* balance: 2 available, 4 requested" — and replacing that with a generic      */
/* failure would throw away the only part of the answer that helps.           */
/* -------------------------------------------------------------------------- */

export async function applyForLeave(input: unknown): Promise<ActionResult<{ id: string }>> {
  const parsed = applyLeaveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    /*
     * ── No page key, and the RPC is why ──────────────────────────────────────
     *
     * This asked for `leave_management:view` until 2026-11-24 — `view` rather
     * than `edit`, on the reasoning that applying is not administering. The
     * reasoning was right and did not go far enough: `starting_role_grants()`
     * gives a Teacher no `leave_management` at ALL, so every school built from
     * the template had a staffroom that could not apply for leave.
     *
     * It was worse than a refusal. `requirePage` REDIRECTS, and a redirect
     * thrown inside a server action is a `NEXT_REDIRECT` the catch below turns
     * into "Something went wrong" — so the form submitted, failed, and said
     * nothing a person could act on. (That is exactly how this was found: the
     * page was opened to teachers first and the action left behind.)
     *
     * Nothing is loosened by dropping it, because the authorisation was always
     * further down and always narrower. 0584 took the `can_do` check out of
     * `submit_leave_request` deliberately: there is no `p_staff` argument, so
     * it applies for the CALLER and nobody else, and `effective_leave_grant`
     * refuses any type that has not been granted to her. Reading somebody
     * else's leave is a different question and still needs the key.
     *
     * The same argument covers `previewLeaveDays` and `cancelLeaveRequest`
     * below — and for the second, `cancel_leave_request` raises "Only the
     * applicant, or HR, can withdraw this request" on its own.
     */
    const session = await requireTenant();
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('submit_leave_request', {
      p_leave_type: parsed.data.leave_type_id,
      p_start_date: parsed.data.start_date,
      p_end_date: parsed.data.end_date,
      p_is_half_day: parsed.data.is_half_day ?? false,
      p_half_day_session: parsed.data.half_day_session ?? null,
      p_reason: parsed.data.reason || null,
    });

    if (error) return failed(error, { action: 'applyForLeave' });
    if (!data) return fail('The request could not be submitted.');

    /**
     * The approver is told, and only the approver.
     *
     * `staff.leave_applied` is addressed to staff, and the person who has to
     * act on it is the reporting head the RPC stamped on the row — so they are
     * named explicitly rather than left to the rule's audience, which would
     * otherwise announce one teacher's casual leave to the entire payroll.
     * A school that wants HR copied in as well adds them to "always copy
     * these people" on the alerts screen.
     */
    await tellAboutLeave(supabase, session.schoolId, data.id, 'staff.leave_applied', 'head');

    refresh();
    return ok({ id: data.id });
  } catch (error) {
    return failed(error, { action: 'applyForLeave' });
  }
}

export async function decideLeaveRequest(input: unknown): Promise<ActionResult<null>> {
  const parsed = decideLeaveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    /*
     * ── No page key, and the RPC is why ──────────────────────────────────────
     *
     * The same correction `applyForLeave` carries above, for the same reason
     * and with the same symptom. This asked for `leave_management:view` until
     * now, and `starting_role_grants()` gives a Teacher no `leave_management`
     * row at all — so the named approver on a chain, who is very often a plain
     * class teacher, was redirected out of the one action the queue exists to
     * call. `requirePage` REDIRECTS, and a redirect thrown inside a server
     * action is a `NEXT_REDIRECT` the catch below renders as "Something went
     * wrong", so Approve and Refuse failed silently on a queue that had just
     * been opened to exactly that person (`/staff/leave/approvals` authorises
     * on `leave_queue_staff()`).
     *
     * Nothing is loosened. `decide_leave_approval` (0262:592-620) authorises
     * on the CHAIN ROW — the named approver for the level the request is
     * actually standing on, or a `leave_management:approve` override — and
     * refuses the applicant whatever she holds. The page key added nothing to
     * that and subtracted the named approver from it.
     */
    const session = await requireTenant();
    const supabase = await createClient();

    // Who may decide is settled inside `decide_leave_approval`, against the
    // level actually waiting: the named approver for levels 1 and 2, the
    // `approve` grant for level 3 — and never the applicant, whatever they
    // hold. Re-deriving any of that here would be a second, weaker copy.
    const { error } = await supabase.rpc('decide_leave_approval', {
      p_request: parsed.data.id,
      p_approve: parsed.data.decision === 'approved',
      p_note: parsed.data.note || null,
    });

    if (error) return failed(error, { action: 'decideLeaveRequest' });

    /**
     * Read the row back before announcing anything.
     *
     * A chain with three levels leaves the request `pending` after the first
     * signature, and telling an applicant their leave is approved at that
     * point is how somebody ends up absent on a day nobody agreed to. The
     * stored status is the only thing that knows.
     */
    await tellAboutLeave(supabase, session.schoolId, parsed.data.id, null, 'applicant');

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'decideLeaveRequest' });
  }
}

/**
 * Tell somebody about a leave request, whatever just happened to it.
 *
 * One reader for three alerts, because the facts are identical and the only
 * difference is who hears it and which of the three keys applies. Fetching the
 * row again costs one query on an action that already made an RPC round trip,
 * and buys the guarantee that the dates announced are the dates stored.
 *
 * `who` decides the recipient, and the distinction matters: an application is
 * addressed to the person who must act on it, a decision to the person waiting
 * for it. Sending either to "staff" unqualified would put one teacher's sick
 * leave in front of two hundred colleagues.
 *
 * ── It lives in the action, so only the action does it ─────────────────────
 * `submit_leave_request` and `decide_leave_approval` write the row; this
 * function is what tells anybody. They are separable, and they got separated:
 * the Flutter app calls the same two RPCs and nothing else, so leave applied
 * or decided from a phone reached no bell, no SMS, no e-mail and no push —
 * the request existed only for somebody who happened to open the queue, and
 * "always copy these people" on the alerts screen was silently skipped.
 *
 * Whoever closes that gap must keep the two rules this function encodes, not
 * just the keys: the recipient is ONE named person (the stamped reporting head
 * on an application, the applicant on a decision), and a decision is announced
 * only once the STORED status says `approved`/`rejected` — a three-level chain
 * is still `pending` after the first signature, and telling an applicant their
 * leave is approved there is how somebody ends up absent on a day nobody
 * agreed to.
 */
async function tellAboutLeave(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  requestId: string,
  event: 'staff.leave_applied' | null,
  who: 'head' | 'applicant',
): Promise<void> {
  const { data: request } = await supabase
    .from('leave_requests')
    .select('id, staff_id, reporting_head_id, leave_type, start_date, end_date, status')
    .eq('school_id', schoolId)
    .eq('id', requestId)
    .maybeSingle();

  if (!request) return;

  // A decision that has not been reached yet is not news.
  const key =
    event ??
    (request.status === 'approved'
      ? 'staff.leave_approved'
      : request.status === 'rejected'
        ? 'staff.leave_rejected'
        : null);
  if (!key) return;

  const target = who === 'head' ? request.reporting_head_id : request.staff_id;
  if (!target) return;

  const { data: applicant } = await supabase
    .from('staff')
    .select('first_name, last_name')
    .eq('school_id', schoolId)
    .eq('id', request.staff_id)
    .maybeSingle();

  /**
   * `leave_requests.leave_type` is the CODE, not the id.
   *
   * 0092 declared it as text against a check constraint and 0162's types table
   * carries the same code in its own column — so this joins on `code`. Matching
   * on `id` would find nothing and every message would name a blank leave type,
   * silently, which is the sort of thing nobody notices until a teacher asks
   * why the school said "your  has been approved".
   *
   * And a code is unique PER SCHOOL — every tenant has a "CL". Without the
   * school this is a `maybeSingle()` over a column that is not unique, which
   * does not return the wrong name so much as fail outright the moment the
   * reader can see a second row.
   */
  const { data: type } = await supabase
    .from('leave_types')
    .select('name')
    .eq('school_id', schoolId)
    .eq('code', request.leave_type)
    .maybeSingle();

  notifyAlert(key, {
    staffIds: [target],
    entity: { type: 'leave_requests', id: request.id },
    link: '/staff/leave',
    vars: {
      staff_name: applicant
        ? [applicant.first_name, applicant.last_name].filter(Boolean).join(' ')
        : '',
      from_date: request.start_date,
      to_date: request.end_date,
      leave_type: type?.name ?? request.leave_type,
    },
  });
}

/**
 * Tell the people who approved this leave, and its reporting head, that it is
 * off (`staff.leave_cancelled`, 0645). The applicant too, when HR cancelled it
 * for them. Never whoever pressed Cancel.
 *
 * As the caller: the chain rows are readable by the applicant
 * (`owns_leave_request`) and by any `leave_management:view` holder, which is
 * everybody `cancel_leave_request` lets through.
 */
async function tellAboutCancelledLeave(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
  userId: string,
  request: Pick<
    LeaveRequestRow,
    'id' | 'staff_id' | 'reporting_head_id' | 'leave_type' | 'start_date' | 'end_date'
  >,
): Promise<void> {
  const [{ data: chain }, { data: actor }, { data: applicant }, { data: type }] =
    await Promise.all([
      supabase
        .from('leave_request_approvals')
        .select('decided_by')
        .eq('school_id', schoolId)
        .eq('leave_request_id', request.id)
        .eq('status', 'approved'),
      supabase
        .from('staff')
        .select('id')
        .eq('school_id', schoolId)
        .eq('profile_id', userId)
        .maybeSingle(),
      supabase
        .from('staff')
        .select('first_name, last_name')
        .eq('school_id', schoolId)
        .eq('id', request.staff_id)
        .maybeSingle(),
      // The CODE, per school — see `tellAboutLeave`.
      supabase
        .from('leave_types')
        .select('name')
        .eq('school_id', schoolId)
        .eq('code', request.leave_type)
        .maybeSingle(),
    ]);

  const staffIds = staffToTellOfCancelledLeave({
    applicant: request.staff_id,
    watcher: request.reporting_head_id,
    approvers: (chain ?? []).map((step) => step.decided_by),
    actor: actor?.id ?? null,
  });
  if (staffIds.length === 0) return;

  notifyAlert('staff.leave_cancelled', {
    staffIds,
    entity: { type: 'leave_requests', id: request.id },
    link: '/staff/leave',
    vars: {
      staff_name: applicant
        ? [applicant.first_name, applicant.last_name].filter(Boolean).join(' ')
        : '',
      from_date: request.start_date,
      to_date: request.end_date,
      leave_type: type?.name ?? request.leave_type,
    },
  });
}

export async function cancelLeaveRequest(input: unknown): Promise<ActionResult<null>> {
  // Accepts a bare id as well, because that is what the list rows have always
  // passed and there is nothing else a withdrawal needs.
  const parsed = cancelLeaveSchema.safeParse(typeof input === 'string' ? { id: input } : input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    // No page key — see `applyForLeave`. `cancel_leave_request` compares the
    // row's `staff_id` against `iam.current_staff_id()` and refuses anybody
    // who is neither the applicant nor HR, in those words.
    const session = await requireTenant();
    const supabase = await createClient();

    const { data: row, error } = await supabase.rpc('cancel_leave_request', {
      p_request: parsed.data.id,
      p_reason: parsed.data.reason || null,
    });

    if (error) return failed(error, { action: 'cancelLeaveRequest' });

    // Withdrawing a pending request is nobody's news; cancelling approved
    // leave is, to the people who planned cover around it.
    if (row && wasApprovedBeforeCancel(row)) {
      await tellAboutCancelledLeave(supabase, session.schoolId, session.userId, row);
    }

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'cancelLeaveRequest' });
  }
}

/**
 * How many days a range would actually cost, for the apply form's preview.
 *
 * Calls `count_leave_days` — the same function that will decide the stored
 * figure — so the number on the screen and the number in the row cannot differ.
 * Computing it in the browser instead would put the Sunday rule, the holiday
 * list and the sandwich setting into client code and let all three drift.
 */
export async function previewLeaveDays(
  startDate: string,
  endDate: string,
  isHalfDay = false,
): Promise<ActionResult<{ days: number }>> {
  try {
    // No page key — see `applyForLeave`. The school comes from the session and
    // not from the caller, so this cannot be pointed at another tenant's
    // calendar; and what it returns is a count of working days, which the
    // applicant is about to be charged and is entitled to see before she is.
    const session = await requireTenant();
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('count_leave_days', {
      p_school: session.schoolId,
      p_start: startDate,
      p_end: endDate,
      p_half_day: isHalfDay,
    });

    if (error) return failed(error, { action: 'previewLeaveDays' });
    return ok({ days: Number(data ?? 0) });
  } catch (error) {
    return failed(error, { action: 'previewLeaveDays' });
  }
}

/* -------------------------------------------------------------------------- */
/* Leave types                                                                */
/* -------------------------------------------------------------------------- */

export async function saveLeaveType(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string }>> {
  return guardedAction('leave_management', leaveTypeSchema, input, async (values, session) => {
    const supabase = await createClient();

    const row = {
      school_id: session.schoolId,
      code: values.code,
      name: values.name,
      description: values.description || null,
      color: values.color,
      is_paid: values.is_paid,
      counts_toward_balance: values.counts_toward_balance,
      is_active: values.is_active,
      sort_order: values.sort_order,
    };

    if (id) {
      const { error } = await supabase
        .from('leave_types')
        .update(row)
        .eq('id', id)
        .eq('school_id', session.schoolId);
      if (error) throw error;
      refresh();
      return { id };
    }

    const { data, error } = await supabase
      .from('leave_types')
      .insert(row)
      .select('id')
      .single();
    if (error) throw error;

    refresh();
    return { id: data.id };
  });
}

/**
 * Deactivate, never delete.
 *
 * The foreign keys from entitlements and requests are `on delete restrict`, so a
 * type anybody has ever used cannot be removed at all — and a school that has
 * stopped granting sick leave still needs last year's sick leave to render.
 */
export async function setLeaveTypeActive(
  id: string,
  isActive: boolean,
): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('leave_management', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('leave_types')
      .update({ is_active: isActive })
      .eq('id', id)
      .eq('school_id', session.schoolId);
    if (error) return failed(error, { action: 'setLeaveTypeActive' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setLeaveTypeActive' });
  }
}

/* -------------------------------------------------------------------------- */
/* Policies and entitlements                                                  */
/* -------------------------------------------------------------------------- */


/* -------------------------------------------------------------------------- */
/* Settings                                                                   */
/* -------------------------------------------------------------------------- */

export async function saveLeaveSettings(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('leave_management', leaveSettingsSchema, input, async (values, session) => {
    const supabase = await createClient();

    const { error } = await supabase.from('leave_settings').upsert(
      {
        school_id: session.schoolId,
        leave_year_start_month: values.leave_year_start_month,
        leave_year_start_day: values.leave_year_start_day,
        leave_year_end_month: values.leave_year_end_month,
        leave_year_end_day: values.leave_year_end_day,
        sandwich_rule: values.sandwich_rule,
        holiday_preceding_leave: values.holiday_preceding_leave,
        holiday_succeeding_leave: values.holiday_succeeding_leave,
        holiday_between_leave: values.holiday_between_leave,
        allow_without_balance: values.allow_without_balance,
        lwp_leave_type_id: values.lwp_leave_type_id || null,
        between_holidays_as_lwp: values.between_holidays_as_lwp,
        between_holidays_lwp_type_id: values.between_holidays_lwp_type_id || null,
        notify_head_on_apply: values.notify_head_on_apply,
        notify_hr_on_apply: values.notify_hr_on_apply,
      },
      { onConflict: 'school_id' },
    );
    if (error) throw error;

    refresh();
    return null;
  });
}

/* -------------------------------------------------------------------------- */
/* Assignment and balances — all RPCs, for the reasons 0161 gives             */
/* -------------------------------------------------------------------------- */


export async function generateLeaveBalances(
  year?: number,
  staffId?: string,
): Promise<ActionResult<{ rows: number }>> {
  try {
    await requirePage('leave_management', 'edit');
    const supabase = await createClient();

    const { data, error } = await supabase.rpc('generate_leave_balances', {
      ...(year ? { p_year: year } : {}),
      ...(staffId ? { p_staff: staffId } : {}),
    });
    if (error) return failed(error, { action: 'generateLeaveBalances' });

    refresh();
    return ok({ rows: Number(data ?? 0) });
  } catch (error) {
    return failed(error, { action: 'generateLeaveBalances' });
  }
}

export async function adjustLeaveBalance(input: unknown): Promise<ActionResult<null>> {
  const parsed = adjustBalanceSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);

  try {
    await requirePage('leave_management', 'edit');
    const supabase = await createClient();

    const { error } = await supabase.rpc('adjust_leave_balance', {
      p_staff: parsed.data.staff_id,
      p_type: parsed.data.leave_type_id,
      p_delta: parsed.data.delta,
      ...(parsed.data.leave_year ? { p_year: parsed.data.leave_year } : {}),
    });
    if (error) return failed(error, { action: 'adjustLeaveBalance' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'adjustLeaveBalance' });
  }
}

/**
 * Who signs off for a department.
 *
 * Lives here rather than with the department master because level 2 of the
 * approval chain is the only thing that reads it — 0160 added the column for
 * this and nothing else.
 */
export async function setDepartmentHead(
  departmentId: string,
  staffId: string | null,
): Promise<ActionResult<null>> {
  try {
    const session = await requirePage('leave_management', 'edit');
    const supabase = await createClient();

    const { error } = await supabase
      .from('departments')
      .update({ head_staff_id: staffId })
      .eq('id', departmentId)
      .eq('school_id', session.schoolId);
    if (error) return failed(error, { action: 'setDepartmentHead' });

    refresh();
    return ok(null);
  } catch (error) {
    return failed(error, { action: 'setDepartmentHead' });
  }
}

/* -------------------------------------------------------------------------- */
/* The approval chain                                                         */
/* -------------------------------------------------------------------------- */


/* -------------------------------------------------------------------------- */
/* The type editor's one save                                                 */
/* -------------------------------------------------------------------------- */

/**
 * A leave type and what every policy grants of it, written together.
 *
 * The old editor saved a type and stopped, which left the school with a row
 * nobody could apply for: an applicant is offered a type only where a matching
 * `leave_policy_entitlements` row exists, and creating those meant walking back
 * out to the policy list and opening a quota dialog per policy. So the type
 * dialog now carries a line per policy and this action reconciles all of them.
 *
 * "Reconcile", not "insert": the editor sends every policy it offered, ticked
 * or not, and an unticked one whose row exists is a quota being WITHDRAWN. It
 * has to be deleted or the tick box would be a control that only ever turns
 * things on.
 */
export async function saveLeaveTypeWithRules(
  id: string | null,
  input: unknown,
): Promise<ActionResult<{ id: string; granted: number }>> {
  return guardedAction(
    'leave_management',
    leaveTypeWithRulesSchema,
    input,
    async (values, session) => {
      const supabase = await createClient();

      const row = {
        school_id: session.schoolId,
        code: values.type.code,
        name: values.type.name,
        description: values.type.description || null,
        color: values.type.color,
        is_paid: values.type.is_paid,
        counts_toward_balance: values.type.counts_toward_balance,
        is_active: values.type.is_active,
        sort_order: values.type.sort_order,

        // 0263's rules. Every one is stored as the editor sent it; the ones
        // that can be enforced are enforced by `submit_leave_request` and
        // `generate_leave_balances`, not here.
        tag_to: values.type.tag_to || null,
        assign_cycle: values.type.assign_cycle,
        lapse_on_cycle_end: values.type.lapse_on_cycle_end,
        lapse_on_year_end: values.type.lapse_on_year_end,
        pro_rata: values.type.pro_rata,
        credit_after_joining_days: values.type.credit_after_joining_days,
        restrict_day_after_holiday: values.type.restrict_day_after_holiday,
        restrict_day_before_holiday: values.type.restrict_day_before_holiday,
        allow_encashment: values.type.allow_encashment,
        encashment_limit: values.type.allow_encashment ? values.type.encashment_limit : null,
        allow_accumulation: values.type.allow_accumulation,
        accumulation_limit: values.type.allow_accumulation ? values.type.accumulation_limit : null,
        auto_approve_upto: values.type.auto_approve_upto,
        requires_document: values.type.requires_document,
        // A threshold with the switch off is a number nobody can see and the
        // engine would still read; cleared on the way in so the two agree.
        document_required_above: values.type.requires_document
          ? values.type.document_required_above
          : null,
        // A type cannot exclude itself: the check is symmetric and it would
        // refuse every request of its own kind.
        exclusive_with: (values.type.exclusive_with ?? []).filter((typeId) => typeId !== id),
      };

      let typeId = id;
      if (typeId) {
        const { error } = await supabase
          .from('leave_types')
          .update(row)
          .eq('id', typeId)
          .eq('school_id', session.schoolId);
        if (error) throw error;
      } else {
        const { data, error } = await supabase
          .from('leave_types')
          .insert(row)
          .select('id')
          .single();
        if (error) throw error;
        typeId = data.id;
      }

      /*
       * No entitlement rows are written here any more.
       *
       * This used to take a quota per policy off the type dialog and write
       * `leave_policy_entitlements`. 0514 moved the quota onto the grant and
       * the editor stopped sending the array, so the branch ran on an empty
       * list every time — writing nothing, deleting nothing, and describing a
       * model the module no longer has.
       */

      refresh();
      return { id: typeId as string, granted: 0 };
    },
  );
}

/* -------------------------------------------------------------------------- */
/* Assigning a policy to many people at once                                  */
/*                                                                            */
/* `assign_leave_policy` takes one staff member, and rightly so — it closes    */
/* the open assignment and opens a new one in a single transaction, which is   */
/* the part that must not be reimplemented in three places. Everything below   */
/* is therefore a loop over that RPC and differs only in how the list of       */
/* people is arrived at: ticked in a table, a whole department, or a file.     */
/* -------------------------------------------------------------------------- */

/** How many assignments run concurrently. Enough to be quick, few enough to be kind. */
const ASSIGN_BATCH = 12;


export interface ImportAssignmentIssue {
  /** 1-based line of the uploaded file, so the message points at a row a person can find. */
  line: number;
  employeeNo: string;
  reason: string;
}


/* -------------------------------------------------------------------------- */
/* Leave calendars — the period, created once and then left alone             */
/*                                                                            */
/* Table writes rather than an RPC: `leave_calendars` carries the generated    */
/* policy set from `apply_tenant_rls`, so `leave_management:edit` is already   */
/* what decides whether the write lands, and the two invariants that need      */
/* defending in the database — no two periods over one day, no ledger write    */
/* into a closed one — are triggers in 0510 rather than checks an action could */
/* forget. What arrives here from those triggers is a sentence written for the */
/* person reading it, which `failed()` surfaces unaltered.                     */
/* -------------------------------------------------------------------------- */

export async function saveLeaveCalendar(input: unknown): Promise<ActionResult<{ id: string }>> {
  return guardedAction('leave_management', leaveCalendarSchema, input, async (values, session) => {
    const supabase = await createClient();

    /*
     * The label is derived, never typed.
     *
     * `leave_year` is half of the ledger's key and a foreign key target, so a
     * hand-entered one that disagreed with `starts_on` would file the year's
     * balances under a period whose dates say something else. Taking it from
     * the opening date keeps 0169's rule — a leave year is named for the
     * calendar year it OPENS in — true by construction.
     */
    const leave_year = leaveYearOf(values.starts_on);

    const row = {
      school_id: session.schoolId,
      name: values.name,
      leave_year,
      starts_on: values.starts_on,
      ends_on: values.ends_on,
    };

    const { data, error } = values.id
      ? await supabase
          .from('leave_calendars')
          .update(row)
          .eq('id', values.id)
          .eq('school_id', session.schoolId)
          .select('id')
          .single()
      : await supabase.from('leave_calendars').insert(row).select('id').single();

    if (error) throw error;

    refresh();
    return { id: data.id };
  });
}

/**
 * Close a year, or re-open one closed in error.
 *
 * Closing is the only destructive thing on this screen, and it is destructive
 * in the useful direction: 0510's trigger then refuses every balance and
 * encashment write into the period — the generator, an adjustment, an
 * encashment, and a backdated approval landing alike. Re-opening lifts it
 * completely, which is what a correction needs.
 */
export async function setLeaveCalendarClosed(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('leave_management', closeLeaveCalendarSchema, input, async (values, session) => {
    const supabase = await createClient();

    const { error } = await supabase
      .from('leave_calendars')
      .update({ is_closed: values.is_closed })
      .eq('id', values.id)
      .eq('school_id', session.schoolId);
    if (error) throw error;

    refresh();
    return null;
  });
}

/**
 * Remove a period nothing was ever written against.
 *
 * The foreign key from `staff_leave_balances` is `on delete restrict`, so a
 * calendar carrying a ledger refuses to go — this reads the count first only so
 * the refusal is a sentence rather than a constraint name.
 */
export async function deleteLeaveCalendar(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('leave_management', closeLeaveCalendarSchema.pick({ id: true }), input, async (values, session) => {
    const supabase = await createClient();

    const { data: calendar, error: readError } = await supabase
      .from('leave_calendars')
      .select('leave_year, name')
      .eq('id', values.id)
      .eq('school_id', session.schoolId)
      .single();
    if (readError) throw readError;

    const { count } = await supabase
      .from('staff_leave_balances')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', session.schoolId)
      .eq('leave_year', calendar.leave_year);

    // Thrown, not returned: `guardedAction` wraps whatever the handler returns
    // in `ok()`, so a returned `fail()` would arrive at the caller as a
    // success carrying a failure. `describeError` passes a plain Error's
    // message straight through to the toast.
    if ((count ?? 0) > 0) {
      throw new Error(
        `${calendar.name} has ${count} balance row(s) against it. Close the year instead — deleting it would orphan them.`,
      );
    }

    const { error } = await supabase
      .from('leave_calendars')
      .delete()
      .eq('id', values.id)
      .eq('school_id', session.schoolId);
    if (error) throw error;

    refresh();
    return null;
  });
}


/* -------------------------------------------------------------------------- */
/* Granting leave                                                             */
/*                                                                            */
/* This is what "assigning leave" is since 0514: not putting somebody on a     */
/* policy, but saying how many days of which types they get. The scope decides */
/* who — everybody, one department, one person — and the narrowest grant wins  */
/* when more than one covers the same employee.                               */
/* -------------------------------------------------------------------------- */

export async function saveLeaveGrants(
  input: unknown,
): Promise<ActionResult<{ saved: number; balances: boolean }>> {
  return guardedAction('leave_management', leaveGrantBatchSchema, input, async (values, session) => {
    const supabase = await createClient();

    const departmentId = values.scope === 'department' ? (values.department_id ?? null) : null;
    const staffId = values.scope === 'staff' ? (values.staff_id ?? null) : null;
    const calendarId = values.calendar_id;

    let saved = 0;

    for (const line of values.lines) {
      /*
       * Read, then insert or update — never `upsert`.
       *
       * The uniqueness rule for a grant is an EXPRESSION index (0514 folds the
       * three nullable discriminators through `coalesce`), and `on conflict`
       * can never name one. This is the same shape 0513 taught: a PostgREST
       * upsert against anything but a plain unique constraint fails with 42P10
       * and the UI shows no toast at all.
       */
      const lookup = supabase
        .from('leave_grants')
        .select('id')
        .eq('school_id', session.schoolId)
        .eq('leave_type_id', line.leave_type_id)
        .eq('scope', values.scope);

      const scoped = departmentId
        ? lookup.eq('department_id', departmentId)
        : staffId
          ? lookup.eq('staff_id', staffId)
          : lookup.is('department_id', null).is('staff_id', null);

      const { data: existing, error: lookupError } = await scoped
        .eq('calendar_id', calendarId)
        .maybeSingle();
      if (lookupError) throw lookupError;

      const row = {
        school_id: session.schoolId,
        leave_type_id: line.leave_type_id,
        calendar_id: calendarId,
        scope: values.scope,
        department_id: departmentId,
        staff_id: staffId,
        name: values.name,
        effective_from: values.effective_from,
        effective_to: values.effective_to,
        annual_days: line.annual_days,
        is_active: true,
      };

      const { error } = existing
        ? await supabase
            .from('leave_grants')
            .update(row)
            .eq('id', existing.id)
            .eq('school_id', session.schoolId)
        : await supabase.from('leave_grants').insert(row);
      if (error) throw error;

      saved += 1;
    }

    /*
     * And the quota lands, in the same breath.
     *
     * Granting leave and then leaving the ledger at nought is the defect the
     * old assign screen had: the placement looked done from HR's side and the
     * applicant saw every type at "0 of 0 remaining". Scoped to the one person
     * where the grant names one, so a single correction cannot disturb anybody
     * else's ledger.
     */
    const { error: balanceError } = await supabase.rpc('generate_leave_balances', {
      ...(staffId ? { p_staff: staffId } : {}),
    });

    refresh();
    return { saved, balances: !balanceError };
  });
}

/**
 * Withdraw a grant.
 *
 * Deleted rather than deactivated: a grant is a statement about the future, and
 * an inactive one that still sits in the list is the kind of row somebody
 * re-reads as "they get this". What was already credited stays on the ledger —
 * `generate_leave_balances` never lowers `entitled` for a year already granted
 * without being run again, and it never touches what has been taken.
 */
export async function removeLeaveGrant(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('leave_management', removeLeaveGrantSchema, input, async (values, session) => {
    const supabase = await createClient();

    const { error } = await supabase
      .from('leave_grants')
      .delete()
      .eq('id', values.id)
      .eq('school_id', session.schoolId);
    if (error) throw error;

    refresh();
    return null;
  });
}


/* -------------------------------------------------------------------------- */
/* Approval levels                                                            */
/* -------------------------------------------------------------------------- */

/**
 * Replace one scoped chain entirely.
 *
 * Named `saveLeaveApprovalChain` rather than `saveApprovalChain`: the latter
 * already exists for the POLICY chains of 0262, which the approvals screen at
 * `/settings/approvals` still drives. Both will not survive the policy tables,
 * but silently shadowing the old one while it still has a caller would be a
 * quiet way to break that screen.
 *
 * Delete-then-insert rather than a diff, because the levels are an ORDER and a
 * diff would have to decide what "level 2 changed" means when the school has
 * really moved level 3 up. Wiping the scope's rows and writing the array as
 * given makes the saved chain exactly the chain on screen, renumbered from 1.
 *
 * An empty array is a legitimate save: it means this scope has no chain of its
 * own and falls back to the broader one — which is how a department override is
 * removed.
 */
export async function saveLeaveApprovalChain(input: unknown): Promise<ActionResult<{ levels: number }>> {
  return guardedAction('leave_management', approvalChainSaveSchema, input, async (values, session) => {
    const supabase = await createClient();

    const departmentId = values.scope === 'department' ? (values.scope_department_id ?? null) : null;
    const staffId = values.scope === 'staff' ? (values.scope_staff_id ?? null) : null;

    const scoped = supabase
      .from('leave_approval_levels')
      .delete()
      .eq('school_id', session.schoolId)
      .eq('scope', values.scope);

    const { error: clearError } = await (departmentId
      ? scoped.eq('scope_department_id', departmentId)
      : staffId
        ? scoped.eq('scope_staff_id', staffId)
        : scoped.is('scope_department_id', null).is('scope_staff_id', null));
    if (clearError) throw clearError;

    if (values.levels.length > 0) {
      const { error } = await supabase.from('leave_approval_levels').insert(
        values.levels.map((level, index) => ({
          school_id: session.schoolId,
          scope: values.scope,
          scope_department_id: departmentId,
          scope_staff_id: staffId,
          // Renumbered from 1 on every save: a gap would make the editor's
          // "level 3" mean the second step.
          level: index + 1,
          strategy: level.strategy,
          role_id: level.strategy === 'role' ? (level.role_id ?? null) : null,
          staff_id: level.strategy === 'staff' ? (level.staff_id ?? null) : null,
          target_department_id:
            level.strategy === 'named_department_head' ? (level.target_department_id ?? null) : null,
          on_unresolved: level.on_unresolved,
        })),
      );
      if (error) throw error;
    }

    refresh();
    return { levels: values.levels.length };
  });
}

/* -------------------------------------------------------------------------- */
/* Compensatory off                                                           */
/* -------------------------------------------------------------------------- */

/**
 * One department's answer, written as the row is edited.
 *
 * Read-then-write rather than upsert: `comp_off_department_settings` has a
 * plain unique on (school, department) so an upsert WOULD work here — but the
 * rest of this module has moved to read-then-write after 0513's 42P10, and one
 * table doing it differently is the kind of inconsistency that gets copied into
 * the next table, which then has an expression index.
 */
export async function saveCompOffDepartment(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('leave_management', compOffDepartmentSchema, input, async (values, session) => {
    const supabase = await createClient();

    // Scoped, and the `maybeSingle()` is why it has to be: the unique is on
    // (school, department), so without the school this asks a question that has
    // one answer per tenant and expects one answer in total.
    const { data: existing, error: readError } = await supabase
      .from('comp_off_department_settings')
      .select('id')
      .eq('school_id', session.schoolId)
      .eq('department_id', values.department_id)
      .maybeSingle();
    if (readError) throw readError;

    const row = {
      school_id: session.schoolId,
      department_id: values.department_id,
      is_enabled: values.is_enabled,
      max_limit: values.max_limit ?? null,
    };

    const { error } = existing
      ? await supabase
          .from('comp_off_department_settings')
          .update(row)
          .eq('id', existing.id)
          .eq('school_id', session.schoolId)
      : await supabase.from('comp_off_department_settings').insert(row);
    if (error) throw error;

    refresh();
    return null;
  });
}

/** Which leave type earned days are credited to. */
export async function saveCompOffType(input: unknown): Promise<ActionResult<null>> {
  return guardedAction('leave_management', compOffTypeSchema, input, async (values, session) => {
    const supabase = await createClient();

    const { error } = await supabase.from('leave_settings').upsert(
      {
        school_id: session.schoolId,
        comp_off_leave_type_id: values.comp_off_leave_type_id || null,
      },
      { onConflict: 'school_id' },
    );
    if (error) throw error;

    refresh();
    return null;
  });
}


/** One row the importer refused, with the reason and the line to go and look at. */
export interface LeaveCountIssue {
  line: number;
  employeeNo: string;
  leaveType: string;
  reason: string;
}

/**
 * Bulk update of what people get, from an edited spreadsheet.
 *
 * ── What it may and may not write ────────────────────────────────────────────
 * `new_days` becomes a plan of that person's own — a `staff`-scoped grant for
 * the chosen leave year, which is the narrowest scope and therefore beats
 * whatever their department or the school gives them. That is exactly what "so
 * and so gets a different number" means, and it is why the template carries
 * `days_now` beside it: a school can see what it is overriding.
 *
 * `adjust` is a signed correction and goes through `adjust_leave_balance`, the
 * one writer of that column.
 *
 * `used` is exported and still not importable — it is `availed`, whose single
 * writer is the approval landing, because it is the sum of what was actually
 * approved here. `opening_used` is the column for a school arriving from
 * another system: 0527 gives it a column and a writer of its own, so an
 * imported figure reduces the balance and reads as taken without ever
 * pretending a request was approved that was not.
 *
 * ── Row by row, and it keeps going ───────────────────────────────────────────
 * One bad line in a file of four hundred must not throw away the other three
 * hundred and ninety-nine. Each row is applied independently and every refusal
 * comes back with its line number, so the file can be fixed and re-sent — and
 * re-sending the whole thing is safe, because setting the same number twice
 * writes the same row.
 */
export async function importLeaveCounts(
  input: unknown,
): Promise<
  ActionResult<{ applied: number; adjusted: number; openings: number; issues: LeaveCountIssue[] }>
> {
  return guardedAction('leave_management', importLeaveCountsSchema, input, async (values, session) => {
    const supabase = await createClient();

    const [{ data: calendar }, { data: staff }, { data: types }] = await Promise.all([
      supabase
        .from('leave_calendars')
        .select('id, starts_on, ends_on, leave_year, is_closed')
        .eq('id', values.calendar_id)
        .eq('school_id', session.schoolId)
        .single(),
      supabase
        .from('staff')
        .select('id, employee_no')
        .eq('school_id', session.schoolId)
        .eq('status', 'active'),
      supabase
        .from('leave_types')
        .select('id, name, code')
        .eq('school_id', session.schoolId)
        .eq('is_active', true),
    ]);

    if (!calendar) throw new Error('That leave year no longer exists.');
    if (calendar.is_closed) {
      throw new Error(
        'That leave year is closed. Re-open it before importing counts into it.',
      );
    }

    // Matched case-insensitively on either the number or the code/name, because
    // a spreadsheet that has been through Excel and back rarely preserves case.
    const staffByNo = new Map(
      (staff ?? [])
        .filter((row) => row.employee_no)
        .map((row) => [row.employee_no!.trim().toLowerCase(), row.id]),
    );
    const typeByName = new Map<string, string>();
    for (const row of types ?? []) {
      typeByName.set(row.name.trim().toLowerCase(), row.id);
      if (row.code) typeByName.set(row.code.trim().toLowerCase(), row.id);
    }

    const issues: LeaveCountIssue[] = [];
    const touched = new Set<string>();
    let applied = 0;
    let adjusted = 0;
    let openings = 0;

    for (const row of values.rows) {
      const staffId = staffByNo.get(row.employee_no.toLowerCase());
      const typeId = typeByName.get(row.leave_type.toLowerCase());
      const days = row.new_days === '' || row.new_days === undefined ? null : Number(row.new_days);
      const delta = row.adjust === '' || row.adjust === undefined ? 0 : Number(row.adjust);
      const opening =
        row.opening_used === '' || row.opening_used === undefined
          ? null
          : Number(row.opening_used);

      // Nothing said about this row. `opening` is checked against null, not
      // falsiness: a typed 0 means "they had taken none", which is a real
      // statement and clears a figure imported in error.
      if (days === null && delta === 0 && opening === null) continue;

      if (!staffId) {
        issues.push({
          line: row.line,
          employeeNo: row.employee_no,
          leaveType: row.leave_type,
          reason: 'No active employee with that number',
        });
        continue;
      }
      if (!typeId) {
        issues.push({
          line: row.line,
          employeeNo: row.employee_no,
          leaveType: row.leave_type,
          reason: 'No active leave type by that name or code',
        });
        continue;
      }

      if (days !== null) {
        const { data: existing, error: readError } = await supabase
          .from('leave_grants')
          .select('id')
          .eq('school_id', session.schoolId)
          .eq('leave_type_id', typeId)
          .eq('scope', 'staff')
          .eq('staff_id', staffId)
          .eq('calendar_id', calendar.id)
          .maybeSingle();

        if (readError) {
          issues.push({
            line: row.line,
            employeeNo: row.employee_no,
            leaveType: row.leave_type,
            reason: describeError(readError),
          });
          continue;
        }

        const plan = {
          school_id: session.schoolId,
          leave_type_id: typeId,
          calendar_id: calendar.id,
          scope: 'staff' as const,
          department_id: null,
          staff_id: staffId,
          name: row.leave_type.slice(0, 60),
          effective_from: calendar.starts_on,
          effective_to: calendar.ends_on,
          annual_days: days,
          is_active: true,
        };

        const { error } = existing
          ? await supabase
              .from('leave_grants')
              .update(plan)
              .eq('id', existing.id)
              .eq('school_id', session.schoolId)
          : await supabase.from('leave_grants').insert(plan);

        if (error) {
          issues.push({
            line: row.line,
            employeeNo: row.employee_no,
            leaveType: row.leave_type,
            reason: describeError(error),
          });
          continue;
        }

        applied += 1;
        touched.add(staffId);
      }

      if (delta !== 0) {
        const { error } = await supabase.rpc('adjust_leave_balance', {
          p_staff: staffId,
          p_type: typeId,
          p_delta: delta,
          p_year: calendar.leave_year,
        });
        if (error) {
          issues.push({
            line: row.line,
            employeeNo: row.employee_no,
            leaveType: row.leave_type,
            reason: describeError(error),
          });
          continue;
        }
        adjusted += 1;
      }

      if (opening !== null) {
        const { error } = await supabase.rpc('set_leave_opening', {
          p_staff: staffId,
          p_type: typeId,
          p_year: calendar.leave_year,
          p_used: opening,
        });
        if (error) {
          issues.push({
            line: row.line,
            employeeNo: row.employee_no,
            leaveType: row.leave_type,
            reason: describeError(error),
          });
          continue;
        }
        openings += 1;
      }
    }

    /*
     * The quota lands, for exactly the people the file changed.
     *
     * Regenerating per person rather than school-wide: an import that touched
     * four people should not rewrite four hundred ledgers, and the generator is
     * additive on `entitled` alone so a targeted run is the whole job.
     */
    for (const staffId of touched) {
      await supabase.rpc('generate_leave_balances', {
        p_year: calendar.leave_year,
        p_staff: staffId,
      });
    }

    refresh();
    return { applied, adjusted, openings, issues };
  });
}
