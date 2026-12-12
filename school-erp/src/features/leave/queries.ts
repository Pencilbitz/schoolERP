import 'server-only';

import { createClient } from '@/lib/supabase/server';
import { fullName, toISODate } from '@/lib/format';
import type {
  LeaveApproverRole,
  LeaveRequestApprovalRow,
  LeaveRequestRow,
  LeaveTypeRow,
  StaffLeaveBalanceView,
} from '@/types/database';

type SupabaseClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Every read here names the school.
 *
 * ── Why, when RLS already does it ──────────────────────────────────────────
 * Because RLS is the backstop and not the rule. Each of these tables carries a
 * tenant policy, so a filterless read returns this school's rows today — but
 * that is the database rescuing code that asked the wrong question, and it is
 * one `security definer` helper or one service-role client away from not being
 * true. Migration 0287 closed the same hole in the fee RPCs and it has been
 * reopened once per module since.
 *
 * It matters more here than in most modules because four of these reads end in
 * `maybeSingle()` or `single()` over a column that is only unique PER SCHOOL —
 * `leave_settings` by nothing at all, a leave type by its `code`, the staff row
 * behind a `profile_id`. Unscoped, those do not leak; they THROW, the moment a
 * second tenant holds a row the reader can see. The apply form would lose its
 * half-day rule and every alert would name a blank leave type, silently.
 *
 * `schoolId` sits directly after `supabase` throughout, which is where the
 * functions that already took it put it.
 */

/**
 * The staff record behind the signed-in login, if this school linked one.
 *
 * Scoped, and `profile_id` alone was never enough: one login can be staff in
 * more than one school on this deployment, and `maybeSingle()` over both is an
 * error rather than an answer — the same fan-out 0342 fixed for parents.
 */
export async function getMyStaff(
  supabase: SupabaseClient,
  schoolId: string,
  profileId: string,
) {
  const { data } = await supabase
    .from('staff')
    .select('id, first_name, last_name, reporting_head_id, department_id, gender')
    .eq('school_id', schoolId)
    .eq('profile_id', profileId)
    .maybeSingle();
  return data;
}

/**
 * Which employee is signed in — and nothing else about them.
 *
 * `getMyStaff` above reads the table, and `staff_select` wants the `staff` page
 * key. `starting_role_grants()` does not give that to a Teacher, so a class
 * teacher reading her OWN row gets `null` back — which every caller then reads
 * as "this login is not linked to a staff record". 0583 added this definer for
 * exactly that: no argument, so it can only ever answer for the caller.
 *
 * Use it wherever a screen needs the identity. The table read is for the
 * screens that also want the department and the reporting head, and those are
 * the office's.
 */
export async function getMyStaffId(supabase: SupabaseClient): Promise<string | null> {
  // Logged, not swallowed. Null here is read by callers as the FACT "this login
  // has no staff record" — one renders "Your login isn't linked to a staff
  // record", another skips the approval queue entirely — so a failed RPC
  // returning the same null is the empty-versus-unknown collapse that
  // `getMyLeaveChain` below was rewritten to stop. There is nothing better to
  // return than null, but there is no excuse for it being silent.
  const { data, error } = await supabase.rpc('my_staff_id');
  if (error) console.error('[leave] my_staff_id failed:', error.message);
  const id = typeof data === 'string' ? data.trim() : '';
  return id.length > 0 ? id : null;
}

/** The half-day and notice rules in force, plus whether leave is set up here. */
export interface MyLeaveRules {
  /** False means the school has no `leave_settings` row at all. */
  configured: boolean;
  allowHalfDay: boolean;
  minNoticeDays: number;
  leaveYear: number;
}

/**
 * The rules the apply form has to obey, asked as the applicant.
 *
 * `leave_settings` selects behind the module's key, so reading it told a
 * teacher nothing and reported a configured school as unconfigured. 0584's
 * definer answers the four values a form actually needs.
 *
 * A table-returning function hands its single row back as a one-element array.
 */
export async function getMyLeaveRules(supabase: SupabaseClient): Promise<MyLeaveRules> {
  const { data } = await supabase.rpc('my_leave_rules');
  const row = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | null;

  return {
    configured: row?.configured === true,
    // Absent is not "off" for either of these: a school with no settings row
    // allows half days and demands no notice, which is what the database's own
    // `coalesce` says.
    allowHalfDay: row?.allow_half_day !== false,
    minNoticeDays: Number(row?.min_notice_days ?? 0),
    leaveYear: Number(row?.leave_year ?? new Date().getUTCFullYear()),
  };
}

/**
 * What this login may apply for, asked as the applicant rather than as HR.
 *
 * The same answer `getMyLeaveOptions` builds, obtained the way the phone has
 * obtained it since 0584 — and the reason to prefer it is that the four reads
 * that version makes are all shut to a Teacher. `leave_types` and
 * `leave_settings` select behind `can_access('leave_management')`, the key HR
 * holds to ADMINISTER the module, and `staff` behind its own. So the form knew
 * which kinds she held and could not learn what any of them were called.
 *
 * It also takes `vw_staff_leave_balances` out of this path, which is worth
 * having on its own: that view is owned by `postgres` without
 * `security_invoker` and granted to `anon`, so it answers every school's ledger
 * to anybody who asks. The definer does the arithmetic instead, for one person.
 *
 * The gender restriction is applied server-side, written exactly as
 * `submit_leave_request` writes it — so a chip that is drawn can be submitted,
 * and one that would be refused is never drawn.
 */
export async function getMyLeaveOffer(supabase: SupabaseClient): Promise<MyLeaveOption[]> {
  const [{ data: kinds }, rules] = await Promise.all([
    supabase.rpc('my_leave_kinds'),
    getMyLeaveRules(supabase),
  ]);

  return ((kinds ?? []) as Record<string, unknown>[]).map((row) => ({
    leaveTypeId: String(row.leave_type_id),
    code: String(row.code ?? ''),
    name: String(row.name ?? ''),
    color: String(row.color ?? ''),
    countsTowardBalance: row.counts_toward_balance !== false,
    // School-wide since 0514, so it is the same answer on every option — kept
    // per option because that is the shape `LeaveApplyPanel` already reads.
    allowHalfDay: rules.allowHalfDay,
    entitled: Number(row.entitled ?? 0),
    available: Number(row.available ?? 0),
  }));
}

export const APPROVER_ROLE_LABELS: Record<LeaveApproverRole, string> = {
  reporting_head: 'Reporting head',
  department_head: 'Department head',
  named_department_head: 'Department head',
  role: 'Role',
  staff: 'Named approver',
  hr: 'HR',
};

export type LeaveChainStep = LeaveRequestApprovalRow & {
  approver_name: string | null;
  decided_by_name: string | null;
  /**
   * What this level IS — "Reporting head", "HR" — for when nobody is named, and
   * as the subtitle under a name. Resolved here because the labels live in
   * this server-only module and the history dialog that shows them does not.
   */
  approver_label: string;
};

export interface LeaveRequestWithNames extends LeaveRequestRow {
  staff_name: string;
  reporting_head_name: string | null;
  decided_by_name: string | null;
  /**
   * Who gave the final answer, for "Approved by …": `decided_by_name` when the
   * request names its decider, else whoever answered the highest level of the
   * chain (by name, or by the level's role when the reader may not see names).
   * Kept apart from `decided_by_name` so a note is never put in the mouth of
   * a level that did not write it.
   */
  final_decider_name: string | null;
  /**
   * Who withdrew or cancelled it, when that is known.
   *
   * `cancelled_by` is a LOGIN (profiles.id, 0645), not a staff id like every
   * other name here, so it is resolved through `staff.profile_id`. Null when the
   * reader may not read that staff row — the history then says "Cancelled"
   * without a name rather than guessing one.
   */
  cancelled_by_name: string | null;
  /**
   * Who the pending level is waiting on, resolved for display.
   *
   * Since 0262 a level may name several people and require all of them, so the
   * summary is "Asha Menon and 2 others" rather than the first name found —
   * which would have read as "waiting on Asha" to four people who were also
   * being waited on.
   */
  awaitingName: string | null;
  awaitingNames: string[];
  awaitingRoleLabel: string | null;
  /** The whole chain, in order — the per-request audit trail 0162 describes. */
  chain: LeaveChainStep[];
  /** Distinct levels, which is what "level 2 of 3" counts. Not row count. */
  levelCount: number;
}

/**
 * Attaches display names, and the approval chain, to a batch of requests.
 *
 * `leave_requests` carries only ids, and PostgREST embedding fights the
 * hand-written `Relationships: []` on `TableDef` — so, same as the fee
 * concession approval screen, names are resolved with one follow-up query over
 * the ids actually present rather than a join. Two extra queries for the whole
 * list, not per row.
 */
async function withNames(
  supabase: SupabaseClient,
  schoolId: string,
  rows: LeaveRequestRow[],
): Promise<LeaveRequestWithNames[]> {
  if (rows.length === 0) return [];

  const { data: chainRows } = await supabase
    .from('leave_request_approvals')
    .select('*')
    .eq('school_id', schoolId)
    .in(
      'leave_request_id',
      rows.map((row) => row.id),
    )
    .order('level');

  const chain = (chainRows ?? []) as LeaveRequestApprovalRow[];

  const staffIds = [
    ...new Set(
      [
        ...rows.flatMap((row) => [row.staff_id, row.reporting_head_id, row.decided_by]),
        ...chain.flatMap((step) => [step.approver_id, step.decided_by]),
      ].filter(Boolean) as string[],
    ),
  ];

  const { data: staffRows } = await supabase
    .from('staff')
    .select('id, first_name, last_name')
    .eq('school_id', schoolId)
    .in('id', staffIds);

  const nameById = new Map(
    (staffRows ?? []).map((s) => [s.id, fullName(s.first_name, s.last_name)]),
  );

  /*
    ── When the `staff` read comes back short ─────────────────────────────────
    `staff_select` wants the `staff` page key and `starting_role_grants()`
    gives the Teacher role none of it, so a NAMED APPROVER reading this queue
    gets rows back from `leave_requests` (0170's policy exists for exactly her)
    and no names to put on them. Every applicant read "Unknown staff": the
    decider could see the dates, the reason and the certificate, and not whose
    leave it was. That is the worst possible subset to show somebody who is
    being asked to say yes or no.

    0591's `leave_queue_staff()` is a definer that returns `staff_name` for
    precisely the rows this caller may see — it is what the phone has always
    read — so it fills the gaps the table read left. It is asked ONLY when
    something is actually missing: an HR reader with the key gets every name
    from the join above and pays nothing for this.

    ── What it cannot fill, and that is deliberate ────────────────────────────
    The queue names APPLICANTS. An approver, a reporting head or a previous
    decider who does not themselves appear in this caller's queue is still
    nameless, and the chain falls back to the ROLE label (`awaitingNames`
    below, and `APPROVER_ROLE_LABELS`) rather than inventing a person. Naming
    them would need a per-request chain definer of its own; "Department head"
    is a true sentence about who is being waited on, and a blank is not.
  */
  const unnamed = staffIds.filter((id) => !nameById.has(id));
  if (unnamed.length > 0) {
    const { data: queue, error } = await supabase.rpc('leave_queue_staff');
    if (error) {
      // Not fatal: a nameless queue is still a decidable queue, and the dates
      // and reason are the decision. Said out loud so "Unknown staff" is never
      // a silent symptom again.
      console.error('[leave] leave_queue_staff failed:', error.message);
    } else {
      for (const row of queue ?? []) {
        if (row.staff_name && !nameById.has(row.staff_id)) {
          nameById.set(row.staff_id, row.staff_name);
        }
      }
    }
  }

  const name = (id: string | null) => (id ? (nameById.get(id) ?? null) : null);

  // Who withdrew or cancelled, by login. Only asked when something was. A
  // login the reader may not look up stays unnamed rather than guessed.
  const cancellers = [...new Set(rows.map((row) => row.cancelled_by).filter(Boolean) as string[])];
  const nameByLogin = new Map<string, string>();
  if (cancellers.length > 0) {
    const { data: byLogin } = await supabase
      .from('staff')
      .select('profile_id, first_name, last_name')
      .eq('school_id', schoolId)
      .in('profile_id', cancellers);
    for (const s of byLogin ?? []) {
      if (s.profile_id) nameByLogin.set(s.profile_id, fullName(s.first_name, s.last_name));
    }
  }

  return rows.map((row) => {
    const mine = chain
      .filter((step) => step.leave_request_id === row.id)
      .map((step) => ({
        ...step,
        approver_name: name(step.approver_id),
        decided_by_name: name(step.decided_by),
        approver_label: APPROVER_ROLE_LABELS[step.approver_role] ?? 'Approver',
      }));

    // Every row still pending at the level the request has reached. One row for
    // a named approver or an HR grant; several when the level is a role.
    const awaitingSteps =
      row.status === 'pending' && row.current_level !== null
        ? mine.filter((step) => step.level === row.current_level && step.status === 'pending')
        : [];

    const awaitingNames = awaitingSteps.map(
      (step) => step.approver_name ?? APPROVER_ROLE_LABELS[step.approver_role],
    );

    // Who gave the final answer. The request's own `decided_by` when it is set
    // and readable; otherwise the highest level that answered, which is the
    // same act seen from the chain — so "Approved by" is never a blank when
    // the trail below it plainly names somebody.
    const lastAnswer = [...mine]
      .filter((step) => step.status === 'approved' || step.status === 'rejected')
      .sort((a, b) => b.level - a.level)[0];
    const finalDecider =
      name(row.decided_by) ??
      (row.status === 'approved' || row.status === 'rejected' || row.decided_at
        ? (lastAnswer?.decided_by_name ??
          lastAnswer?.approver_name ??
          lastAnswer?.approver_label ??
          null)
        : null);

    return {
      ...row,
      staff_name: name(row.staff_id) ?? 'Unknown staff',
      reporting_head_name: name(row.reporting_head_id),
      decided_by_name: name(row.decided_by),
      final_decider_name: finalDecider,
      cancelled_by_name: row.cancelled_by ? (nameByLogin.get(row.cancelled_by) ?? null) : null,
      // The HR level names no person — anybody holding the grant may act — so
      // it is labelled by the role rather than left blank.
      awaitingName:
        awaitingNames.length === 0
          ? null
          : awaitingNames.length === 1
            ? awaitingNames[0]
            : `${awaitingNames[0]} and ${awaitingNames.length - 1} other${
                awaitingNames.length === 2 ? '' : 's'
              }`,
      awaitingNames,
      awaitingRoleLabel: awaitingSteps[0]
        ? APPROVER_ROLE_LABELS[awaitingSteps[0].approver_role]
        : null,
      chain: mine,
      levelCount: new Set(mine.map((step) => step.level)).size,
    };
  });
}

export async function getMyLeaveRequests(
  supabase: SupabaseClient,
  schoolId: string,
  staffId: string,
) {
  const { data } = await supabase
    .from('leave_requests')
    .select('*')
    .eq('school_id', schoolId)
    .eq('staff_id', staffId)
    .order('created_at', { ascending: false });

  return withNames(supabase, schoolId, (data ?? []) as LeaveRequestRow[]);
}

/**
 * Requests waiting on this person's decision.
 *
 * Read from the CHAIN, not from `reporting_head_id`: under a policy with a
 * department-head or HR level, the person who has to act is not the applicant's
 * reporting head, and filtering on that column would show a department head an
 * empty queue while requests sat waiting on them.
 */
export async function getRequestsAwaitingMe(
  supabase: SupabaseClient,
  schoolId: string,
  staffId: string,
) {
  const { data: steps } = await supabase
    .from('leave_request_approvals')
    .select('leave_request_id, level')
    .eq('school_id', schoolId)
    .eq('approver_id', staffId)
    .eq('status', 'pending');

  const ids = [...new Set((steps ?? []).map((step) => step.leave_request_id))];
  if (ids.length === 0) return [];

  const { data } = await supabase
    .from('leave_requests')
    .select('*')
    .eq('school_id', schoolId)
    .in('id', ids)
    .eq('status', 'pending')
    .order('created_at', { ascending: true });

  /**
   * A request whose chain names this person at level 2 is not theirs to decide
   * while level 1 is still open, so the queue shows only what is actually
   * actionable — the alternative is a list where half the Approve buttons fail.
   *
   * A SET of levels per request, not one level: since 0262 the same person can
   * legitimately appear at two levels of one chain, and a Map keyed on the
   * request kept only whichever the query returned last — hiding the request
   * from them at the level they were actually being waited on.
   */
  const pendingLevelsFor = new Map<string, Set<number>>();
  for (const step of steps ?? []) {
    const levels = pendingLevelsFor.get(step.leave_request_id) ?? new Set<number>();
    levels.add(step.level);
    pendingLevelsFor.set(step.leave_request_id, levels);
  }

  const actionable = ((data ?? []) as LeaveRequestRow[]).filter(
    (row) =>
      row.current_level !== null &&
      (pendingLevelsFor.get(row.id)?.has(row.current_level) ?? false),
  );

  return withNames(supabase, schoolId, actionable);
}

/**
 * Every pending request in the school — the HR oversight queue.
 *
 * EVERY row, including the caller's own. There is deliberately no
 * `staff_id <> me` filter here, because the query does not know who is asking
 * and a definer-side one would make this unusable as a plain oversight read —
 * but `decide_leave_approval` refuses the applicant outright ("Somebody else
 * has to decide your own leave", 0262:594), so a caller that draws Approve and
 * Refuse over this list MUST subtract its own rows first or it draws buttons
 * that cannot work. `/staff/leave/approvals` does exactly that; the phone gets
 * the same pair of conditions pre-applied inside 0591's `leave_queue_staff()`.
 */
export async function getAllPendingRequests(supabase: SupabaseClient, schoolId: string) {
  const { data } = await supabase
    .from('leave_requests')
    .select('*')
    .eq('school_id', schoolId)
    .eq('status', 'pending')
    .order('created_at', { ascending: true });

  return withNames(supabase, schoolId, (data ?? []) as LeaveRequestRow[]);
}

/**
 * Leave that has been settled — approved, refused, withdrawn or cancelled — for
 * the "Recently decided" list under the approval queue.
 *
 * Without it a decision vanished the moment it was taken: the queue lists only
 * what is still pending, so nobody could open an approved request again to see
 * who approved it, when, or what they wrote.
 *
 * Two readers, two scopes:
 * - `schoolWide` (somebody holding `leave_management:view`) sees the school's
 *   latest, whoever decided them — including leave another administrator or
 *   approver settled. `leave_requests_select` already lets this reader see
 *   every row.
 * - Anybody else sees only the requests whose chain names them, as approver
 *   or as the one who decided — the same rows 0170's policies let them read.
 */
export async function getRecentlyDecided(
  supabase: SupabaseClient,
  schoolId: string,
  {
    staffId,
    schoolWide,
    limit = 20,
  }: { staffId: string | null; schoolWide: boolean; limit?: number },
): Promise<LeaveRequestWithNames[]> {
  let ids: string[] | null = null;

  if (!schoolWide) {
    if (!staffId) return [];
    const { data: steps } = await supabase
      .from('leave_request_approvals')
      .select('leave_request_id')
      .eq('school_id', schoolId)
      .or(`approver_id.eq.${staffId},decided_by.eq.${staffId}`);
    ids = [...new Set((steps ?? []).map((step) => step.leave_request_id))];
    if (ids.length === 0) return [];
  }

  let query = supabase
    .from('leave_requests')
    .select('*')
    .eq('school_id', schoolId)
    .neq('status', 'pending');
  if (ids) query = query.in('id', ids);

  const { data } = await query.order('updated_at', { ascending: false }).limit(limit);
  return withNames(supabase, schoolId, (data ?? []) as LeaveRequestRow[]);
}

/* -------------------------------------------------------------------------- */
/* Balances                                                                   */
/* -------------------------------------------------------------------------- */

/** What the apply form offers: the types this person's policy grants, with what is left. */
export interface MyLeaveOption {
  leaveTypeId: string;
  code: string;
  name: string;
  color: string;
  countsTowardBalance: boolean;
  allowHalfDay: boolean;
  entitled: number;
  available: number;
}

/**
 * The leave year currently in force, per the school's configured start month.
 *
 * Asks `leave_year_for` rather than deriving it, so the screens and the balance
 * generator can never label the same February differently.
 */
export async function getCurrentLeaveYear(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<number> {
  const { data } = await supabase.rpc('leave_year_for', { p_school: schoolId });
  return Number(data ?? new Date().getUTCFullYear());
}

/**
 * What the apply form offers this person, and what is left of each.
 *
 * ── One question, asked in the database ──────────────────────────────────────
 * This used to resolve a policy, fetch its entitlements, fetch the leave year's
 * calendar to match any per-year override, and then pick a winning row per type
 * in TypeScript. Since 0514 that whole chain is one question — which grant
 * covers this person for this type — and `my_leave_types()` answers it, walking
 * staff → department → school and preferring the leave year's own number over
 * the standing one.
 *
 * Keeping it here in TypeScript was not merely verbose, it was WRONG after
 * 0515: `submit_leave_request` enforces the grant, so a form built from the old
 * entitlement tables would offer one set of types and the server accept
 * another. They agreed only while the two were copies of each other.
 *
 * Everything is in one wave. Every active type is fetched rather than only the
 * granted ones, because the ids to filter by are in the RPC's reply and waiting
 * for it to ask the second question is the sequential round trip 0376 removed.
 * A school has a handful of leave types; the saving is not worth a wave.
 */
export async function getMyLeaveOptions(
  supabase: SupabaseClient,
  schoolId: string,
  staffId: string,
): Promise<MyLeaveOption[]> {
  const year = await getCurrentLeaveYear(supabase, schoolId);

  const [{ data: granted }, { data: types }, { data: balances }, { data: settings }, { data: me }] =
    await Promise.all([
      supabase.rpc('my_leave_types', { p_school: schoolId, p_staff: staffId }),
      supabase
        .from('leave_types')
        .select('id, code, name, color, counts_toward_balance, gender_restriction, sort_order')
        .eq('school_id', schoolId)
        .eq('is_active', true)
        .order('sort_order'),
      supabase
        .from('vw_staff_leave_balances')
        .select('*')
        .eq('school_id', schoolId)
        .eq('staff_id', staffId)
        .eq('leave_year', year),
      // Half days are a school-wide rule since 0514, not a per-person one —
      // and `leave_settings` is one row PER SCHOOL, so the filter is what makes
      // `maybeSingle()` a question with an answer rather than one that throws
      // the moment the reader can see a second tenant's row.
      supabase
        .from('leave_settings')
        .select('allow_half_day')
        .eq('school_id', schoolId)
        .maybeSingle(),
      supabase
        .from('staff')
        .select('gender')
        .eq('school_id', schoolId)
        .eq('id', staffId)
        .maybeSingle(),
    ]);

  type GrantedType = { leave_type_id: string; annual_days: number };
  const grants = new Map(
    ((granted ?? []) as GrantedType[]).map((row) => [row.leave_type_id, row]),
  );

  // Nothing has been granted to this person: the form has nothing to offer and
  // says so, rather than presenting choices the server would refuse.
  if (grants.size === 0) return [];

  const balanceByType = new Map(
    ((balances ?? []) as StaffLeaveBalanceView[]).map((row) => [row.leave_type_id, row]),
  );
  const allowHalfDay = settings?.allow_half_day ?? true;
  const myGender = (me?.gender ?? '').toLowerCase();

  return ((types ?? []) as Pick<
    LeaveTypeRow,
    'id' | 'code' | 'name' | 'color' | 'counts_toward_balance' | 'gender_restriction'
  >[])
    .filter((type) => {
      if (!grants.has(type.id)) return false;
      // Maternity is not offered to a man. `submit_leave_request` refuses it
      // too; filtering here means the form never presents a choice that cannot
      // be made.
      const restriction = type.gender_restriction;
      return !restriction || restriction.toLowerCase() === myGender;
    })
    .map((type) => {
      const balance = balanceByType.get(type.id);
      return {
        leaveTypeId: type.id,
        code: type.code,
        name: type.name,
        color: type.color,
        countsTowardBalance: type.counts_toward_balance,
        allowHalfDay,
        entitled: Number(balance?.entitled ?? grants.get(type.id)?.annual_days ?? 0),
        available: Number(balance?.available ?? 0),
      };
    });
}

/** One person's ledger for a year, for the balances screen. */
export async function getLeaveBalances(
  supabase: SupabaseClient,
  schoolId: string,
  staffId: string,
  year: number,
): Promise<StaffLeaveBalanceView[]> {
  const { data } = await supabase
    .from('vw_staff_leave_balances')
    .select('*')
    .eq('school_id', schoolId)
    .eq('staff_id', staffId)
    .eq('leave_year', year)
    .order('leave_type_name');

  return (data ?? []) as StaffLeaveBalanceView[];
}

export interface LeaveOverview {
  pending: number;
  approvedThisMonth: number;
  rejectedThisMonth: number;
  staffCount: number;
  /** Employees with no open policy assignment — the module is inert for them. */
  unassigned: number;
  recent: LeaveRequestWithNames[];
  /**
   * Approved leave that covers today.
   *
   * The one fact a leave screen is actually asked for in the morning — who is
   * not in the building — and the only one on this page that no other count
   * restates. Everything else here is a tally of paperwork.
   */
  outToday: LeaveRequestWithNames[];
}

export async function getLeaveOverview(
  supabase: SupabaseClient,
  schoolId: string,
): Promise<LeaveOverview> {
  const monthStart = new Date();
  monthStart.setDate(1);
  monthStart.setHours(0, 0, 0, 0);
  const monthStartIso = monthStart.toISOString();

  const today = toISODate(new Date());

  const [
    { data: recentData },
    pendingCount,
    approvedCount,
    rejectedCount,
    staffCountResult,
    { data: assigned },
    { data: outData },
  ] = await Promise.all([
    supabase
      .from('leave_requests')
      .select('*')
      .eq('school_id', schoolId)
      .order('created_at', { ascending: false })
      .limit(10),
    supabase
      .from('leave_requests')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', 'pending'),
    supabase
      .from('leave_requests')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', 'approved')
      .gte('decided_at', monthStartIso),
    supabase
      .from('leave_requests')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', 'rejected')
      .gte('decided_at', monthStartIso),
    supabase
      .from('staff')
      .select('*', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', 'active'),
    supabase
      .from('leave_policy_assignments')
      .select('staff_id')
      .eq('school_id', schoolId)
      .is('effective_to', null),
    // Overlaps today, rather than starts today: somebody three days into a
    // week off is still out, and a "starts today" filter would show an empty
    // list every day but Monday.
    supabase
      .from('leave_requests')
      .select('*')
      .eq('school_id', schoolId)
      .eq('status', 'approved')
      .lte('start_date', today ?? '')
      .gte('end_date', today ?? '')
      .order('start_date', { ascending: true }),
  ]);

  const staffCount = staffCountResult.count ?? 0;
  const assignedCount = new Set((assigned ?? []).map((row) => row.staff_id)).size;

  return {
    pending: pendingCount.count ?? 0,
    approvedThisMonth: approvedCount.count ?? 0,
    rejectedThisMonth: rejectedCount.count ?? 0,
    staffCount,
    unassigned: Math.max(0, staffCount - assignedCount),
    recent: await withNames(supabase, schoolId, (recentData ?? []) as LeaveRequestRow[]),
    outToday: await withNames(supabase, schoolId, (outData ?? []) as LeaveRequestRow[]),
  };
}

/* -------------------------------------------------------------------------- */
/* The balance ledger                                                         */
/* -------------------------------------------------------------------------- */

export interface LeaveLedgerPerson {
  staffId: string;
  name: string;
  employeeNo: string | null;
  isMe: boolean;
  rows: StaffLeaveBalanceView[];
  /** Only the types that actually draw down a balance are worth totalling. */
  totals: { entitled: number; availed: number; available: number };
}

export interface LeaveLedger {
  year: number;
  /** The school's leave-year start month, for the "2026-27" style label. */
  startMonth: number;
  people: LeaveLedgerPerson[];
}

/**
 * Every balance this reader is allowed to see, grouped by person.
 *
 * The SCHOOL is named; WHOSE balances inside it is still RLS's answer. The two
 * are different questions and only the second is subtle: 0161's select policy
 * decides my own, my team's as their reporting head, or everybody's if I hold
 * the view grant, and filtering by `staff_id` here as well would narrow HR's
 * own view to themselves. Naming the tenant narrows none of that — it only
 * removes rows that were never this school's to group.
 */
export async function getLeaveLedger(
  supabase: SupabaseClient,
  schoolId: string,
  myStaffId: string | null,
): Promise<LeaveLedger> {
  const [year, { data: settings }] = await Promise.all([
    getCurrentLeaveYear(supabase, schoolId),
    supabase
      .from('leave_settings')
      .select('leave_year_start_month')
      .eq('school_id', schoolId)
      .maybeSingle(),
  ]);

  const { data: rows } = await supabase
    .from('vw_staff_leave_balances')
    .select('*')
    .eq('school_id', schoolId)
    .eq('leave_year', year)
    .order('leave_type_name');

  const balances = (rows ?? []) as StaffLeaveBalanceView[];
  const staffIds = [...new Set(balances.map((row) => row.staff_id))];

  const { data: staffRows } = staffIds.length
    ? await supabase
        .from('staff')
        .select('id, first_name, last_name, employee_no')
        .eq('school_id', schoolId)
        .in('id', staffIds)
    : { data: [] };

  const staffById = new Map(
    (staffRows ?? []).map((row) => [
      row.id,
      {
        name: fullName(row.first_name, row.last_name),
        employeeNo: row.employee_no,
      },
    ]),
  );

  const people = staffIds
    // Mine first — on a screen that may show the whole school, the reader is
    // almost always looking for their own row.
    .sort((a, b) => {
      if (a === myStaffId) return -1;
      if (b === myStaffId) return 1;
      return (staffById.get(a)?.name ?? '').localeCompare(staffById.get(b)?.name ?? '');
    })
    .map((staffId) => {
      const mine = balances.filter((row) => row.staff_id === staffId);
      const counted = mine.filter((row) => row.counts_toward_balance);

      return {
        staffId,
        name: staffById.get(staffId)?.name ?? 'Unknown staff',
        employeeNo: staffById.get(staffId)?.employeeNo ?? null,
        isMe: staffId === myStaffId,
        rows: mine,
        totals: {
          entitled: counted.reduce((sum, row) => sum + Number(row.entitled), 0),
          availed: counted.reduce((sum, row) => sum + Number(row.availed), 0),
          available: counted.reduce((sum, row) => sum + Number(row.available), 0),
        },
      };
    });

  return { year, startMonth: settings?.leave_year_start_month ?? 4, people };
}


/* -------------------------------------------------------------------------- */
/* "Who will this go to?"                                                     */
/* -------------------------------------------------------------------------- */

export interface LeaveChainPreviewStep {
  level: number;
  strategy: LeaveApproverRole;
  approverId: string | null;
  approverName: string | null;
  detail: string | null;
}

/**
 * The chain one person's own request would take, resolved but not stored.
 *
 * Asked per staff member, because that is the only honest answer:
 * `reporting_head` and `department_head` resolve against the applicant, so one
 * chain routes two colleagues to two different people. A form that promised
 * "goes to your reporting head" without naming them was telling somebody a rule
 * when what they wanted was a name.
 *
 * Since 0516 the chain is the school's, or the applicant's own department's, so
 * there is no policy to look up first. Resolving one was not just a wasted
 * round trip — with policies no longer assigned, `effective_leave_policy`
 * returns null and this returned an EMPTY chain, so the apply form would have
 * quietly stopped naming anybody.
 *
 * The one read in this file that takes no `schoolId`, and correctly:
 * `preview_leave_chain_for` is `security definer` and resolves the school from
 * `current_school_id()` itself, refusing a `p_staff` that belongs to another
 * one. Passing a school in would be a second copy of an answer the function
 * already has.
 */
/**
 * The approval route this login's own leave would take.
 *
 * Returns `null` — not `[]` — when the question could not be asked. The two
 * mean opposite things to an applicant ("nobody has to approve this" versus
 * "we do not know"), and collapsing them is the bug this function was rewritten
 * to fix.
 */
export async function getMyLeaveChain(
  supabase: SupabaseClient,
): Promise<LeaveChainPreviewStep[] | null> {
  /*
   * `my_leave_chain()` (0594), not `preview_leave_chain_for(p_staff)`.
   *
   * The older function opens with a `can_do('leave_management','view')` guard
   * and RAISES without it — which the whole staffroom is without. The error was
   * then discarded by destructuring `data` alone, the chain came back empty,
   * and the apply form drew its no-approvers fallback: "your policy asks for no
   * approval, so requests are granted immediately". Verified wrong on DEMO —
   * the application that sentence was shown over came back "level 1 of 2".
   *
   * A silent empty is the dangerous failure here, so the error is no longer
   * swallowed: it is logged, and the caller is told the difference between
   * "nobody has to approve this" and "we could not find out".
   */
  const { data, error } = await supabase.rpc('my_leave_chain');

  if (error) {
    console.error('[leave] my_leave_chain failed:', error.message);
    return null;
  }

  return (data ?? []).map((row) => ({
    level: row.level,
    strategy: row.strategy,
    approverId: row.approver_id,
    approverName: row.approver_name,
    detail: row.detail,
  }));
}

/** What the applicant has of the type they asked for — for the approver. */
export interface LeaveRequestBalance {
  countsTowardBalance: boolean;
  entitled: number;
  available: number;
  /** Days on the applicant's OTHER pending requests of the same type and year. */
  pendingElsewhere: number;
}

/**
 * The applicant's balance behind each request in a queue, keyed by request id.
 *
 * Through 0645's definer rather than `staff_leave_balances`, whose policy lets
 * the reporting head read it but not a department head or a level-2 approver —
 * who still has to decide. A failed read returns an empty map: the queue still
 * works, it just shows no balance line.
 */
export async function getLeaveBalancesFor(
  supabase: SupabaseClient,
  requestIds: string[],
): Promise<Record<string, LeaveRequestBalance>> {
  if (requestIds.length === 0) return {};

  const { data, error } = await supabase.rpc('leave_request_balances', {
    p_ids: requestIds,
  });
  if (error) {
    console.error('[leave] leave_request_balances failed:', error.message);
    return {};
  }

  return Object.fromEntries(
    (data ?? []).map((row) => [
      row.request_id,
      {
        countsTowardBalance: row.counts_toward_balance,
        entitled: Number(row.entitled),
        available: Number(row.available),
        pendingElsewhere: Number(row.pending_elsewhere),
      },
    ]),
  );
}
