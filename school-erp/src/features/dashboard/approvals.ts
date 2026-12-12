import 'server-only';

import { getMessageApprovalSettings } from '@/features/communication/approval-settings';
import { loadExamEntryScope, maySign } from '@/features/exams/entry-scope';
import { loadFeePolicy } from '@/features/fees/collection-rules-data';
import { inFeeYear } from '@/features/fees/year-scope';
import { getMyStaffId } from '@/features/leave/queries';
import { getAcademicYear, type AcademicYearOption } from '@/lib/academic-year';
import { can, canApprove, canEdit, type AccessContext } from '@/lib/auth/permissions';
import { formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

/**
 * One person's approvals, from both sides of the desk.
 *
 * ── Two questions, asked of every approval flow at once ────────────────────
 * "Is anybody waiting on ME?" and "where have MY requests got to?". Each flow
 * already answers both on its own screen — the leave queue, the fee hub, the
 * message approvals, the marks board — and a member of staff who wants to know
 * either has to visit four of them. This is the count from each, gathered.
 *
 * ── Waiting on you counts what you can actually decide ─────────────────────
 * Every queue is gated on exactly what its own screen gates the Approve button
 * on: the leave CHAIN row for a named approver, the `approve` grant for an
 * override, `maySign` for marks. A count that included rows whose buttons the
 * server would refuse is the list of failing buttons each of those screens was
 * fixed to stop drawing.
 *
 * And a request you raised yourself is not waiting on you when the school's
 * rule says nobody decides their own — leave always, fees under four-eyes,
 * messages and marks unless self-approval is switched on. Those are counted on
 * the other side, as YOUR pending requests, which is where they belong.
 *
 * ── Pending is work; approved and rejected are history ─────────────────────
 * The same split `communication/approvals` makes. A pending request is in the
 * count whatever year it was filed under — it is still somebody's job. A
 * decision is a record, so the approved and rejected tallies are the academic
 * year the header is pointed at, and the panel says so. The one exception is
 * the fee queue, which keeps the fee hub's own year scope so the number on the
 * row is the number on the page it opens.
 *
 * ── Every read runs as the reader ──────────────────────────────────────────
 * No definer, no admin client. RLS is still the boundary; the grant checks
 * here only stop a query going out that would be refused anyway.
 */

export interface ApprovalTally {
  pending: number;
  approved: number;
  rejected: number;
}

/** A queue somebody can clear by deciding what is in it. */
export interface WaitingQueue {
  key: 'staff-leave' | 'student-leave' | 'fees' | 'messages' | 'marks';
  label: string;
  hint: string;
  count: number;
  href: string;
}

/** A kind of request this person raises, and how theirs have fared. */
export interface MyRequestKind {
  key: 'leave' | 'fees' | 'messages' | 'marks';
  label: string;
  href: string;
  tally: ApprovalTally;
}

export interface MyApprovals {
  /** The queues this reader may decide in, including the empty ones. */
  waiting: WaitingQueue[];
  waitingTotal: number;
  requests: MyRequestKind[];
  totals: ApprovalTally;
  /** False for a login with no staff record — it has no leave of its own. */
  hasStaffRecord: boolean;
  /** The year the approved and rejected tallies are filed under. */
  yearName: string | null;
}

type Verdict = keyof ApprovalTally;
type Supabase = Awaited<ReturnType<typeof createClient>>;

const ZERO: ApprovalTally = { pending: 0, approved: 0, rejected: 0 };

/** Mapped onto the three columns. A status left out (cancelled, withdrawn, draft) is not counted. */
function tally<S extends string>(
  rows: { status: S }[],
  verdict: Partial<Record<S, Verdict>>,
): ApprovalTally {
  const out = { ...ZERO };
  for (const row of rows) {
    const column = verdict[row.status];
    if (column) out[column] += 1;
  }
  return out;
}

function add(a: ApprovalTally, b: ApprovalTally): ApprovalTally {
  return {
    pending: a.pending + b.pending,
    approved: a.approved + b.approved,
    rejected: a.rejected + b.rejected,
  };
}

const sizeOf = (t: ApprovalTally) => t.pending + t.approved + t.rejected;

/**
 * The PostgREST `or` that keeps every pending row and only this year's
 * decided ones. `until` is the day AFTER the year ends, so the last day counts
 * in full — `Date.UTC` keeps that arithmetic off the server's own zone.
 */
function pendingOrDecidedIn(
  year: AcademicYearOption | null,
  statusColumn: string,
  pendingValue: string,
): string | null {
  if (!year?.start_date || !year.end_date) return null;
  const [y, m, d] = year.end_date.split('-').map(Number);
  const until = new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
  return `${statusColumn}.eq.${pendingValue},and(created_at.gte.${year.start_date},created_at.lt.${until})`;
}

/** A failed read is said out loud and then left off the panel, never shown as a zero. */
function failed(what: string, error: { message: string } | null): boolean {
  if (!error) return false;
  console.error(`[dashboard] approvals: ${what} failed:`, error.message);
  return true;
}

const plural = (n: number, one: string, many: string) =>
  `${formatNumber(n)} ${n === 1 ? one : many}`;

export async function loadMyApprovals(
  ctx: AccessContext,
  profileId: string,
  schoolId: string,
): Promise<MyApprovals> {
  const supabase = await createClient();
  const [year, staffId] = await Promise.all([getAcademicYear(), getMyStaffId(supabase)]);
  const selected = year.selected;

  const env: Env = { supabase, ctx, profileId, schoolId, staffId, year: selected };

  const [staffLeave, studentLeave, fees, messages, marks, myLeave, myFees, myMessages, myMarks] =
    await Promise.all([
      waitingStaffLeave(env),
      waitingStudentLeave(env),
      waitingFees(env),
      waitingMessages(env),
      waitingMarks(env),
      mineLeave(env),
      mineFees(env),
      mineMessages(env),
      mineMarks(env),
    ]);

  const waiting = [staffLeave, studentLeave, fees, messages, marks].filter(
    (queue): queue is WaitingQueue => queue !== null,
  );

  /*
   * Leave is listed whenever there is a staff record, even at nought — every
   * member of staff can apply for it, so "none this year" is an answer. The
   * others appear once there is something in them: a teacher who has never
   * raised a refund does not need a row telling her so.
   */
  const requests = [myLeave, myFees, myMessages, myMarks].filter(
    (kind): kind is MyRequestKind => kind !== null && (kind.key === 'leave' || sizeOf(kind.tally) > 0),
  );

  return {
    waiting,
    waitingTotal: waiting.reduce((sum, queue) => sum + queue.count, 0),
    requests,
    totals: requests.reduce((sum, kind) => add(sum, kind.tally), { ...ZERO }),
    hasStaffRecord: staffId !== null,
    yearName: selected?.name ?? null,
  };
}

interface Env {
  supabase: Supabase;
  ctx: AccessContext;
  profileId: string;
  schoolId: string;
  /** Through 0583's definer — a Teacher cannot read her own `staff` row. */
  staffId: string | null;
  year: AcademicYearOption | null;
}

/* -------------------------------------------------------------------------- */
/* Waiting on you                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Staff leave — the same two sections `/staff/leave/approvals` draws.
 *
 * Routed: the chain rows naming this person, at the level each request has
 * actually reached (`getRequestsAwaitingMe`'s rule — a level-2 approver is not
 * waited on while level 1 is open). Override: with `approve` on Leave
 * Management, every pending request except the reader's own. The routed set is
 * inside the override set, so the larger of the two is the page's total.
 */
async function waitingStaffLeave(env: Env): Promise<WaitingQueue | null> {
  const { supabase, ctx, schoolId, staffId } = env;
  const override = canApprove(ctx, 'leave_management');
  if (!staffId && !override) return null;

  const routed = async (): Promise<number | null> => {
    if (!staffId) return 0;
    const { data: steps, error } = await supabase
      .from('leave_request_approvals')
      .select('leave_request_id, level')
      .eq('school_id', schoolId)
      .eq('approver_id', staffId)
      .eq('status', 'pending');
    if (failed('leave chain', error)) return null;

    const levels = new Map<string, Set<number>>();
    for (const step of steps ?? []) {
      const set = levels.get(step.leave_request_id) ?? new Set<number>();
      set.add(step.level);
      levels.set(step.leave_request_id, set);
    }
    if (levels.size === 0) return 0;

    const { data: requests, error: requestError } = await supabase
      .from('leave_requests')
      .select('id, current_level')
      .eq('school_id', schoolId)
      .in('id', [...levels.keys()])
      .eq('status', 'pending');
    if (failed('leave requests', requestError)) return null;

    return (requests ?? []).filter(
      (row) => row.current_level !== null && (levels.get(row.id)?.has(row.current_level) ?? false),
    ).length;
  };

  const schoolWide = async (): Promise<number | null> => {
    if (!override) return 0;
    let query = supabase
      .from('leave_requests')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', 'pending');
    // Nobody decides their own leave (0262:594).
    if (staffId) query = query.neq('staff_id', staffId);
    const { count, error } = await query;
    return failed('leave override', error) ? null : (count ?? 0);
  };

  const [mine, everyone] = await Promise.all([routed(), schoolWide()]);
  if (mine === null || everyone === null) return null;

  return {
    key: 'staff-leave',
    label: 'Staff leave',
    hint:
      override && mine > 0
        ? `${formatNumber(mine)} routed to you by name, the rest school-wide`
        : override
          ? 'Pending across the school'
          : 'Requests that name you as the approver',
    count: Math.max(mine, everyone),
    href: '/staff/leave/approvals',
  };
}

/** Student leave — the class teacher's own sections, or the whole school as an override. */
async function waitingStudentLeave(env: Env): Promise<WaitingQueue | null> {
  const { supabase, ctx, staffId } = env;
  // The same pair `/students/leave/approvals` reads as "may override".
  const override = canEdit(ctx, 'student_leave') || canApprove(ctx, 'student_leave');
  if (!staffId && !override) return null;

  let query = supabase
    .from('student_leave_requests')
    .select('id', { count: 'exact', head: true })
    .eq('status', 'pending');
  if (!override && staffId) query = query.eq('class_teacher_id', staffId);

  const { count, error } = await query;
  if (failed('student leave', error)) return null;

  return {
    key: 'student-leave',
    label: 'Student leave',
    hint: override ? 'Pending across the school' : 'Students in sections you look after',
    count: count ?? 0,
    href: '/students/leave/approvals',
  };
}

/**
 * The fee hub's four queues, counted the way `/fees/approvals` counts them —
 * the selected year, and only the queues the school has switched on — less the
 * reader's own requests while four-eyes holds.
 */
async function waitingFees(env: Env): Promise<WaitingQueue | null> {
  const { supabase, ctx, schoolId, profileId, year } = env;
  if (!canApprove(ctx, 'fees')) return null;

  const { approvals } = await loadFeePolicy(schoolId);
  const yearId = year?.id ?? null;
  const notMine = `requested_by.is.null,requested_by.neq.${profileId}`;

  const concessions = () => {
    const q = supabase
      .from('student_fee_concessions')
      .select('id, students!inner(academic_session_id)', { count: 'exact', head: true })
      .eq('status', 'pending')
      .eq('students.academic_session_id', yearId ?? '');
    return approvals.four_eyes ? q.or(notMine) : q;
  };
  const waivers = () => {
    const q = supabase.from('fee_waivers').select('id', { count: 'exact', head: true }).eq('status', 'pending');
    return inFeeYear(approvals.four_eyes ? q.or(notMine) : q, yearId);
  };
  const refunds = () => {
    const q = supabase.from('fee_refunds').select('id', { count: 'exact', head: true }).eq('status', 'pending');
    return inFeeYear(approvals.four_eyes ? q.or(notMine) : q, yearId);
  };
  const cancellations = () => {
    const q = supabase
      .from('fee_cancellation_requests')
      .select('id, students!inner(academic_session_id)', { count: 'exact', head: true })
      .eq('status', 'pending')
      .eq('students.academic_session_id', yearId ?? '');
    return approvals.four_eyes ? q.or(notMine) : q;
  };

  const none = Promise.resolve({ count: 0, error: null });
  const [c, w, r, x] = await Promise.all([
    approvals.concession_approval ? concessions() : none,
    approvals.waiver_approval ? waivers() : none,
    approvals.refund_approval ? refunds() : none,
    approvals.cancel_queue ? cancellations() : none,
  ]);
  if ([c, w, r, x].some((result) => failed('fee queue', result.error))) return null;

  const parts = [
    { n: c.count ?? 0, one: 'concession', many: 'concessions' },
    { n: w.count ?? 0, one: 'write-off', many: 'write-offs' },
    { n: r.count ?? 0, one: 'refund', many: 'refunds' },
    { n: x.count ?? 0, one: 'cancellation', many: 'cancellations' },
  ].filter((part) => part.n > 0);

  return {
    key: 'fees',
    label: 'Fee approvals',
    hint:
      parts.length > 0
        ? parts.map((part) => plural(part.n, part.one, part.many)).join(', ')
        : 'Concessions, write-offs, refunds and cancellations',
    count: parts.reduce((sum, part) => sum + part.n, 0),
    href: '/fees/approvals',
  };
}

/** Messages held for a signature — every one, as the Waiting tab shows them. */
async function waitingMessages(env: Env): Promise<WaitingQueue | null> {
  const { supabase, ctx, schoolId, profileId } = env;
  if (!canApprove(ctx, 'communication')) return null;

  const { settings } = await getMessageApprovalSettings(supabase, schoolId);

  let query = supabase
    .from('communications')
    .select('id', { count: 'exact', head: true })
    .eq('approval_status', 'pending');
  if (!settings.allow_self_approval) {
    query = query.or(`created_by.is.null,created_by.neq.${profileId}`);
  }

  const { count, error } = await query;
  if (failed('message queue', error)) return null;

  return {
    key: 'messages',
    label: 'Messages',
    hint: 'Campaigns held until somebody signs them off',
    count: count ?? 0,
    href: '/communication/approvals',
  };
}

/**
 * Marks submitted in the selected year that this person may sign — `maySign`,
 * the mirror of `exam_may_approve()`, so a class teacher under class-teacher
 * routing counts her own sections and an exam-cell member not named on the
 * policy counts nothing.
 */
async function waitingMarks(env: Env): Promise<WaitingQueue | null> {
  const { supabase, ctx, profileId, year } = env;
  if (!can(ctx, 'exams') || !year) return null;

  const scope = await loadExamEntryScope();
  if (scope.approval.mode === 'none') return null;

  const { data: exams, error } = await supabase
    .from('exams')
    .select('id')
    .eq('academic_session_id', year.id);
  if (failed('exams', error)) return null;

  const examIds = (exams ?? []).map((row) => row.id);
  let count = 0;

  if (examIds.length > 0) {
    const { data: batches, error: batchError } = await supabase
      .from('exam_mark_batches')
      .select('section_id, submitted_by')
      .in('exam_id', examIds)
      .eq('status', 'submitted');
    if (failed('mark batches', batchError)) return null;

    count = (batches ?? []).filter(
      (batch) =>
        maySign(scope, profileId, batch.section_id) &&
        (scope.approval.allow_self_approval || batch.submitted_by !== profileId),
    ).length;
  }

  // Not an approver under this policy at all: no row, rather than a row at nought.
  if (count === 0 && !maySign(scope, profileId, null)) return null;

  return {
    key: 'marks',
    label: 'Marks',
    hint: 'Subjects submitted for you to sign off',
    count,
    href: '/exams/approvals',
  };
}

/* -------------------------------------------------------------------------- */
/* Your requests                                                               */
/* -------------------------------------------------------------------------- */

const STANDARD: Partial<Record<string, Verdict>> = {
  pending: 'pending',
  approved: 'approved',
  rejected: 'rejected',
};

/** Your own leave. Every member of staff has some, so this needs no grant. */
async function mineLeave(env: Env): Promise<MyRequestKind | null> {
  const { supabase, schoolId, staffId, year } = env;
  if (!staffId) return null;

  let query = supabase
    .from('leave_requests')
    .select('status')
    .eq('school_id', schoolId)
    .eq('staff_id', staffId);
  const window = pendingOrDecidedIn(year, 'status', 'pending');
  if (window) query = query.or(window);

  const { data, error } = await query.limit(1000);
  if (failed('my leave', error)) return null;

  return {
    key: 'leave',
    label: 'Leave',
    href: '/staff/leave',
    tally: tally(data ?? [], STANDARD),
  };
}

/** Concessions, write-offs, refunds and cancellations you raised. */
async function mineFees(env: Env): Promise<MyRequestKind | null> {
  const { supabase, ctx, profileId, year } = env;
  if (!can(ctx, 'fees')) return null;

  const window = pendingOrDecidedIn(year, 'status', 'pending');
  const scoped = <Q extends { or(filter: string): Q; limit(n: number): Q }>(query: Q) =>
    (window ? query.or(window) : query).limit(1000);

  const results = await Promise.all([
    scoped(supabase.from('student_fee_concessions').select('status').eq('requested_by', profileId)),
    scoped(supabase.from('fee_waivers').select('status').eq('requested_by', profileId)),
    scoped(supabase.from('fee_refunds').select('status').eq('requested_by', profileId)),
    scoped(supabase.from('fee_cancellation_requests').select('status').eq('requested_by', profileId)),
  ]);
  if (results.some((result) => failed('my fee requests', result.error))) return null;

  return {
    key: 'fees',
    label: 'Fee requests',
    href: '/fees/approvals',
    tally: results.reduce(
      (sum, result) => add(sum, tally((result.data ?? []) as { status: string }[], STANDARD)),
      { ...ZERO },
    ),
  };
}

/** Messages you wrote that went for approval. Authorship is `created_by`, as the self-approval rule reads it. */
async function mineMessages(env: Env): Promise<MyRequestKind | null> {
  const { supabase, ctx, profileId, year } = env;
  if (!can(ctx, 'communication')) return null;

  let query = supabase
    .from('communications')
    .select('approval_status')
    .eq('created_by', profileId)
    .in('approval_status', ['pending', 'approved', 'rejected']);
  const window = pendingOrDecidedIn(year, 'approval_status', 'pending');
  if (window) query = query.or(window);

  const { data, error } = await query.limit(1000);
  if (failed('my messages', error)) return null;

  return {
    key: 'messages',
    label: 'Messages',
    href: '/communication/approvals',
    tally: tally(
      (data ?? []).map((row) => ({ status: row.approval_status })),
      STANDARD,
    ),
  };
}

/**
 * Marks you submitted. Sent back is the marks board's word for rejected.
 *
 * Under the `none` policy a `submitted` batch is a leftover from before the
 * school switched approval off — the board itself says "nothing can be
 * waiting" — so it is not counted as pending: nobody is ever going to decide
 * it. The scope is `cache()`d, so this costs nothing beside `waitingMarks`.
 */
async function mineMarks(env: Env): Promise<MyRequestKind | null> {
  const { supabase, ctx, profileId, year } = env;
  if (!can(ctx, 'exams')) return null;

  const scope = await loadExamEntryScope();
  const noStep = scope.approval.mode === 'none';

  let query = supabase
    .from('exam_mark_batches')
    .select('status')
    .eq('submitted_by', profileId)
    .in(
      'status',
      noStep ? ['approved', 'locked', 'sent_back'] : ['submitted', 'approved', 'locked', 'sent_back'],
    );
  const window = pendingOrDecidedIn(year, 'status', 'submitted');
  if (window) query = query.or(window);

  const { data, error } = await query.limit(1000);
  if (failed('my marks', error)) return null;

  return {
    key: 'marks',
    label: 'Marks submitted',
    href: '/exams/approvals',
    tally: tally(data ?? [], {
      submitted: 'pending',
      approved: 'approved',
      // Approved and then locked is still approved.
      locked: 'approved',
      sent_back: 'rejected',
    }),
  };
}
