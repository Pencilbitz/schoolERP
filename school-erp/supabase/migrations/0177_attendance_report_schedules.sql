-- =============================================================================
-- 0177 — "Scheduling a report to arrive by email."
--
-- One row per school: who should get the attendance summary, and on which day
-- of the month. `last_sent_month` is the idempotency guard — the dispatcher
-- that reads this table can be called any number of times on the due day
-- without mailing the same month twice.
--
-- `day_of_month` is capped at 28 for the reason a billing cycle would be:
-- a schedule set to run on the 30th would silently skip every February.
-- =============================================================================

create table if not exists public.attendance_report_schedules (
  school_id       uuid primary key references public.schools(id) on delete cascade,
  recipients      text[] not null default '{}',
  day_of_month    smallint not null default 1 check (day_of_month between 1 and 28),
  is_enabled      boolean not null default true,
  -- 'YYYY-MM' of the month most recently emailed. Compared, not incremented —
  -- a schedule that was off for three months sends once, for the last month,
  -- not a backlog of three.
  last_sent_month text,
  created_by      uuid references public.profiles(id) on delete set null,
  updated_at      timestamptz not null default now()
);

select public.apply_tenant_rls('attendance_report_schedules', 'attendance');
