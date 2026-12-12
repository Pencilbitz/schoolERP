-- =============================================================================
-- 0171 — PAYROLL MASTERS: what a salary is made of, and what one person's is.
--
-- Phase 9 continues. 0168-0170 gave this school a leave engine; this begins the
-- other half of HR — paying people. Three migrations: the masters here, the
-- monthly run in 0172, loans and advances in 0173.
--
-- ---------------------------------------------------------------------------
-- Why a component catalogue rather than columns on a salary row
--
-- The obvious shape is `staff_salaries(basic, hra, da, pf, tds, …)`. It fails
-- the first time a school adds an allowance, because a new allowance is then a
-- migration, and it fails permanently for anything a school computes
-- differently from its neighbour. `payroll_components` makes an allowance a
-- ROW, and `salary_structure_lines` makes one person's version of it a row too.
--
-- ---------------------------------------------------------------------------
-- Three ways a component arrives at a number
--
--   fixed             a flat amount. Basic, a fixed conveyance allowance.
--   percent_of_basic  a percentage of the structure's `basic`, never of the
--                     running total. A percentage of gross would depend on the
--                     order components happened to be evaluated in, which is
--                     not a property anybody intends a payslip to have.
--   slab              a band table — professional tax is the case that forces
--                     this to exist, since it is a lookup, not arithmetic.
--
-- ---------------------------------------------------------------------------
-- `prorate` is the column the whole month turns on
--
-- A teacher who was absent unpaid for three days of thirty is paid 27/30 of
-- their Basic and their HRA — but the full professional tax, because a state
-- levy is not reduced by attendance. `prorate` is what tells those two apart,
-- and 0172's `generate_payroll_cycle` reads it and nothing else to decide.
--
-- ---------------------------------------------------------------------------
-- Tenancy: config is school-wide, a salary is not
--
-- Components, slabs and settings take the generated policy set under the new
-- `payroll` page key. `salary_structures` does NOT: a person's pay is the most
-- sensitive row in this schema, and the rule has to be "your own, or somebody
-- who administers payroll" — which no generated policy expresses. Bespoke, the
-- same way 0169's ledger and 0170's requests are.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. The `payroll` page key
--
-- `iam.can()` resolves a grant against `iam.resources`. A key nobody has heard
-- of answers FALSE for every role, so without this the payroll screens would be
-- ungrantable the moment a school turns the new engine on — 0151's lesson,
-- applied before the problem rather than after it.
--
-- The path is `iam.payroll`, alongside `iam.leave` rather than beneath
-- `iam.employees`: an accountant runs payroll without holding the employee
-- record, exactly as a head of department approves leave without it. It must
-- match `RESOURCE_FOR_PAGE` in `src/lib/auth/iam.ts`, which G5 checks in both
-- directions on every build.
-- -----------------------------------------------------------------------------
insert into iam.resources
  (path, label, description, kind, legacy_page_key, allowed_actions, sort_order, is_active)
values
  ('iam.payroll', 'Payroll',
   'Salary structures, monthly payroll runs, payslips, loans and advances',
   'page', 'payroll',
   array['view','create','edit','delete','approve','reject','export','import',
         'print','share','configure','invoke']::text[],
   927, true)
on conflict (path) do update
  set legacy_page_key = excluded.legacy_page_key,
      allowed_actions = excluded.allowed_actions,
      label           = excluded.label,
      description     = excluded.description,
      is_active       = true;

-- Give school administrators the same wildcard they hold everywhere else, so
-- the module is reachable on the day it ships rather than after somebody
-- notices the screens are empty for everyone.
-- Column-for-column what 0151 writes, `school_id` included: `iam.role_grants`
-- requires it, and a grant without one belongs to no tenant.
insert into iam.role_grants
  (school_id, role_id, resource_path, action, effect, scope, origin, reason)
select distinct
  ro.school_id, ro.id, 'iam.payroll', a.action, 'allow', 'school', 'system',
  'School Admin wildcard; replaces the profiles.role = ''admin'' short-circuit (§21.11)'
from public.roles ro
join public.profiles p on p.role_id = ro.id and p.role = 'admin'
cross join iam.actions a
on conflict (role_id, resource_path, action) do nothing;

-- No legacy expansion from `role_permissions` here, unlike 0151: `payroll` is a
-- brand-new page key, so no role holds a tick to copy forward. Every non-admin
-- role starts with nothing on it, which is the correct default for salaries.


-- -----------------------------------------------------------------------------
-- 2. payroll_components
-- -----------------------------------------------------------------------------
create table if not exists public.payroll_components (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,

  code        text not null,
  name        text not null,
  description text,

  -- Adds to pay or takes it away. There is no third kind: an employer
  -- contribution that never reaches the payslip is not a payslip line.
  kind        text not null,

  calc        text not null default 'fixed',
  value       numeric(14,2) not null default 0,

  /**
   * Does attendance move it?
   *
   * True for Basic, HRA, DA — anything earned by being at work. False for a
   * statutory deduction, which a state levies on the month, not on the days.
   */
  prorate     boolean not null default true,

  /** Counts toward gross, and therefore toward anything computed from gross. */
  in_gross    boolean not null default true,
  taxable     boolean not null default true,

  is_active   boolean not null default true,
  sort_order  integer not null default 100,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),

  -- Composite target, so a structure line cannot borrow another school's
  -- component. Same reason 0168 gives.
  unique (id, school_id)
);

create unique index if not exists payroll_components_code_uq
  on public.payroll_components (school_id, lower(code));

do $$ begin
  alter table public.payroll_components add constraint payroll_components_kind_check
    check (kind in ('earning', 'deduction'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.payroll_components add constraint payroll_components_calc_check
    check (calc in ('fixed', 'percent_of_basic', 'slab'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.payroll_components add constraint payroll_components_value_check
    check (value >= 0);
exception when duplicate_object then null; end $$;

drop trigger if exists trg_payroll_components_touch on public.payroll_components;
create trigger trg_payroll_components_touch before update on public.payroll_components
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 3. payroll_component_slabs — the band table behind `calc = 'slab'`
--
-- Professional tax is why this exists: it is not a formula, it is a lookup
-- published by a state, and expressing it as arithmetic would mean re-deriving
-- somebody's legislation every time they amend it.
--
-- Bands are matched against MONTHLY GROSS. `upto_amount` null means "and above",
-- so the last band needs no special handling anywhere that reads this.
-- -----------------------------------------------------------------------------
create table if not exists public.payroll_component_slabs (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  component_id uuid not null,

  from_amount  numeric(14,2) not null default 0,
  upto_amount  numeric(14,2),

  -- One or the other. A slab that charges a flat 200 and a slab that charges
  -- 0.75% are both real; a slab that claims to do both is a data-entry error.
  amount       numeric(14,2),
  percent      numeric(6,3),

  created_at   timestamptz not null default now(),

  foreign key (component_id, school_id)
    references public.payroll_components (id, school_id) on delete cascade,

  constraint payroll_component_slabs_band_check
    check (upto_amount is null or upto_amount > from_amount),
  constraint payroll_component_slabs_one_measure
    check (num_nonnulls(amount, percent) = 1)
);

create index if not exists idx_payroll_slabs_component
  on public.payroll_component_slabs (school_id, component_id, from_amount);


-- -----------------------------------------------------------------------------
-- 4. payroll_settings — one row per school
-- -----------------------------------------------------------------------------
create table if not exists public.payroll_settings (
  school_id uuid primary key references public.schools(id) on delete cascade,

  /**
   * How a day of loss of pay is charged.
   *
   *   proportionate — the classic: pay × payable_days / working_days.
   *   percentage    — each LOP day costs `lop_percent` of a day, so a school
   *                   that docks half a day's pay for a late arrival can say so.
   */
  lop_mode    text not null default 'proportionate',
  lop_percent numeric(6,2) not null default 100,

  /**
   * What "working days" means for the proration denominator.
   *
   *   calendar     — every day of the month. 30ths and 31sts differ, which is
   *                  what most schools' offer letters actually describe.
   *   working_days — only days the school was open, per `working_days` and
   *                  `holidays`. The same rule 0170's leave engine counts by.
   */
  period_basis text not null default 'calendar',

  rounding    text not null default 'nearest',
  round_to    numeric(8,2) not null default 1,

  /** Day of the month salaries are paid. Display only; nothing enforces it. */
  pay_day     integer not null default 1,

  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

do $$ begin
  alter table public.payroll_settings add constraint payroll_settings_lop_mode_check
    check (lop_mode in ('proportionate', 'percentage'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.payroll_settings add constraint payroll_settings_basis_check
    check (period_basis in ('calendar', 'working_days'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.payroll_settings add constraint payroll_settings_rounding_check
    check (rounding in ('none', 'nearest', 'up', 'down'));
exception when duplicate_object then null; end $$;

do $$ begin
  alter table public.payroll_settings add constraint payroll_settings_ranges_check
    check (lop_percent between 0 and 100 and round_to > 0 and pay_day between 1 and 28);
exception when duplicate_object then null; end $$;

drop trigger if exists trg_payroll_settings_touch on public.payroll_settings;
create trigger trg_payroll_settings_touch before update on public.payroll_settings
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 5. salary_structures — one person's pay, as it stood from a date
--
-- History, for the reason 0169 gives about policy assignments: a payslip run in
-- May was computed against May's structure, and `payroll_items.structure_id`
-- records which. A single `staff.basic` would rewrite every past payslip the
-- day somebody got a raise.
-- -----------------------------------------------------------------------------
create table if not exists public.salary_structures (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,

  staff_id       uuid not null references public.staff(id) on delete cascade,

  effective_from date not null default current_date,
  -- Null means current. Closed by `save_salary_structure` when a newer one
  -- supersedes it, never edited by hand.
  effective_to   date,

  /** Everything `percent_of_basic` is a percentage OF. */
  basic          numeric(14,2) not null default 0,
  note           text,

  created_by     uuid references public.profiles(id) on delete set null,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  unique (id, school_id),

  constraint salary_structures_basic_check check (basic >= 0),
  constraint salary_structures_span_check
    check (effective_to is null or effective_to >= effective_from)
);

-- At most one open structure per employee — the invariant
-- `save_salary_structure` (0172) exists to keep.
create unique index if not exists salary_structures_one_open
  on public.salary_structures (school_id, staff_id)
  where effective_to is null;

create index if not exists idx_salary_structures_staff
  on public.salary_structures (school_id, staff_id, effective_from desc);

drop trigger if exists trg_salary_structures_touch on public.salary_structures;
create trigger trg_salary_structures_touch before update on public.salary_structures
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 6. salary_structure_lines — which components this person gets
--
-- `amount` and `percent` are the PER-PERSON override. Null means "whatever the
-- component says", which is a different statement from zero and has to stay
-- tellable apart — a teacher with no HRA line gets no HRA, a teacher with an
-- HRA line of 0 gets a zero-rupee HRA line on their payslip, and those are
-- different documents.
-- -----------------------------------------------------------------------------
create table if not exists public.salary_structure_lines (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,

  structure_id uuid not null,
  component_id uuid not null,

  amount       numeric(14,2),
  percent      numeric(6,3),

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  unique (structure_id, component_id),

  foreign key (structure_id, school_id)
    references public.salary_structures (id, school_id) on delete cascade,
  foreign key (component_id, school_id)
    references public.payroll_components (id, school_id) on delete restrict,

  constraint salary_structure_lines_one_override
    check (amount is null or percent is null)
);

create index if not exists idx_salary_structure_lines_structure
  on public.salary_structure_lines (school_id, structure_id);

drop trigger if exists trg_salary_structure_lines_touch on public.salary_structure_lines;
create trigger trg_salary_structure_lines_touch before update on public.salary_structure_lines
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 7. Tenancy
-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('payroll_components',      'payroll');
select public.apply_tenant_rls('payroll_component_slabs', 'payroll');
select public.apply_tenant_rls('payroll_settings',        'payroll');

-- A salary is bespoke: your own, or somebody who administers payroll. Written
-- by hand for the reason the header gives, and deliberately NOT run through
-- `apply_tenant_rls`, which would replace this with "readable by anyone who can
-- administer payroll" and quietly delete the self-read.
alter table public.salary_structures enable row level security;
alter table public.salary_structures force row level security;

drop policy if exists salary_structures_select on public.salary_structures;
create policy salary_structures_select on public.salary_structures
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      or (select public.can_do('payroll', 'view'))
    )
  );

-- No insert/update policy: `save_salary_structure` (0172) is the only way in,
-- so the "one open structure" invariant cannot be broken by a direct write.
drop policy if exists salary_structures_insert on public.salary_structures;
drop policy if exists salary_structures_update on public.salary_structures;

alter table public.salary_structure_lines enable row level security;
alter table public.salary_structure_lines force row level security;

drop policy if exists salary_structure_lines_select on public.salary_structure_lines;
create policy salary_structure_lines_select on public.salary_structure_lines
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_do('payroll', 'view'))
      or exists (
        select 1 from public.salary_structures s
         where s.id = structure_id and s.staff_id = (select iam.current_staff_id())
      )
    )
  );

-- Lines ARE written directly, by the structure editor, inside the same action
-- that calls `save_salary_structure`. There is no invariant across them for a
-- function to protect — the structure header holds it.
drop policy if exists salary_structure_lines_write on public.salary_structure_lines;
create policy salary_structure_lines_write on public.salary_structure_lines
  for all to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_do('payroll', 'edit')))
  with check (school_id = (select public.current_school_id())
              and (select public.can_do('payroll', 'edit')));


-- -----------------------------------------------------------------------------
-- 8. A catalogue every school starts with
--
-- The components an Indian school actually runs. Seeded for the same reason
-- 0168 seeds leave types: a payroll screen with no components cannot be used,
-- and every one of these is edited or deactivated rather than invented.
--
-- Percentages are the common defaults, not law — HRA at 40% of basic, PF at 12%.
-- A school changes them on the screen.
-- -----------------------------------------------------------------------------
insert into public.payroll_settings (school_id)
select s.id from public.schools s
on conflict (school_id) do nothing;

insert into public.payroll_components
  (school_id, code, name, kind, calc, value, prorate, in_gross, taxable, sort_order)
select s.id, v.code, v.name, v.kind, v.calc, v.value, v.prorate, v.in_gross, v.taxable, v.ord
from public.schools s
cross join (values
  -- code,     name,                    kind,        calc,               value, prorate, in_gross, taxable, ord
  -- 100% of basic, rather than a fixed amount that would have to be kept in
  -- step with `salary_structures.basic` by hand. This way the structure's
  -- `basic` is the single source and the Basic Pay LINE derives from it, so the
  -- two can never disagree on a payslip.
  ('BASIC',    'Basic Pay',             'earning',   'percent_of_basic', 100,   true,  true,  true,   10),
  ('DA',       'Dearness Allowance',    'earning',   'percent_of_basic',  20,   true,  true,  true,   20),
  ('HRA',      'House Rent Allowance',  'earning',   'percent_of_basic',  40,   true,  true,  true,   30),
  ('CONV',     'Conveyance Allowance',  'earning',   'fixed',           1600,   true,  true,  false,  40),
  ('MEDICAL',  'Medical Allowance',     'earning',   'fixed',           1250,   true,  true,  false,  50),
  ('SPECIAL',  'Special Allowance',     'earning',   'fixed',              0,   true,  true,  true,   60),
  -- Deductions. None of them prorate: a statutory levy is charged on the
  -- month, not on the days somebody managed to attend.
  ('PF',       'Provident Fund',        'deduction', 'percent_of_basic',  12,   false, false, false, 110),
  ('ESI',      'ESI Contribution',      'deduction', 'percent_of_basic', 0.75,  false, false, false, 120),
  ('PT',       'Professional Tax',      'deduction', 'slab',               0,   false, false, false, 130),
  ('TDS',      'Income Tax (TDS)',      'deduction', 'fixed',              0,   false, false, false, 140),
  ('LOAN',     'Loan / Advance Recovery','deduction','fixed',              0,   false, false, false, 150)
) as v(code, name, kind, calc, value, prorate, in_gross, taxable, ord)
on conflict do nothing;

-- `on conflict do nothing` above cannot correct a row that already exists, and
-- Basic Pay shipped briefly as a fixed 0 — which computes to nothing. Stated as
-- an update so a school that already has the component gets the fix too.
update public.payroll_components
   set calc = 'percent_of_basic', value = 100
 where code = 'BASIC' and calc = 'fixed' and value = 0;

-- Professional tax, as most states shape it: nothing below a floor, a middle
-- band, a top band. Editable, and wrong for some states on purpose — a school
-- that cares will correct it, and a school that does not was never going to
-- have it right by default.
insert into public.payroll_component_slabs
  (school_id, component_id, from_amount, upto_amount, amount)
select c.school_id, c.id, v.from_amt, v.upto_amt, v.amt
from public.payroll_components c
cross join (values
  (0::numeric,      15000::numeric, 0::numeric),
  (15000::numeric,  20000::numeric, 150::numeric),
  (20000::numeric,  null::numeric,  200::numeric)
) as v(from_amt, upto_amt, amt)
where c.code = 'PT'
  and not exists (
    select 1 from public.payroll_component_slabs s where s.component_id = c.id
  );


-- -----------------------------------------------------------------------------
-- 9. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing text;
  v_schools int;
  v_pt      int;
begin
  select string_agg(format('%s.%s', t.tbl, t.col), ', ') into v_missing
    from (values
      ('payroll_components', 'prorate'),
      ('payroll_components', 'in_gross'),
      ('payroll_components', 'calc'),
      ('payroll_component_slabs', 'upto_amount'),
      ('payroll_settings', 'lop_mode'),
      ('payroll_settings', 'period_basis'),
      ('payroll_settings', 'rounding'),
      ('salary_structures', 'basic'),
      ('salary_structures', 'effective_to'),
      ('salary_structure_lines', 'percent')
    ) as t(tbl, col)
   where not exists (
     select 1 from information_schema.columns c
      where c.table_schema = 'public' and c.table_name = t.tbl and c.column_name = t.col
   );
  if v_missing is not null then
    raise exception '0171: missing column(s) — %', v_missing;
  end if;

  -- The page key must exist as a resource, or every payroll screen is
  -- ungrantable the moment a school moves to the IAM engine.
  if not exists (
    select 1 from iam.resources
     where path = 'iam.payroll' and legacy_page_key = 'payroll' and is_active
  ) then
    raise exception '0171: the payroll page key is not registered in iam.resources';
  end if;

  -- A salary must never be readable by an ordinary signed-in user who is not
  -- its subject. Assert the self-read arm is present rather than trusting that
  -- the policy above ran.
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'salary_structures'
       and cmd = 'SELECT' and qual like '%current_staff_id%'
  ) then
    raise exception '0171: salary_structures lost its self-read policy';
  end if;
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'salary_structures'
       and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'ALL')
  ) then
    raise exception '0171: salary_structures has a direct write policy — the '
      'one-open-structure invariant would no longer hold';
  end if;

  select count(*) into v_schools from public.schools;
  if v_schools > 0 then
    if exists (
      select 1 from public.schools s
       where not exists (select 1 from public.payroll_settings x where x.school_id = s.id)
    ) then
      raise exception '0171: a school ended up without a payroll_settings row';
    end if;

    select count(*) into v_pt
      from public.payroll_component_slabs s
      join public.payroll_components c on c.id = s.component_id
     where c.code = 'PT';
    if v_pt < v_schools * 3 then
      raise exception '0171: professional tax slabs are incomplete — % rows for % school(s)',
        v_pt, v_schools;
    end if;

    raise notice '0171: % school(s), % component(s), % PT slab(s)',
      v_schools, (select count(*) from public.payroll_components), v_pt;
  end if;
end $$;

notify pgrst, 'reload schema';
