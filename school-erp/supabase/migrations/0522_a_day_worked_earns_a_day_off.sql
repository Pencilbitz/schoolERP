-- =============================================================================
-- 0522 — A DAY WORKED ON A CLOSURE EARNS A DAY OFF.
--
-- Compensatory off is the one kind of leave a school does not GRANT — it is
-- earned, one day at a time, by somebody who came in on a day the school was
-- shut. Admissions on a Saturday, a sports day on a public holiday, exam duty
-- over a break.
--
-- That makes it the odd one out against everything 0514 built. A grant says
-- "you get twelve of these a year" ahead of time; comp off has no number until
-- the day is worked. So this does not add a grant scope — it adds the two
-- things comp off actually needs:
--
--   * which departments may earn it at all, and how much they may bank
--   * a record of each day earned, which credits the ledger
--
-- ---------------------------------------------------------------------------
-- Why it credits `adjusted` rather than `entitled`
--
-- `entitled` belongs to `generate_leave_balances`, which rewrites it from the
-- grants every time it runs (0169 is emphatic about the one-writer rule). A
-- comp-off day has no grant behind it, so a regeneration would wipe it. HR's
-- own corrections already live in `adjusted` — the column whose whole purpose
-- is "a number somebody decided, that the generator must not touch" — and an
-- earned day is exactly that.
--
-- ---------------------------------------------------------------------------
-- Why the credit is its own table as well
--
-- `adjusted` is a single signed figure. It cannot answer "which Saturday was
-- this for", which is the first question asked when somebody disputes a
-- balance, and the only way to answer it is to keep the days. The ledger stays
-- the arithmetic; `comp_off_credits` is the evidence.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Which leave type IS comp off
-- -----------------------------------------------------------------------------
alter table public.leave_settings
  add column if not exists comp_off_leave_type_id uuid;

do $$ begin
  alter table public.leave_settings
    add constraint leave_settings_comp_off_type_fk
    foreign key (comp_off_leave_type_id) references public.leave_types(id) on delete set null;
exception when duplicate_object then null; end $$;

comment on column public.leave_settings.comp_off_leave_type_id is
  'The leave type earned days are credited to. Until it is set, comp off is '
  'configuration with nowhere to land and `grant_comp_off` refuses. See 0522.';

-- Pre-filled only where the school's own types answer it unambiguously.
update public.leave_settings s
   set comp_off_leave_type_id = pick.id
  from (
    select school_id, (array_agg(id order by id))[1] as id, count(*) as matches
      from public.leave_types
     where lower(code) in ('co', 'cof', 'compoff')
        or lower(name) like '%comp%off%'
        or lower(name) like '%compensatory%'
     group by school_id
  ) pick
 where pick.school_id = s.school_id
   and pick.matches = 1
   and s.comp_off_leave_type_id is null;


-- -----------------------------------------------------------------------------
-- 2. comp_off_department_settings — who may earn it, and how much they may bank
--
-- One row per department that has been given an answer. A department with no
-- row is OFF: comp off is an exception a school opts into, and defaulting it on
-- would hand every department a balance nobody decided to give them.
-- -----------------------------------------------------------------------------
create table if not exists public.comp_off_department_settings (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  department_id uuid not null references public.departments(id) on delete cascade,

  is_enabled    boolean not null default false,
  /**
   * The most that may be banked at once, in days.
   *
   * Null is "no ceiling" rather than zero, because zero is a real answer that
   * means something else entirely — enabled, and may bank nothing.
   */
  max_limit     numeric(5,1),

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (school_id, department_id)
);

do $$ begin
  alter table public.comp_off_department_settings add constraint comp_off_limit_check
    check (max_limit is null or (max_limit >= 0 and max_limit <= 365));
exception when duplicate_object then null; end $$;

drop trigger if exists trg_comp_off_settings_touch on public.comp_off_department_settings;
create trigger trg_comp_off_settings_touch before update on public.comp_off_department_settings
  for each row execute function public.touch_updated_at();

comment on table public.comp_off_department_settings is
  'Which departments may earn compensatory off, and the most they may hold at '
  'once. No row means not enabled. See 0522.';

select public.apply_tenant_rls('comp_off_department_settings', 'leave_management');


-- -----------------------------------------------------------------------------
-- 3. comp_off_credits — the days themselves
-- -----------------------------------------------------------------------------
create table if not exists public.comp_off_credits (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  staff_id    uuid not null references public.staff(id) on delete cascade,

  -- The closure that was worked. Kept because "which Saturday was this for" is
  -- the first question anybody asks about a comp-off balance.
  worked_on   date not null,
  days        numeric(3,1) not null default 1,
  note        text,

  granted_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),

  -- One credit per person per day worked. Somebody cannot earn the same
  -- Saturday twice, however many times the button is pressed.
  unique (school_id, staff_id, worked_on)
);

do $$ begin
  alter table public.comp_off_credits add constraint comp_off_credits_days_check
    check (days > 0 and days <= 2);
exception when duplicate_object then null; end $$;

create index if not exists idx_comp_off_credits_staff
  on public.comp_off_credits (school_id, staff_id, worked_on desc);

select public.apply_tenant_rls('comp_off_credits', 'leave_management');

-- An employee may see their own earned days without holding the HR grant.
drop policy if exists comp_off_credits_self_read on public.comp_off_credits;
create policy comp_off_credits_self_read on public.comp_off_credits
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and staff_id = (select iam.current_staff_id())
  );


-- -----------------------------------------------------------------------------
-- 4. grant_comp_off — record the day, and credit the ledger
--
-- Every refusal here is a sentence somebody can act on, because each names a
-- different thing that has not been set up: no comp-off type, the department
-- not enabled, the ceiling reached, or the day not actually a closure.
-- -----------------------------------------------------------------------------
create or replace function public.grant_comp_off(
  p_staff    uuid,
  p_worked_on date,
  p_days     numeric default 1,
  p_note     text default null
)
returns public.comp_off_credits
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school  uuid := public.current_school_id();
  v_type    uuid;
  v_dept    uuid;
  v_enabled boolean;
  v_limit   numeric;
  v_held    numeric;
  v_row     public.comp_off_credits;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('leave_management', 'edit') then
    raise exception 'You do not have permission to grant compensatory off'
      using errcode = '42501';
  end if;

  select comp_off_leave_type_id into v_type
    from public.leave_settings where school_id = v_school;
  if v_type is null then
    raise exception 'No leave type is set as compensatory off. Choose one under Leave setup first.'
      using errcode = 'P0001';
  end if;

  select s.department_id into v_dept
    from public.staff s where s.id = p_staff and s.school_id = v_school;
  if v_dept is null then
    raise exception 'That employee has no department, so no comp-off rule applies to them'
      using errcode = 'P0001';
  end if;

  select c.is_enabled, c.max_limit into v_enabled, v_limit
    from public.comp_off_department_settings c
   where c.school_id = v_school and c.department_id = v_dept;

  if not coalesce(v_enabled, false) then
    raise exception 'Compensatory off is not switched on for that department'
      using errcode = 'P0001';
  end if;

  -- The day has to be one the school was actually shut. Comp off for a Tuesday
  -- is just leave, and granting it here would put days into the ledger that no
  -- closure justifies.
  if public.leave_day_class(v_school, p_worked_on) = 'working' then
    raise exception 'The school was open on %, so there is nothing to compensate',
      to_char(p_worked_on, 'DD Mon YYYY') using errcode = 'P0001';
  end if;

  if v_limit is not null then
    select coalesce(sum(adjusted), 0) into v_held
      from public.staff_leave_balances
     where school_id = v_school and staff_id = p_staff and leave_type_id = v_type
       and leave_year = public.leave_year_for(v_school, p_worked_on);

    if coalesce(v_held, 0) + p_days > v_limit then
      raise exception
        'That department may bank % day(s) of comp off, and they already hold %',
        v_limit, coalesce(v_held, 0) using errcode = 'P0001';
    end if;
  end if;

  insert into public.comp_off_credits (school_id, staff_id, worked_on, days, note, granted_by)
  values (v_school, p_staff, p_worked_on, p_days, nullif(btrim(coalesce(p_note, '')), ''), auth.uid())
  returning * into v_row;

  -- `adjusted`, not `entitled` — see the header. The generator rewrites
  -- `entitled` from the grants and would erase an earned day.
  perform public.adjust_leave_balance(
    p_staff, v_type, p_days, public.leave_year_for(v_school, p_worked_on));

  return v_row;
end $$;

comment on function public.grant_comp_off(uuid, date, numeric, text) is
  'Record a closure somebody worked and credit them the day off. Writes to '
  '`adjusted`, which the balance generator never touches. See 0522.';

grant execute on function public.grant_comp_off(uuid, date, numeric, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 5. Self-check — a department that is off earns nothing
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid; v_dept uuid; v_staff uuid; v_user uuid;
  v_type uuid; v_closure date; v_probe date;
  v_keep_type uuid;
  v_before numeric; v_after numeric;
  v_credit public.comp_off_credits;
  v_refused_off boolean := false;
  v_refused_open boolean := false;
begin
  select st.school_id, st.department_id, st.id, st.profile_id
    into v_school, v_dept, v_staff, v_user
    from public.staff st
    join public.profiles pr on pr.id = st.profile_id
    -- A school that HAS leave settings. Most tenants do not: their row was
    -- never created, so `update leave_settings …` touches nothing and the
    -- comp-off type reads null however carefully it was just set.
    join public.leave_settings ls on ls.school_id = st.school_id
   where st.department_id is not null and st.status = 'active'
   order by (pr.role = 'admin') desc
   limit 1;

  if v_user is null then
    raise notice '0522: no staff with a department and a login — comp off installed, self-check skipped';
    return;
  end if;

  -- A default-off department must not already be earning.
  if exists (
    select 1 from public.comp_off_department_settings
     where school_id = v_school and department_id = v_dept and is_enabled
  ) then
    raise exception '0522 FAILED: a department nobody configured is already earning comp off';
  end if;

  -- A closure to compensate, and a working day to prove the refusal.
  v_probe := current_date;
  while v_closure is null and v_probe < current_date + 60 loop
    if public.leave_day_class(v_school, v_probe) <> 'working' then v_closure := v_probe; end if;
    v_probe := v_probe + 1;
  end loop;
  if v_closure is null then
    raise notice '0522: this school has no closure in the next 60 days — grant path not exercised';
    return;
  end if;

  select comp_off_leave_type_id into v_keep_type
    from public.leave_settings where school_id = v_school;

  insert into public.leave_types (school_id, code, name, is_active, sort_order, counts_toward_balance)
  values (v_school, 'ZZ0522', 'zz-0522 comp off', true, 9999, true)
  returning id into v_type;

  update public.leave_settings set comp_off_leave_type_id = v_type where school_id = v_school;

  perform set_config('request.jwt.claims',
    json_build_object('sub', v_user::text, 'role', 'authenticated')::text, true);
  perform set_config('role', 'authenticated', true);

  -- ── Department still off: refused ──────────────────────────────────────────
  begin
    perform public.grant_comp_off(v_staff, v_closure, 1, 'zz-0522');
  exception when others then
    v_refused_off := true;
  end;

  insert into public.comp_off_department_settings (school_id, department_id, is_enabled, max_limit)
  values (v_school, v_dept, true, 5)
  on conflict (school_id, department_id) do update set is_enabled = true, max_limit = 5;

  -- ── A day the school was OPEN: refused ─────────────────────────────────────
  begin
    perform public.grant_comp_off(
      v_staff,
      (select min(d) from generate_series(current_date, current_date + 30, 1) d
        where public.leave_day_class(v_school, d::date) = 'working'),
      1, 'zz-0522');
  exception when others then
    v_refused_open := true;
  end;

  -- ── The real thing ─────────────────────────────────────────────────────────
  select coalesce(sum(adjusted), 0) into v_before
    from public.staff_leave_balances
   where school_id = v_school and staff_id = v_staff and leave_type_id = v_type;

  v_credit := public.grant_comp_off(v_staff, v_closure, 1, 'zz-0522 probe');

  select coalesce(sum(adjusted), 0) into v_after
    from public.staff_leave_balances
   where school_id = v_school and staff_id = v_staff and leave_type_id = v_type;

  perform set_config('role', 'postgres', true);
  perform set_config('request.jwt.claims', null, true);

  -- Unwound in dependency order.
  delete from public.comp_off_credits where school_id = v_school and note like 'zz-0522%';
  delete from public.staff_leave_balances where leave_type_id = v_type;
  delete from public.comp_off_department_settings
   where school_id = v_school and department_id = v_dept;
  update public.leave_settings set comp_off_leave_type_id = v_keep_type where school_id = v_school;
  delete from public.leave_types where id = v_type;

  if not v_refused_off then
    raise exception '0522 FAILED: a department that is switched off still earned comp off';
  end if;
  if not v_refused_open then
    raise exception '0522 FAILED: a day the school was OPEN was accepted as comp off';
  end if;
  if v_credit.id is null then
    raise exception '0522 FAILED: no credit was recorded';
  end if;
  if v_after - v_before <> 1 then
    raise exception '0522 FAILED: the ledger moved by % rather than 1', v_after - v_before;
  end if;

  raise notice '0522: off refuses, an open day refuses, and a worked closure credits 1 day';
end $$;

notify pgrst, 'reload schema';
