-- =============================================================================
-- 0172 — THE MONTHLY RUN: a cycle, an item per person, a line per component.
--
-- 0171 gave the masters. This is the machine that turns them into money, and
-- the point where the three HR modules finally meet: `working_days` comes from
-- the school calendar 0015 configured, `lop_days` comes from 0170's approved
-- unpaid leave and 0085's attendance, and the arithmetic comes from 0171's
-- components.
--
-- ---------------------------------------------------------------------------
-- Why every figure is STORED, not computed on read
--
-- A payslip is a document somebody was handed. If `payroll_items` held only ids
-- and the amounts were derived whenever the payslip was opened, then correcting
-- an attendance day in November would silently rewrite September's payslip —
-- and the school would have two different pieces of paper, both claiming to be
-- the same month, with no record of which was issued. So the run computes once
-- and writes `working_days`, `payable_days`, `gross`, `deductions`, `net` and
-- every line. Re-running a DRAFT cycle recomputes them; a locked one refuses.
--
-- ---------------------------------------------------------------------------
-- Three states, and why `locked` is not the same as `paid`
--
--   draft   — generate as often as you like; nothing outside this table cares.
--   locked  — the figures are final. This is the state a bank advice is cut
--             from, and the point after which an attendance correction must not
--             move anybody's pay.
--   paid    — the money has gone out.
--
-- Collapsing `locked` into `paid` would mean a school cannot check a run before
-- releasing it, which is the one thing every payroll clerk does.
--
-- ---------------------------------------------------------------------------
-- What counts as a day of loss of pay
--
-- Exactly two things, and neither is a guess:
--
--   * an APPROVED leave request over a leave type whose `is_paid` is false
--     (0168 seeds 'LOP' as the one that is), counted at 0.5 for a half day;
--   * a day the office marked `absent` in `staff_attendance_days` that no
--     approved leave already covers.
--
-- Approved PAID leave is not loss of pay — that is what "paid" means, and a
-- school whose casual leave docked wages would have no reason to track a
-- balance. A day nobody recorded at all is not loss of pay either: silence is
-- not evidence of absence, and treating it as such would dock every teacher in
-- a school that has not switched the terminals on yet.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. payroll_cycles
-- -----------------------------------------------------------------------------
create table if not exists public.payroll_cycles (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,

  -- Always the first of the month, forced by the trigger below, so it sorts and
  -- compares without any string handling anywhere.
  month        date not null,
  status       text not null default 'draft',

  -- The span actually paid for, stamped by the run. Stored because
  -- `period_basis` can change in settings, and a locked cycle must keep
  -- describing the period it was computed over.
  period_start date,
  period_end   date,

  note         text,
  generated_at timestamptz,
  locked_at    timestamptz,
  locked_by    uuid references public.profiles(id) on delete set null,
  paid_at      timestamptz,
  paid_by      uuid references public.profiles(id) on delete set null,

  created_by   uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  unique (id, school_id),
  unique (school_id, month)
);

do $$ begin
  alter table public.payroll_cycles add constraint payroll_cycles_status_check
    check (status in ('draft', 'locked', 'paid'));
exception when duplicate_object then null; end $$;

-- The month is normalised on the way in rather than trusted. A cycle stored as
-- the 15th would never be found by a query looking for the 1st, and the unique
-- key above would let both exist.
create or replace function public.payroll_cycles_before_write()
returns trigger language plpgsql as $$
begin
  new.month := date_trunc('month', new.month)::date;
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_payroll_cycles_normalise on public.payroll_cycles;
create trigger trg_payroll_cycles_normalise before insert or update on public.payroll_cycles
  for each row execute function public.payroll_cycles_before_write();


-- -----------------------------------------------------------------------------
-- 2. payroll_items and their lines
-- -----------------------------------------------------------------------------
create table if not exists public.payroll_items (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,

  cycle_id     uuid not null,
  staff_id     uuid not null references public.staff(id) on delete cascade,
  structure_id uuid references public.salary_structures(id) on delete set null,

  working_days numeric(6,2) not null default 0,
  payable_days numeric(6,2) not null default 0,
  lop_days     numeric(6,2) not null default 0,
  /**
   * Days forgiven by hand.
   *
   * A head teacher waives two of somebody's four LOP days. Kept as its own
   * column rather than edited into `lop_days`, because the run recomputes
   * `lop_days` from attendance every time and would erase the decision — this
   * one is read back and re-applied. Never more than the LOP actually incurred.
   */
  lop_waived   numeric(6,2) not null default 0,

  gross        numeric(14,2) not null default 0,
  deductions   numeric(14,2) not null default 0,
  net          numeric(14,2) not null default 0,

  note         text,

  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),

  unique (cycle_id, staff_id),
  unique (id, school_id),

  foreign key (cycle_id, school_id)
    references public.payroll_cycles (id, school_id) on delete cascade,

  constraint payroll_items_days_check
    check (working_days >= 0 and payable_days >= 0 and lop_days >= 0 and lop_waived >= 0)
);

create index if not exists idx_payroll_items_staff
  on public.payroll_items (school_id, staff_id);

drop trigger if exists trg_payroll_items_touch on public.payroll_items;
create trigger trg_payroll_items_touch before update on public.payroll_items
  for each row execute function public.touch_updated_at();

create table if not exists public.payroll_item_lines (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,

  item_id      uuid not null,
  component_id uuid not null,

  -- Snapshotted from the component, not joined at read time: a component
  -- renamed or re-kinded next year must not restate an issued payslip.
  code         text not null,
  label        text not null,
  kind         text not null,

  amount       numeric(14,2) not null default 0,
  in_gross     boolean not null default true,

  /**
   * Entered by a person for this month only.
   *
   * The run DELETES its own lines and rebuilds them; it leaves manual ones
   * alone. That is what lets a clerk add a one-off arrear or overtime line and
   * re-run the cycle without losing it.
   */
  is_manual    boolean not null default false,

  sort_order   integer not null default 100,
  created_at   timestamptz not null default now(),

  unique (item_id, component_id),

  foreign key (item_id, school_id)
    references public.payroll_items (id, school_id) on delete cascade,
  foreign key (component_id, school_id)
    references public.payroll_components (id, school_id) on delete restrict,

  constraint payroll_item_lines_kind_check check (kind in ('earning', 'deduction'))
);

create index if not exists idx_payroll_item_lines_item
  on public.payroll_item_lines (school_id, item_id, sort_order);


-- -----------------------------------------------------------------------------
-- 3. Tenancy
--
-- Cycles are school-wide administration. Items and lines are somebody's pay, so
-- they carry the same self-read arm `salary_structures` does — an employee
-- opens their own payslip without holding the payroll grant, and sees nobody
-- else's.
-- -----------------------------------------------------------------------------
select public.apply_tenant_rls('payroll_cycles', 'payroll');

alter table public.payroll_items enable row level security;
alter table public.payroll_items force row level security;

drop policy if exists payroll_items_select on public.payroll_items;
create policy payroll_items_select on public.payroll_items
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      or (select public.can_do('payroll', 'view'))
    )
  );

-- Written only by the run and by `set_payroll_item_note`/waiver below.
drop policy if exists payroll_items_write on public.payroll_items;

alter table public.payroll_item_lines enable row level security;
alter table public.payroll_item_lines force row level security;

drop policy if exists payroll_item_lines_select on public.payroll_item_lines;
create policy payroll_item_lines_select on public.payroll_item_lines
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_do('payroll', 'view'))
      or exists (
        select 1 from public.payroll_items i
         where i.id = item_id and i.staff_id = (select iam.current_staff_id())
      )
    )
  );

-- Manual lines are added and removed directly by the clerk editing an item;
-- the run's own lines are written by a definer function that RLS does not
-- apply to. Restricted to `is_manual` so a direct write can never forge a
-- computed line and have it survive the next generate.
drop policy if exists payroll_item_lines_write on public.payroll_item_lines;
create policy payroll_item_lines_write on public.payroll_item_lines
  for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and is_manual
    and (select public.can_do('payroll', 'edit'))
    -- Never against a cycle that is no longer a draft.
    and exists (
      select 1 from public.payroll_items i
      join public.payroll_cycles c on c.id = i.cycle_id
       where i.id = item_id and c.status = 'draft'
    )
  )
  with check (
    school_id = (select public.current_school_id())
    and is_manual
    and (select public.can_do('payroll', 'edit'))
    and exists (
      select 1 from public.payroll_items i
      join public.payroll_cycles c on c.id = i.cycle_id
       where i.id = item_id and c.status = 'draft'
    )
  );


-- -----------------------------------------------------------------------------
-- 4. payroll_period — what span a month means
-- -----------------------------------------------------------------------------
create or replace function public.payroll_period(p_month date, p_school uuid)
returns table (period_start date, period_end date)
language sql
immutable
as $$
  select date_trunc('month', p_month)::date,
         (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date;
$$;

grant execute on function public.payroll_period(date, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 5. payroll_round
-- -----------------------------------------------------------------------------
create or replace function public.payroll_round(p_amount numeric, p_school uuid)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_mode text;
  v_to   numeric;
begin
  select rounding, round_to into v_mode, v_to
    from public.payroll_settings where school_id = p_school;

  v_to := coalesce(v_to, 1);
  if v_to <= 0 then v_to := 1; end if;

  return case coalesce(v_mode, 'nearest')
    when 'none' then round(p_amount, 2)
    when 'up'   then ceil(p_amount / v_to) * v_to
    when 'down' then floor(p_amount / v_to) * v_to
    else round(p_amount / v_to) * v_to
  end;
end;
$$;

grant execute on function public.payroll_round(numeric, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 6. payroll_slab_amount — the band lookup behind `calc = 'slab'`
--
-- Matched on monthly gross. The band whose floor is the highest one at or below
-- the figure wins, which is what makes an open-ended top band work without
-- being special-cased.
-- -----------------------------------------------------------------------------
create or replace function public.payroll_slab_amount(p_component uuid, p_gross numeric)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(s.amount, round(p_gross * coalesce(s.percent, 0) / 100.0, 2), 0)
    from public.payroll_component_slabs s
   where s.component_id = p_component
     and p_gross >= s.from_amount
     and (s.upto_amount is null or p_gross < s.upto_amount)
   order by s.from_amount desc
   limit 1;
$$;

grant execute on function public.payroll_slab_amount(uuid, numeric) to authenticated;


-- -----------------------------------------------------------------------------
-- 7. salary_structure_for — whose pay applied in this month
-- -----------------------------------------------------------------------------
create or replace function public.salary_structure_for(p_staff uuid, p_month date)
returns uuid
language sql
stable
security definer
set search_path = public
as $$
  select s.id
    from public.salary_structures s
   where s.staff_id = p_staff
     and s.effective_from <= (date_trunc('month', p_month) + interval '1 month' - interval '1 day')::date
     and (s.effective_to is null
          or s.effective_to >= date_trunc('month', p_month)::date)
   order by s.effective_from desc
   limit 1;
$$;

grant execute on function public.salary_structure_for(uuid, date) to authenticated;


-- -----------------------------------------------------------------------------
-- 8. payroll_days — THE bridge from attendance and leave into pay
--
-- One row per employee with a salary structure, giving the three numbers the
-- run needs. Written as one set-returning query rather than a loop because the
-- run calls it once for the whole school.
--
-- See the header for what does and does not count as loss of pay. The two
-- sources are deliberately combined with a `greatest`, not a sum: a day that is
-- BOTH marked absent and covered by an unpaid leave request is one day lost,
-- not two, and that overlap is the normal case once a school starts approving
-- leave after the fact.
-- -----------------------------------------------------------------------------
create or replace function public.payroll_days(p_from date, p_to date, p_school uuid)
returns table (
  staff_id     uuid,
  working_days numeric,
  lop_days     numeric,
  payable_days numeric
)
language sql
stable
security definer
set search_path = public
as $$
  with settings as (
    select coalesce(period_basis, 'calendar') as basis
      from public.payroll_settings where school_id = p_school
  ),
  days as (
    select d::date as day
      from generate_series(p_from, p_to, interval '1 day') d
  ),
  -- The denominator. Either every day of the month, or only the days the
  -- school was actually open — the same classification 0170 charges leave by,
  -- so the two modules can never disagree about what a working day is.
  counted as (
    select d.day
      from days d
     cross join settings s
     where s.basis = 'calendar'
        or public.leave_day_class(p_school, d.day) = 'working'
  ),
  people as (
    select st.id as staff_id
      from public.staff st
     where st.school_id = p_school
       and st.status = 'active'
  ),
  -- Unpaid leave, per day, halves included.
  leave_lost as (
    select p.staff_id, c.day,
           case when r.is_half_day then 0.5 else 1 end as lost
      from people p
      join counted c on true
      join public.leave_requests r
        on r.school_id = p_school
       and r.staff_id = p.staff_id
       and r.status = 'approved'
       and c.day between r.start_date and r.end_date
      join public.leave_types t
        on t.id = r.leave_type_id
       and not t.is_paid
  ),
  -- Marked absent by the office. `present`, `leave` and `holiday` are not
  -- losses; a date with no row at all is not a loss either.
  absent_lost as (
    select p.staff_id, c.day, 1::numeric as lost
      from people p
      join counted c on true
      join public.staff_attendance_days a
        on a.school_id = p_school
       and a.staff_id = p.staff_id
       and a.date = c.day
       and a.status = 'absent'
  ),
  combined as (
    select staff_id, day, max(lost) as lost
      from (select * from leave_lost union all select * from absent_lost) x
     group by staff_id, day
  )
  select
    p.staff_id,
    (select count(*) from counted)::numeric                     as working_days,
    coalesce(sum(cb.lost), 0)::numeric                          as lop_days,
    greatest((select count(*) from counted)::numeric
             - coalesce(sum(cb.lost), 0), 0)::numeric           as payable_days
  from people p
  left join combined cb on cb.staff_id = p.staff_id
  group by p.staff_id;
$$;

comment on function public.payroll_days(date, date, uuid) is
  'Working, lost and payable days per employee for a period. The one place '
  'attendance and leave become money — see 0172''s header for what counts as a '
  'day of loss of pay, and why an unrecorded day does not.';

grant execute on function public.payroll_days(date, date, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 9. save_salary_structure — close the old, open the new, together
--
-- Same shape and same reason as 0169's `assign_leave_policy`: both rows have to
-- land in one statement or the "one open structure" index is violated for the
-- instant between them.
-- -----------------------------------------------------------------------------
create or replace function public.save_salary_structure(
  p_staff          uuid,
  p_basic          numeric,
  p_effective_from date default current_date,
  p_note           text default null
)
returns public.salary_structures
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_row    public.salary_structures;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('payroll', 'edit') then
    raise exception 'You do not have permission to set a salary' using errcode = '42501';
  end if;
  if p_basic is null or p_basic < 0 then
    raise exception 'Basic pay cannot be negative' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.staff where id = p_staff and school_id = v_school) then
    raise exception 'No such employee' using errcode = 'P0002';
  end if;

  -- A revision backdated onto or before the open one replaces it rather than
  -- leaving a zero-length row the span check would reject.
  delete from public.salary_structures
   where school_id = v_school and staff_id = p_staff and effective_to is null
     and effective_from >= p_effective_from;

  update public.salary_structures
     set effective_to = p_effective_from - 1
   where school_id = v_school and staff_id = p_staff and effective_to is null;

  insert into public.salary_structures
    (school_id, staff_id, effective_from, basic, note, created_by)
  values
    (v_school, p_staff, p_effective_from, p_basic,
     nullif(btrim(coalesce(p_note, '')), ''), (select auth.uid()))
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.save_salary_structure(uuid, numeric, date, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 10. generate_payroll_cycle — the run
--
-- Idempotent over a draft: run it, correct an attendance day, run it again. It
-- rebuilds its own lines and preserves the two things a person decided —
-- manual lines and waived LOP days.
--
-- Order matters inside the component loop. Earnings are evaluated first, in
-- `sort_order`, so `gross` is complete before any slab deduction is looked up
-- against it. A deduction that read a half-built gross would charge the wrong
-- professional tax band, which is exactly the class of bug that only shows up
-- for the employees near a band boundary.
-- -----------------------------------------------------------------------------
create or replace function public.generate_payroll_cycle(p_cycle uuid)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school   uuid := public.current_school_id();
  v_cycle    public.payroll_cycles;
  v_settings public.payroll_settings;
  v_from     date;
  v_to       date;
  v_person   record;
  v_line     record;
  v_item     uuid;
  v_struct   uuid;
  v_basic    numeric(14,2);
  v_base     numeric;
  v_amount   numeric;
  v_factor   numeric;
  v_gross    numeric;
  v_deduct   numeric;
  v_waived   numeric;
  v_payable  numeric;
  v_lop      numeric;
  v_count    integer := 0;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('payroll', 'edit') then
    raise exception 'You are not allowed to run payroll' using errcode = '42501';
  end if;

  select * into v_cycle from public.payroll_cycles
   where id = p_cycle and school_id = v_school;
  if v_cycle.id is null then
    raise exception 'No such payroll cycle' using errcode = 'P0002';
  end if;
  if v_cycle.status <> 'draft' then
    raise exception 'This cycle is % — generating again would change figures somebody has already acted on',
      v_cycle.status using errcode = 'P0001';
  end if;

  select * into v_settings from public.payroll_settings where school_id = v_school;

  select p.period_start, p.period_end into v_from, v_to
    from public.payroll_period(v_cycle.month, v_school) p;

  update public.payroll_cycles
     set period_start = v_from, period_end = v_to, generated_at = now()
   where id = p_cycle;

  for v_person in
    select d.staff_id, d.working_days, d.lop_days, d.payable_days
      from public.payroll_days(v_from, v_to, v_school) d
  loop
    -- No structure means no salary on record. Skipped rather than paid zero:
    -- a zero-rupee payslip looks like a decision, and this is an omission.
    v_struct := public.salary_structure_for(v_person.staff_id, v_cycle.month);
    continue when v_struct is null;

    select basic into v_basic from public.salary_structures where id = v_struct;
    v_basic := coalesce(v_basic, 0);

    -- A day forgiven earlier stays forgiven. Read BEFORE the upsert, which is
    -- what would otherwise overwrite it.
    select coalesce(lop_waived, 0) into v_waived
      from public.payroll_items
     where cycle_id = p_cycle and staff_id = v_person.staff_id;
    v_waived := least(coalesce(v_waived, 0), coalesce(v_person.lop_days, 0));

    v_lop     := greatest(coalesce(v_person.lop_days, 0) - v_waived, 0);
    v_payable := least(coalesce(v_person.payable_days, 0) + v_waived,
                       coalesce(v_person.working_days, 0));

    v_factor := case
      when coalesce(v_person.working_days, 0) <= 0 then 1
      when coalesce(v_settings.lop_mode, 'proportionate') = 'percentage' then
        greatest(1 - (v_lop / v_person.working_days)
                     * (coalesce(v_settings.lop_percent, 100) / 100.0), 0)
      else least(v_payable / v_person.working_days, 1)
    end;

    insert into public.payroll_items
      (school_id, cycle_id, staff_id, structure_id, working_days, payable_days, lop_days, lop_waived)
    values
      (v_school, p_cycle, v_person.staff_id, v_struct,
       coalesce(v_person.working_days, 0), v_payable, v_lop, v_waived)
    on conflict (cycle_id, staff_id) do update
      set structure_id = excluded.structure_id,
          working_days = excluded.working_days,
          payable_days = excluded.payable_days,
          lop_days     = excluded.lop_days,
          lop_waived   = excluded.lop_waived,
          updated_at   = now()
    returning id into v_item;

    -- Rebuild what this function owns; leave what a person entered.
    delete from public.payroll_item_lines where item_id = v_item and not is_manual;

    -- Manual earnings count toward gross before anything is computed from it.
    select coalesce(sum(amount), 0) into v_gross
      from public.payroll_item_lines
     where item_id = v_item and is_manual and kind = 'earning' and in_gross;

    ------------------------------------------------------------------------
    -- Earnings first, so `v_gross` is whole before a slab reads it.
    ------------------------------------------------------------------------
    for v_line in
      select c.id as component_id, c.code, c.name, c.kind, c.calc, c.prorate,
             c.in_gross, c.sort_order, c.value,
             l.amount as override_amount, l.percent as override_percent
        from public.salary_structure_lines l
        join public.payroll_components c
          on c.id = l.component_id and c.school_id = v_school
       where l.structure_id = v_struct
         and c.is_active
       order by (case when c.kind = 'earning' then 0 else 1 end), c.sort_order, c.name
    loop
      -- A manual line for this component wins outright: somebody overrode it
      -- for this month on purpose.
      continue when exists (
        select 1 from public.payroll_item_lines pl
         where pl.item_id = v_item and pl.component_id = v_line.component_id and pl.is_manual
      );

      v_base := case
        when v_line.override_amount is not null then v_line.override_amount
        when v_line.calc = 'percent_of_basic'
          then v_basic * coalesce(v_line.override_percent, v_line.value) / 100.0
        when v_line.calc = 'slab'
          then public.payroll_slab_amount(v_line.component_id, v_gross)
        else v_line.value
      end;

      v_amount := public.payroll_round(
        case when v_line.prorate then coalesce(v_base, 0) * v_factor else coalesce(v_base, 0) end,
        v_school);

      insert into public.payroll_item_lines
        (school_id, item_id, component_id, code, label, kind, amount, in_gross, is_manual, sort_order)
      values
        (v_school, v_item, v_line.component_id, v_line.code, v_line.name, v_line.kind,
         v_amount, v_line.in_gross, false, v_line.sort_order)
      on conflict (item_id, component_id) do update
        set amount = excluded.amount, label = excluded.label, kind = excluded.kind;

      if v_line.kind = 'earning' and v_line.in_gross then
        v_gross := v_gross + v_amount;
      end if;
    end loop;

    ------------------------------------------------------------------------
    -- Totals, read back from the lines that actually landed rather than
    -- accumulated alongside them — the two would drift the first time a
    -- manual line was added.
    ------------------------------------------------------------------------
    select coalesce(sum(amount) filter (where kind = 'earning'), 0),
           coalesce(sum(amount) filter (where kind = 'deduction'), 0)
      into v_gross, v_deduct
      from public.payroll_item_lines where item_id = v_item;

    update public.payroll_items
       set gross = v_gross, deductions = v_deduct, net = v_gross - v_deduct, updated_at = now()
     where id = v_item;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

grant execute on function public.generate_payroll_cycle(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 11. The state transitions
-- -----------------------------------------------------------------------------
create or replace function public.set_payroll_cycle_status(p_cycle uuid, p_status text)
returns public.payroll_cycles
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_row    public.payroll_cycles;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if p_status not in ('draft', 'locked', 'paid') then
    raise exception 'Unknown payroll status %', p_status using errcode = 'P0001';
  end if;

  -- Locking is an approval, not an edit: it is the moment the figures become
  -- the ones a bank is told about.
  if p_status = 'draft' and not public.can_do('payroll', 'edit') then
    raise exception 'You are not allowed to reopen a payroll cycle' using errcode = '42501';
  end if;
  if p_status in ('locked', 'paid') and not public.can_do('payroll', 'approve') then
    raise exception 'You are not allowed to approve a payroll cycle' using errcode = '42501';
  end if;

  select * into v_row from public.payroll_cycles where id = p_cycle and school_id = v_school;
  if v_row.id is null then
    raise exception 'No such payroll cycle' using errcode = 'P0002';
  end if;

  -- Money that has gone out cannot be un-sent. Reopening a PAID cycle would
  -- let the figures move under a payment somebody has already made.
  if v_row.status = 'paid' and p_status <> 'paid' then
    raise exception 'This cycle has been paid and cannot be reopened' using errcode = 'P0001';
  end if;
  if p_status = 'paid' and v_row.status = 'draft' then
    raise exception 'Lock the cycle and check the figures before marking it paid'
      using errcode = 'P0001';
  end if;

  update public.payroll_cycles set
    status    = p_status,
    locked_at = case when p_status = 'locked' then now()
                     when p_status = 'draft'  then null else locked_at end,
    locked_by = case when p_status = 'locked' then (select auth.uid())
                     when p_status = 'draft'  then null else locked_by end,
    paid_at   = case when p_status = 'paid' then now() else paid_at end,
    paid_by   = case when p_status = 'paid' then (select auth.uid()) else paid_by end
  where id = p_cycle
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.set_payroll_cycle_status(uuid, text) to authenticated;

/** Forgive LOP days for one person in a draft cycle, then recompute their pay. */
create or replace function public.waive_payroll_lop(p_item uuid, p_days numeric)
returns public.payroll_items
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_item   public.payroll_items;
  v_status text;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('payroll', 'edit') then
    raise exception 'You are not allowed to change payroll' using errcode = '42501';
  end if;

  -- Two statements, not one: PL/pgSQL refuses a record variable in an INTO
  -- list beside a scalar.
  select * into v_item from public.payroll_items
   where id = p_item and school_id = v_school;

  select c.status into v_status
    from public.payroll_cycles c where c.id = v_item.cycle_id;

  if v_item.id is null then
    raise exception 'No such payroll line' using errcode = 'P0002';
  end if;
  if v_status <> 'draft' then
    raise exception 'This cycle is % and can no longer be changed', v_status
      using errcode = 'P0001';
  end if;
  if p_days < 0 or p_days > v_item.lop_days + v_item.lop_waived then
    raise exception 'Cannot forgive % day(s) — only % were lost',
      p_days, v_item.lop_days + v_item.lop_waived using errcode = 'P0001';
  end if;

  update public.payroll_items set lop_waived = p_days where id = p_item
    returning * into v_item;

  -- Re-running the whole cycle is what recomputes the money, and it is
  -- idempotent by design, so the waiver does not need its own arithmetic.
  perform public.generate_payroll_cycle(v_item.cycle_id);

  select * into v_item from public.payroll_items where id = p_item;
  return v_item;
end;
$$;

grant execute on function public.waive_payroll_lop(uuid, numeric) to authenticated;


-- -----------------------------------------------------------------------------
-- 12. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_missing text;
  v_school  uuid;
  v_start   date;
  v_end     date;
  v_amt     numeric;
begin
  foreach v_missing in array array[
    'public.payroll_period(date, uuid)',
    'public.payroll_round(numeric, uuid)',
    'public.payroll_slab_amount(uuid, numeric)',
    'public.salary_structure_for(uuid, date)',
    'public.payroll_days(date, date, uuid)',
    'public.save_salary_structure(uuid, numeric, date, text)',
    'public.generate_payroll_cycle(uuid)',
    'public.set_payroll_cycle_status(uuid, text)',
    'public.waive_payroll_lop(uuid, numeric)'
  ] loop
    if to_regprocedure(v_missing) is null then
      raise exception '0172: % was not created', v_missing;
    end if;
  end loop;

  -- No direct write policy on items: every figure on a payslip is written by
  -- the run, and a clerk who could UPDATE `net` directly makes the lines and
  -- the total two different claims.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'payroll_items'
       and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  ) then
    raise exception '0172: payroll_items has a direct write policy — a total could '
      'be edited to disagree with its own lines';
  end if;

  select id into v_school from public.schools limit 1;
  if v_school is not null then
    -- A month is the whole month, whatever day is handed in.
    select period_start, period_end into v_start, v_end
      from public.payroll_period('2026-02-17'::date, v_school);
    if v_start <> '2026-02-01'::date or v_end <> '2026-02-28'::date then
      raise exception '0172: February 2026 spanned % to %, expected the 1st to the 28th',
        v_start, v_end;
    end if;

    -- The professional tax bands 0171 seeded, exercised at their boundaries.
    select public.payroll_slab_amount(c.id, 14999) into v_amt
      from public.payroll_components c where c.school_id = v_school and c.code = 'PT';
    if v_amt <> 0 then
      raise exception '0172: PT on a gross of 14999 came out at %, expected 0', v_amt;
    end if;
    select public.payroll_slab_amount(c.id, 15000) into v_amt
      from public.payroll_components c where c.school_id = v_school and c.code = 'PT';
    if v_amt <> 150 then
      raise exception '0172: PT on a gross of 15000 came out at %, expected 150', v_amt;
    end if;
    select public.payroll_slab_amount(c.id, 99000) into v_amt
      from public.payroll_components c where c.school_id = v_school and c.code = 'PT';
    if v_amt <> 200 then
      raise exception '0172: PT on a gross of 99000 came out at %, expected 200 from the open band', v_amt;
    end if;

    raise notice '0172: period and slab arithmetic verified';
  end if;
end $$;

notify pgrst, 'reload schema';
