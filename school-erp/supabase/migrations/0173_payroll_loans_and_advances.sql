-- =============================================================================
-- 0173 — MONEY LENT, AND TAKEN BACK A MONTH AT A TIME.
--
-- 0171 seeded a `LOAN` component and 0172 had nothing to put in it, so a school
-- that added it to a structure would get a zero-rupee deduction line for ever.
-- This is the other half: a loan or a salary advance, a schedule of
-- instalments, and the step in the run that turns the instalment due this month
-- into a line on the payslip.
--
-- ---------------------------------------------------------------------------
-- Why a schedule table rather than arithmetic at run time
--
-- "Deduct 5,000 a month until 40,000 is recovered" is computable, and it is the
-- wrong shape. A schedule of ROWS lets a school skip a month for somebody on
-- unpaid leave, vary the last instalment to clear a remainder that does not
-- divide, waive one as a hardship, and answer "what is still owed" by reading
-- rather than by re-deriving. Every one of those is a normal request, and none
-- of them is expressible as a formula.
--
-- ---------------------------------------------------------------------------
-- Re-running a draft must not recover the same instalment twice
--
-- `staff_loan_instalments.cycle_id` records WHICH run recovered a row. The run
-- releases its own claims for that cycle before it re-claims them, so
-- generating September twice recovers September's instalment once — and
-- generating September never touches the one August already recovered.
--
-- ---------------------------------------------------------------------------
-- A recovery is never prorated
--
-- Somebody who lost four days to unpaid leave still owes the same instalment;
-- the debt is not a function of attendance. The line is written directly rather
-- than through the component loop, so `prorate` never gets a chance to apply.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. staff_loans
-- -----------------------------------------------------------------------------
create table if not exists public.staff_loans (
  id            uuid primary key default gen_random_uuid(),
  school_id     uuid not null references public.schools(id) on delete cascade,
  staff_id      uuid not null references public.staff(id) on delete cascade,

  /**
   * A loan is repaid over months; an advance is normally taken back out of the
   * next payslip in one go. They differ only in how the schedule is built, so
   * they are one table with a label rather than two tables with one shape.
   */
  kind          text not null default 'loan',

  principal     numeric(14,2) not null,
  instalment    numeric(14,2) not null,
  /** The month the FIRST instalment is due. Always the 1st. */
  start_month   date not null,

  reason        text,
  status        text not null default 'active',

  approved_by   uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  updated_at    timestamptz not null default now(),

  unique (id, school_id),

  constraint staff_loans_kind_check   check (kind in ('loan', 'advance')),
  constraint staff_loans_status_check check (status in ('active', 'closed', 'cancelled')),
  constraint staff_loans_amounts_check
    check (principal > 0 and instalment > 0 and instalment <= principal)
);

create index if not exists idx_staff_loans_staff
  on public.staff_loans (school_id, staff_id, status);

drop trigger if exists trg_staff_loans_touch on public.staff_loans;
create trigger trg_staff_loans_touch before update on public.staff_loans
  for each row execute function public.touch_updated_at();


-- -----------------------------------------------------------------------------
-- 2. staff_loan_instalments
-- -----------------------------------------------------------------------------
create table if not exists public.staff_loan_instalments (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  loan_id     uuid not null,

  seq         integer not null,
  /** Always the 1st of the month this instalment falls due in. */
  due_month   date not null,
  amount      numeric(14,2) not null,

  status      text not null default 'pending',
  /** Which run took it. Null while pending — see the header. */
  cycle_id    uuid references public.payroll_cycles(id) on delete set null,
  recovered_at timestamptz,

  created_at  timestamptz not null default now(),

  unique (loan_id, seq),

  foreign key (loan_id, school_id)
    references public.staff_loans (id, school_id) on delete cascade,

  constraint staff_loan_instalments_status_check
    check (status in ('pending', 'recovered', 'waived')),
  constraint staff_loan_instalments_amount_check check (amount > 0)
);

create index if not exists idx_loan_instalments_due
  on public.staff_loan_instalments (school_id, due_month, status);
create index if not exists idx_loan_instalments_loan
  on public.staff_loan_instalments (loan_id, seq);


-- -----------------------------------------------------------------------------
-- 3. Tenancy
--
-- Somebody's debt is as private as their salary, so the same self-read arm:
-- your own, or anyone who administers payroll.
-- -----------------------------------------------------------------------------
alter table public.staff_loans enable row level security;
alter table public.staff_loans force row level security;

drop policy if exists staff_loans_select on public.staff_loans;
create policy staff_loans_select on public.staff_loans
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      staff_id = (select iam.current_staff_id())
      or (select public.can_do('payroll', 'view'))
    )
  );

-- Granting a loan is an approval, not a clerical edit.
drop policy if exists staff_loans_write on public.staff_loans;
create policy staff_loans_write on public.staff_loans
  for all to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_do('payroll', 'approve')))
  with check (school_id = (select public.current_school_id())
              and (select public.can_do('payroll', 'approve')));

alter table public.staff_loan_instalments enable row level security;
alter table public.staff_loan_instalments force row level security;

drop policy if exists staff_loan_instalments_select on public.staff_loan_instalments;
create policy staff_loan_instalments_select on public.staff_loan_instalments
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      (select public.can_do('payroll', 'view'))
      or exists (
        select 1 from public.staff_loans l
         where l.id = loan_id and l.staff_id = (select iam.current_staff_id())
      )
    )
  );

-- The schedule is built and claimed by definer functions. A clerk may WAIVE an
-- instalment, which is an edit of one column and goes through `waive_loan_instalment`.
drop policy if exists staff_loan_instalments_write on public.staff_loan_instalments;


-- -----------------------------------------------------------------------------
-- 4. grant_staff_loan — the loan and its whole schedule, together
--
-- The last instalment absorbs the remainder, so a 40,000 loan at 15,000 a month
-- is 15,000 / 15,000 / 10,000 rather than three of 15,000 and an over-recovery
-- of 5,000. Getting that wrong is the classic payroll complaint.
-- -----------------------------------------------------------------------------
create or replace function public.grant_staff_loan(
  p_staff       uuid,
  p_principal   numeric,
  p_instalment  numeric,
  p_start_month date,
  p_kind        text default 'loan',
  p_reason      text default null
)
returns public.staff_loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_loan   public.staff_loans;
  v_month  date;
  v_left   numeric;
  v_amount numeric;
  v_seq    integer := 0;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('payroll', 'approve') then
    raise exception 'You are not allowed to grant a loan or advance' using errcode = '42501';
  end if;
  if p_principal is null or p_principal <= 0 then
    raise exception 'The amount must be more than zero' using errcode = 'P0001';
  end if;
  if p_instalment is null or p_instalment <= 0 then
    raise exception 'The instalment must be more than zero' using errcode = 'P0001';
  end if;
  if p_instalment > p_principal then
    raise exception 'The instalment cannot be more than the whole amount' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.staff where id = p_staff and school_id = v_school) then
    raise exception 'No such employee' using errcode = 'P0002';
  end if;

  insert into public.staff_loans
    (school_id, staff_id, kind, principal, instalment, start_month, reason, approved_by)
  values
    (v_school, p_staff, coalesce(p_kind, 'loan'), p_principal, p_instalment,
     date_trunc('month', p_start_month)::date,
     nullif(btrim(coalesce(p_reason, '')), ''), (select auth.uid()))
  returning * into v_loan;

  v_month := v_loan.start_month;
  v_left  := p_principal;

  while v_left > 0 loop
    v_seq    := v_seq + 1;
    v_amount := least(p_instalment, v_left);

    insert into public.staff_loan_instalments
      (school_id, loan_id, seq, due_month, amount)
    values (v_school, v_loan.id, v_seq, v_month, v_amount);

    v_left  := v_left - v_amount;
    v_month := (v_month + interval '1 month')::date;

    -- A guard, not a rule: 600 months is fifty years, and reaching it means
    -- the arithmetic above stopped converging.
    if v_seq > 600 then
      raise exception 'That schedule does not terminate — check the instalment'
        using errcode = 'P0001';
    end if;
  end loop;

  return v_loan;
end;
$$;

grant execute on function public.grant_staff_loan(uuid, numeric, numeric, date, text, text) to authenticated;


-- -----------------------------------------------------------------------------
-- 5. waive_loan_instalment / close_staff_loan
-- -----------------------------------------------------------------------------
create or replace function public.waive_loan_instalment(p_instalment uuid)
returns public.staff_loan_instalments
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_row    public.staff_loan_instalments;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('payroll', 'approve') then
    raise exception 'You are not allowed to waive an instalment' using errcode = '42501';
  end if;

  select * into v_row from public.staff_loan_instalments
   where id = p_instalment and school_id = v_school;
  if v_row.id is null then
    raise exception 'No such instalment' using errcode = 'P0002';
  end if;
  if v_row.status = 'recovered' then
    raise exception 'That instalment has already been recovered from a payslip'
      using errcode = 'P0001';
  end if;

  update public.staff_loan_instalments set status = 'waived' where id = p_instalment
    returning * into v_row;
  return v_row;
end;
$$;

grant execute on function public.waive_loan_instalment(uuid) to authenticated;

create or replace function public.close_staff_loan(p_loan uuid)
returns public.staff_loans
language plpgsql
security definer
set search_path = public
as $$
declare
  v_school uuid := public.current_school_id();
  v_row    public.staff_loans;
begin
  if v_school is null then
    raise exception 'No school in context' using errcode = '42501';
  end if;
  if not public.can_do('payroll', 'approve') then
    raise exception 'You are not allowed to close a loan' using errcode = '42501';
  end if;

  -- Anything not yet taken is written off rather than left due, so a closed
  -- loan cannot come back to life in next month's run.
  update public.staff_loan_instalments
     set status = 'waived'
   where loan_id = p_loan and school_id = v_school and status = 'pending';

  update public.staff_loans set status = 'closed'
   where id = p_loan and school_id = v_school
  returning * into v_row;

  if v_row.id is null then
    raise exception 'No such loan' using errcode = 'P0002';
  end if;
  return v_row;
end;
$$;

grant execute on function public.close_staff_loan(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 6. staff_loan_outstanding — what is still owed
-- -----------------------------------------------------------------------------
create or replace view public.vw_staff_loan_outstanding as
select
  l.id            as loan_id,
  l.school_id,
  l.staff_id,
  l.kind,
  l.principal,
  l.instalment,
  l.start_month,
  l.status,
  coalesce(sum(i.amount) filter (where i.status = 'recovered'), 0) as recovered,
  coalesce(sum(i.amount) filter (where i.status = 'waived'), 0)    as waived,
  coalesce(sum(i.amount) filter (where i.status = 'pending'), 0)   as outstanding,
  min(i.due_month) filter (where i.status = 'pending')             as next_due
from public.staff_loans l
left join public.staff_loan_instalments i on i.loan_id = l.id
group by l.id;

comment on view public.vw_staff_loan_outstanding is
  'What is still owed on each loan, read from the schedule rather than derived '
  'from the principal — so a waived instalment reduces the debt.';

grant select on public.vw_staff_loan_outstanding to authenticated;


-- -----------------------------------------------------------------------------
-- 7. The run, extended
--
-- Everything above `-- LOAN RECOVERY` is 0172's function unchanged. The step
-- added at the end claims the instalments due this month and writes them as a
-- single un-prorated deduction against the `LOAN` component.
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
  v_loan_amt numeric;
  v_loan_cmp uuid;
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

  -- Release this cycle's own claims before re-claiming them, so a re-run
  -- recovers each instalment exactly once. Scoped to THIS cycle, so August's
  -- recoveries are untouched.
  update public.staff_loan_instalments
     set status = 'pending', cycle_id = null, recovered_at = null
   where school_id = v_school and cycle_id = p_cycle and status = 'recovered';

  select id into v_loan_cmp from public.payroll_components
   where school_id = v_school and code = 'LOAN';

  for v_person in
    select d.staff_id, d.working_days, d.lop_days, d.payable_days
      from public.payroll_days(v_from, v_to, v_school) d
  loop
    v_struct := public.salary_structure_for(v_person.staff_id, v_cycle.month);
    continue when v_struct is null;

    select basic into v_basic from public.salary_structures where id = v_struct;
    v_basic := coalesce(v_basic, 0);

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

    delete from public.payroll_item_lines where item_id = v_item and not is_manual;

    select coalesce(sum(amount), 0) into v_gross
      from public.payroll_item_lines
     where item_id = v_item and is_manual and kind = 'earning' and in_gross;

    for v_line in
      select c.id as component_id, c.code, c.name, c.kind, c.calc, c.prorate,
             c.in_gross, c.sort_order, c.value,
             l.amount as override_amount, l.percent as override_percent
        from public.salary_structure_lines l
        join public.payroll_components c
          on c.id = l.component_id and c.school_id = v_school
       where l.structure_id = v_struct
         and c.is_active
         -- Filled from the schedule below, and would be paid twice if the
         -- structure loop also produced it.
         and c.code <> 'LOAN'
       order by (case when c.kind = 'earning' then 0 else 1 end), c.sort_order, c.name
    loop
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
    -- LOAN RECOVERY
    --
    -- Never prorated: the debt does not shrink because somebody was absent.
    -- Written only when a `LOAN` component exists, so a school that deleted it
    -- gets no phantom line.
    ------------------------------------------------------------------------
    if v_loan_cmp is not null then
      select coalesce(sum(i.amount), 0) into v_loan_amt
        from public.staff_loan_instalments i
        join public.staff_loans l on l.id = i.loan_id
       where i.school_id = v_school
         and l.staff_id = v_person.staff_id
         and l.status = 'active'
         and i.status = 'pending'
         and i.due_month <= v_cycle.month;

      if coalesce(v_loan_amt, 0) > 0 then
        update public.staff_loan_instalments i
           set status = 'recovered', cycle_id = p_cycle, recovered_at = now()
          from public.staff_loans l
         where l.id = i.loan_id
           and i.school_id = v_school
           and l.staff_id = v_person.staff_id
           and l.status = 'active'
           and i.status = 'pending'
           and i.due_month <= v_cycle.month;

        insert into public.payroll_item_lines
          (school_id, item_id, component_id, code, label, kind, amount, in_gross, is_manual, sort_order)
        values
          (v_school, v_item, v_loan_cmp, 'LOAN', 'Loan / Advance Recovery', 'deduction',
           v_loan_amt, false, false, 150)
        on conflict (item_id, component_id) do update
          set amount = excluded.amount;

        -- A loan whose schedule is fully settled stops being active, so it
        -- never appears in next month's sum.
        update public.staff_loans l set status = 'closed'
         where l.school_id = v_school
           and l.staff_id = v_person.staff_id
           and l.status = 'active'
           and not exists (
             select 1 from public.staff_loan_instalments i
              where i.loan_id = l.id and i.status = 'pending'
           );
      end if;
    end if;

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
-- 8. Verification
-- -----------------------------------------------------------------------------
do $$
declare v_name text;
begin
  foreach v_name in array array[
    'public.grant_staff_loan(uuid, numeric, numeric, date, text, text)',
    'public.waive_loan_instalment(uuid)',
    'public.close_staff_loan(uuid)',
    'public.generate_payroll_cycle(uuid)'
  ] loop
    if to_regprocedure(v_name) is null then
      raise exception '0173: % was not created', v_name;
    end if;
  end loop;

  if to_regclass('public.vw_staff_loan_outstanding') is null then
    raise exception '0173: vw_staff_loan_outstanding was not created';
  end if;

  -- The schedule is built by a definer function so the last instalment can
  -- absorb the remainder. A direct write policy would let a clerk author a
  -- schedule that never adds up to the principal.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'staff_loan_instalments'
       and permissive = 'PERMISSIVE' and cmd in ('INSERT', 'UPDATE', 'DELETE', 'ALL')
  ) then
    raise exception '0173: staff_loan_instalments has a direct write policy';
  end if;

  raise notice '0173: loans, schedule and the recovery step are in place';
end $$;

notify pgrst, 'reload schema';
