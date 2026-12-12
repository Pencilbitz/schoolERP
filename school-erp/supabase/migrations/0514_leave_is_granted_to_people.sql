-- =============================================================================
-- 0514 — LEAVE IS GRANTED TO PEOPLE, NOT TO POLICIES.
--
-- A school does not run leave policies. It has a list of leave types, and it
-- decides who gets how many days of each: everybody, or one department, or one
-- person. `leave_policies` (0168) put a named object in the middle of that
-- sentence and made it the subject — to say "the office staff get 10 casual
-- leaves" you first invented a policy, then hung a quota on it, then moved
-- people onto it from a different screen. Three steps, two of them about a thing
-- the school never thinks about.
--
-- A GRANT is the whole sentence, in one row:
--
--     this leave type · this many days · to these people · in this leave year
--
-- ---------------------------------------------------------------------------
-- What a grant does NOT carry, and why
--
-- Only the count and who gets it. Everything about HOW a type behaves already
-- belongs to the type and stays there:
--
--   monthly or yearly      leave_types.assign_cycle   (already, since 0263)
--   when the year runs     leave_calendars            (0510)
--   how it may be taken    leave_types                (§1 below moves the last
--                                                      six rules up from the
--                                                      entitlement row)
--
-- The rules in §1 were never per-policy in any real sense: no school grants a
-- half-day sick leave to the teaching staff and whole days to the office. They
-- were on the entitlement because that was the only row available to hold them.
--
-- ---------------------------------------------------------------------------
-- Scope, and why the narrowest wins
--
-- `scope` is `school`, `department` or `staff`, and resolution walks from the
-- narrowest outwards — the rule every other configuration in this codebase uses
-- (0347's result rules, fee structures, alert audiences). A school states the
-- common case once and then says only what differs:
--
--     school      Casual Leave · 12 days          → everybody
--     department  Casual Leave · 15 days · Admin  → the office, instead
--     staff       Casual Leave · 20 days · Asha   → her, instead
--
-- Crossed with 0513's leave-year question that is six places a number could come
-- from, resolved by one ordering: narrower scope first, and within a scope, the
-- year's own number ahead of the standing one.
--
-- ---------------------------------------------------------------------------
-- Nothing is dropped here
--
-- `leave_policies` and its satellites stay, and so does
-- `leave_requests.policy_id`: a request decided in May was judged under May's
-- rules and that history is not ours to rewrite. This migration adds the new
-- home and fills it from the old one. 0515 moves the readers across, and the
-- policy tables become history the moment nothing reads them.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The rules come up from the entitlement onto the type
--
-- Six columns, all of them answers a school gives once per leave type: the
-- smallest and largest a single request may be, how much notice it needs, a
-- monthly and a consecutive ceiling, and who the type is for at all.
-- -----------------------------------------------------------------------------
alter table public.leave_types
  add column if not exists min_days_per_request numeric(5,1) not null default 0.5,
  add column if not exists max_days_per_request numeric(5,1),
  add column if not exists requires_notice_days integer,
  add column if not exists max_per_month        numeric(5,1),
  add column if not exists max_consecutive_days numeric(5,1),
  add column if not exists gender_restriction   text;

comment on column public.leave_types.gender_restriction is
  'Maternity and paternity. Compared against staff.gender case-insensitively, '
  'because that column is free text. Null means everybody.';

/*
 * Carried up from the entitlements, not left at the defaults.
 *
 * `max`/`min` across every entitlement for the type rather than one arbitrary
 * row: where two policies disagreed, the wider of the two is the safe reading —
 * narrowing a limit silently would start refusing requests a school has been
 * accepting. `gender_restriction` is taken from whichever row set one, since a
 * type is either restricted or it is not.
 */
with rolled as (
  select
    e.leave_type_id,
    min(e.min_days_per_request)                          as min_days,
    max(e.max_days_per_request)                          as max_days,
    min(e.requires_notice_days)                          as notice,
    max(e.max_per_month)                                 as per_month,
    max(e.max_consecutive_days)                          as consecutive,
    max(e.gender_restriction)                            as gender
  from public.leave_policy_entitlements e
  where e.is_active
  group by e.leave_type_id
)
update public.leave_types t
   set min_days_per_request = coalesce(r.min_days, t.min_days_per_request),
       max_days_per_request = r.max_days,
       requires_notice_days = r.notice,
       max_per_month        = r.per_month,
       max_consecutive_days = r.consecutive,
       gender_restriction   = r.gender
  from rolled r
 where r.leave_type_id = t.id;


-- -----------------------------------------------------------------------------
-- 2. The three rules that were never per-policy either
-- -----------------------------------------------------------------------------
alter table public.leave_settings
  add column if not exists allow_half_day         boolean not null default true,
  add column if not exists allow_negative_balance boolean not null default false,
  add column if not exists min_notice_days        integer not null default 0;

do $$ begin
  alter table public.leave_settings add constraint leave_settings_notice_check
    check (min_notice_days between 0 and 365);
exception when duplicate_object then null; end $$;

-- From the default policy rather than the column default, so a school that had
-- deliberately switched half days off does not silently get them back.
update public.leave_settings s
   set allow_half_day         = p.allow_half_day,
       allow_negative_balance = p.allow_negative_balance,
       min_notice_days        = p.min_notice_days
  from public.leave_policies p
 where p.school_id = s.school_id and p.is_default and p.is_active;


-- -----------------------------------------------------------------------------
-- 3. leave_grants
-- -----------------------------------------------------------------------------
create table if not exists public.leave_grants (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,

  leave_type_id uuid not null,
  -- Null is the standing grant: every leave year the school has not set a
  -- different number for. The same nullable-means-all rule as 0513.
  calendar_id   uuid,

  scope         text not null,
  department_id uuid references public.departments(id) on delete cascade,
  staff_id      uuid references public.staff(id) on delete cascade,

  -- The count. The only number a school states when it assigns leave.
  annual_days       numeric(5,1) not null default 0,
  carry_forward_max numeric(5,1) not null default 0,

  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (id, school_id),

  foreign key (leave_type_id, school_id)
    references public.leave_types (id, school_id) on delete restrict,
  foreign key (calendar_id, school_id)
    references public.leave_calendars (id, school_id) on delete cascade
);

do $$ begin
  alter table public.leave_grants add constraint leave_grants_scope_check
    check (scope in ('school', 'department', 'staff'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_grants add constraint leave_grants_days_check
    check (annual_days >= 0 and annual_days <= 400 and carry_forward_max >= 0);
exception when duplicate_object then null; end $$;

-- The scope names exactly one target and leaves the other empty. A row carrying
-- a department under scope 'staff' resolves to nobody and reads, on the screen,
-- as a grant that had been made.
do $$ begin
  alter table public.leave_grants add constraint leave_grants_target_check
    check (
      case scope
        when 'school'     then department_id is null and staff_id is null
        when 'department' then department_id is not null and staff_id is null
        when 'staff'      then staff_id is not null and department_id is null
      end
    );
exception when duplicate_object then null; end $$;

/*
 * One grant per target, per type, per year.
 *
 * An expression index rather than four partial ones: `coalesce` folds the three
 * nullable discriminators into one comparable key so a single index states the
 * whole rule. The nil uuid is a placeholder no real row can carry, since every
 * id here comes from `gen_random_uuid()`.
 *
 * It cannot be named in a PostgREST `on conflict` — an expression index never
 * can — so every writer reads first and then inserts or updates. That is the
 * lesson 0513 taught the hard way, taken deliberately this time.
 */
create unique index if not exists leave_grants_target_uq
  on public.leave_grants (
    leave_type_id,
    scope,
    coalesce(calendar_id,   '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(department_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(staff_id,      '00000000-0000-0000-0000-000000000000'::uuid)
  );

create index if not exists idx_leave_grants_school_type
  on public.leave_grants (school_id, leave_type_id) where is_active;
create index if not exists idx_leave_grants_staff
  on public.leave_grants (school_id, staff_id) where staff_id is not null;
create index if not exists idx_leave_grants_department
  on public.leave_grants (school_id, department_id) where department_id is not null;

drop trigger if exists trg_leave_grants_touch on public.leave_grants;
create trigger trg_leave_grants_touch before update on public.leave_grants
  for each row execute function public.touch_updated_at();

comment on table public.leave_grants is
  'Who gets how many days of which leave type, in which leave year. Scope '
  'school/department/staff, narrowest wins. Replaces leave_policies + '
  'leave_policy_entitlements + leave_policy_assignments. See 0514.';

select public.apply_tenant_rls('leave_grants', 'leave_management');

-- An employee reads what they have been granted without holding the HR page
-- grant — the apply form names it. Separately named so `apply_tenant_rls`
-- cannot revert it on its next sweep.
drop policy if exists leave_grants_self_read on public.leave_grants;
create policy leave_grants_self_read on public.leave_grants
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      scope = 'school'
      or staff_id = (select iam.current_staff_id())
      or department_id = (
        select s.department_id from public.staff s
         where s.id = (select iam.current_staff_id())
      )
    )
  );


-- -----------------------------------------------------------------------------
-- 4. Fill it from the policies
--
-- Every (policy, leave type) entitlement becomes a grant to the people who were
-- actually on that policy — which is the sentence the policy was spelling out.
-- Two shapes come out of that, and the choice between them is what stops this
-- turning twelve staff into sixty rows nobody can read:
--
--   * the policy covered EVERY active employee  → one `school` grant
--   * it covered some of them                   → one `staff` grant each
--
-- Department grants are not inferred. A policy that happens to contain exactly
-- the Academics staff today is not the same statement as "Academics get this",
-- and guessing it would silently change what a new hire in that department
-- gets. The school can say so on the screen; the migration will not say it for
-- them.
-- -----------------------------------------------------------------------------
with members as (
  select a.school_id, a.policy_id, a.staff_id
    from public.leave_policy_assignments a
    join public.staff s on s.id = a.staff_id and s.status = 'active'
   where a.effective_to is null
),
sized as (
  select
    m.school_id,
    m.policy_id,
    count(*) as covered,
    (select count(*) from public.staff s2
      where s2.school_id = m.school_id and s2.status = 'active') as active_total
  from members m
  group by m.school_id, m.policy_id
),
source as (
  select
    e.school_id,
    e.policy_id,
    e.leave_type_id,
    e.calendar_id,
    e.annual_days,
    e.carry_forward_max,
    z.covered,
    z.active_total
  from public.leave_policy_entitlements e
  join sized z on z.policy_id = e.policy_id and z.school_id = e.school_id
  where e.is_active
)
insert into public.leave_grants
  (school_id, leave_type_id, calendar_id, scope, department_id, staff_id,
   annual_days, carry_forward_max)
select
  s.school_id,
  s.leave_type_id,
  s.calendar_id,
  case when s.covered = s.active_total then 'school' else 'staff' end,
  null,
  case when s.covered = s.active_total then null else m.staff_id end,
  s.annual_days,
  s.carry_forward_max
from source s
left join members m
  on m.policy_id = s.policy_id
 and s.covered <> s.active_total
group by
  s.school_id, s.leave_type_id, s.calendar_id, s.covered, s.active_total, m.staff_id,
  s.annual_days, s.carry_forward_max
on conflict do nothing;


-- -----------------------------------------------------------------------------
-- 5. effective_leave_grant — the one place "how many days does this person get"
--    is answered
--
-- Narrowest scope first, and within a scope the leave year's own number ahead of
-- the standing one. `limit 1` after that ordering is a decision, not a
-- coincidence — which is exactly what the old `select … into` on the entitlement
-- table was not.
-- -----------------------------------------------------------------------------
create or replace function public.effective_leave_grant(
  p_school uuid,
  p_staff  uuid,
  p_type   uuid,
  p_date   date default current_date
)
returns public.leave_grants
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_row      public.leave_grants;
  v_calendar uuid;
  v_dept     uuid;
begin
  perform public.assert_tenant(p_school);

  select c.id into v_calendar
    from public.leave_calendars c
   where c.school_id = p_school and p_date between c.starts_on and c.ends_on
   limit 1;

  select s.department_id into v_dept
    from public.staff s
   where s.id = p_staff and s.school_id = p_school;

  select * into v_row
    from public.leave_grants g
   where g.school_id = p_school
     and g.leave_type_id = p_type
     and g.is_active
     and (g.calendar_id is null or g.calendar_id = v_calendar)
     and (
       g.scope = 'school'
       or (g.scope = 'department' and g.department_id = v_dept)
       or (g.scope = 'staff' and g.staff_id = p_staff)
     )
   order by
     case g.scope when 'staff' then 3 when 'department' then 2 else 1 end desc,
     -- `nulls last` on an ascending sort puts the year's own row ahead of the
     -- standing one.
     g.calendar_id nulls last
   limit 1;

  return v_row;
end $$;

comment on function public.effective_leave_grant(uuid, uuid, uuid, date) is
  'How many days of a leave type one employee gets on a given date: the '
  'narrowest grant that covers them — their own, then their department''s, then '
  'the school''s — and within each, the leave year''s own number before the '
  'standing one. See 0514.';

grant execute on function public.effective_leave_grant(uuid, uuid, uuid, date)
  to authenticated;


-- -----------------------------------------------------------------------------
-- 6. my_leave_types — what one person may actually apply for
--
-- The apply form's question, answered in the database rather than by three
-- round trips and a resolution loop in TypeScript. Every type this person has a
-- grant for, with the number that grant gives them.
-- -----------------------------------------------------------------------------
create or replace function public.my_leave_types(
  p_school uuid,
  p_staff  uuid,
  p_date   date default current_date
)
returns table (
  leave_type_id uuid,
  annual_days   numeric,
  carry_forward_max numeric,
  scope         text
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  perform public.assert_tenant(p_school);

  return query
  select t.id, g.annual_days, g.carry_forward_max, g.scope
    from public.leave_types t
    cross join lateral public.effective_leave_grant(p_school, p_staff, t.id, p_date) g
   where t.school_id = p_school
     and t.is_active
     and g.id is not null
   order by t.sort_order, t.name;
end $$;

grant execute on function public.my_leave_types(uuid, uuid, date) to authenticated;


-- -----------------------------------------------------------------------------
-- 7. Self-check
--
-- The whole point of the table is the precedence, so that is what is proved: a
-- school grant reaches an employee, a department grant beats it for somebody in
-- that department, and their own grant beats both. Everything written is
-- removed, in reverse order, whatever the outcome.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_type   uuid;
  v_staff  uuid;
  v_dept   uuid;
  v_g1 uuid; v_g2 uuid; v_g3 uuid;
  v_school_says numeric;
  v_dept_says   numeric;
  v_staff_says  numeric;
begin
  select s.id, st.id, st.department_id
    into v_school, v_staff, v_dept
    from public.staff st
    join public.schools s on s.id = st.school_id
   where st.status = 'active' and st.department_id is not null
   limit 1;

  if v_school is null then
    raise notice '0514: no active staff with a department — grants installed, self-check skipped';
    return;
  end if;

  -- Its OWN leave type, not a real one. §4 has just granted every real type to
  -- somebody, and a probe grant on one of those would collide with the row the
  -- backfill wrote — which is the unique index doing its job, not a failure.
  insert into public.leave_types (school_id, code, name, is_active, sort_order)
  values (v_school, 'ZZ0514', 'zz-0514 probe type', true, 9999)
  returning id into v_type;

  -- Deliberately unusual numbers, so a stray real grant cannot fake a pass.
  insert into public.leave_grants (school_id, leave_type_id, scope, annual_days)
  values (v_school, v_type, 'school', 111) returning id into v_g1;
  select annual_days into v_school_says
    from public.effective_leave_grant(v_school, v_staff, v_type);

  insert into public.leave_grants (school_id, leave_type_id, scope, department_id, annual_days)
  values (v_school, v_type, 'department', v_dept, 222) returning id into v_g2;
  select annual_days into v_dept_says
    from public.effective_leave_grant(v_school, v_staff, v_type);

  insert into public.leave_grants (school_id, leave_type_id, scope, staff_id, annual_days)
  values (v_school, v_type, 'staff', v_staff, 333) returning id into v_g3;
  select annual_days into v_staff_says
    from public.effective_leave_grant(v_school, v_staff, v_type);

  delete from public.leave_grants where id in (v_g1, v_g2, v_g3);
  delete from public.leave_types where id = v_type;

  if v_school_says is distinct from 111 then
    raise exception '0514 FAILED: a school grant did not reach an employee — got %', v_school_says;
  end if;
  if v_dept_says is distinct from 222 then
    raise exception '0514 FAILED: a department grant did not beat the school one — got %', v_dept_says;
  end if;
  if v_staff_says is distinct from 333 then
    raise exception '0514 FAILED: a person''s own grant did not beat their department''s — got %', v_staff_says;
  end if;

  raise notice '0514: the narrowest grant wins — school 111, department 222, person 333';
end $$;

notify pgrst, 'reload schema';
