-- =============================================================================
-- 0170 — THE CHAIN THAT DECIDES.
--
-- The request itself, and the sequence of yes-or-no's it has to pass. This is
-- what 0168 and 0169 were building toward: an employee can now apply against a
-- quota, and the right people — plural, in order — can decide it.
--
-- ---------------------------------------------------------------------------
-- 0092's table is extended, not replaced
--
-- `leave_requests` already exists and already holds rows. What it lacked was
-- every rule: `leave_type` was one of six hard-coded strings, `days` was a
-- calendar-day subtraction that counted Sundays, and there was exactly one
-- approver. What it got right — the applicant reads their own row, the
-- reporting head reads what waits on them — is kept verbatim.
--
-- `leave_type` (text) and `days` (integer) SURVIVE as denormalised mirrors of
-- `leave_type_id` and `total_days`, maintained by `submit_leave_request`. Four
-- screens read them today, and this codebase already denormalises labels for
-- exactly this reason (`staff.department`, `staff.designation`). The new
-- columns are the truth; the old two are a convenience that cannot drift
-- because only one function writes either.
--
-- ---------------------------------------------------------------------------
-- Why the writes are functions, and the write POLICIES are gone
--
-- 0092 let an applicant INSERT their own row and let a reporting head UPDATE
-- it. Both are needed, and neither can be expressed as a policy safely: an
-- insert policy that permits `staff_id = me` also permits `status = 'approved'`
-- in the same statement, and an update policy gated on the HR grant lets
-- whoever holds it decide their OWN leave. Postgres cannot see the difference
-- between "this row is mine" and "this claim about this row is one I am
-- entitled to make".
--
-- So both policies are dropped and every write goes through a security-definer
-- function that checks the thing the row cannot: `submit_leave_request`,
-- `decide_leave_approval`, `cancel_leave_request`. The verification block at
-- the bottom asserts no direct write policy has come back — that assertion is
-- the only thing standing between this design and a self-approval.
--
-- ---------------------------------------------------------------------------
-- count_leave_days and is_working_day must never disagree
--
-- A request that charges a Sunday grants time off nobody asked to spend; one
-- that skips a genuine working day silently shrinks a claim. Rather than write
-- the working-day rule a second time and add a comment hoping both copies get
-- edited together, `leave_day_class()` becomes the single primitive and 0015's
-- `is_working_day()` is REDEFINED to delegate to it. Its signature and meaning
-- are unchanged, so nothing that calls it notices, and the two can no longer
-- drift because there is only one of them.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The columns 0092 did not have
-- -----------------------------------------------------------------------------
alter table public.leave_requests
  add column if not exists leave_type_id    uuid,
  add column if not exists policy_id        uuid,
  add column if not exists total_days       numeric(5,1),
  add column if not exists is_half_day      boolean not null default false,
  add column if not exists half_day_session text,
  -- The approval level currently awaiting a decision. Null once the request is
  -- approved, rejected or cancelled.
  add column if not exists current_level    integer,
  add column if not exists cancelled_at     timestamptz,
  add column if not exists cancel_reason    text;

-- The six strings 0092 allowed are now rows in `leave_types`. Dropping the
-- check is what lets a school add "Study Leave" without a migration.
alter table public.leave_requests
  drop constraint if exists leave_requests_leave_type_check;

-- Backfill: match each existing row's text against the catalogue 0168 seeded.
-- 'Maternity/Paternity' was one option in 0092 and is two types now; existing
-- rows land on Maternity, because that is what the overwhelming majority of
-- them are and a wrong guess here is visible and correctable on the screen.
do $$
declare v_matched int; v_orphan int;
begin
  update public.leave_requests r
     set leave_type_id = t.id
    from public.leave_types t
   where r.leave_type_id is null
     and t.school_id = r.school_id
     and lower(t.name) = lower(r.leave_type);
  get diagnostics v_matched = row_count;

  update public.leave_requests r
     set leave_type_id = t.id
    from public.leave_types t
   where r.leave_type_id is null
     and t.school_id = r.school_id
     and t.code = case
       when r.leave_type ilike 'Maternity%' or r.leave_type ilike '%Paternity%' then 'ML'
       when r.leave_type ilike 'Comp%'  then 'COMP_OFF'
       else 'OTHER'
     end;
  get diagnostics v_orphan = row_count;

  -- total_days from the old integer count. Historic rows keep the number they
  -- were decided on rather than being recounted against today's holiday list.
  update public.leave_requests set total_days = days where total_days is null;

  raise notice '0170 backfill: % request(s) matched by name, % by fallback', v_matched, v_orphan;
end $$;

-- Only now can the columns be trusted. Done as separate statements so a
-- database with an unmatched row fails HERE, naming the problem, rather than
-- inside a function months later.
do $$
declare v_bad int;
begin
  select count(*) into v_bad from public.leave_requests where leave_type_id is null;
  if v_bad > 0 then
    raise exception '0170: % leave request(s) could not be matched to a leave type', v_bad;
  end if;
end $$;

alter table public.leave_requests alter column total_days set not null;

do $$ begin
  alter table public.leave_requests
    add constraint leave_requests_type_fk
    foreign key (leave_type_id, school_id)
      references public.leave_types (id, school_id) on delete restrict;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_requests
    add constraint leave_requests_policy_fk
    foreign key (policy_id, school_id)
      references public.leave_policies (id, school_id) on delete restrict;
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_requests add constraint leave_requests_half_day_session_check
    check (half_day_session is null or half_day_session in ('first_half', 'second_half'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_requests add constraint leave_requests_half_day_check
    check (not is_half_day or (start_date = end_date and half_day_session is not null));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_requests add constraint leave_requests_total_days_check
    check (total_days > 0);
exception when duplicate_object then null; end $$;

-- Existing cancelled rows predate the column, so they are given the timestamp
-- they should always have had. This MUST run before the check below, or a
-- database with even one withdrawn request cannot apply this migration.
update public.leave_requests
   set cancelled_at = coalesce(decided_at, updated_at)
 where status = 'cancelled' and cancelled_at is null;

do $$ begin
  alter table public.leave_requests add constraint leave_requests_cancel_complete
    check (status <> 'cancelled' or cancelled_at is not null);
exception when duplicate_object then null; end $$;

create index if not exists idx_leave_requests_type
  on public.leave_requests (school_id, leave_type_id, start_date desc);
-- Overlap detection reads this on every submit.
create index if not exists idx_leave_requests_open
  on public.leave_requests (school_id, staff_id, start_date, end_date)
  where status in ('pending', 'approved');


-- -----------------------------------------------------------------------------
-- 2. leave_request_approvals — one row per configured level
--
-- Rows are inserted once, by `submit_leave_request`, and afterwards only ever
-- have their decision filled in — never replaced, never deleted. So this table
-- doubles as the per-request audit trail, and a separate history table would
-- only repeat it.
-- -----------------------------------------------------------------------------
create table if not exists public.leave_request_approvals (
  id               uuid primary key default gen_random_uuid(),
  school_id        uuid not null references public.schools(id) on delete cascade,

  leave_request_id uuid not null references public.leave_requests(id) on delete cascade,
  level            integer not null,
  approver_role    text not null,
  -- Null for the 'hr' level: HR approval is a GRANT held by possibly several
  -- people, not one named person, so there is nobody to record here until
  -- somebody acts.
  approver_id      uuid references public.staff(id) on delete set null,

  status      text not null default 'pending',
  decided_by  uuid references public.staff(id) on delete set null,
  decided_at  timestamptz,
  note        text,

  created_at  timestamptz not null default now(),

  unique (leave_request_id, level)
);

do $$ begin
  alter table public.leave_request_approvals add constraint leave_request_approvals_role_check
    check (approver_role in ('reporting_head', 'department_head', 'hr'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_request_approvals add constraint leave_request_approvals_status_check
    check (status in ('pending', 'approved', 'rejected', 'skipped'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_request_approvals add constraint leave_request_approvals_level_check
    check (level between 1 and 3);
exception when duplicate_object then null; end $$;

create index if not exists idx_leave_approvals_request
  on public.leave_request_approvals (leave_request_id, level);
create index if not exists idx_leave_approvals_waiting_on_me
  on public.leave_request_approvals (school_id, approver_id) where status = 'pending';


-- -----------------------------------------------------------------------------
-- 3. Two definer lookups, to break an RLS recursion
--
-- `leave_requests_select` needs a fact that lives on `leave_request_approvals`
-- (is the caller named as an approver?) and that table's own policy needs a
-- fact from `leave_requests` (does the caller own the parent?). A plain
-- `exists` subquery is itself subject to the other table's policy, which needs
-- the first fact back, and Postgres reports that honestly as infinite
-- recursion rather than silently picking a side.
--
-- The way out is the one `can_do`/`current_school_id` already take: a definer
-- function, so the lookup happens once and does not re-enter either policy.
-- -----------------------------------------------------------------------------
create or replace function public.is_named_leave_approver(p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.leave_request_approvals a
     where a.leave_request_id = p_request
       and a.approver_id = (select iam.current_staff_id())
  );
$$;

grant execute on function public.is_named_leave_approver(uuid) to authenticated;

create or replace function public.owns_leave_request(p_request uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
      from public.leave_requests r
     where r.id = p_request
       and r.staff_id = (select iam.current_staff_id())
  );
$$;

grant execute on function public.owns_leave_request(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 4. RLS
--
-- The select policy is 0092's, plus the approver arm: somebody named at level 2
-- who holds no HR grant still has to be able to OPEN what they are being asked
-- to decide.
--
-- The insert and update policies are dropped outright. See the header.
-- -----------------------------------------------------------------------------
drop policy if exists leave_requests_select on public.leave_requests;
create policy leave_requests_select on public.leave_requests for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      or reporting_head_id = (select iam.current_staff_id())
      or (select public.can_do('leave_management', 'view'))
      or public.is_named_leave_approver(id)
    )
  );

drop policy if exists leave_requests_insert on public.leave_requests;
drop policy if exists leave_requests_update on public.leave_requests;

alter table public.leave_request_approvals enable row level security;
alter table public.leave_request_approvals force row level security;

drop policy if exists leave_request_approvals_select on public.leave_request_approvals;
create policy leave_request_approvals_select on public.leave_request_approvals
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      approver_id = (select iam.current_staff_id())
      or (select public.can_do('leave_management', 'view'))
      or public.owns_leave_request(leave_request_id)
    )
  );


-- -----------------------------------------------------------------------------
-- 5. leave_day_class — the one place a date is classified
--
-- 'holiday'    — the school was shut (a non-optional `holidays` row covers it)
-- 'weekly_off' — the weekly pattern says closed
-- 'working'    — otherwise
--
-- An `optional` holiday is a WORKING day here, exactly as 0015 decided: it is a
-- day the school is open and an individual may choose to take off, which is a
-- leave request, not a closure.
-- -----------------------------------------------------------------------------
create or replace function public.leave_day_class(
  p_school uuid,
  p_date   date
)
returns text
language sql
stable
security definer
set search_path = public
as $$
  select case
    when exists (
      select 1 from public.holidays h
       where h.school_id = p_school
         and p_date between h.start_date and h.end_date
         and h.holiday_type <> 'optional'
    ) then 'holiday'
    when not coalesce(
      (select wd.is_working
         from public.working_days wd
        where wd.school_id = p_school
          and wd.weekday = extract(dow from p_date)::smallint),
      -- No pattern configured: Monday to Saturday, the same default 0015 used.
      extract(dow from p_date)::smallint <> 0
    ) then 'weekly_off'
    else 'working'
  end;
$$;

comment on function public.leave_day_class(uuid, date) is
  'Holiday, weekly off, or working — the single classification behind both '
  'count_leave_days() and is_working_day(). Optional holidays count as '
  'working: the school is open and taking the day off is a leave request.';

grant execute on function public.leave_day_class(uuid, date) to authenticated;

-- 0015's function, redefined to delegate. Same signature, same meaning, same
-- callers — but now there is only one copy of the rule, so leave and
-- attendance cannot come to different conclusions about a Saturday.
create or replace function public.is_working_day(p_date date)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select public.leave_day_class((select public.current_school_id()), p_date) = 'working';
$$;

grant execute on function public.is_working_day(date) to authenticated;


-- -----------------------------------------------------------------------------
-- 6. count_leave_days — how much of a range is actually chargeable
--
-- The sandwich rule, when a school has turned it on, charges the non-working
-- days BETWEEN two leave days: a Friday-to-Monday absence is four days, not
-- two. It is applied by trimming the non-working days off each END of the range
-- and then counting everything that remains, which is what "sandwiched"
-- means — a request that starts on a Sunday is not charged for that Sunday.
-- -----------------------------------------------------------------------------
create or replace function public.count_leave_days(
  p_school   uuid,
  p_start    date,
  p_end      date,
  p_half_day boolean default false
)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_sandwich boolean;
  v_first    date;
  v_last     date;
  v_count    numeric := 0;
  v_date     date;
begin
  if p_half_day then
    -- Only ever a single, otherwise-working date; the caller validates the
    -- single-date part before this is trusted for a decision.
    return case
      when public.leave_day_class(p_school, p_start) = 'working' then 0.5
      else 0
    end;
  end if;

  select coalesce(sandwich_rule, false) into v_sandwich
    from public.leave_settings where school_id = p_school;

  if not coalesce(v_sandwich, false) then
    v_date := p_start;
    while v_date <= p_end loop
      if public.leave_day_class(p_school, v_date) = 'working' then
        v_count := v_count + 1;
      end if;
      v_date := v_date + 1;
    end loop;
    return v_count;
  end if;

  -- Sandwich: find the first and last WORKING day in the range, then charge
  -- every calendar day between them inclusive.
  v_first := null;
  v_date := p_start;
  while v_date <= p_end loop
    if public.leave_day_class(p_school, v_date) = 'working' then
      if v_first is null then v_first := v_date; end if;
      v_last := v_date;
    end if;
    v_date := v_date + 1;
  end loop;

  if v_first is null then
    return 0;
  end if;

  return (v_last - v_first) + 1;
end;
$$;

comment on function public.count_leave_days(uuid, date, date, boolean) is
  'Chargeable days in a range, per leave_day_class() and the school''s sandwich '
  'rule. Stored on the request at submit time so a holiday calendar edited '
  'later cannot change what somebody was already granted.';

grant execute on function public.count_leave_days(uuid, date, date, boolean) to authenticated;


-- -----------------------------------------------------------------------------
-- 7. submit_leave_request
--
-- Every rule 0168 and 0169 recorded is enforced here, in the order a person
-- would ask them: do you have a policy, does it offer this type, are you the
-- right gender for it, is it late notice, does it clash, is the range real, is
-- it within the per-request limits, and can you afford it.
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
  v_dept_head  uuid;
  v_row        public.leave_requests;
  v_level      integer := 0;
  v_pending    boolean := false;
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

  -- Level 1 — reporting head.
  if v_policy.requires_reporting_head_approval then
    v_level := v_level + 1;
    if v_head_id is null then
      insert into public.leave_request_approvals
        (school_id, leave_request_id, level, approver_role, status, note)
      values (v_school, v_row.id, v_level, 'reporting_head', 'skipped',
              'No reporting head on record');
    else
      insert into public.leave_request_approvals
        (school_id, leave_request_id, level, approver_role, approver_id, status)
      values (v_school, v_row.id, v_level, 'reporting_head', v_head_id, 'pending');
      v_pending := true;
    end if;
  end if;

  -- Level 2 — department head.
  if v_policy.requires_department_head_approval then
    v_level := v_level + 1;

    select d.head_staff_id into v_dept_head
      from public.departments d
     where d.id = v_staff_row.department_id and d.school_id = v_school;

    -- Approving your own leave is not approval, and neither is asking the same
    -- person twice.
    if v_dept_head = v_staff then v_dept_head := null; end if;

    if v_dept_head is null then
      insert into public.leave_request_approvals
        (school_id, leave_request_id, level, approver_role, status, note)
      values (v_school, v_row.id, v_level, 'department_head', 'skipped',
              case when v_staff_row.department_id is null then 'No department on record'
                   else 'No department head on record' end);
    elsif v_dept_head = v_head_id and v_policy.requires_reporting_head_approval then
      insert into public.leave_request_approvals
        (school_id, leave_request_id, level, approver_role, approver_id, status, note)
      values (v_school, v_row.id, v_level, 'department_head', v_dept_head, 'skipped',
              'Same person as the reporting head');
    else
      insert into public.leave_request_approvals
        (school_id, leave_request_id, level, approver_role, approver_id, status)
      values (v_school, v_row.id, v_level, 'department_head', v_dept_head, 'pending');
      v_pending := true;
    end if;
  end if;

  -- Level 3 — HR. No named person: whoever holds the approve grant at decision
  -- time may act on it.
  if v_policy.requires_hr_approval then
    v_level := v_level + 1;
    insert into public.leave_request_approvals
      (school_id, leave_request_id, level, approver_role, status)
    values (v_school, v_row.id, v_level, 'hr', 'pending');
    v_pending := true;
  end if;

  if v_pending then
    select min(level) into v_level from public.leave_request_approvals
     where leave_request_id = v_row.id and status = 'pending';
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
-- 8. finalize_leave_request — the shared landing for "this is decided"
--
-- Deliberately NOT granted to `authenticated`: reached only from the two
-- functions that have already done their own authorisation.
--
-- The attendance write-back marks each date `leave`, but never over a day the
-- terminal actually saw somebody — a teacher who punched in is present, whatever
-- was approved, and overwriting that would erase the more reliable of the two
-- facts.
-- -----------------------------------------------------------------------------
create or replace function public.finalize_leave_request(
  p_request    uuid,
  p_approve    boolean,
  p_decided_by uuid,
  p_note       text
)
returns public.leave_requests
language plpgsql
security definer
set search_path = public
as $$
declare
  v_row  public.leave_requests;
  v_type public.leave_types;
  v_date date;
begin
  update public.leave_requests set
    status        = case when p_approve then 'approved' else 'rejected' end,
    current_level = null,
    decided_by    = coalesce(p_decided_by, decided_by),
    decided_at    = now(),
    decision_note = coalesce(nullif(btrim(coalesce(p_note, '')), ''), decision_note)
  where id = p_request
  returning * into v_row;

  if not p_approve then
    return v_row;
  end if;

  select * into v_type from public.leave_types where id = v_row.leave_type_id;

  -- The only writer of `availed`. Additive, so two approvals landing together
  -- both count.
  if v_type.counts_toward_balance then
    insert into public.staff_leave_balances
      (school_id, staff_id, leave_type_id, leave_year, availed)
    values
      (v_row.school_id, v_row.staff_id, v_row.leave_type_id,
       public.leave_year_for(v_row.school_id, v_row.start_date), v_row.total_days)
    on conflict (school_id, staff_id, leave_type_id, leave_year)
    do update set availed    = public.staff_leave_balances.availed + v_row.total_days,
                  updated_at = now();
  end if;

  -- Attendance write-back. Full days only: a half day has no half-day status in
  -- `staff_attendance_days`, and the employee is still expected for the rest of
  -- it. Types that do not count toward a balance (Duty Leave) are days worked,
  -- so they are not written either.
  if not v_row.is_half_day and v_type.counts_toward_balance then
    v_date := v_row.start_date;
    while v_date <= v_row.end_date loop
      if public.leave_day_class(v_row.school_id, v_date) = 'working' then
        insert into public.staff_attendance_days
          (school_id, staff_id, date, status, remark)
        values
          (v_row.school_id, v_row.staff_id, v_date, 'leave',
           format('%s (approved leave)', v_type.name))
        on conflict (staff_id, date) do update
          set status = 'leave',
              remark = format('%s (approved leave)', v_type.name)
          -- Never over a real punch. See the header.
          where public.staff_attendance_days.punches = 0;
      end if;
      v_date := v_date + 1;
    end loop;
  end if;

  return v_row;
end;
$$;


-- Postgres grants EXECUTE on a new function to PUBLIC by default, so simply
-- declining to `grant ... to authenticated` leaves it callable by every signed-in
-- user — and by `anon`. The comment above was therefore not true until this
-- line existed, which is exactly what the verification block at the bottom
-- caught. `finalize_leave_request` writes an approval without asking who is
-- asking; it must be reachable only from the two functions above.
revoke all on function public.finalize_leave_request(uuid, boolean, uuid, text) from public;
revoke all on function public.finalize_leave_request(uuid, boolean, uuid, text) from anon;
revoke all on function public.finalize_leave_request(uuid, boolean, uuid, text) from authenticated;


-- -----------------------------------------------------------------------------
-- 9. decide_leave_approval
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
  v_school  uuid := public.current_school_id();
  v_actor   uuid := (select iam.current_staff_id());
  v_request public.leave_requests;
  v_step    public.leave_request_approvals;
  v_next    integer;
  v_result  public.leave_requests;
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

  select * into v_step from public.leave_request_approvals
   where leave_request_id = p_request and level = v_request.current_level;
  if v_step.id is null or v_step.status <> 'pending' then
    raise exception 'No decision is waiting at this level' using errcode = 'P0001';
  end if;

  if v_step.approver_role = 'hr' then
    if not public.can_do('leave_management', 'approve') then
      raise exception 'You do not have permission to give HR approval'
        using errcode = '42501';
    end if;
  elsif v_step.approver_id is distinct from v_actor
        and not public.can_do('leave_management', 'approve') then
    raise exception 'This request is not waiting on you' using errcode = '42501';
  end if;

  if not p_approve and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say why it was rejected' using errcode = 'P0001';
  end if;

  update public.leave_request_approvals set
    status     = case when p_approve then 'approved' else 'rejected' end,
    decided_by = v_actor,
    decided_at = now(),
    note       = nullif(btrim(coalesce(p_note, '')), '')
  where id = v_step.id;

  if not p_approve then
    return public.finalize_leave_request(p_request, false, v_actor, p_note);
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
-- 10. cancel_leave_request — the applicant, while nobody has decided
--
-- Withdrawing an ALREADY-APPROVED leave means reversing a balance deduction and
-- re-running attendance for dates that may now carry punches. That is a real
-- feature with its own edge cases and it is deliberately not this migration's.
-- What is covered is the case that matters on day one: "I applied for the wrong
-- dates and nobody has looked yet."
--
-- HR keeps its override through the `edit` grant, because a request left pending
-- by somebody who has since left the school otherwise cannot be closed at all.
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
  v_row    public.leave_requests;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;

  select * into v_row from public.leave_requests
   where id = p_request and school_id = v_school;
  if v_row.id is null then
    raise exception 'That leave request no longer exists' using errcode = 'P0002';
  end if;

  if v_row.staff_id is distinct from v_actor
     and not public.can_do('leave_management', 'edit') then
    raise exception 'Only the applicant, or HR, can withdraw this request'
      using errcode = '42501';
  end if;

  if v_row.status <> 'pending' then
    raise exception 'Only a request nobody has decided yet can be withdrawn'
      using errcode = 'P0001';
  end if;

  update public.leave_request_approvals set status = 'skipped'
   where leave_request_id = p_request and status = 'pending';

  update public.leave_requests set
    status        = 'cancelled',
    current_level = null,
    cancelled_at  = now(),
    cancel_reason = nullif(btrim(coalesce(p_reason, '')), '')
  where id = p_request
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.cancel_leave_request(uuid, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 11. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing text;
  v_school  uuid;
begin
  select string_agg(format('leave_requests.%s', c.col), ', ') into v_missing
    from (values ('leave_type_id'), ('policy_id'), ('total_days'), ('is_half_day'),
                 ('half_day_session'), ('current_level'), ('cancelled_at'), ('cancel_reason')
    ) as c(col)
   where not exists (
     select 1 from information_schema.columns i
      where i.table_schema = 'public' and i.table_name = 'leave_requests'
        and i.column_name = c.col
   );
  if v_missing is not null then
    raise exception '0170: missing column(s) — %', v_missing;
  end if;

  foreach v_missing in array array[
    'public.leave_day_class(uuid, date)',
    'public.count_leave_days(uuid, date, date, boolean)',
    'public.submit_leave_request(uuid, date, date, boolean, text, text)',
    'public.finalize_leave_request(uuid, boolean, uuid, text)',
    'public.decide_leave_approval(uuid, boolean, text)',
    'public.cancel_leave_request(uuid, text)',
    'public.is_named_leave_approver(uuid)',
    'public.owns_leave_request(uuid)'
  ] loop
    if to_regprocedure(v_missing) is null then
      raise exception '0170: % was not created', v_missing;
    end if;
  end loop;

  -- THE assertion. Without it, an applicant can write their own approval and
  -- every check in submit/decide above is decoration. Restricted to PERMISSIVE
  -- because a RESTRICTIVE policy can only narrow a grant, never create one.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'leave_requests'
       and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'ALL')
  ) then
    raise exception '0170: leave_requests has a direct write policy — an '
      'applicant could approve their own leave';
  end if;

  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'leave_request_approvals'
       and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  ) then
    raise exception '0170: leave_request_approvals has a direct write policy';
  end if;

  -- finalize_leave_request must NOT be callable by a signed-in user: it writes
  -- an approval without asking who is asking.
  if has_function_privilege('authenticated',
       'public.finalize_leave_request(uuid, boolean, uuid, text)', 'execute') then
    raise exception '0170: finalize_leave_request is executable by authenticated — '
      'anybody could approve any request';
  end if;

  -- The working-day rule, exercised. 2026-08-23 is a Sunday.
  select id into v_school from public.schools limit 1;
  if v_school is not null then
    if public.leave_day_class(v_school, '2026-08-23'::date) <> 'weekly_off' then
      raise exception '0170: leave_day_class did not call Sunday 2026-08-23 a weekly off (got %)',
        public.leave_day_class(v_school, '2026-08-23'::date);
    end if;
    raise notice '0170: leave_day_class verified against a Sunday';
  end if;
end $$;

notify pgrst, 'reload schema';
