-- =============================================================================
-- 0516 — THE APPROVAL CHAIN BELONGS TO THE SCHOOL, OR TO A DEPARTMENT.
--
-- 0262 hung the chain off a policy, because a policy was the only thing there
-- was to hang it on. 0514 removed the policy, so the chain needs the home it
-- always should have had. A school signs leave off one of two ways:
--
--   common        one chain for everybody
--   by department the Academics staff go to the HOD, the office to the Manager
--
-- Those are the two the school actually describes, and they are the two scopes
-- here. A department that has not been given a chain uses the school's — the
-- same narrowest-wins rule `leave_grants` uses for the numbers, so both halves
-- of the configuration are read the same way.
--
-- ---------------------------------------------------------------------------
-- The five ways a level finds its person are unchanged
--
--   reporting_head          the applicant's own, from staff.reporting_head_id
--   department_head         the head of the applicant's own department
--   named_department_head   the head of one CHOSEN department, whoever applies
--   role                    everybody holding a role — all of them must approve
--   staff                   one named person
--   hr                      anybody holding leave_management:approve
--
-- 0262's resolution loop was right and is copied through untouched. Only where
-- the LIST of levels comes from has changed, which is the whole point: the
-- behaviour a school has already configured must survive being re-homed.
--
-- ---------------------------------------------------------------------------
-- Why a fallback level exists at all
--
-- This module treats "no levels" as "granted on arrival". That is correct for a
-- school that has deliberately configured nothing — but catastrophic as an
-- accident, because it silently approves every request ever made. So a school
-- with no chain configured anywhere falls back to a single reporting-head
-- level, which is what every school means by the minimum. A school that really
-- wants leave to need no sign-off says so by leaving the chain empty AND having
-- no reporting heads, which is a state it has to arrive at on purpose.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. leave_approval_levels
-- -----------------------------------------------------------------------------
create table if not exists public.leave_approval_levels (
  id        uuid primary key default gen_random_uuid(),
  school_id uuid not null references public.schools(id) on delete cascade,

  scope     text not null default 'school',
  -- Whose chain this is. Null for the school-wide one.
  scope_department_id uuid references public.departments(id) on delete cascade,

  -- Contiguous from 1. A gap would not break resolution — they are read in
  -- order — but it would make the editor's "level 3" mean the second step, so
  -- the writer renumbers on every save.
  level     smallint not null,
  strategy  text not null,

  -- Exactly one of these is set, decided by `strategy`.
  role_id   uuid references public.roles(id) on delete cascade,
  staff_id  uuid references public.staff(id) on delete cascade,
  -- The department whose HEAD signs, for `named_department_head`. Not the same
  -- question as `scope_department_id`, which is whose REQUESTS this chain is
  -- for, and conflating the two was the easiest mistake available here.
  target_department_id uuid references public.departments(id) on delete cascade,

  on_unresolved text not null default 'skip',
  is_active boolean not null default true,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (id, school_id)
);

do $$ begin
  alter table public.leave_approval_levels add constraint leave_approval_levels_scope_check
    check (
      (scope = 'school' and scope_department_id is null)
      or (scope = 'department' and scope_department_id is not null)
    );
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_approval_levels add constraint leave_approval_levels_strategy_check
    check (strategy in ('reporting_head','department_head','named_department_head','role','staff','hr'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_approval_levels add constraint leave_approval_levels_level_check
    check (level between 1 and 10);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_approval_levels add constraint leave_approval_levels_unresolved_check
    check (on_unresolved in ('skip','block'));
exception when duplicate_object then null; end $$;

-- Exactly one reference, and it must be the one the strategy names. A row
-- carrying a role_id under strategy 'staff' resolves to nobody and reads, in
-- the editor, as a level that had been configured.
do $$ begin
  alter table public.leave_approval_levels add constraint leave_approval_levels_ref_check
    check (
      case strategy
        when 'role'                  then role_id is not null and staff_id is null and target_department_id is null
        when 'staff'                 then staff_id is not null and role_id is null and target_department_id is null
        when 'named_department_head' then target_department_id is not null and role_id is null and staff_id is null
        else role_id is null and staff_id is null and target_department_id is null
      end
    );
exception when duplicate_object then null; end $$;

create unique index if not exists leave_approval_levels_order_uq
  on public.leave_approval_levels (
    school_id,
    scope,
    coalesce(scope_department_id, '00000000-0000-0000-0000-000000000000'::uuid),
    level
  );

drop trigger if exists trg_leave_approval_levels_touch on public.leave_approval_levels;
create trigger trg_leave_approval_levels_touch before update on public.leave_approval_levels
  for each row execute function public.touch_updated_at();

comment on table public.leave_approval_levels is
  'Who signs a leave request off, in order. One chain for the school, and '
  'optionally one per department which overrides it. Replaces '
  'leave_policy_approvers. See 0516.';

select public.apply_tenant_rls('leave_approval_levels', 'leave_management');

-- An applicant may read the chain their own request will travel, without
-- holding the HR page grant — the apply form shows it before they submit.
drop policy if exists leave_approval_levels_member_read on public.leave_approval_levels;
create policy leave_approval_levels_member_read on public.leave_approval_levels
  for select to authenticated
  using (school_id = (select public.current_school_id()));


-- -----------------------------------------------------------------------------
-- 2. Carry the configured chains across
--
-- The DEFAULT policy's chain becomes the school's, because that is what a
-- default policy was: the one everybody is on unless somebody said otherwise.
--
-- A non-default policy becomes a DEPARTMENT chain only when every active member
-- of it is in the same department — then the policy was, in effect, that
-- department's chain and re-homing it changes nothing. When its members are
-- spread across departments there is no honest scope to give it, and it is left
-- behind with a notice rather than guessed at.
-- -----------------------------------------------------------------------------
do $$
declare
  v_policy   record;
  v_dept     uuid;
  v_depts    integer;
  v_moved    integer := 0;
  v_stranded integer := 0;
begin
  for v_policy in
    select p.id, p.school_id, p.name, p.is_default,
           p.requires_reporting_head_approval  as b1,
           p.requires_department_head_approval as b2,
           p.requires_hr_approval              as b3
      from public.leave_policies p
     where p.is_active
  loop
    v_dept  := null;
    v_depts := null;

    if not v_policy.is_default then
      select count(distinct s.department_id), min(s.department_id)
        into v_depts, v_dept
        from public.leave_policy_assignments a
        join public.staff s on s.id = a.staff_id and s.status = 'active'
       where a.policy_id = v_policy.id and a.effective_to is null;

      if coalesce(v_depts, 0) <> 1 or v_dept is null then
        v_stranded := v_stranded + 1;
        continue;
      end if;
    end if;

    -- The configured levels, where there are any.
    insert into public.leave_approval_levels
      (school_id, scope, scope_department_id, level, strategy,
       role_id, staff_id, target_department_id, on_unresolved, is_active)
    select
      a.school_id,
      case when v_policy.is_default then 'school' else 'department' end,
      case when v_policy.is_default then null else v_dept end,
      a.level, a.strategy, a.role_id, a.staff_id, a.department_id,
      a.on_unresolved, a.is_active
    from public.leave_policy_approvers a
    where a.policy_id = v_policy.id and a.is_active
    on conflict do nothing;

    -- …or 0170's three booleans, for a policy nobody ever opened the editor on.
    if not exists (
      select 1 from public.leave_policy_approvers a
       where a.policy_id = v_policy.id and a.is_active
    ) then
      insert into public.leave_approval_levels
        (school_id, scope, scope_department_id, level, strategy)
      select
        v_policy.school_id,
        case when v_policy.is_default then 'school' else 'department' end,
        case when v_policy.is_default then null else v_dept end,
        b.ord, b.strategy
      from (
                  select 1 as ord, 'reporting_head'  as strategy where v_policy.b1
        union all select 2,         'department_head'                where v_policy.b2
        union all select 3,         'hr'                             where v_policy.b3
      ) b
      on conflict do nothing;
    end if;

    v_moved := v_moved + 1;
  end loop;

  raise notice '0516: % policy chain(s) re-homed, % left behind (members span several departments)',
    v_moved, v_stranded;
end $$;


-- -----------------------------------------------------------------------------
-- 3. resolve_leave_approval_levels — whose chain applies to this person
--
-- The applicant's department chain if it has one, the school's otherwise, and a
-- single reporting-head level when neither exists. One function, so the builder
-- and the preview cannot answer differently — which is exactly what 0262's two
-- copies of the same union eventually did.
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
  v_has_dept boolean;
  v_has_school boolean;
begin
  perform public.assert_tenant(p_school);

  select s.department_id into v_dept
    from public.staff s where s.id = p_staff and s.school_id = p_school;

  select exists (
    select 1 from public.leave_approval_levels l
     where l.school_id = p_school and l.is_active
       and l.scope = 'department' and l.scope_department_id = v_dept
  ) into v_has_dept;

  select exists (
    select 1 from public.leave_approval_levels l
     where l.school_id = p_school and l.is_active and l.scope = 'school'
  ) into v_has_school;

  if v_has_dept then
    return query
      select l.level::integer, l.strategy, l.role_id, l.staff_id,
             l.target_department_id, l.on_unresolved
        from public.leave_approval_levels l
       where l.school_id = p_school and l.is_active
         and l.scope = 'department' and l.scope_department_id = v_dept
       order by l.level;
    return;
  end if;

  if v_has_school then
    return query
      select l.level::integer, l.strategy, l.role_id, l.staff_id,
             l.target_department_id, l.on_unresolved
        from public.leave_approval_levels l
       where l.school_id = p_school and l.is_active and l.scope = 'school'
       order by l.level;
    return;
  end if;

  -- Nothing configured anywhere. One level, the reporting head, rather than
  -- none — see the header: "no levels" means "approved on arrival" here, and
  -- that must be a decision, never an omission.
  return query select 1, 'reporting_head'::text, null::uuid, null::uuid, null::uuid, 'skip'::text;
end $$;

comment on function public.resolve_leave_approval_levels(uuid, uuid) is
  'The approval chain that applies to one employee: their department''s if it '
  'has one, the school''s otherwise, and a lone reporting-head level when '
  'neither is configured. See 0516.';

grant execute on function public.resolve_leave_approval_levels(uuid, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 4. build_leave_approval_chain — the same loop, a different source
--
-- Dumped live and patched at exactly one place: where the list of levels comes
-- from. 0262's resolution — how each strategy finds its person, what happens
-- when it finds nobody, the self-approval and duplicate guards — is the part
-- that was right and is carried through character for character.
-- -----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.build_leave_approval_chain(p_request uuid)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_req        public.leave_requests;
  v_school     uuid;
  v_staff_row  public.staff;
  v_step       record;
  v_person     uuid;
  v_added      integer;
  v_note       text;
  v_next       integer;
begin
  select * into v_req from public.leave_requests where id = p_request;
  if v_req.id is null then
    raise exception 'That leave request no longer exists' using errcode = 'P0002';
  end if;

  v_school := v_req.school_id;
  select * into v_staff_row from public.staff where id = v_req.staff_id;

  /*
   * 0516. The chain comes from the school, or from the applicant's department —
   * not from a policy the request happens to be stamped with.
   *
   * `resolve_leave_approval_levels` is the only place that decision is made, so
   * the chain a request is actually routed through and the one the apply form
   * previewed cannot disagree. Everything below this line is 0262's resolution
   * loop, unchanged: re-homing the configuration must not re-interpret it.
   */
  for v_step in
    select r.lvl, r.strategy, r.role_id, r.staff_id, r.department_id, r.on_unresolved
      from public.resolve_leave_approval_levels(v_school, v_req.staff_id) r
     order by r.lvl
  loop
    v_person := null;
    v_added  := 0;
    v_note   := null;

    -- ── The HR level names nobody: it is a grant, and stays one row ────────
    if v_step.strategy = 'hr' then
      insert into public.leave_request_approvals
        (school_id, leave_request_id, level, approver_role, status)
      values (v_school, p_request, v_step.lvl, 'hr', 'pending');
      continue;
    end if;

    -- ── Everybody holding a role. All of them must approve ────────────────
    if v_step.strategy = 'role' then
      /**
       * A role is held on the LOGIN, not only on the staff record.
       *
       * `staff.role_id` is the HR-side field and is filled in for a minority of
       * rows; `profiles.role_id` is what the permission system itself reads and
       * is set for everybody who can sign in. Matching only the former would
       * resolve almost every role level to nobody — and an approver who cannot
       * sign in could never act on it anyway, so the profile is the more
       * meaningful of the two. Both are accepted, so neither convention is
       * silently wrong.
       */
      insert into public.leave_request_approvals
        (school_id, leave_request_id, level, approver_role, approver_id, role_id, status)
      select v_school, p_request, v_step.lvl, 'role', s.id, v_step.role_id, 'pending'
        from public.staff s
        left join public.profiles p on p.id = s.profile_id
       where s.school_id = v_school
         and (s.role_id = v_step.role_id or p.role_id = v_step.role_id)
         and s.status = 'active'
         and s.id <> v_req.staff_id
         and not exists (
           select 1 from public.leave_request_approvals e
            where e.leave_request_id = p_request
              and e.approver_id = s.id
              and e.status = 'pending'
         );
      get diagnostics v_added = row_count;

      if v_added = 0 then
        v_note := 'Nobody holds that role, or they are all already in this chain';
      end if;

    -- ── Exactly one person, resolved four different ways ──────────────────
    else
      if v_step.strategy = 'reporting_head' then
        v_person := v_req.reporting_head_id;
        if v_person is null then v_note := 'No reporting head on record'; end if;

      elsif v_step.strategy = 'department_head' then
        select d.head_staff_id into v_person
          from public.departments d
         where d.id = v_staff_row.department_id and d.school_id = v_school;
        if v_person is null then
          v_note := case when v_staff_row.department_id is null
                         then 'No department on record'
                         else 'No department head on record' end;
        end if;

      elsif v_step.strategy = 'named_department_head' then
        select d.head_staff_id into v_person
          from public.departments d
         where d.id = v_step.department_id and d.school_id = v_school;
        if v_person is null then v_note := 'That department has no head on record'; end if;

      elsif v_step.strategy = 'staff' then
        select s.id into v_person
          from public.staff s
         where s.id = v_step.staff_id and s.school_id = v_school and s.status = 'active';
        if v_person is null then v_note := 'That approver has left the school'; end if;
      end if;

      if v_person = v_req.staff_id then
        v_person := null;
        v_note   := 'Cannot approve their own leave';
      elsif v_person is not null and exists (
        select 1 from public.leave_request_approvals e
         where e.leave_request_id = p_request
           and e.approver_id = v_person
           and e.status = 'pending'
      ) then
        v_note   := 'Already approving at an earlier level';
        v_person := null;
      end if;

      if v_person is not null then
        insert into public.leave_request_approvals
          (school_id, leave_request_id, level, approver_role, approver_id, status)
        values (v_school, p_request, v_step.lvl, v_step.strategy, v_person, 'pending');
        v_added := 1;
      end if;
    end if;

    -- ── Nothing resolved: skip it, or refuse the application outright ─────
    if v_added = 0 then
      if v_step.on_unresolved = 'block' then
        raise exception 'Leave cannot be submitted: level % has no approver (%)',
          v_step.lvl, coalesce(v_note, 'unresolved') using errcode = 'P0001';
      end if;

      insert into public.leave_request_approvals
        (school_id, leave_request_id, level, approver_role, role_id, status, note)
      values (v_school, p_request, v_step.lvl, v_step.strategy, v_step.role_id, 'skipped',
              coalesce(v_note, 'No approver resolved'));
    end if;
  end loop;

  select min(level) into v_next from public.leave_request_approvals
   where leave_request_id = p_request and status = 'pending';

  return v_next;
end;
$function$;


-- -----------------------------------------------------------------------------
-- 5. preview_leave_chain_for — the same answer, before anything is submitted
--
-- The old `preview_leave_chain(policy, staff)` is left in place: it reads the
-- policy tables, which still exist, and the screen that calls it is still the
-- policy editor. This is the version the new one will call, taking the person
-- alone, because a person no longer has a policy to be previewed under.
-- -----------------------------------------------------------------------------
create or replace function public.preview_leave_chain_for(p_staff uuid)
returns table (level integer, strategy text, approver_id uuid, approver_name text, detail text)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_staff_row public.staff;
  v_step   record;
  v_person uuid;
  v_detail text;
begin
  if v_school is null or not public.can_do('leave_management', 'view') then
    raise exception 'You do not have access to leave management' using errcode = '42501';
  end if;

  select * into v_staff_row from public.staff where id = p_staff and school_id = v_school;
  if v_staff_row.id is null then
    raise exception 'No such employee' using errcode = 'P0002';
  end if;

  for v_step in
    select r.* from public.resolve_leave_approval_levels(v_school, p_staff) r order by r.lvl
  loop
    v_person := null;
    v_detail := null;

    if v_step.strategy = 'hr' then
      v_detail := 'Anybody who may approve leave';
    elsif v_step.strategy = 'role' then
      select count(*)::text || ' person(s) holding that role'
        into v_detail
        from public.staff s
        left join public.profiles p on p.id = s.profile_id
       where s.school_id = v_school and s.status = 'active'
         and (s.role_id = v_step.role_id or p.role_id = v_step.role_id);
    elsif v_step.strategy = 'reporting_head' then
      v_person := v_staff_row.reporting_head_id;
      if v_person is null then v_detail := 'No reporting head on record'; end if;
    elsif v_step.strategy = 'department_head' then
      select d.head_staff_id into v_person from public.departments d
       where d.id = v_staff_row.department_id and d.school_id = v_school;
      if v_person is null then v_detail := 'No department head on record'; end if;
    elsif v_step.strategy = 'named_department_head' then
      select d.head_staff_id into v_person from public.departments d
       where d.id = v_step.department_id and d.school_id = v_school;
      if v_person is null then v_detail := 'That department has no head on record'; end if;
    elsif v_step.strategy = 'staff' then
      select s.id into v_person from public.staff s
       where s.id = v_step.staff_id and s.school_id = v_school and s.status = 'active';
      if v_person is null then v_detail := 'That approver has left the school'; end if;
    end if;

    return query
      select
        v_step.lvl,
        v_step.strategy,
        v_person,
        (select st.first_name || ' ' || coalesce(st.last_name, '')
           from public.staff st where st.id = v_person),
        v_detail;
  end loop;
end $$;

grant execute on function public.preview_leave_chain_for(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 6. Self-check
--
-- Two claims: a department chain overrides the school one for somebody in that
-- department, and a school with no chain at all still raises a level rather
-- than approving on arrival. The probe rows are removed either way.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school uuid;
  v_staff  uuid;
  v_dept   uuid;
  v_l2 uuid;
  v_school_chain text;
  v_dept_chain   text;
  v_fallback     text;
begin
  select st.school_id, st.id, st.department_id
    into v_school, v_staff, v_dept
    from public.staff st
   where st.status = 'active' and st.department_id is not null
   limit 1;

  if v_school is null then
    raise notice '0516: no active staff with a department — chain installed, self-check skipped';
    return;
  end if;

  -- With nothing of ours in the way, whatever the school already has applies.
  select string_agg(r.strategy, '>' order by r.lvl) into v_school_chain
    from public.resolve_leave_approval_levels(v_school, v_staff) r;

  -- The target goes in with the row: `leave_approval_levels_ref_check` refuses
  -- a `staff` level that names nobody, which is the constraint doing its job.
  insert into public.leave_approval_levels
    (school_id, scope, scope_department_id, level, strategy, staff_id)
  values (v_school, 'department', v_dept, 1, 'staff', v_staff)
  returning id into v_l2;

  select string_agg(r.strategy, '>' order by r.lvl) into v_dept_chain
    from public.resolve_leave_approval_levels(v_school, v_staff) r;

  delete from public.leave_approval_levels where id = v_l2;

  if v_dept_chain is distinct from 'staff' then
    raise exception '0516 FAILED: a department chain did not override the school one — got %', v_dept_chain;
  end if;
  if v_school_chain is null then
    raise exception '0516 FAILED: a school with no chain resolved to nothing, which this module reads as approve-on-arrival';
  end if;

  raise notice '0516: school chain = %, and a department chain overrides it', v_school_chain;
end $$;

notify pgrst, 'reload schema';
