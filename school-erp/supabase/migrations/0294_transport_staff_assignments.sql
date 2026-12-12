-- =============================================================================
-- 0294 — Staff ride the bus too, and they ride free.
--
-- ── What was missing ───────────────────────────────────────────────────────
-- `/transport/assign` has a Staff tab. It lists every staff member, and every
-- row leads to a screen that could show a profile and nothing else: there was
-- nowhere to record which stop a staff member boards at. The reason is
-- structural rather than an oversight — `transport_assignments.student_id` is
-- `not null references students(id)` (0120), so a staff rider has no row to be.
--
-- ── Why a separate table, and not a nullable `student_id` ──────────────────
-- Because `transport_assignments` is the table the FEE engine reads.
-- `resolveTransportBilling`, the bulk assignment sheet, the arrears
-- carry-forward and the stop re-pricing path all start from a row there and
-- all of them assume two things: that there is a student, and that the ride
-- has a fare. Relaxing `student_id` would put fee-less rows inside that table
-- and every one of those readers would need its own "skip the staff ones"
-- branch — the same rule restated in four places, each free to forget it. One
-- missed branch bills a teacher, or divides by a fare that is not there.
--
-- A separate table cannot be read by accident. The fee engine's queries do not
-- name it, so staff are excluded by construction rather than by discipline.
-- The cost is honest and small: screens that want riders of both kinds join
-- twice. That is a cost paid by two read paths, not by every writer.
--
-- ── The absence of fee columns is the point ────────────────────────────────
-- `transport_assignments` carries `fee_schedule_id` and
-- `fee_effective_installment_id` (0291). This table deliberately carries
-- NEITHER, and no fare, and no instalment boundary. There is no "staff fee of
-- zero" to get wrong, no schedule to pick, and nothing for a later screen to
-- start charging against. Staff ride free because there is no column in which
-- to say otherwise.
--
-- ── What is kept identical to the student table ────────────────────────────
-- Dates rather than a flag, the `ends_on >= starts_on` check, and one live
-- ride per rider per direction. A staff member cannot be picked up from two
-- stops on the same morning either, and "was this person on the bus in
-- September" has to stay answerable after the fact for the same reasons.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The table                                                               */
/* -------------------------------------------------------------------------- */

create table if not exists public.transport_staff_assignments (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  staff_id      uuid not null references public.staff(id) on delete cascade,
  stop_id       uuid not null references public.transport_stops(id) on delete cascade,

  direction     text not null default 'both'
                  check (direction in ('pickup', 'drop', 'both')),

  /**
   * Dates, not a flag — the same reasoning as `transport_assignments`. A staff
   * member who stopped riding in December was still riding in September, and
   * a boolean cannot say so three months later.
   */
  starts_on     date not null default current_date,
  ends_on       date,

  change_reason text,
  notes         text,

  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  constraint transport_staff_assignments_dates_ordered
    check (ends_on is null or ends_on >= starts_on)
);

comment on table public.transport_staff_assignments is
  'Which stop a staff member boards at. Deliberately carries no fare, schedule '
  'or instalment: staff ride free, and the fee engine never reads this table.';

comment on column public.transport_staff_assignments.ends_on is
  'The changeover date. Null means the ride is live. A row is closed on the day '
  'the next one starts, so the two meet without overlapping.';

/* -------------------------------------------------------------------------- */
/* 2. Indexes                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * One live ride per staff member per direction — the student rule, for the
 * same reason. Ended rows are history and may overlap each other freely; it is
 * only the open ones that must not collide.
 */
create unique index if not exists uq_transport_staff_assignments_live
  on public.transport_staff_assignments (staff_id, direction) where ends_on is null;

create index if not exists idx_transport_staff_assignments_stop
  on public.transport_staff_assignments (stop_id) where ends_on is null;

create index if not exists idx_transport_staff_assignments_staff
  on public.transport_staff_assignments (staff_id);

create index if not exists idx_transport_staff_assignments_school
  on public.transport_staff_assignments (school_id);

/* -------------------------------------------------------------------------- */
/* 3. Housekeeping                                                            */
/* -------------------------------------------------------------------------- */

drop trigger if exists trg_transport_staff_assignments_touch
  on public.transport_staff_assignments;
create trigger trg_transport_staff_assignments_touch
  before update on public.transport_staff_assignments
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 4. RLS                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * No `iam.scope_map` row, exactly like `transport_drivers`. Staff have no
 * class or section to scope by, so the legacy shape — this school, plus the
 * `transport` page grant — is the whole rule.
 */
select public.apply_tenant_rls('transport_staff_assignments', 'transport');

/* -------------------------------------------------------------------------- */
/* 5. Verification — by round trip                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school  uuid;
  v_staff   uuid;
  v_stop    uuid;
  v_first   uuid;
  v_caught  boolean := false;
begin
  if to_regclass('public.transport_staff_assignments') is null then
    raise exception '0294: the staff assignment table was not created';
  end if;

  if not exists (
    select 1 from pg_indexes
     where schemaname = 'public'
       and indexname = 'uq_transport_staff_assignments_live'
  ) then
    raise exception '0294: the one-live-ride index was not created';
  end if;

  -- A school that has both a staff member and a stop to point at. Without one
  -- there is nothing to round-trip, and that is not a failure.
  select s.school_id, s.id, st.id
    into v_school, v_staff, v_stop
    from public.staff s
    join public.transport_stops st on st.school_id = s.school_id
   order by s.created_at
   limit 1;

  if v_school is null then
    raise notice '0294: no school has both staff and stops; structure checked only';
    return;
  end if;

  insert into public.transport_staff_assignments
    (school_id, staff_id, stop_id, direction, starts_on, notes)
  values
    (v_school, v_staff, v_stop, 'both', current_date, 'zz-0294-probe')
  returning id into v_first;

  -- A second live ride in the same direction must be refused.
  begin
    insert into public.transport_staff_assignments
      (school_id, staff_id, stop_id, direction, starts_on, notes)
    values
      (v_school, v_staff, v_stop, 'both', current_date, 'zz-0294-probe');
  exception when unique_violation then
    v_caught := true;
  end;

  if not v_caught then
    raise exception '0294: a staff member was given two live rides in one direction';
  end if;

  -- Backwards dates must be refused.
  v_caught := false;
  begin
    update public.transport_staff_assignments
       set ends_on = starts_on - 1
     where id = v_first;
  exception when check_violation then
    v_caught := true;
  end;

  if not v_caught then
    raise exception '0294: a ride was allowed to end before it started';
  end if;

  -- Closing the first must free the direction for the next one.
  update public.transport_staff_assignments
     set ends_on = current_date
   where id = v_first;

  insert into public.transport_staff_assignments
    (school_id, staff_id, stop_id, direction, starts_on, notes)
  values
    (v_school, v_staff, v_stop, 'both', current_date, 'zz-0294-probe');

  -- And there is no fare anywhere on this table to have got wrong.
  if exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name   = 'transport_staff_assignments'
       and column_name in ('fee_schedule_id', 'fee_effective_installment_id', 'amount')
  ) then
    raise exception '0294: a fee column reached the staff assignment table';
  end if;

  delete from public.transport_staff_assignments where notes = 'zz-0294-probe';
end $$;
