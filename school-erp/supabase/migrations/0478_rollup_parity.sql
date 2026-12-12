-- =============================================================================
-- 0478 — the parity proof, made standing
--
-- Session N's three rollups were each proved against their live query before
-- they shipped: 326 of 326 attendance rows, 128 of 128 exam groups, 12 of 12
-- fee-dashboard keys, money to the paisa. **That proof was a moment.** This
-- makes it a question anybody can ask, and G33 (`npm run ci:rollups`) asks it.
--
-- ── Why a purpose-built function and not a generic "run this SQL" RPC ──────
-- The guard needs to run three joins the application never runs. The lazy way to
-- let it is an RPC that executes arbitrary SQL — which is a remote code
-- execution hole wearing a helpful name, service-role-only or not. So the
-- comparison lives here, in one read-only function that can do nothing else, and
-- the guard just reads its three rows.
--
-- ── Why it returns counts rather than rows ─────────────────────────────────
-- A parity check that hands back the numbers needs a human to read them. One
-- that hands back "how many groups disagree" can fail on its own, in CI, at
-- three in the morning, which is the only time it matters.
--
-- ── The rollup is never the system of record ───────────────────────────────
-- `attendance`, `exam_marks` and `fee_receipts` are. If this reports a gap the
-- fix is to correct the refresh and re-run it — never to bend the live query
-- until it matches.
-- =============================================================================

begin;

create or replace function public.rollup_parity()
returns table (check_name text, disagreements bigint)
language sql
stable
security definer
set search_path to ''
as $$
  -- Attendance: the trend's three counters, over the window the dashboard draws.
  select 'attendance_day_rollup'::text, count(*)
  from (
    select a.school_id, a.academic_session_id, a.date,
           count(*) marked,
           count(*) filter (where a.status in ('present','late')) present_like,
           count(*) filter (where a.status <> 'holiday') non_holiday
    from public.attendance a
    where a.date > current_date - 45
    group by 1,2,3
  ) l
  full join (
    select * from public.attendance_day_rollup
     where date > current_date - 45
  ) r
    on r.school_id = l.school_id and r.date = l.date
   and r.academic_session_id is not distinct from l.academic_session_id
  where l.marked is distinct from r.marked
     or l.present_like is distinct from r.present_like
     or l.non_holiday is distinct from r.non_holiday

  union all

  -- Exams: every counter the dashboard divides by.
  select 'exam_marks_rollup'::text, count(*)
  from (
    select m.school_id, m.exam_id, m.class_id,
           coalesce(m.class_subject_id, sm.class_subject_id) allocation,
           count(*) rows_total,
           count(*) filter (where m.is_absent) absent_rows,
           count(*) filter (where not m.is_absent and m.marks_obtained is not null) graded_rows,
           count(*) filter (where not m.is_absent and m.marks_obtained is not null
                              and m.pass_marks is not null
                              and m.marks_obtained >= m.pass_marks) pass_ok
    from public.exam_marks m
    left join public.exam_subject_maps sm on sm.id = m.subject_map_id
    group by 1,2,3,4
  ) l
  full join public.exam_marks_rollup r
    on r.school_id = l.school_id and r.exam_id = l.exam_id
   and r.class_id is not distinct from l.class_id
   and r.allocation is not distinct from l.allocation
  where l.rows_total is distinct from r.rows_total
     or l.absent_rows is distinct from r.absent_rows
     or l.graded_rows is distinct from r.graded_rows
     or l.pass_ok is distinct from r.pass_ok

  union all

  -- Fees: the money, in the school's own timezone — the detail 0468 is about.
  select 'fee_collection_rollup'::text, count(*)
  from (
    select f.school_id, f.academic_session_id,
           (f.created_at at time zone coalesce(x.timezone, 'Asia/Kolkata'))::date receipt_date,
           f.class_id, f.payment_mode, (f.deleted_at is not null) is_cancelled,
           count(*) receipts, coalesce(sum(f.amount), 0) sum_amount
    from public.fee_receipts f
    left join public.school_settings x on x.school_id = f.school_id
    where (f.created_at at time zone coalesce(x.timezone, 'Asia/Kolkata'))::date
          > current_date - 400
    group by 1,2,3,4,5,6
  ) l
  full join (
    select * from public.fee_collection_rollup
     where receipt_date > current_date - 400
  ) r
    on r.school_id = l.school_id and r.receipt_date = l.receipt_date
   and r.academic_session_id is not distinct from l.academic_session_id
   and r.class_id is not distinct from l.class_id
   and r.payment_mode is not distinct from l.payment_mode
   and r.is_cancelled is not distinct from l.is_cancelled
  where l.receipts is distinct from r.receipts
     or l.sum_amount is distinct from r.sum_amount;
$$;

comment on function public.rollup_parity() is
  'How many groups each of Session N''s rollups disagrees with its source table
   on. Zero is the only acceptable answer. Read by G33 (npm run ci:rollups).
   The rollup is never the system of record — fix the refresh, not the query.';

revoke all on function public.rollup_parity() from public, anon, authenticated;

commit;
