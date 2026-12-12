-- =============================================================================
-- 0521 — AN APPROVER FOR ONE PERSON.
--
-- 0516 rehomed the approval chain onto the school and its departments, which
-- covered "common" and "by department" — the two the original request named.
-- It left out the one a school reaches for most often in practice: this ONE
-- person's leave goes to that ONE person, whatever the department does.
--
-- The Principal whose own leave cannot go to their own reporting head. The
-- bursar who reports to the trust rather than the school. The teacher on
-- deputation whose sign-off stays with the head they came from. Each is a
-- single exception, and expressing it by inventing a department of one is the
-- kind of workaround that outlives the reason for it.
--
-- So `leave_approval_levels` gains a third scope, and resolution walks the same
-- way `leave_grants` does — the person's own chain, then their department's,
-- then the school's. Two halves of the configuration, one rule for reading
-- them.
--
-- ---------------------------------------------------------------------------
-- `scope_staff_id` is not `staff_id`
--
-- The table already has a `staff_id`, and it means something else entirely: the
-- named approver for a level whose strategy is `staff` — WHO SIGNS. The new
-- column is WHOSE REQUESTS this chain is for. Conflating them would make "Asha
-- approves" and "this is Asha's chain" the same row, which is exactly the
-- mistake `target_department_id` was named to avoid on the department side.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The third scope
-- -----------------------------------------------------------------------------
alter table public.leave_approval_levels
  add column if not exists scope_staff_id uuid references public.staff(id) on delete cascade;

comment on column public.leave_approval_levels.scope_staff_id is
  'WHOSE requests this chain is for, when the scope is one person. Not to be '
  'confused with `staff_id`, which is WHO SIGNS at a level whose strategy is '
  '`staff`. See 0521.';

alter table public.leave_approval_levels
  drop constraint if exists leave_approval_levels_scope_check;

do $$ begin
  alter table public.leave_approval_levels add constraint leave_approval_levels_scope_check
    check (
      case scope
        when 'school'     then scope_department_id is null and scope_staff_id is null
        when 'department' then scope_department_id is not null and scope_staff_id is null
        when 'staff'      then scope_staff_id is not null and scope_department_id is null
      end
    );
exception when duplicate_object then null; end $$;

-- The strategy list is unchanged; only who the chain is FOR has widened.
do $$ begin
  alter table public.leave_approval_levels
    add constraint leave_approval_levels_scope_values_check
    check (scope in ('school', 'department', 'staff'));
exception when duplicate_object then null; end $$;

drop index if exists public.leave_approval_levels_order_uq;

create unique index if not exists leave_approval_levels_order_uq
  on public.leave_approval_levels (
    school_id,
    scope,
    coalesce(scope_department_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(scope_staff_id,      '00000000-0000-0000-0000-000000000000'::uuid),
    level
  );

create index if not exists idx_leave_approval_levels_staff
  on public.leave_approval_levels (school_id, scope_staff_id)
  where scope_staff_id is not null;


-- -----------------------------------------------------------------------------
-- 2. resolve_leave_approval_levels — three scopes, narrowest first
--
-- Same shape as 0516, one rung deeper. The early returns matter: a person with
-- their OWN chain does not also travel their department's, because an override
-- that added to what it overrides would make "send this one straight to the
-- Principal" impossible to say.
-- -----------------------------------------------------------------------------
create or replace function public.resolve_leave_approval_levels(
  p_school uuid,
  p_staff  uuid
)
returns table (
  lvl           integer,
  strategy      text,
  role_id       uuid,
  staff_id      uuid,
  department_id uuid,
  on_unresolved text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_dept uuid;
begin
  perform public.assert_tenant(p_school);

  select s.department_id into v_dept
    from public.staff s where s.id = p_staff and s.school_id = p_school;

  -- 1. This person's own chain.
  if exists (
    select 1 from public.leave_approval_levels l
     where l.school_id = p_school and l.is_active
       and l.scope = 'staff' and l.scope_staff_id = p_staff
  ) then
    return query
      select l.level::integer, l.strategy, l.role_id, l.staff_id,
             l.target_department_id, l.on_unresolved
        from public.leave_approval_levels l
       where l.school_id = p_school and l.is_active
         and l.scope = 'staff' and l.scope_staff_id = p_staff
       order by l.level;
    return;
  end if;

  -- 2. Their department's.
  if v_dept is not null and exists (
    select 1 from public.leave_approval_levels l
     where l.school_id = p_school and l.is_active
       and l.scope = 'department' and l.scope_department_id = v_dept
  ) then
    return query
      select l.level::integer, l.strategy, l.role_id, l.staff_id,
             l.target_department_id, l.on_unresolved
        from public.leave_approval_levels l
       where l.school_id = p_school and l.is_active
         and l.scope = 'department' and l.scope_department_id = v_dept
       order by l.level;
    return;
  end if;

  -- 3. The school's.
  if exists (
    select 1 from public.leave_approval_levels l
     where l.school_id = p_school and l.is_active and l.scope = 'school'
  ) then
    return query
      select l.level::integer, l.strategy, l.role_id, l.staff_id,
             l.target_department_id, l.on_unresolved
        from public.leave_approval_levels l
       where l.school_id = p_school and l.is_active and l.scope = 'school'
       order by l.level;
    return;
  end if;

  -- Nothing configured anywhere. One level, the reporting head — see 0516:
  -- "no levels" means "approved on arrival" here, and that must be a decision.
  return query select 1, 'reporting_head'::text, null::uuid, null::uuid, null::uuid, 'skip'::text;
end $$;

comment on function public.resolve_leave_approval_levels(uuid, uuid) is
  'The approval chain that applies to one employee: their own if they have one, '
  'then their department''s, then the school''s, and a lone reporting-head level '
  'when none is configured. See 0516, widened by 0521.';

grant execute on function public.resolve_leave_approval_levels(uuid, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. Self-check — a person's own chain beats their department's
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid; v_staff uuid; v_dept uuid; v_other uuid;
  v_l_dept uuid; v_l_staff uuid;
  v_before text; v_with_dept text; v_with_staff text;
begin
  select st.school_id, st.id, st.department_id
    into v_school, v_staff, v_dept
    from public.staff st
   where st.status = 'active' and st.department_id is not null
   limit 1;

  select st.id into v_other
    from public.staff st
   where st.school_id = v_school and st.id <> v_staff and st.status = 'active'
   limit 1;

  if v_school is null or v_other is null then
    raise notice '0521: not enough staff to test against — person scope installed, self-check skipped';
    return;
  end if;

  select string_agg(r.strategy, '>' order by r.lvl) into v_before
    from public.resolve_leave_approval_levels(v_school, v_staff) r;

  insert into public.leave_approval_levels
    (school_id, scope, scope_department_id, level, strategy, target_department_id)
  values (v_school, 'department', v_dept, 1, 'named_department_head', v_dept)
  returning id into v_l_dept;

  select string_agg(r.strategy, '>' order by r.lvl) into v_with_dept
    from public.resolve_leave_approval_levels(v_school, v_staff) r;

  insert into public.leave_approval_levels
    (school_id, scope, scope_staff_id, level, strategy, staff_id)
  values (v_school, 'staff', v_staff, 1, 'staff', v_other)
  returning id into v_l_staff;

  select string_agg(r.strategy, '>' order by r.lvl) into v_with_staff
    from public.resolve_leave_approval_levels(v_school, v_staff) r;

  delete from public.leave_approval_levels where id in (v_l_dept, v_l_staff);

  if v_with_dept is distinct from 'named_department_head' then
    raise exception '0521 FAILED: a department chain did not apply — got %', v_with_dept;
  end if;
  if v_with_staff is distinct from 'staff' then
    raise exception
      '0521 FAILED: one person''s own chain did not beat their department''s — got %', v_with_staff;
  end if;

  raise notice '0521: school gave %, department gave %, the person''s own gave %',
    coalesce(v_before, '(none)'), v_with_dept, v_with_staff;
end $$;

notify pgrst, 'reload schema';
