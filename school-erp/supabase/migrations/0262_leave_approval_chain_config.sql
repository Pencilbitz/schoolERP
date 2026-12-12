-- =============================================================================
-- 0262 — A configurable leave approval chain
--
-- 0170 built the chain out of three booleans on `leave_policies`:
-- reporting head, then department head, then HR, in that order and no other.
-- That answers "must somebody sign this off" but never "who", and a school
-- whose earned leave needs the Principal — a person the org chart does not make
-- anybody's reporting head — had no way to say so.
--
-- This migration replaces the three booleans with an ordered list of LEVELS per
-- policy, each of which resolves its approvers one of five ways:
--
--   reporting_head          the applicant's own, from staff.reporting_head_id
--   department_head         the head of the applicant's own department
--   named_department_head   the head of one CHOSEN department, whoever applies
--   role                    everybody holding a role — all of them must approve
--   staff                   one named person
--
-- The booleans stay on the table and stay honoured. A policy with no configured
-- levels still routes exactly as it did yesterday, which is what makes this
-- deployable without a data migration: the new table is empty until somebody
-- opens the editor, and an empty list means "use the old three".
--
-- The one structural change is that a level may now resolve to MORE THAN ONE
-- approver. `leave_request_approvals` therefore loses its one-row-per-level
-- unique and gains one row per (level, approver); a level passes when none of
-- its rows are still pending. Every other consumer of that table reads it by
-- level and is unaffected.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. leave_policy_approvers — the configured chain, one row per level
-- -----------------------------------------------------------------------------
create table if not exists public.leave_policy_approvers (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  policy_id     uuid not null references public.leave_policies(id) on delete cascade,

  -- Contiguous from 1. A gap would not break resolution — the loop reads them
  -- in order — but it would make the editor's "level 3" mean the second step,
  -- so the server action renumbers on every save.
  level         smallint not null,
  strategy      text not null,

  -- Exactly one of these is set, decided by `strategy`. Enforced below rather
  -- than left to the application, because the RPC reads this table directly.
  role_id       uuid references public.roles(id) on delete cascade,
  staff_id      uuid references public.staff(id) on delete cascade,
  department_id uuid references public.departments(id) on delete cascade,

  /**
   * What to do when this level resolves to nobody.
   *
   * `skip` is 0170's behaviour and stays the default: a policy that asks for a
   * department head, for somebody who has no department, must not strand the
   * request on an empty queue. `block` is for the school that would rather the
   * application be refused than quietly approved by omission.
   */
  on_unresolved text not null default 'skip',

  is_active     boolean not null default true,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (policy_id, level)
);

do $$ begin
  alter table public.leave_policy_approvers add constraint leave_policy_approvers_strategy_check
    check (strategy in ('reporting_head', 'department_head', 'named_department_head', 'role', 'staff', 'hr'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_policy_approvers add constraint leave_policy_approvers_level_check
    check (level between 1 and 10);
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_policy_approvers add constraint leave_policy_approvers_unresolved_check
    check (on_unresolved in ('skip', 'block'));
exception when duplicate_object then null; end $$;

-- Exactly one reference, and it must be the one the strategy names. A row
-- carrying a role_id under strategy 'staff' would resolve to nobody and read,
-- in the editor, as a level that had been configured.
do $$ begin
  alter table public.leave_policy_approvers add constraint leave_policy_approvers_ref_check
    check (
      case strategy
        when 'role'                  then role_id is not null and staff_id is null and department_id is null
        when 'staff'                 then staff_id is not null and role_id is null and department_id is null
        when 'named_department_head' then department_id is not null and role_id is null and staff_id is null
        else role_id is null and staff_id is null and department_id is null
      end
    );
exception when duplicate_object then null; end $$;

create index if not exists idx_leave_policy_approvers_policy
  on public.leave_policy_approvers (policy_id, level) where is_active;

drop trigger if exists trg_leave_policy_approvers_touch on public.leave_policy_approvers;
create trigger trg_leave_policy_approvers_touch before update on public.leave_policy_approvers
  for each row execute function public.touch_updated_at();

alter table public.leave_policy_approvers enable row level security;
alter table public.leave_policy_approvers force row level security;

-- Readable by anybody who can see the leave module — the apply form shows the
-- chain a request will take before it is submitted, which is the whole point of
-- configuring one. Written only by whoever may edit leave configuration.
drop policy if exists leave_policy_approvers_select on public.leave_policy_approvers;
create policy leave_policy_approvers_select on public.leave_policy_approvers
  for select to authenticated
  using (school_id = (select public.current_school_id()));

drop policy if exists leave_policy_approvers_write on public.leave_policy_approvers;
create policy leave_policy_approvers_write on public.leave_policy_approvers
  for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_do('leave_management', 'edit'))
  )
  with check (
    school_id = (select public.current_school_id())
    and (select public.can_do('leave_management', 'edit'))
  );


-- -----------------------------------------------------------------------------
-- 2. leave_request_approvals — a level may now hold several approvers
--
-- The old `unique (leave_request_id, level)` is what made one level mean one
-- person. It is replaced by two partial uniques that together say the same
-- thing they were guarding: nobody appears twice in a level, and a level that
-- names no person (the HR grant) still has exactly one row.
-- -----------------------------------------------------------------------------
alter table public.leave_request_approvals
  drop constraint if exists leave_request_approvals_leave_request_id_level_key;

create unique index if not exists uq_leave_approvals_level_person
  on public.leave_request_approvals (leave_request_id, level, approver_id)
  where approver_id is not null;

create unique index if not exists uq_leave_approvals_level_grant
  on public.leave_request_approvals (leave_request_id, level)
  where approver_id is null;

-- 'role' and 'staff' join the three 0170 knew about. The stored value is the
-- STRATEGY that produced the row, which is what the request timeline shows.
do $$ begin
  alter table public.leave_request_approvals drop constraint leave_request_approvals_role_check;
exception when undefined_object then null; end $$;

alter table public.leave_request_approvals add constraint leave_request_approvals_role_check
  check (approver_role in ('reporting_head', 'department_head', 'named_department_head', 'role', 'staff', 'hr'));

-- Ten levels, not three. Nothing enforces a school's taste.
do $$ begin
  alter table public.leave_request_approvals drop constraint leave_request_approvals_level_check;
exception when undefined_object then null; end $$;

alter table public.leave_request_approvals add constraint leave_request_approvals_level_check
  check (level between 1 and 10);

-- Which role a 'role' row came from, so the timeline can say "Principal" rather
-- than naming three people and leaving the reader to infer why.
alter table public.leave_request_approvals
  add column if not exists role_id uuid references public.roles(id) on delete set null;


-- -----------------------------------------------------------------------------
-- 3. build_leave_approval_chain — the resolver
--
-- Called once, by `submit_leave_request`, against a row that has just been
-- inserted. Returns the level the request now waits at, or null when every
-- level resolved to nobody and the request should be granted on arrival.
--
-- Resolution happens HERE, at submission, and the result is stored: a
-- reorganisation next term must not silently reroute a request that is already
-- in flight. The one exception is the `hr` level, which names no person by
-- design — it is a grant, and whoever holds it at decision time may act.
--
-- Three rules are applied to every strategy alike, because each of them was a
-- bug in 0170 the first time somebody hit it:
--   · the applicant is never an approver of their own request;
--   · nobody is asked twice in one chain;
--   · a level that resolves to nobody is recorded as `skipped`, with the reason
--     in `note`, rather than left pending on an empty queue.
-- -----------------------------------------------------------------------------
create or replace function public.build_leave_approval_chain(p_request uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_req        public.leave_requests;
  v_school     uuid;
  v_policy     public.leave_policies;
  v_staff_row  public.staff;
  v_step       record;
  v_person     uuid;
  v_added      integer;
  v_configured integer;
  v_note       text;
  v_next       integer;
begin
  select * into v_req from public.leave_requests where id = p_request;
  if v_req.id is null then
    raise exception 'That leave request no longer exists' using errcode = 'P0002';
  end if;

  v_school := v_req.school_id;
  select * into v_staff_row from public.staff where id = v_req.staff_id;
  select * into v_policy from public.leave_policies where id = v_req.policy_id;

  select count(*) into v_configured
    from public.leave_policy_approvers
   where policy_id = v_req.policy_id and is_active;

  for v_step in
    select lvl, strategy, role_id, staff_id, department_id, on_unresolved
      from (
        -- The configured chain …
        select a.level::integer as lvl, a.strategy, a.role_id, a.staff_id,
               a.department_id, a.on_unresolved
          from public.leave_policy_approvers a
         where a.policy_id = v_req.policy_id and a.is_active and v_configured > 0

        union all

        -- … or 0170's three booleans, for a policy nobody has configured yet.
        select ord, strategy, null::uuid, null::uuid, null::uuid, 'skip'
          from (
                    select 1 as ord, 'reporting_head'  as strategy
                     where v_configured = 0 and v_policy.requires_reporting_head_approval
          union all select 2,         'department_head'
                     where v_configured = 0 and v_policy.requires_department_head_approval
          union all select 3,         'hr'
                     where v_configured = 0 and v_policy.requires_hr_approval
          ) legacy
      ) chain
     order by lvl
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
$$;

-- Not granted to `authenticated`: reached only from `submit_leave_request`,
-- which has already authorised the caller and validated the application.
revoke all on function public.build_leave_approval_chain(uuid) from public;


-- -----------------------------------------------------------------------------
-- 4. submit_leave_request — same validation, chain building delegated
--
-- Byte-identical to 0170 above the chain: every rule it enforced is still
-- enforced here, in the same order. The only change is that the three inline
-- level blocks are one call to the resolver.
-- -----------------------------------------------------------------------------
create or replace function public.submit_leave_request(
  p_leave_type       uuid,
  p_start_date       date,
  p_end_date         date,
  p_is_half_day      boolean default false,
  p_half_day_session text    default null,
  p_reason           text    default null
)
returns public.leave_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school     uuid := public.current_school_id();
  v_staff      uuid := (select iam.current_staff_id());
  v_policy_id  uuid;
  v_policy     public.leave_policies;
  v_type       public.leave_types;
  v_ent        public.leave_policy_entitlements;
  v_staff_row  public.staff;
  v_notice     integer;
  v_total      numeric;
  v_available  numeric;
  v_head_id    uuid;
  v_row        public.leave_requests;
  v_level      integer := 0;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if v_staff is null then
    raise exception 'Your login is not linked to a staff record. Ask the office to link it before applying.'
      using errcode = '42501';
  end if;
  -- The same bar the nav link renders behind, so applying is not a back door
  -- around a school that has deliberately not given this role the module.
  if not public.can_do('leave_management', 'view') then
    raise exception 'You do not have access to leave management' using errcode = '42501';
  end if;

  select * into v_staff_row from public.staff where id = v_staff and school_id = v_school;

  if p_end_date < p_start_date then
    raise exception 'The end date is before the start date' using errcode = 'P0001';
  end if;
  if p_end_date - p_start_date > 365 then
    raise exception 'That range is longer than a year — check the dates' using errcode = 'P0001';
  end if;
  if p_is_half_day and (p_start_date <> p_end_date or p_half_day_session is null) then
    raise exception 'A half day needs a single date and a session' using errcode = 'P0001';
  end if;

  v_policy_id := public.effective_leave_policy(v_school, v_staff, p_start_date);
  if v_policy_id is null then
    raise exception 'No leave policy is assigned to you. Ask HR to assign one.'
      using errcode = 'P0001';
  end if;

  select * into v_policy from public.leave_policies
   where id = v_policy_id and school_id = v_school and is_active;
  if v_policy.id is null then
    raise exception 'Your leave policy is no longer active. Contact HR.' using errcode = 'P0001';
  end if;
  if p_is_half_day and not v_policy.allow_half_day then
    raise exception 'Half-day leave is not allowed under your policy' using errcode = 'P0001';
  end if;

  select * into v_type from public.leave_types
   where id = p_leave_type and school_id = v_school and is_active;
  if v_type.id is null then
    raise exception 'That leave type does not exist' using errcode = 'P0002';
  end if;

  select * into v_ent from public.leave_policy_entitlements
   where policy_id = v_policy.id and leave_type_id = v_type.id
     and school_id = v_school and is_active;
  if v_ent.id is null then
    raise exception '% is not available under your leave policy', v_type.name
      using errcode = 'P0001';
  end if;

  if v_ent.gender_restriction is not null
     and lower(coalesce(v_staff_row.gender, '')) <> lower(v_ent.gender_restriction) then
    raise exception '% is not applicable to you', v_type.name using errcode = 'P0001';
  end if;

  v_notice := coalesce(v_ent.requires_notice_days, v_policy.min_notice_days);
  if v_notice > 0 and p_start_date < current_date + v_notice then
    raise exception '% needs % day(s) notice', v_type.name, v_notice using errcode = 'P0001';
  end if;

  if exists (
    select 1 from public.leave_requests
     where school_id = v_school
       and staff_id = v_staff
       and status in ('pending', 'approved')
       and daterange(start_date, end_date, '[]') && daterange(p_start_date, p_end_date, '[]')
  ) then
    raise exception 'You already have a request over these dates' using errcode = 'P0001';
  end if;

  v_total := public.count_leave_days(v_school, p_start_date, p_end_date, p_is_half_day);
  if v_total <= 0 then
    raise exception 'Every date in that range is a holiday or a weekly off'
      using errcode = 'P0001';
  end if;
  if v_total < v_ent.min_days_per_request then
    raise exception 'A % request needs at least % day(s)', v_type.name, v_ent.min_days_per_request
      using errcode = 'P0001';
  end if;
  if v_ent.max_days_per_request is not null and v_total > v_ent.max_days_per_request then
    raise exception 'A % request cannot exceed % day(s)', v_type.name, v_ent.max_days_per_request
      using errcode = 'P0001';
  end if;

  if v_type.counts_toward_balance and not v_policy.allow_negative_balance then
    select entitled + carried_forward + adjusted - availed - encashed
      into v_available
      from public.staff_leave_balances
     where school_id = v_school and staff_id = v_staff and leave_type_id = v_type.id
       and leave_year = public.leave_year_for(v_school, p_start_date);

    if coalesce(v_available, 0) < v_total then
      raise exception 'Not enough % balance: % available, % requested',
        v_type.name, coalesce(v_available, 0), v_total using errcode = 'P0001';
    end if;
  end if;

  -- Level 1's approver is snapshotted onto the request itself as well as into
  -- the chain, because 0092's select policy and its index both read
  -- `reporting_head_id` and four screens filter on it.
  v_head_id := v_staff_row.reporting_head_id;

  insert into public.leave_requests (
    school_id, staff_id, reporting_head_id,
    leave_type_id, policy_id, leave_type,
    start_date, end_date, is_half_day, half_day_session,
    total_days, days, reason
  )
  values (
    v_school, v_staff, v_head_id,
    v_type.id, v_policy.id, v_type.name,
    p_start_date, p_end_date, p_is_half_day, p_half_day_session,
    v_total, greatest(1, ceil(v_total))::integer,
    nullif(btrim(coalesce(p_reason, '')), '')
  )
  returning * into v_row;

  -- The chain is no longer three booleans read in place: it is whatever the
  -- policy configures, resolved by `build_leave_approval_chain`, which also
  -- still honours the booleans for a policy nobody has configured yet.
  v_level := public.build_leave_approval_chain(v_row.id);

  if v_level is not null then
    update public.leave_requests set current_level = v_level where id = v_row.id
      returning * into v_row;
  else
    -- Every configured level was skipped, or the policy configures none. The
    -- request is granted on arrival rather than left pending on nobody.
    v_row := public.finalize_leave_request(v_row.id, true, null, null);
  end if;

  return v_row;
end;
$$;

grant execute on function public.submit_leave_request(uuid, date, date, boolean, text, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 5. decide_leave_approval — a level can now be waiting on several people
--
-- 0170 read one row per level and advanced the moment it was decided. With a
-- role level that would mean the first of five holders settling it for the
-- other four, which is the opposite of what "all of them must approve" was
-- configured to mean. So the level now advances only when nothing in it is
-- still pending.
--
-- A refusal is not symmetrical with an approval and must not be: one dissent
-- refuses the request outright, whoever else has already said yes. Requiring
-- every approver to refuse before a request could be turned down would leave a
-- clear no sitting in four other people's queues.
-- -----------------------------------------------------------------------------
create or replace function public.decide_leave_approval(
  p_request uuid,
  p_approve boolean,
  p_note    text default null
)
returns public.leave_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school   uuid := public.current_school_id();
  v_actor    uuid := (select iam.current_staff_id());
  v_request  public.leave_requests;
  v_step     public.leave_request_approvals;
  v_override boolean := false;
  v_next     integer;
  v_result   public.leave_requests;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;

  select * into v_request from public.leave_requests
   where id = p_request and school_id = v_school;
  if v_request.id is null then
    raise exception 'That leave request no longer exists' using errcode = 'P0002';
  end if;
  if v_request.status <> 'pending' then
    raise exception 'This request has already been decided' using errcode = 'P0001';
  end if;

  -- Holding the HR grant does not make somebody a neutral party to their own
  -- request. This is the check no RLS policy could express.
  if v_request.staff_id = v_actor then
    raise exception 'Somebody else has to decide your own leave' using errcode = '42501';
  end if;

  -- The caller's own row at the level the request is waiting at.
  select * into v_step from public.leave_request_approvals
   where leave_request_id = p_request
     and level = v_request.current_level
     and status = 'pending'
     and approver_id = v_actor;

  if v_step.id is null then
    -- Not named here. Either the level is an open grant (`hr`) or this is an
    -- override; both need the approve grant, and both settle the WHOLE level —
    -- an override that decided one of five rows would leave the request
    -- waiting on the other four with no way to see why.
    if not public.can_do('leave_management', 'approve') then
      raise exception 'This request is not waiting on you' using errcode = '42501';
    end if;

    if not exists (
      select 1 from public.leave_request_approvals
       where leave_request_id = p_request
         and level = v_request.current_level
         and status = 'pending'
    ) then
      raise exception 'No decision is waiting at this level' using errcode = 'P0001';
    end if;

    v_override := true;
  end if;

  if not p_approve and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say why it was rejected' using errcode = 'P0001';
  end if;

  update public.leave_request_approvals set
    status     = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_actor,
    decided_at = now(),
    note       = nullif(btrim(coalesce(p_note, '')), '')
  where leave_request_id = p_request
    and status = 'pending'
    and (
      -- One dissent refuses the request, so a refusal closes the level it came
      -- from rather than leaving four colleagues a decision that no longer
      -- matters.
      case when v_override or not p_approve
           then level = v_request.current_level
           else id = v_step.id end
    );

  if not p_approve then
    /**
     * Close out the levels that will now never be asked.
     *
     * 0170 left them `pending` forever, which was invisible while a chain was
     * three levels long and one of them was the only one anybody read. On a
     * configured chain the trail is shown to the applicant, and "HR · pending"
     * under a refusal reads as a decision still to come rather than one that
     * has already been made.
     */
    update public.leave_request_approvals
       set status = 'skipped',
           note   = 'Not reached — refused at level ' || v_request.current_level
     where leave_request_id = p_request and status = 'pending';

    return public.finalize_leave_request(p_request, false, v_actor, p_note);
  end if;

  -- Still waiting on somebody else at this same level: the request does not
  -- move, and neither does `current_level`.
  if exists (
    select 1 from public.leave_request_approvals
     where leave_request_id = p_request
       and level = v_request.current_level
       and status = 'pending'
  ) then
    return v_request;
  end if;

  select min(level) into v_next from public.leave_request_approvals
   where leave_request_id = p_request and status = 'pending';

  if v_next is not null then
    update public.leave_requests set current_level = v_next where id = p_request
      returning * into v_result;
    return v_result;
  end if;

  return public.finalize_leave_request(p_request, true, v_actor, p_note);
end;
$$;

grant execute on function public.decide_leave_approval(uuid, boolean, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 6. preview_leave_chain — "who will this actually go to?"
--
-- A configured chain that nobody can read before they rely on it is a trap:
-- every strategy but `staff` resolves against the applicant, so the same policy
-- routes differently for two people and the editor cannot show one answer. This
-- returns the resolved chain for one staff member without writing anything,
-- which is what lets both the settings screen and the apply form say who will
-- be asked, in order, before a request exists.
-- -----------------------------------------------------------------------------
create or replace function public.preview_leave_chain(p_policy uuid, p_staff uuid)
returns table (
  level        integer,
  strategy     text,
  approver_id  uuid,
  approver_name text,
  detail       text
)
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_school     uuid := public.current_school_id();
  v_policy     public.leave_policies;
  v_staff_row  public.staff;
  v_step       record;
  v_configured integer;
  v_person     uuid;
  v_seen       uuid[] := '{}';
begin
  if v_school is null or not public.can_do('leave_management', 'view') then
    raise exception 'You do not have access to leave management' using errcode = '42501';
  end if;

  select * into v_policy from public.leave_policies where id = p_policy and school_id = v_school;
  select * into v_staff_row from public.staff where id = p_staff and school_id = v_school;
  if v_policy.id is null or v_staff_row.id is null then return; end if;

  select count(*) into v_configured
    from public.leave_policy_approvers where policy_id = p_policy and is_active;

  for v_step in
    select lvl, strategy, role_id, staff_id, department_id
      from (
        select a.level::integer as lvl, a.strategy, a.role_id, a.staff_id, a.department_id
          from public.leave_policy_approvers a
         where a.policy_id = p_policy and a.is_active and v_configured > 0
        union all
        select ord, strategy, null::uuid, null::uuid, null::uuid
          from (
                    select 1 as ord, 'reporting_head'  as strategy
                     where v_configured = 0 and v_policy.requires_reporting_head_approval
          union all select 2,         'department_head'
                     where v_configured = 0 and v_policy.requires_department_head_approval
          union all select 3,         'hr'
                     where v_configured = 0 and v_policy.requires_hr_approval
          ) legacy
      ) chain
     order by lvl
  loop
    if v_step.strategy = 'hr' then
      level := v_step.lvl; strategy := 'hr'; approver_id := null;
      approver_name := 'HR'; detail := 'Anybody holding the leave approve grant';
      return next;
      continue;

    elsif v_step.strategy = 'role' then
      for v_person in
        select s.id from public.staff s
          left join public.profiles pr on pr.id = s.profile_id
         where s.school_id = v_school
           and (s.role_id = v_step.role_id or pr.role_id = v_step.role_id)
           and s.status = 'active' and s.id <> p_staff and not (s.id = any(v_seen))
         order by s.first_name, s.last_name
      loop
        v_seen := v_seen || v_person;
        level := v_step.lvl; strategy := 'role'; approver_id := v_person;
        select btrim(s.first_name || ' ' || coalesce(s.last_name, '')) into approver_name
          from public.staff s where s.id = v_person;
        select 'Role: ' || r.name into detail from public.roles r where r.id = v_step.role_id;
        return next;
      end loop;

      if not found then
        level := v_step.lvl; strategy := 'role'; approver_id := null; approver_name := null;
        select 'Role: ' || r.name || ' — nobody holds it' into detail
          from public.roles r where r.id = v_step.role_id;
        return next;
      end if;
      continue;
    end if;

    v_person := null;
    detail   := null;

    if v_step.strategy = 'reporting_head' then
      v_person := v_staff_row.reporting_head_id;
      detail := 'Reporting head';
    elsif v_step.strategy = 'department_head' then
      select d.head_staff_id into v_person from public.departments d
       where d.id = v_staff_row.department_id and d.school_id = v_school;
      detail := 'Head of their own department';
    elsif v_step.strategy = 'named_department_head' then
      select d.head_staff_id into v_person from public.departments d
       where d.id = v_step.department_id and d.school_id = v_school;
      select 'Head of ' || d.name into detail from public.departments d where d.id = v_step.department_id;
    elsif v_step.strategy = 'staff' then
      select s.id into v_person from public.staff s
       where s.id = v_step.staff_id and s.school_id = v_school and s.status = 'active';
      detail := 'Named approver';
    end if;

    if v_person = p_staff or (v_person is not null and v_person = any(v_seen)) then
      v_person := null;
      detail := coalesce(detail, '') || ' — already in this chain';
    end if;

    level := v_step.lvl;
    strategy := v_step.strategy;
    approver_id := v_person;
    approver_name := null;

    if v_person is not null then
      v_seen := v_seen || v_person;
      select btrim(s.first_name || ' ' || coalesce(s.last_name, '')) into approver_name
        from public.staff s where s.id = v_person;
    end if;

    return next;
  end loop;
end;
$$;

grant execute on function public.preview_leave_chain(uuid, uuid) to authenticated;
