-- =============================================================================
-- 0645 — approved leave can be cancelled until the day it starts, and the
--        approver sees what the applicant has left
--
-- ── What a school asked for ──────────────────────────────────────────────────
-- "After approval also give cancel, up to the same day." Plans change: the
-- wedding is postponed, the fever breaks a day early. Until now an application
-- could be withdrawn only while it was still `pending`; once anybody had signed
-- it, the applicant had no way back. 0170 left this out on purpose because
-- undoing an approval is more than flipping a status. Approving a request
-- already did two things that have to be reversed:
--
--   staff   `finalize_leave_request` adds `total_days` to the ledger's
--           `availed`, and writes a `leave` row into `staff_attendance_days`
--           for every working day of a full-day request (never over a punch).
--   student `decide_student_leave` upserts a `leave` row into `attendance` for
--           every date of the range.
--
-- ── The rule: up to and including the first day ──────────────────────────────
-- An approved request can be cancelled while today, on the school's clock
-- (IST, as every other "today" in these migrations), is on or before its START
-- date. That covers "it starts tomorrow" and "it starts today and I am coming
-- in after all". It does not cover a leave already under way: those days have
-- partly been taken and may already be in payroll. Correcting one of those is
-- HR's job, and the balance-adjustment screen is where HR does it.
--
-- Pending requests are unchanged: they can be withdrawn at any time, by the
-- same people as before.
--
-- ── What is put back ─────────────────────────────────────────────────────────
--   staff    `availed` loses exactly what `finalize_leave_request` added, on the
--            same ledger row (same leave year rule), and never goes below zero
--            (the table's own CHECK). Attendance `leave` rows that approval
--            wrote are deleted, but only where the day has no punch and no
--            OTHER approved request still covers it. A day the office has
--            since re-marked keeps its new status.
--   student  The `leave` rows in `attendance` from today to the end of the
--            range are deleted, unless another approved request covers that
--            date. The register then shows the child as unmarked, and the
--            teacher marks what really happened.
--
-- ── Who ──────────────────────────────────────────────────────────────────────
--   staff    The applicant, or HR (`leave_management` edit). Same as 0170.
--   student  The family: a guardian holding `parent_leave` edit, or the student
--            on their own login. These are the people 0133's update policy
--            already lets withdraw a pending request. The office can too, with
--            `student_leave` edit.
--
-- ── The approver's view of the balance ───────────────────────────────────────
-- `leave_request_balances(ids)` answers, for each staff request the caller can
-- see, what the applicant is entitled to for that kind of leave in that leave
-- year, what is left, and how many days are waiting on other pending
-- requests. It is a definer because the ledger is readable only by the person,
-- their reporting head and HR (0169), while a department head or a named
-- level-2 approver also has to decide. Visibility follows
-- `leave_requests_select` exactly, so it shows nothing the caller could not
-- already open.
--
-- ── Telling the people who planned around it ─────────────────────────────────
-- Two new alerts, `staff.leave_cancelled` (to whoever approved it, and the
-- reporting head) and `student.leave_cancelled` (to the class teacher). Like
-- every alert they are code (the catalogue) plus a per-school rule. Both
-- cancel functions now stamp `cancelled_by = auth.uid()`, which is what lets
-- the phone's alert route prove the caller really did cancel the request,
-- the same way `decided_by` proves a decision. Section 4 switches the new
-- alerts on for schools that already announce leave, with the same carriers
-- minus SMS (no DLT template is registered for these wordings yet).
-- =============================================================================

begin;

alter table public.leave_requests
  add column if not exists cancelled_by uuid references public.profiles(id) on delete set null;

-- -----------------------------------------------------------------------------
-- 1. Staff: cancel_leave_request — same signature, approved now allowed
-- -----------------------------------------------------------------------------
create or replace function public.cancel_leave_request(
  p_request uuid,
  p_reason  text default null
)
returns public.leave_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_actor  uuid := (select iam.current_staff_id());
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_row    public.leave_requests;
  v_type   public.leave_types;
  v_was    text;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;

  select * into v_row from public.leave_requests
   where id = p_request and school_id = v_school
   for update;
  if v_row.id is null then
    raise exception 'That leave request no longer exists' using errcode = 'P0002';
  end if;

  if v_row.staff_id is distinct from v_actor
     and not coalesce(public.can_do('leave_management', 'edit'), false) then
    raise exception 'Only the applicant, or HR, can cancel this request'
      using errcode = '42501';
  end if;

  if v_row.status not in ('pending', 'approved') then
    raise exception 'This request is already %',
      case v_row.status when 'cancelled' then 'cancelled' else 'decided' end
      using errcode = 'P0001';
  end if;

  if v_row.status = 'approved' and v_row.start_date < v_today then
    raise exception 'This leave started on % — approved leave can be cancelled only up to its first day. Ask HR to correct it.',
      to_char(v_row.start_date, 'FMDD Mon YYYY')
      using errcode = 'P0001';
  end if;

  v_was := v_row.status;

  update public.leave_request_approvals set status = 'skipped'
   where leave_request_id = p_request and status = 'pending';

  update public.leave_requests set
    status        = 'cancelled',
    current_level = null,
    cancelled_at  = now(),
    cancelled_by  = auth.uid(),
    cancel_reason = nullif(btrim(coalesce(p_reason, '')), '')
  where id = p_request
  returning * into v_row;

  if v_was = 'approved' then
    select * into v_type from public.leave_types where id = v_row.leave_type_id;

    -- The mirror of `finalize_leave_request`: the same row, the same figure.
    if v_type.counts_toward_balance then
      update public.staff_leave_balances set
        availed    = greatest(0, availed - v_row.total_days),
        updated_at = now()
       where school_id     = v_row.school_id
         and staff_id      = v_row.staff_id
         and leave_type_id = v_row.leave_type_id
         and leave_year    = public.leave_year_for(v_row.school_id, v_row.start_date);
    end if;

    -- Only the rows approval wrote: full days, a balance-counting type, no
    -- punch, still `leave`, still carrying approval's remark, and not covered
    -- by another approved request. Matched on the remark's suffix rather than
    -- the whole text, so a type renamed since approval still matches.
    if not coalesce(v_row.is_half_day, false) and v_type.counts_toward_balance then
      delete from public.staff_attendance_days d
       where d.staff_id = v_row.staff_id
         and d.school_id = v_row.school_id
         and d.date between v_row.start_date and v_row.end_date
         and d.status = 'leave'
         and d.punches = 0
         and d.remark like '% (approved leave)'
         and not exists (
           select 1 from public.leave_requests o
            where o.staff_id = v_row.staff_id
              and o.id <> v_row.id
              and o.status = 'approved'
              and not coalesce(o.is_half_day, false)
              and d.date between o.start_date and o.end_date
         );
    end if;
  end if;

  return v_row;
end;
$$;

comment on function public.cancel_leave_request(uuid, text) is
  'The applicant (or HR with leave_management edit) cancels a staff leave '
  'request: a pending one at any time, an approved one up to and including its '
  'first day (IST). Cancelling an approved request gives the days back to the '
  'ledger and removes the attendance leave rows approval wrote. See 0170, 0645.';

revoke all on function public.cancel_leave_request(uuid, text) from public, anon;
grant execute on function public.cancel_leave_request(uuid, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. Student: cancel_student_leave — new
-- -----------------------------------------------------------------------------
alter table public.student_leave_requests
  add column if not exists cancelled_at  timestamptz,
  add column if not exists cancelled_by  uuid references public.profiles(id) on delete set null,
  add column if not exists cancel_reason text;

create or replace function public.cancel_student_leave(
  p_id     uuid,
  p_reason text default null
)
returns public.student_leave_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_today  date := (now() at time zone 'Asia/Kolkata')::date;
  v_row    public.student_leave_requests;
  v_was    text;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;

  select * into v_row from public.student_leave_requests
   where id = p_id and school_id = v_school
   for update;
  if v_row.id is null then
    raise exception 'That leave request no longer exists' using errcode = 'P0002';
  end if;

  -- The family, exactly as 0133's update policy admits them, or the office.
  -- Each arm is coalesced: a parent has no student id, so `student_id = null`
  -- is NULL, and `not (NULL or false)` is NULL — which an IF treats as "do not
  -- raise". Without the coalesce every signed-in user could cancel any child's
  -- leave in the school.
  if not (
       coalesce(v_row.student_id = (select iam.current_student_id()), false)
    or (coalesce(v_row.student_id = any((select iam.guardian_student_ids())::uuid[]), false)
        and coalesce(public.can_access('parent_leave', true), false))
    or coalesce(public.can_do('student_leave', 'edit'), false)
  ) then
    raise exception 'Only the family, or the office, can cancel this request'
      using errcode = '42501';
  end if;

  if v_row.status not in ('pending', 'approved') then
    raise exception 'This request is already %',
      case v_row.status when 'cancelled' then 'cancelled' else 'decided' end
      using errcode = 'P0001';
  end if;

  if v_row.status = 'approved' and v_row.start_date < v_today then
    raise exception 'This leave started on % — approved leave can be cancelled only up to its first day. Please call the class teacher.',
      to_char(v_row.start_date, 'FMDD Mon YYYY')
      using errcode = 'P0001';
  end if;

  v_was := v_row.status;

  update public.student_leave_requests set
    status        = 'cancelled',
    cancelled_at  = now(),
    cancelled_by  = auth.uid(),
    cancel_reason = nullif(btrim(coalesce(p_reason, '')), '')
  where id = p_id
  returning * into v_row;

  -- Approval pre-filled the register with `leave`; take those rows back so
  -- the teacher marks the day as it really goes.
  if v_was = 'approved' then
    delete from public.attendance a
     where a.student_id = v_row.student_id
       and a.school_id  = v_row.school_id
       and a.date between greatest(v_row.start_date, v_today) and v_row.end_date
       and a.status = 'leave'
       and not exists (
         select 1 from public.student_leave_requests o
          where o.student_id = v_row.student_id
            and o.id <> v_row.id
            and o.status = 'approved'
            and a.date between o.start_date and o.end_date
       );
  end if;

  return v_row;
end;
$$;

comment on function public.cancel_student_leave(uuid, text) is
  'The family (guardian with parent_leave edit, or the student) or the office '
  '(student_leave edit) cancels a child''s leave request: a pending one at any '
  'time, an approved one up to and including its first day (IST). Cancelling '
  'an approved one removes the register''s pre-filled leave rows. See 0645.';

revoke all on function public.cancel_student_leave(uuid, text) from public, anon;
grant execute on function public.cancel_student_leave(uuid, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. leave_request_balances — what the applicant has left, for the approver
-- -----------------------------------------------------------------------------
create or replace function public.leave_request_balances(p_ids uuid[])
returns table (
  request_id            uuid,
  counts_toward_balance boolean,
  entitled              numeric,
  available             numeric,
  pending_elsewhere     numeric
)
language sql
stable
security definer
set search_path = ''
as $$
  with me as (
    select (select iam.current_staff_id())     as staff_id,
           (select public.current_school_id()) as school_id,
           ((select public.can_do('leave_management', 'view'))
            or (select public.can_do('leave_management', 'approve'))) as may_all
  ),
  req as (
    -- The same visibility as `leave_requests_select` (0170), and no wider.
    select r.*
      from public.leave_requests r
     cross join me
     where r.id = any(p_ids)
       and r.school_id = me.school_id
       and (
             r.staff_id          = me.staff_id
          or r.reporting_head_id = me.staff_id
          or me.may_all
          or public.is_named_leave_approver(r.id)
       )
     limit 500
  )
  select req.id,
         coalesce(t.counts_toward_balance, true),
         coalesce(b.entitled, g.annual_days, 0)::numeric,
         coalesce(
           b.entitled + b.carried_forward + b.adjusted
             - b.availed - b.opening_availed - b.encashed,
           0
         )::numeric,
         coalesce((
           select sum(coalesce(o.total_days, o.days::numeric))
             from public.leave_requests o
            where o.staff_id      = req.staff_id
              and o.leave_type_id = req.leave_type_id
              and o.status        = 'pending'
              and o.id           <> req.id
              and public.leave_year_for(o.school_id, o.start_date)
                  = public.leave_year_for(req.school_id, req.start_date)
         ), 0)::numeric
    from req
    left join public.leave_types t
      on t.id = req.leave_type_id
    left join public.staff_leave_balances b
      on b.school_id     = req.school_id
     and b.staff_id      = req.staff_id
     and b.leave_type_id = req.leave_type_id
     and b.leave_year    = public.leave_year_for(req.school_id, req.start_date)
    left join lateral public.effective_leave_grant(
      req.school_id, req.staff_id, req.leave_type_id, req.start_date) g
      on true
   where req.leave_type_id is not null
$$;

comment on function public.leave_request_balances(uuid[]) is
  'For each staff leave request the caller may see (same rule as '
  'leave_requests_select), the applicant''s entitlement and remaining balance '
  'for that leave type and year, plus days waiting on their other pending '
  'requests of the same type. For the approval queues. See 0645.';

revoke all on function public.leave_request_balances(uuid[]) from public, anon;
grant execute on function public.leave_request_balances(uuid[]) to authenticated;


-- -----------------------------------------------------------------------------
-- 4. The two new alerts, on where the school already announces leave
-- -----------------------------------------------------------------------------
-- A school that has switched on "Leave request awaiting approval" has decided
-- approvers should hear about leave; a cancellation is the same news in
-- reverse. Same for "Student leave approved" and the class teacher. Copied, not
-- invented: the same carriers, minus SMS. Never overwrites a rule a school has
-- already set for the new keys.
insert into public.communication_alert_rules (school_id, event_key, is_enabled, channels, audience)
select r.school_id,
       v.new_key,
       true,
       array(select c from unnest(r.channels) c where c in ('notice', 'push', 'email')),
       'staff'
  from public.communication_alert_rules r
  join (values ('staff.leave_applied',    'staff.leave_cancelled'),
               ('student.leave_approved', 'student.leave_cancelled')) v(old_key, new_key)
    on v.old_key = r.event_key
 where r.is_enabled
   and exists (select 1 from unnest(r.channels) c where c in ('notice', 'push', 'email'))
on conflict (school_id, event_key) do nothing;


-- -----------------------------------------------------------------------------
-- 5. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_fn text;
begin
  foreach v_fn in array array[
    'public.cancel_leave_request(uuid, text)',
    'public.cancel_student_leave(uuid, text)',
    'public.leave_request_balances(uuid[])'
  ] loop
    if to_regprocedure(v_fn) is null then
      raise exception '0645: % was not created', v_fn;
    end if;
    if not has_function_privilege('authenticated', v_fn, 'execute') then
      raise exception '0645: authenticated cannot execute %', v_fn;
    end if;
    if has_function_privilege('anon', v_fn, 'execute') then
      raise exception '0645: anon can execute %', v_fn;
    end if;
  end loop;

  if (select count(*) from information_schema.columns
       where table_schema = 'public'
         and ((table_name = 'student_leave_requests'
               and column_name in ('cancelled_at', 'cancelled_by', 'cancel_reason'))
           or (table_name = 'leave_requests' and column_name = 'cancelled_by'))) <> 4 then
    raise exception '0645: a cancelled_* column is missing';
  end if;

  -- 0170's assertion still has to hold: nobody writes leave_requests directly.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'leave_requests'
       and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'ALL')
  ) then
    raise exception '0645: leave_requests has a direct write policy';
  end if;
end $$;

commit;

notify pgrst, 'reload schema';
