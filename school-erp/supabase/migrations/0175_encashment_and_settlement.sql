-- =============================================================================
-- 0175 — WHAT A LEAVE DAY IS WORTH, AND WHAT IS OWED WHEN SOMEBODY LEAVES.
--
-- Two loose ends left by the three modules before this, both of the same kind:
-- a column or a table that records an intention nothing implements.
--
--   * `staff_leave_balances.encashed` (0169) has had no writer. The ledger
--     subtracts it from what is available and nothing ever put a number in it.
--   * `staff_exits` (0088) records somebody leaving, and since 0171 there has
--     been a payroll module beside it with no idea that anybody ever leaves.
--
-- ---------------------------------------------------------------------------
-- What a day is worth, and why it is a flag rather than a formula
--
-- Encashment and gratuity are both "so many days of pay", and the argument in
-- every school is which components count — basic only, or basic plus dearness
-- allowance, or the whole gross. Rather than pick one and bury it in
-- arithmetic, `payroll_components.in_encashment_base` says so per component,
-- exactly the way `in_gross` already does. Basic and DA are seeded true because
-- that is the common Indian practice; a school that disagrees ticks a box.
--
-- ---------------------------------------------------------------------------
-- Gratuity, stated rather than assumed
--
-- The Payment of Gratuity Act's formula is `15 / 26 * last drawn * completed
-- years`, payable after five years of continuous service. All three parts are
-- worth naming: 26 is the statutory working month, not 30; the qualifying
-- period is a threshold rather than a taper, so four years and eleven months
-- earns nothing; and "last drawn" means the encashment base above, not gross.
-- The threshold is a setting because a school may be more generous than the
-- Act, and none may be less.
--
-- ---------------------------------------------------------------------------
-- A settlement is computed, then frozen
--
-- `compute_settlement` rebuilds the lines from scratch every time it runs,
-- which makes it safe to re-run while a draft is being argued over. Approving
-- it stops that: from then on the figures are what somebody was told they would
-- receive, and an attendance correction made afterwards must not move them.
-- Same rule, and the same reason, as a locked payroll cycle.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Which components a day of pay is made of
-- -----------------------------------------------------------------------------
alter table public.payroll_components
  add column if not exists in_encashment_base boolean not null default false;

comment on column public.payroll_components.in_encashment_base is
  'Counts toward the daily rate used for leave encashment and gratuity. Basic '
  'and DA by convention; a school decides. Separate from `in_gross` because a '
  'conveyance allowance is part of gross pay and not part of what a leave day '
  'is worth.';

update public.payroll_components
   set in_encashment_base = true
 where code in ('BASIC', 'DA')
   and not in_encashment_base;

-- The two components these payments arrive on. Neither prorates: a settlement
-- is not reduced by the attendance of the month it is paid in.
insert into public.payroll_components
  (school_id, code, name, kind, calc, value, prorate, in_gross, taxable, sort_order)
select s.id, v.code, v.name, v.kind, 'fixed', 0, false, v.in_gross, v.taxable, v.ord
from public.schools s
cross join (values
  ('LEAVE_ENCASH', 'Leave Encashment', 'earning',  true,  true,  70),
  ('GRATUITY',     'Gratuity',         'earning',  false, false, 75)
) as v(code, name, kind, in_gross, taxable, ord)
on conflict do nothing;


-- -----------------------------------------------------------------------------
-- 2. payroll_settings gains the two rules above
-- -----------------------------------------------------------------------------
alter table public.payroll_settings
  add column if not exists encashment_days_basis integer not null default 30,
  add column if not exists gratuity_enabled      boolean not null default true,
  add column if not exists gratuity_min_years    numeric(4,1) not null default 5,
  add column if not exists gratuity_days_basis   integer not null default 26;

do $$ begin
  alter table public.payroll_settings add constraint payroll_settings_basis_days_check
    check (encashment_days_basis between 1 and 31
           and gratuity_days_basis between 1 and 31
           and gratuity_min_years between 0 and 50);
exception when duplicate_object then null; end $$;


-- -----------------------------------------------------------------------------
-- 3. daily_pay_rate — one definition, read by both payments
-- -----------------------------------------------------------------------------
create or replace function public.daily_pay_rate(
  p_staff uuid,
  p_date  date default current_date,
  p_basis integer default null
)
returns numeric
language plpgsql
stable
security definer
set search_path = public
as $$
declare
  v_school  uuid;
  v_struct  uuid;
  v_basic   numeric := 0;
  v_monthly numeric := 0;
  v_basis   integer;
begin
  select school_id into v_school from public.staff where id = p_staff;
  if v_school is null then return 0; end if;

  v_struct := public.salary_structure_for(p_staff, p_date);
  if v_struct is null then return 0; end if;

  select basic into v_basic from public.salary_structures where id = v_struct;
  v_basic := coalesce(v_basic, 0);

  -- The monthly value of every component in the base, computed the same way
  -- the run does — an override on the person's own line wins over the
  -- component's default, and a percentage is of basic.
  select coalesce(sum(
           case
             when l.amount is not null then l.amount
             when c.calc = 'percent_of_basic'
               then v_basic * coalesce(l.percent, c.value) / 100.0
             when c.calc = 'slab' then 0   -- a slab is a deduction band, never a base
             else c.value
           end), 0)
    into v_monthly
    from public.salary_structure_lines l
    join public.payroll_components c
      on c.id = l.component_id and c.school_id = v_school
   where l.structure_id = v_struct
     and c.is_active
     and c.in_encashment_base
     and c.kind = 'earning';

  select coalesce(p_basis, encashment_days_basis, 30) into v_basis
    from public.payroll_settings where school_id = v_school;
  v_basis := coalesce(v_basis, 30);
  if v_basis <= 0 then v_basis := 30; end if;

  return round(v_monthly / v_basis, 2);
end;
$$;

comment on function public.daily_pay_rate(uuid, date, integer) is
  'What one day of pay is worth for encashment and gratuity: the monthly total '
  'of every component flagged `in_encashment_base`, over the configured basis '
  '(30 for encashment, 26 for gratuity per the Act).';

grant execute on function public.daily_pay_rate(uuid, date, integer) to authenticated;


-- -----------------------------------------------------------------------------
-- 4. leave_encashments — the writer `staff_leave_balances.encashed` never had
-- -----------------------------------------------------------------------------
create table if not exists public.leave_encashments (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  staff_id      uuid not null references public.staff(id) on delete cascade,

  leave_type_id uuid not null,
  leave_year    integer not null,

  days          numeric(6,1) not null,
  rate_per_day  numeric(14,2) not null,
  amount        numeric(14,2) not null,

  /**
   * Where the money went out.
   *
   * A mid-service encashment reaches a payslip; one computed on exit reaches
   * the settlement. Both, or neither while it is still pending — which is why
   * these are two nullable columns rather than one polymorphic reference.
   */
  payroll_item_id uuid references public.payroll_items(id) on delete set null,
  settlement_id   uuid,

  status        text not null default 'approved',
  note          text,
  approved_by   uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),

  foreign key (leave_type_id, school_id)
    references public.leave_types (id, school_id) on delete restrict,

  constraint leave_encashments_status_check check (status in ('approved', 'paid', 'cancelled')),
  constraint leave_encashments_amounts_check check (days > 0 and rate_per_day >= 0 and amount >= 0)
);

create index if not exists idx_leave_encashments_staff
  on public.leave_encashments (school_id, staff_id, leave_year);
-- Read every time a payroll cycle looks for what to pay out.
create index if not exists idx_leave_encashments_unpaid
  on public.leave_encashments (school_id, staff_id)
  where status = 'approved' and payroll_item_id is null and settlement_id is null;

alter table public.leave_encashments enable row level security;
alter table public.leave_encashments force row level security;

drop policy if exists leave_encashments_select on public.leave_encashments;
create policy leave_encashments_select on public.leave_encashments
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      or (select public.can_do('payroll', 'view'))
      or (select public.can_do('leave_management', 'view'))
    )
  );

-- No write policy: `encash_leave` is the only writer, because it is also the
-- only writer of `staff_leave_balances.encashed` and the two have to move
-- together or the ledger stops adding up.
drop policy if exists leave_encashments_write on public.leave_encashments;


-- -----------------------------------------------------------------------------
-- 5. encash_leave
-- -----------------------------------------------------------------------------
create or replace function public.encash_leave(
  p_staff uuid,
  p_type  uuid,
  p_days  numeric,
  p_year  integer default null,
  p_note  text default null
)
returns public.leave_encashments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school    uuid := public.current_school_id();
  v_year      integer;
  v_available numeric;
  v_rate      numeric;
  v_row       public.leave_encashments;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  -- Paying money out is a payroll act, not a leave-clerk one.
  if not public.can_do('payroll', 'approve') then
    raise exception 'You are not allowed to encash leave' using errcode = '42501';
  end if;
  if p_days is null or p_days <= 0 then
    raise exception 'Encash how many days?' using errcode = 'P0001';
  end if;

  v_year := coalesce(p_year, public.leave_year_for(v_school, current_date));

  if not exists (select 1 from public.staff where id = p_staff and school_id = v_school) then
    raise exception 'No such employee' using errcode = 'P0002';
  end if;

  select entitled + carried_forward + adjusted - availed - encashed
    into v_available
    from public.staff_leave_balances
   where school_id = v_school and staff_id = p_staff
     and leave_type_id = p_type and leave_year = v_year;

  if coalesce(v_available, 0) < p_days then
    raise exception 'Only % day(s) are available to encash, not %',
      coalesce(v_available, 0), p_days using errcode = 'P0001';
  end if;

  v_rate := public.daily_pay_rate(p_staff, current_date);
  if v_rate <= 0 then
    raise exception 'No salary is on record for this employee, so a day has no value yet'
      using errcode = 'P0001';
  end if;

  -- The ledger and the payment, together. `encashed` is additive, so two
  -- encashments in the same year both count.
  update public.staff_leave_balances
     set encashed = encashed + p_days, updated_at = now()
   where school_id = v_school and staff_id = p_staff
     and leave_type_id = p_type and leave_year = v_year;

  insert into public.leave_encashments
    (school_id, staff_id, leave_type_id, leave_year, days, rate_per_day, amount,
     note, approved_by)
  values
    (v_school, p_staff, p_type, v_year, p_days, v_rate, round(p_days * v_rate, 2),
     nullif(btrim(coalesce(p_note, '')), ''), (select auth.uid()))
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.encash_leave(uuid, uuid, numeric, integer, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 6. staff_settlements — full and final
-- -----------------------------------------------------------------------------
create table if not exists public.staff_settlements (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  staff_id      uuid not null references public.staff(id) on delete cascade,
  /** The exit this settles. One settlement per exit. */
  exit_id       uuid references public.staff_exits(id) on delete set null,

  last_working_day date not null,
  status        text not null default 'draft',

  gross         numeric(14,2) not null default 0,
  deductions    numeric(14,2) not null default 0,
  net           numeric(14,2) not null default 0,

  /** Whole years of continuous service, as `compute_settlement` worked it out. */
  service_years numeric(5,2),

  note          text,
  computed_at   timestamptz,
  approved_at   timestamptz,
  approved_by   uuid references public.profiles(id) on delete set null,
  paid_at       timestamptz,

  created_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (id, school_id),
  constraint staff_settlements_status_check check (status in ('draft', 'approved', 'paid'))
);

create unique index if not exists staff_settlements_one_per_exit
  on public.staff_settlements (exit_id) where exit_id is not null;

drop trigger if exists trg_staff_settlements_touch on public.staff_settlements;
create trigger trg_staff_settlements_touch before update on public.staff_settlements
  for each row execute function public.touch_updated_at();

create table if not exists public.staff_settlement_lines (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  settlement_id uuid not null,

  kind          text not null,
  code          text not null,
  label         text not null,
  amount        numeric(14,2) not null default 0,

  /**
   * Where the line came from. `manual` is the one `compute_settlement` leaves
   * alone when it rebuilds — the same bargain the payroll run makes with its
   * manual lines.
   */
  source        text not null default 'computed',
  note          text,
  sort_order    integer not null default 100,
  created_at    timestamptz not null default now(),

  foreign key (settlement_id, school_id)
    references public.staff_settlements (id, school_id) on delete cascade,

  constraint staff_settlement_lines_kind_check check (kind in ('earning', 'deduction')),
  constraint staff_settlement_lines_source_check
    check (source in ('computed', 'salary', 'leave_encashment', 'gratuity', 'loan', 'manual'))
);

create index if not exists idx_settlement_lines_settlement
  on public.staff_settlement_lines (school_id, settlement_id, sort_order);

do $$ begin
  alter table public.leave_encashments
    add constraint leave_encashments_settlement_fk
    foreign key (settlement_id) references public.staff_settlements(id) on delete set null;
exception when duplicate_object then null; end $$;


-- -----------------------------------------------------------------------------
-- 7. Tenancy — a settlement is as private as a payslip
-- -----------------------------------------------------------------------------
alter table public.staff_settlements enable row level security;
alter table public.staff_settlements force row level security;

drop policy if exists staff_settlements_select on public.staff_settlements;
create policy staff_settlements_select on public.staff_settlements
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      or (select public.can_do('payroll', 'view'))
    )
  );

drop policy if exists staff_settlements_write on public.staff_settlements;

alter table public.staff_settlement_lines enable row level security;
alter table public.staff_settlement_lines force row level security;

drop policy if exists staff_settlement_lines_select on public.staff_settlement_lines;
create policy staff_settlement_lines_select on public.staff_settlement_lines
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_do('payroll', 'view'))
      or exists (
        select 1 from public.staff_settlements s
         where s.id = settlement_id and s.staff_id = (select iam.current_staff_id())
      )
    )
  );

-- Manual lines only, and only on a draft — the same shape 0172 gives payroll.
drop policy if exists staff_settlement_lines_write on public.staff_settlement_lines;
create policy staff_settlement_lines_write on public.staff_settlement_lines
  for all to authenticated
  using (
    school_id = (select public.current_school_id())
    and source = 'manual'
    and (select public.can_do('payroll', 'edit'))
    and exists (select 1 from public.staff_settlements s
                 where s.id = settlement_id and s.status = 'draft')
  )
  with check (
    school_id = (select public.current_school_id())
    and source = 'manual'
    and (select public.can_do('payroll', 'edit'))
    and exists (select 1 from public.staff_settlements s
                 where s.id = settlement_id and s.status = 'draft')
  );


-- -----------------------------------------------------------------------------
-- 8. open_settlement — start one from an exit
-- -----------------------------------------------------------------------------
create or replace function public.open_settlement(p_exit uuid)
returns public.staff_settlements
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_exit   public.staff_exits;
  v_row    public.staff_settlements;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('payroll', 'edit') then
    raise exception 'You are not allowed to prepare a settlement' using errcode = '42501';
  end if;

  select * into v_exit from public.staff_exits where id = p_exit and school_id = v_school;
  if v_exit.id is null then
    raise exception 'No such exit' using errcode = 'P0002';
  end if;
  -- A settlement for an exit nobody has agreed to would be a number somebody
  -- could be shown before the decision was made.
  if v_exit.status not in ('approved', 'relieved') then
    raise exception 'That exit is still % — approve it before settling', v_exit.status
      using errcode = 'P0001';
  end if;

  select * into v_row from public.staff_settlements where exit_id = p_exit;
  if v_row.id is not null then
    return v_row;
  end if;

  insert into public.staff_settlements
    (school_id, staff_id, exit_id, last_working_day, created_by)
  values
    (v_school, v_exit.staff_id, p_exit, v_exit.last_working_day, (select auth.uid()))
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.open_settlement(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 9. compute_settlement — everything owed, and everything still owing
--
-- Four computed lines, then whatever a person added by hand:
--
--   salary           days worked in the final month that no locked payroll run
--                    has already paid for
--   leave encashment every remaining day of every balance that counts
--   gratuity         if the service threshold is met
--   loan recovery    everything still outstanding, deducted
--
-- Rebuilt from scratch on every run, so it is safe to re-run while a draft is
-- argued over — and refused once approved, because from then on the figures
-- are what somebody was promised.
-- -----------------------------------------------------------------------------
create or replace function public.compute_settlement(p_settlement uuid)
returns public.staff_settlements
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school     uuid := public.current_school_id();
  v_row        public.staff_settlements;
  v_settings   public.payroll_settings;
  v_joined     date;
  v_years      numeric;
  v_rate       numeric;
  v_grat_rate  numeric;
  v_month      date;
  v_paid_upto  date;
  v_days       numeric := 0;
  v_bal        record;
  v_enc_total  numeric := 0;
  v_enc_days   numeric := 0;
  v_loan       numeric := 0;
  v_gross      numeric;
  v_deduct     numeric;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('payroll', 'edit') then
    raise exception 'You are not allowed to compute a settlement' using errcode = '42501';
  end if;

  select * into v_row from public.staff_settlements
   where id = p_settlement and school_id = v_school;
  if v_row.id is null then
    raise exception 'No such settlement' using errcode = 'P0002';
  end if;
  if v_row.status <> 'draft' then
    raise exception 'This settlement is % and can no longer be recomputed', v_row.status
      using errcode = 'P0001';
  end if;

  select * into v_settings from public.payroll_settings where school_id = v_school;
  select date_of_joining into v_joined from public.staff where id = v_row.staff_id;

  delete from public.staff_settlement_lines
   where settlement_id = p_settlement and source <> 'manual';

  v_rate      := public.daily_pay_rate(v_row.staff_id, v_row.last_working_day);
  v_grat_rate := public.daily_pay_rate(v_row.staff_id, v_row.last_working_day,
                                       coalesce(v_settings.gratuity_days_basis, 26));

  ------------------------------------------------------------------------
  -- Salary for the final month, only for days no locked run has paid.
  ------------------------------------------------------------------------
  v_month := date_trunc('month', v_row.last_working_day)::date;

  select max(c.period_end) into v_paid_upto
    from public.payroll_items i
    join public.payroll_cycles c on c.id = i.cycle_id
   where i.staff_id = v_row.staff_id and c.status in ('locked', 'paid');

  if v_paid_upto is null or v_paid_upto < v_row.last_working_day then
    v_days := (v_row.last_working_day
               - greatest(v_month, coalesce(v_paid_upto + 1, v_month))) + 1;
    if v_days > 0 and v_rate > 0 then
      insert into public.staff_settlement_lines
        (school_id, settlement_id, kind, code, label, amount, source, note, sort_order)
      values
        (v_school, p_settlement, 'earning', 'SALARY',
         format('Salary for %s day(s) to %s', v_days, v_row.last_working_day),
         round(v_days * v_rate, 2), 'salary', null, 10);
    end if;
  end if;

  ------------------------------------------------------------------------
  -- Leave encashment: everything left, on every type that counts.
  ------------------------------------------------------------------------
  for v_bal in
    select b.leave_type_id, t.name,
           (b.entitled + b.carried_forward + b.adjusted - b.availed - b.encashed) as available
      from public.staff_leave_balances b
      join public.leave_types t on t.id = b.leave_type_id and t.school_id = b.school_id
     where b.school_id = v_school
       and b.staff_id = v_row.staff_id
       and b.leave_year = public.leave_year_for(v_school, v_row.last_working_day)
       and t.counts_toward_balance
       and t.is_paid
  loop
    if v_bal.available > 0 and v_rate > 0 then
      v_enc_days  := v_enc_days + v_bal.available;
      v_enc_total := v_enc_total + round(v_bal.available * v_rate, 2);

      -- Recorded as an encashment too, so the ledger's `encashed` column and
      -- the settlement agree — the whole reason 0169 kept that column.
      update public.staff_leave_balances
         set encashed = encashed + v_bal.available, updated_at = now()
       where school_id = v_school and staff_id = v_row.staff_id
         and leave_type_id = v_bal.leave_type_id
         and leave_year = public.leave_year_for(v_school, v_row.last_working_day);

      insert into public.leave_encashments
        (school_id, staff_id, leave_type_id, leave_year, days, rate_per_day, amount,
         settlement_id, note, approved_by)
      values
        (v_school, v_row.staff_id, v_bal.leave_type_id,
         public.leave_year_for(v_school, v_row.last_working_day),
         v_bal.available, v_rate, round(v_bal.available * v_rate, 2),
         p_settlement, 'Encashed on exit', (select auth.uid()));
    end if;
  end loop;

  if v_enc_total > 0 then
    insert into public.staff_settlement_lines
      (school_id, settlement_id, kind, code, label, amount, source, sort_order)
    values
      (v_school, p_settlement, 'earning', 'LEAVE_ENCASH',
       format('Leave encashment — %s day(s)', v_enc_days),
       v_enc_total, 'leave_encashment', 20);
  end if;

  ------------------------------------------------------------------------
  -- Gratuity: 15/26 * last drawn * completed years, past the threshold.
  ------------------------------------------------------------------------
  if v_joined is not null then
    -- `date - date` is an integer count of DAYS, not an interval, so there is
    -- no epoch to extract. 365.25 rather than 365 so leap years do not
    -- gradually shave a day off long service.
    v_years := floor((v_row.last_working_day - v_joined)::numeric / 365.25);
    v_row.service_years := round((v_row.last_working_day - v_joined)::numeric / 365.25, 2);

    if coalesce(v_settings.gratuity_enabled, true)
       and v_years >= coalesce(v_settings.gratuity_min_years, 5)
       and v_grat_rate > 0 then
      insert into public.staff_settlement_lines
        (school_id, settlement_id, kind, code, label, amount, source, note, sort_order)
      values
        (v_school, p_settlement, 'earning', 'GRATUITY',
         format('Gratuity — %s completed year(s)', v_years),
         round(15 * v_grat_rate * v_years, 2), 'gratuity',
         format('15/%s of last drawn per completed year',
                coalesce(v_settings.gratuity_days_basis, 26)), 30);
    end if;
  end if;

  ------------------------------------------------------------------------
  -- Loans: everything still owed comes off.
  ------------------------------------------------------------------------
  select coalesce(sum(i.amount), 0) into v_loan
    from public.staff_loan_instalments i
    join public.staff_loans l on l.id = i.loan_id
   where i.school_id = v_school and l.staff_id = v_row.staff_id
     and l.status = 'active' and i.status = 'pending';

  if v_loan > 0 then
    insert into public.staff_settlement_lines
      (school_id, settlement_id, kind, code, label, amount, source, sort_order)
    values
      (v_school, p_settlement, 'deduction', 'LOAN',
       'Outstanding loan / advance', v_loan, 'loan', 40);
  end if;

  ------------------------------------------------------------------------
  -- Totals, read back from the lines that landed.
  ------------------------------------------------------------------------
  select coalesce(sum(amount) filter (where kind = 'earning'), 0),
         coalesce(sum(amount) filter (where kind = 'deduction'), 0)
    into v_gross, v_deduct
    from public.staff_settlement_lines where settlement_id = p_settlement;

  update public.staff_settlements
     set gross = v_gross, deductions = v_deduct, net = v_gross - v_deduct,
         service_years = v_row.service_years, computed_at = now()
   where id = p_settlement
  returning * into v_row;

  return v_row;
end;
$$;

grant execute on function public.compute_settlement(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 10. set_settlement_status
-- -----------------------------------------------------------------------------
create or replace function public.set_settlement_status(p_settlement uuid, p_status text)
returns public.staff_settlements
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_row    public.staff_settlements;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if p_status not in ('draft', 'approved', 'paid') then
    raise exception 'Unknown settlement status %', p_status using errcode = 'P0001';
  end if;
  if p_status in ('approved', 'paid') and not public.can_do('payroll', 'approve') then
    raise exception 'You are not allowed to approve a settlement' using errcode = '42501';
  end if;
  if p_status = 'draft' and not public.can_do('payroll', 'edit') then
    raise exception 'You are not allowed to reopen a settlement' using errcode = '42501';
  end if;

  select * into v_row from public.staff_settlements
   where id = p_settlement and school_id = v_school;
  if v_row.id is null then
    raise exception 'No such settlement' using errcode = 'P0002';
  end if;
  if v_row.status = 'paid' and p_status <> 'paid' then
    raise exception 'This settlement has been paid and cannot be reopened'
      using errcode = 'P0001';
  end if;

  -- Reopening un-encashes what the computation took, so a recompute does not
  -- charge the same leave twice. Without this, the ledger drifts every time a
  -- settlement is reopened.
  if p_status = 'draft' and v_row.status <> 'draft' then
    update public.staff_leave_balances b
       set encashed = greatest(b.encashed - e.days, 0), updated_at = now()
      from public.leave_encashments e
     where e.settlement_id = p_settlement
       and b.school_id = e.school_id and b.staff_id = e.staff_id
       and b.leave_type_id = e.leave_type_id and b.leave_year = e.leave_year;
    delete from public.leave_encashments where settlement_id = p_settlement;
  end if;

  update public.staff_settlements set
    status      = p_status,
    approved_at = case when p_status = 'approved' then now()
                       when p_status = 'draft' then null else approved_at end,
    approved_by = case when p_status = 'approved' then (select auth.uid())
                       when p_status = 'draft' then null else approved_by end,
    paid_at     = case when p_status = 'paid' then now() else paid_at end
  where id = p_settlement
  returning * into v_row;

  -- The money has gone out, so the debt is settled rather than left pending.
  if p_status = 'paid' then
    update public.leave_encashments set status = 'paid' where settlement_id = p_settlement;
    update public.staff_loan_instalments i
       set status = 'waived'
      from public.staff_loans l
     where l.id = i.loan_id and l.staff_id = v_row.staff_id
       and l.status = 'active' and i.status = 'pending';
    update public.staff_loans set status = 'closed'
     where staff_id = v_row.staff_id and school_id = v_school and status = 'active';
  end if;

  return v_row;
end;
$$;

grant execute on function public.set_settlement_status(uuid, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 11. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_name   text;
  v_school uuid;
  v_c      int;
begin
  foreach v_name in array array[
    'public.daily_pay_rate(uuid, date, integer)',
    'public.encash_leave(uuid, uuid, numeric, integer, text)',
    'public.open_settlement(uuid)',
    'public.compute_settlement(uuid)',
    'public.set_settlement_status(uuid, text)'
  ] loop
    if to_regprocedure(v_name) is null then
      raise exception '0175: % was not created', v_name;
    end if;
  end loop;

  -- `encashed` and `leave_encashments` must move together, so exactly one
  -- writer is allowed to touch either.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public'
       and tablename in ('leave_encashments', 'staff_settlements')
       and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  ) then
    raise exception '0175: a direct write policy exists on encashments or settlements — '
      'the leave ledger could stop agreeing with what was paid';
  end if;

  select id into v_school from public.schools limit 1;
  if v_school is not null then
    select count(*) into v_c from public.payroll_components
     where school_id = v_school and in_encashment_base;
    if v_c < 2 then
      raise exception '0175: only % component(s) are in the encashment base, expected Basic and DA', v_c;
    end if;

    select count(*) into v_c from public.payroll_components
     where school_id = v_school and code in ('LEAVE_ENCASH', 'GRATUITY');
    if v_c < 2 then
      raise exception '0175: the encashment and gratuity components were not seeded';
    end if;
  end if;

  raise notice '0175: encashment and settlement in place';
end $$;

notify pgrst, 'reload schema';
