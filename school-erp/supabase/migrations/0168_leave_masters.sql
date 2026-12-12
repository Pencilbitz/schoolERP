-- =============================================================================
-- 0168 — LEAVE MASTERS: what a leave type is, and what a policy grants of it.
--
-- Phase 9 (HR) starts here. `0092` gave this school a leave *request* — one
-- table, a `leave_type` text column with six hard-coded values, and a reporting
-- head to decide it. That is enough to record an absence and nothing else: no
-- quota, so nobody can be told they have run out; no policy, so every employee
-- is judged by the same unwritten rule; no configuration, so a school that
-- grants 18 earned leaves cannot say so.
--
-- This migration and the two after it replace the *rules* around 0092's table
-- without replacing the table. `0092`'s bespoke RLS — the applicant reads their
-- own row, the reporting head reads what waits on them — is the part of it that
-- was right, and it survives untouched into `0170`.
--
-- ---------------------------------------------------------------------------
-- Why policies and entitlements are two tables
--
-- A policy is a SHAPE: whose sign-off is needed, how much notice, is a half day
-- allowed. An entitlement is a NUMBER: how many casual leaves, under this
-- policy. One policy covers many leave types at different quotas, so the quota
-- cannot live on the policy row without repeating the whole policy once per
-- type. Same reason `fee_structures` and their per-type lines are separate.
--
-- ---------------------------------------------------------------------------
-- The holiday calendar is NOT rebuilt here
--
-- `working_days` and `holidays` (0015) already answer "was the school open on
-- this date", and `is_working_day()` already exists to ask it. A second holiday
-- table would let a leave request skip a date attendance still calls a working
-- day, or the reverse — two sources of truth for one fact, which is exactly the
-- parallel-master mistake `0126` had to undo for the examination module.
-- `0170`'s `count_leave_days()` reads the tables that exist.
--
-- ---------------------------------------------------------------------------
-- Tenancy
--
-- All four tables are school-wide CONFIGURATION, not per-person rows: nobody
-- needs to see "their own" leave type. So they take the generated policy set
-- from `apply_tenant_rls` under the `leave_management` page key, and take it
-- without an `iam.scope_map` row — the same choice `0120` made for
-- `transport_vehicles`, and the right one, because there is no narrower scope
-- than the school for a row like this to belong to. The per-person tables
-- (assignments, balances, requests) get bespoke policies in 0169 and 0170
-- instead, which also keeps them out of reach of `apply_tenant_rls`'s habit of
-- reverting hand-written policies.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. A department can have a head
--
-- Approval level 2 resolves to one. `departments` (0002) has carried nothing
-- but a name since it was created, so the column has to exist before a policy
-- can require its holder's sign-off.
--
-- Deliberately `staff`, not `profiles`: the whole leave chain is expressed in
-- staff ids (`0092` chose that, and `iam.current_staff_id()` is how a login
-- becomes one), and a head who has no login yet is still the head.
-- -----------------------------------------------------------------------------
alter table public.departments
  add column if not exists head_staff_id uuid references public.staff(id) on delete set null;

comment on column public.departments.head_staff_id is
  'Who signs off for this department when a leave policy asks for level-2 '
  'approval. Null means unassigned — 0170 skips the level rather than '
  'stalling the request.';

create index if not exists idx_departments_head
  on public.departments (school_id, head_staff_id) where head_staff_id is not null;


-- -----------------------------------------------------------------------------
-- 2. leave_types — the catalogue
-- -----------------------------------------------------------------------------
create table if not exists public.leave_types (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,

  code        text not null,
  name        text not null,
  description text,
  -- Rendered as a badge on the register and the approval queue. Named colours
  -- rather than hex, so the palette stays the app's and not each school's.
  color       text not null default 'slate',

  -- Loss of Pay is the one that is not paid; everything else usually is. Read
  -- by payroll in a later migration to decide whether a leave day is a paid
  -- day, which is why it lives on the type and not on the request.
  is_paid     boolean not null default true,

  /**
   * Whether taking this deducts from a quota.
   *
   * "Work From Home" and "On Duty" travel through the same apply-and-approve
   * chain as casual leave — a teacher still has to be given permission — but
   * neither should touch a balance or mark the day `leave` in attendance,
   * because somebody working from home is working. This is the single switch
   * that tells the two families apart, read by 0169's balance generator and
   * 0170's approval landing.
   */
  counts_toward_balance boolean not null default true,

  is_active   boolean not null default true,
  sort_order  integer not null default 100,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  -- Composite target for the foreign keys below, so an entitlement or a
  -- request can never borrow another school's leave type. A plain FK to `id`
  -- would let it.
  unique (id, school_id)
);

create unique index if not exists leave_types_code_uq
  on public.leave_types (school_id, lower(code));

do $$ begin
  alter table public.leave_types add constraint leave_types_name_length
    check (char_length(btrim(name)) between 2 and 80);
exception when duplicate_object then null; end $$;

drop trigger if exists trg_leave_types_touch on public.leave_types;
create trigger trg_leave_types_touch before update on public.leave_types
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 3. leave_policies — the shape of a decision
--
-- Three fixed levels rather than a free-form chain builder. A school that can
-- draw an arbitrary graph of approvers can also draw one that never terminates,
-- and every extra level is another place a request can sit unnoticed. The three
-- that exist map onto people this schema already knows:
--
--   level 1  reporting head    → staff.reporting_head_id   (0092)
--   level 2  department head   → departments.head_staff_id (above)
--   level 3  HR                → anybody holding leave_management:approve
--
-- A level switched on with nobody to resolve to is SKIPPED at apply time, not
-- refused — see 0170. "This policy is unusable for you" discovered at the
-- moment somebody needs sick leave is the worst possible time to learn it.
-- -----------------------------------------------------------------------------
create table if not exists public.leave_policies (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,

  name        text not null,
  description text,
  is_default  boolean not null default false,
  is_active   boolean not null default true,

  requires_reporting_head_approval  boolean not null default true,
  requires_department_head_approval boolean not null default false,
  requires_hr_approval              boolean not null default false,

  min_notice_days        integer not null default 0,
  allow_half_day         boolean not null default true,
  -- Off by default: a school that lets a balance go negative should have chosen
  -- to, because the alternative is discovering in March that half the staff are
  -- twelve days overdrawn.
  allow_negative_balance boolean not null default false,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  unique (id, school_id),
  unique (school_id, name)
);

do $$ begin
  alter table public.leave_policies add constraint leave_policies_notice_check
    check (min_notice_days between 0 and 365);
exception when duplicate_object then null; end $$;

-- One default per school, enforced by the index rather than by the app: two
-- defaults means `assign_leave_policy` has to guess, and it would guess
-- differently on different days.
create unique index if not exists leave_policies_one_default
  on public.leave_policies (school_id) where is_default;

drop trigger if exists trg_leave_policies_touch on public.leave_policies;
create trigger trg_leave_policies_touch before update on public.leave_policies
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 4. leave_policy_entitlements — the quota a policy grants of a type
-- -----------------------------------------------------------------------------
create table if not exists public.leave_policy_entitlements (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,

  policy_id     uuid not null,
  leave_type_id uuid not null,

  annual_days   numeric(5,1) not null default 0,
  -- 'yearly'  — the whole quota lands on day one of the leave year.
  -- 'monthly' — it accrues, so a teacher who joined in November has two.
  accrual       text not null default 'yearly',
  carry_forward_max     numeric(5,1) not null default 0,

  min_days_per_request  numeric(5,1) not null default 0.5,
  max_days_per_request  numeric(5,1),
  -- Overrides the policy's `min_notice_days` for this one type: earned leave
  -- might need a week's notice, sick leave none. Null means "use the policy".
  requires_notice_days  integer,
  -- Maternity and paternity are the reason this exists. Compared against
  -- `staff.gender` case-insensitively, because that column is free text.
  gender_restriction    text,

  is_active     boolean not null default true,

  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (policy_id, leave_type_id),

  -- Composite, so both sides are provably the same school as this row.
  foreign key (policy_id, school_id)
    references public.leave_policies (id, school_id) on delete cascade,
  -- `restrict`, not `cascade`: a leave type somebody has an entitlement to is
  -- deactivated, never deleted.
  foreign key (leave_type_id, school_id)
    references public.leave_types (id, school_id) on delete restrict
);

do $$ begin
  alter table public.leave_policy_entitlements add constraint leave_policy_entitlements_accrual_check
    check (accrual in ('yearly', 'monthly'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_policy_entitlements add constraint leave_policy_entitlements_gender_check
    check (gender_restriction is null or lower(gender_restriction) in ('male', 'female'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.leave_policy_entitlements add constraint leave_policy_entitlements_amounts_check
    check (annual_days >= 0
           and carry_forward_max >= 0
           and min_days_per_request > 0
           and (max_days_per_request is null or max_days_per_request >= min_days_per_request)
           and (requires_notice_days is null or requires_notice_days between 0 and 365));
exception when duplicate_object then null; end $$;

create index if not exists idx_leave_entitlements_policy
  on public.leave_policy_entitlements (school_id, policy_id);

drop trigger if exists trg_leave_entitlements_touch on public.leave_policy_entitlements;
create trigger trg_leave_entitlements_touch before update on public.leave_policy_entitlements
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 5. leave_settings — one row per school
--
-- The leave year is the reason this table exists. Most date arithmetic in this
-- codebase assumes the academic session, and leave does not follow it: a school
-- running its leave year April-to-March needs "this leave year" to mean
-- something other than the session dates or `extract(year from now())`.
-- `leave_year_for()` in 0169 is the one function that answers it, so the
-- balance generator and the request submitter can never disagree about which
-- year a January date belongs to.
-- -----------------------------------------------------------------------------
create table if not exists public.leave_settings (
  school_id  uuid primary key references public.schools(id) on delete cascade,

  leave_year_start_month integer not null default 4,

  /**
   * Sandwich rule.
   *
   * A Sunday between two leave days also counts as leave. Off by default: it is
   * stricter than most schools start with, and one HR opts into deliberately
   * rather than discovers after a teacher's four-day absence was charged as six.
   */
  sandwich_rule boolean not null default false,

  notify_head_on_apply boolean not null default true,
  notify_hr_on_apply   boolean not null default false,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

do $$ begin
  alter table public.leave_settings add constraint leave_settings_month_check
    check (leave_year_start_month between 1 and 12);
exception when duplicate_object then null; end $$;

drop trigger if exists trg_leave_settings_touch on public.leave_settings;
create trigger trg_leave_settings_touch before update on public.leave_settings
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 6. Tenancy
-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('leave_types',               'leave_management');
select public.apply_tenant_rls('leave_policies',            'leave_management');
select public.apply_tenant_rls('leave_policy_entitlements', 'leave_management');
select public.apply_tenant_rls('leave_settings',            'leave_management');


-- -----------------------------------------------------------------------------
-- 7. A catalogue every school starts with
--
-- Seeded for the same reason 0015 seeds the working-day pattern: a settings
-- screen with nothing on it cannot be used, and "add a leave type first" is a
-- worse first experience than a list HR edits down. Codes are the ones Indian
-- school HR actually uses, so a school that changes nothing still has a working
-- module.
-- -----------------------------------------------------------------------------
insert into public.leave_types
  (school_id, code, name, is_paid, counts_toward_balance, color, sort_order)
select s.id, v.code, v.name, v.paid, v.counts, v.color, v.ord
from public.schools s
cross join (values
  ('CL',        'Casual Leave',        true,  true,  'blue',    10),
  ('SL',        'Sick Leave',          true,  true,  'rose',    20),
  ('EL',        'Earned Leave',        true,  true,  'green',   30),
  ('ML',        'Maternity Leave',     true,  true,  'pink',    40),
  ('PL',        'Paternity Leave',     true,  true,  'sky',     50),
  ('COMP_OFF',  'Comp Off',            true,  true,  'amber',   60),
  ('DUTY_LEAVE','Duty Leave',          true,  false, 'cyan',    70),
  ('LOP',       'Loss of Pay',         false, true,  'red',     80),
  ('OTHER',     'Other',               true,  true,  'slate',   90)
) as v(code, name, paid, counts, color, ord)
on conflict do nothing;

insert into public.leave_settings (school_id)
select s.id from public.schools s
on conflict (school_id) do nothing;

-- A default policy, and the quotas it grants. Only for a school that has no
-- default yet, so a school that has already configured one is never overwritten.
with new_policy as (
  insert into public.leave_policies
    (school_id, name, description, is_default,
     requires_reporting_head_approval, requires_department_head_approval, requires_hr_approval)
  select s.id,
         'Standard Policy',
         'Applied to every employee until HR sets up something narrower.',
         true, true, false, false
    from public.schools s
   where not exists (
     select 1 from public.leave_policies p where p.school_id = s.id and p.is_default
   )
  returning id, school_id
)
insert into public.leave_policy_entitlements
  (school_id, policy_id, leave_type_id, annual_days, accrual)
select np.school_id, np.id, lt.id, v.days, v.accrual
  from new_policy np
  join public.leave_types lt on lt.school_id = np.school_id
  join (values
    ('CL', 12, 'monthly'),
    ('SL', 12, 'yearly'),
    ('EL', 15, 'yearly'),
    ('ML', 182, 'yearly'),
    ('PL', 15, 'yearly'),
    ('LOP', 0, 'yearly')
  ) as v(code, days, accrual) on v.code = lt.code
on conflict do nothing;

-- Gender restrictions on the two that have them. Applied after the
-- entitlements exist, not inside the VALUES list above, so a school that
-- already had a default policy — whose entitlements the insert above skipped —
-- still gets the restriction on any row that is missing it.
update public.leave_policy_entitlements e
   set gender_restriction = 'female'
  from public.leave_types t
 where t.id = e.leave_type_id
   and t.school_id = e.school_id
   and t.code = 'ML'
   and e.gender_restriction is null;

update public.leave_policy_entitlements e
   set gender_restriction = 'male'
  from public.leave_types t
 where t.id = e.leave_type_id
   and t.school_id = e.school_id
   and t.code = 'PL'
   and e.gender_restriction is null;


-- -----------------------------------------------------------------------------
-- 8. Verification
--
-- Column-level, not just `to_regclass`. Every table above is created with
-- `create table if not exists`, which on a database that already holds an older
-- shape of the same name does nothing at all and reports success — the drift
-- that cost a reset on 2026-08-01. Asserting the columns is what makes the
-- statement above mean what it reads as.
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing text;
  v_schools int;
  v_types   int;
begin
  select string_agg(format('%s.%s', t.tbl, t.col), ', ')
    into v_missing
    from (values
      ('leave_types', 'counts_toward_balance'),
      ('leave_types', 'is_paid'),
      ('leave_types', 'sort_order'),
      ('leave_policies', 'requires_reporting_head_approval'),
      ('leave_policies', 'requires_department_head_approval'),
      ('leave_policies', 'requires_hr_approval'),
      ('leave_policies', 'allow_negative_balance'),
      ('leave_policies', 'min_notice_days'),
      ('leave_policy_entitlements', 'annual_days'),
      ('leave_policy_entitlements', 'accrual'),
      ('leave_policy_entitlements', 'carry_forward_max'),
      ('leave_policy_entitlements', 'gender_restriction'),
      ('leave_settings', 'leave_year_start_month'),
      ('leave_settings', 'sandwich_rule'),
      ('departments', 'head_staff_id')
    ) as t(tbl, col)
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col
   );

  if v_missing is not null then
    raise exception '0168: missing column(s) — %. A table of this name already '
      'existed in an older shape and `create table if not exists` did nothing.',
      v_missing;
  end if;

  -- The composite keys are the whole reason a request cannot borrow another
  -- school's leave type. If they did not take, say so here rather than let a
  -- cross-tenant entitlement become possible in 0170.
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.leave_policy_entitlements'::regclass
       and contype = 'f' and confrelid = 'public.leave_types'::regclass
       and array_length(conkey, 1) = 2
  ) then
    raise exception '0168: the composite leave_type foreign key is not in place — '
      'an entitlement could point at another school''s leave type';
  end if;

  select count(*) into v_schools from public.schools;

  if v_schools > 0 then
    if exists (
      select 1 from public.schools s
       where not exists (select 1 from public.leave_settings x where x.school_id = s.id)
    ) then
      raise exception '0168: a school ended up without a leave_settings row';
    end if;

    if exists (
      select school_id from public.leave_policies where is_default
      group by school_id having count(*) > 1
    ) then
      raise exception '0168: a school ended up with more than one default leave policy';
    end if;

    select count(*) into v_types from public.leave_types;
    raise notice '0168: % school(s), % leave type(s), % default polic(ies) seeded',
      v_schools, v_types, (select count(*) from public.leave_policies where is_default);
  end if;
end $$;

notify pgrst, 'reload schema';
