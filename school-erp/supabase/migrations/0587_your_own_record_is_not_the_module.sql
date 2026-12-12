-- ─────────────────────────────────────────────────────────────────────────────
-- 0587 — your own attendance and your own payslip are not the module
--
-- Two more screens on the phone were fixtures, and both were fixtures in the
-- way that matters most: they showed a REAL person somebody ELSE's record.
--
--   • `/staff/my-attendance` drew `AppState.staffCal` — a hand-written October
--     with four invented biometric punches — under the heading "My attendance".
--   • `/staff/payroll` was headed "Sunita Nair · your payslips" over a net pay
--     of ₹48,250, to whoever happened to be signed in.
--
-- Wiring them to the tables runs into 0584's wall again, and the argument
-- against it is the same one. `staff_attendance_days` selects behind
-- `can_access('staff')` and `payroll_items` behind the payroll module's own
-- key — both of them the keys HR holds to ADMINISTER those modules, and
-- neither given to a Teacher by the starting role template. So a teacher could
-- not see her own days or her own payslip.
--
-- Reading what the school holds ABOUT YOU is not administering anything.
-- There is no staff argument to either function below, so neither can be
-- pointed at a colleague, and `iam.current_staff_id()` is the whole of the
-- authorisation — the shape every caller-scoped definer here uses.
--
-- What is deliberately NOT widened: `staff_attendance_days` and
-- `payroll_items` are untouched, so seeing somebody else's day or somebody
-- else's pay is still the module's key.
-- ─────────────────────────────────────────────────────────────────────────────


-- -----------------------------------------------------------------------------
-- 1. my_attendance_days — the register, as it was kept about me
-- -----------------------------------------------------------------------------
--
-- Bounded by a date range because the screen is a month at a time, and an
-- unbounded read of every day a teacher has ever worked is a page of rows
-- nobody asked for.
--
-- `first_in` / `last_out` are returned as `time`, not as the raw punch rows:
-- `staff_attendance_punches` is the device's own log and a person wants to
-- know when they were seen, not how many times the reader fired.

create or replace function public.my_attendance_days(
  p_from date,
  p_to   date
)
returns table (
  date          date,
  status        text,
  first_in      time,
  last_out      time,
  late_minutes  integer,
  early_minutes integer,
  is_weekly_off boolean,
  remark        text
)
language sql
stable
security definer
set search_path = ''
as $$
  select d.date,
         d.status,
         d.first_in,
         d.last_out,
         d.late_minutes,
         d.early_minutes,
         coalesce(d.is_weekly_off, false),
         d.remark
    from public.staff_attendance_days d
   where d.school_id = (select public.current_school_id())
     -- The authorisation, and the whole of it. No staff argument exists, so
     -- there is no way to ask about anybody else's days.
     and d.staff_id  = (select iam.current_staff_id())
     and d.date between p_from and p_to
   order by d.date
$$;

comment on function public.my_attendance_days(date, date) is
  'The caller''s OWN attendance days, bounded by a date range — 0587. Definer '
  'because `staff_attendance_days` selects behind `can_access(''staff'')`, the '
  'key HR holds to administer the module, which a Teacher does not hold. '
  'Caller-scoped: no staff argument, so it cannot be pointed at a colleague.';

revoke all on function public.my_attendance_days(date, date) from public, anon;
grant execute on function public.my_attendance_days(date, date) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. my_payslips — what I was paid, and for which month
-- -----------------------------------------------------------------------------
--
-- Only from a cycle the school has actually finished. A payslip from a cycle
-- still being worked on is a draft, and handing a teacher a draft net pay is
-- how a payroll query starts; `locked_at is not null` is the school saying the
-- figures are settled.

create or replace function public.my_payslips()
returns table (
  id            uuid,
  cycle_id      uuid,
  month         text,
  period_start  date,
  period_end    date,
  cycle_status  text,
  paid_at       timestamptz,
  working_days  numeric,
  payable_days  numeric,
  lop_days      numeric,
  gross         numeric,
  deductions    numeric,
  net           numeric,
  note          text
)
language sql
stable
security definer
set search_path = ''
as $$
  select i.id,
         i.cycle_id,
         c.month::text,
         c.period_start,
         c.period_end,
         c.status,
         c.paid_at,
         i.working_days,
         i.payable_days,
         i.lop_days,
         i.gross,
         i.deductions,
         i.net,
         i.note
    from public.payroll_items i
    join public.payroll_cycles c on c.id = i.cycle_id
   where i.school_id = (select public.current_school_id())
     and i.staff_id  = (select iam.current_staff_id())
     -- A cycle still open is a draft. The figures move while it is being
     -- worked on, and a draft net pay shown as a payslip is a wrong number
     -- told confidently.
     and c.locked_at is not null
   order by c.period_start desc
   limit 36
$$;

comment on function public.my_payslips() is
  'The caller''s OWN payslips, from LOCKED cycles only — 0587. Definer because '
  '`payroll_items` selects behind the payroll module''s key, which a teacher '
  'does not hold; the row''s `staff_id` is the authorisation. Caller-scoped: '
  'no staff argument. An open cycle is a draft and is not returned.';

revoke all on function public.my_payslips() from public, anon;
grant execute on function public.my_payslips() to authenticated;
