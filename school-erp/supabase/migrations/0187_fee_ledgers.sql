-- =============================================================================
-- 0187 — WHERE A FEE HEAD LANDS IN THE BOOKS.
--
-- ── The question nobody could answer from this database ────────────────────
-- A school's accountant does not think in fee heads. They think in ledgers:
-- "Tuition Income", "Transport Income", "Caution Money". Twelve heads collapse
-- into five ledgers, and the collapse is not one a report can guess — "Tuition
-- Fee", "Tuition Fee (Late Entrant)" and "Re-admission Tuition" are three heads
-- and one ledger, while "Caution Money" and "Library Deposit" are two heads and
-- two ledgers that are not income at all.
--
-- Today the fee module can say what was collected under each head and nothing
-- else. Handing that to an accountant is handing them the mapping to do again
-- by hand, every month, from a report that does not know it is incomplete.
--
-- ── Why a master rather than two text columns on the head ──────────────────
-- A `ledger_name` typed per head is the same fact stated twelve times. The
-- twelfth is typed "Tution Income", the report grows a thirteenth ledger, and
-- nothing anywhere objects — a spelling mistake becomes an account. A row
-- pointed at by a foreign key can be renamed once and is right everywhere.
--
-- ── The group is not decoration ────────────────────────────────────────────
-- `ledger_group` has two values because the module already knows the
-- difference and has nowhere to put it. `fee_types.is_refundable_deposit` says
-- a head is money held on a family's behalf and returned at exit; that is a
-- LIABILITY, and adding it into a collection figure overstates what the school
-- earned. So:
--
--   income      the school earned it. Counts as fee revenue.
--   liability   the school is holding it. Deposits, and money taken in advance
--               of a year that has not started. Never counted as earned.
--
-- And the two facts are held to each other by a trigger: a head flagged as a
-- refundable deposit may not be pointed at an income ledger. It is one fact
-- recorded in two places, so it is one place's job to refuse the disagreement.
--
-- ── Nothing is seeded, and no head is mapped ───────────────────────────────
-- Every existing head keeps `ledger_id` null, which reads as "not mapped yet"
-- everywhere it is shown. A seeded chart of accounts would be this product
-- guessing at a school's books, and a head silently attached to a guessed
-- ledger is worse than an unmapped one: the report would look finished.
-- =============================================================================

create table if not exists public.fee_ledgers (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  name         text not null,
  -- The accountant's own code, if they have one. Free text rather than a
  -- generated number: it has to match what is already in their books, and a
  -- number this product invented would match nothing.
  code         text,
  ledger_group text not null default 'income',
  description  text,
  is_active    boolean not null default true,
  sort_order   int not null default 0,
  archived_at  timestamptz,
  archived_by  uuid references public.profiles(id) on delete set null,
  created_at   timestamptz not null default now(),

  unique (school_id, name),

  constraint fee_ledgers_group_check
    check (ledger_group in ('income', 'liability'))
);

comment on table public.fee_ledgers is
  'The accounts a school''s fee collection is reported under. Several heads '
  'usually land in one ledger, which is the whole point: the accountant reads '
  'ledgers, the office reads heads.';

comment on column public.fee_ledgers.ledger_group is
  'income: the school earned it, and it counts as fee revenue. '
  'liability: the school is holding it — a deposit returned at exit, or money '
  'taken for a year that has not started — and it is never counted as earned.';

comment on column public.fee_ledgers.archived_at is
  'Retired, not deleted. Hidden from pickers and lists; kept because heads '
  'point at it. Null means live. Distinct from is_active, which only pauses it.';

-- A code is optional, so the uniqueness has to be too. A partial unique index
-- rather than a table constraint: `unique (school_id, code)` would treat every
-- unnumbered ledger as distinct and let the same code be typed twice anyway,
-- because Postgres considers nulls distinct.
create unique index if not exists idx_fee_ledgers_code
  on public.fee_ledgers (school_id, code)
  where code is not null;

create index if not exists idx_fee_ledgers_live
  on public.fee_ledgers (school_id) where archived_at is null;


-- -----------------------------------------------------------------------------
-- The mapping itself.
--
-- `on delete restrict` rather than `set null`. A ledger cannot be deleted at
-- all — the guard below sees to that — and this is the second statement of the
-- same intent: if it ever could be, silently blanking the ledger off every head
-- that pointed at it is precisely the failure 0126 was written about.
-- -----------------------------------------------------------------------------
alter table public.fee_types
  add column if not exists ledger_id uuid references public.fee_ledgers(id) on delete restrict;

comment on column public.fee_types.ledger_id is
  'The account this head is reported under. Null means not mapped yet, and the '
  'reports say so rather than quietly dropping the collection.';

create index if not exists idx_fee_types_ledger
  on public.fee_types (ledger_id) where ledger_id is not null;


-- -----------------------------------------------------------------------------
-- A deposit is not income, and the two records may not disagree.
--
-- Written as a trigger on `fee_types` rather than a check constraint because
-- the fact being checked lives in another table. It fires on the head, not on
-- the ledger, because that is where the choice is made — and it names both
-- sides, so the person who sees it knows which of the two to change.
-- -----------------------------------------------------------------------------
create or replace function public.guard_deposit_ledger()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_group text;
  v_name  text;
begin
  if new.ledger_id is null or not new.is_refundable_deposit then
    return new;
  end if;

  select l.ledger_group, l.name into v_group, v_name
    from public.fee_ledgers l
   where l.id = new.ledger_id;

  if v_group = 'income' then
    raise exception
      '“%” is a refundable deposit, so it cannot be reported under “%”, which is an income ledger. Money returned at exit is held, not earned — point it at a liability ledger, or clear the refundable-deposit flag.',
      new.name, v_name
      using errcode = 'check_violation';
  end if;

  return new;
end $$;

comment on function public.guard_deposit_ledger() is
  'Refuses a refundable-deposit head mapped to an income ledger. The two '
  'columns are one fact — is this money the school earned — and this is what '
  'stops them being recorded differently.';

drop trigger if exists trg_fee_types_deposit_ledger on public.fee_types;
create trigger trg_fee_types_deposit_ledger
  before insert or update of ledger_id, is_refundable_deposit on public.fee_types
  for each row execute function public.guard_deposit_ledger();


-- -----------------------------------------------------------------------------
-- A ledger is never deleted, for the same reason its heads are not (0126).
--
-- It is what last year's collection was reported under. Removing it would not
-- lose a receipt, but it would lose the answer to "what account did this go
-- to", which is the only question the table exists to answer.
-- -----------------------------------------------------------------------------
drop trigger if exists trg_fee_ledgers_no_delete on public.fee_ledgers;
create trigger trg_fee_ledgers_no_delete
  before delete on public.fee_ledgers
  for each row execute function public.refuse_fee_delete(
    'A ledger is never deleted — collection has been reported under it, and fee heads point at it. Archive it instead.');


-- -----------------------------------------------------------------------------
-- RLS. Read and written under `fees`, like every other fee master.
-- -----------------------------------------------------------------------------
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_ledgers', 'fees',
   'The accounts fee collection is reported under. A fee master.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_ledgers', 'fees');


-- -----------------------------------------------------------------------------
-- Verification.
--
-- Each block asserts a promise this migration makes, and every one of them is
-- reachable from the application: the mapping, the two refusals, and the fact
-- that retiring a ledger leaves the heads that named it alone.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school    uuid;
  v_income    uuid;
  v_liability uuid;
  v_tuition   uuid;
  v_caution   uuid;
begin
  insert into public.schools (name, code)
  values ('ZZ 0187 probe', 'ZZ0187') returning id into v_school;

  insert into public.fee_ledgers (school_id, name, code, ledger_group)
  values (v_school, '0187 Tuition Income', '4001', 'income') returning id into v_income;

  insert into public.fee_ledgers (school_id, name, code, ledger_group)
  values (v_school, '0187 Caution Money', '2101', 'liability') returning id into v_liability;

  -- One school may not run two ledgers of the same name; that is the whole
  -- reason this is a master and not a text column.
  begin
    insert into public.fee_ledgers (school_id, name) values (v_school, '0187 Tuition Income');
    raise exception '0187: one school kept two ledgers with the same name';
  exception when unique_violation then null;
  end;

  -- Nor two carrying the accountant's same code…
  begin
    insert into public.fee_ledgers (school_id, name, code)
    values (v_school, '0187 Something Else', '4001');
    raise exception '0187: one school kept two ledgers under one code';
  exception when unique_violation then null;
  end;

  -- …while any number of them may carry no code at all.
  insert into public.fee_ledgers (school_id, name) values (v_school, '0187 Uncoded A');
  insert into public.fee_ledgers (school_id, name) values (v_school, '0187 Uncoded B');

  -- A group outside the two the reports know how to add up.
  begin
    insert into public.fee_ledgers (school_id, name, ledger_group)
    values (v_school, '0187 Nonsense', 'expense');
    raise exception '0187: a ledger was filed under a group nothing can total';
  exception when check_violation then null;
  end;

  insert into public.fee_types (school_id, name, ledger_id)
  values (v_school, '0187 Tuition', v_income) returning id into v_tuition;

  -- A head arrives unmapped, and that is a legal state — no school is made to
  -- invent a chart of accounts before it can charge anybody.
  insert into public.fee_types (school_id, name, is_refundable_deposit)
  values (v_school, '0187 Caution', true) returning id into v_caution;

  if (select ledger_id from public.fee_types where id = v_caution) is not null then
    raise exception '0187: a new head was born pointing at a ledger it was never given';
  end if;

  -- The deposit guard, from both directions: mapping the deposit into income…
  begin
    update public.fee_types set ledger_id = v_income where id = v_caution;
    raise exception '0187: a refundable deposit was reported as income';
  exception when check_violation then null;
  end;

  -- …and flagging an income-mapped head as a deposit afterwards, which is the
  -- same disagreement arrived at the other way round.
  begin
    update public.fee_types set is_refundable_deposit = true where id = v_tuition;
    raise exception '0187: an income-mapped head was turned into a deposit';
  exception when check_violation then null;
  end;

  -- The mapping the school actually meant.
  update public.fee_types set ledger_id = v_liability where id = v_caution;

  if (select ledger_id from public.fee_types where id = v_caution) <> v_liability then
    raise exception '0187: a deposit could not be pointed at a liability ledger';
  end if;

  -- Retiring a ledger leaves the heads that named it pointing at it. The
  -- reports still have to add last year up, and unpicking the mapping would
  -- throw away the only record of what that collection was reported under.
  update public.fee_ledgers set archived_at = now() where id = v_liability;

  if (select ledger_id from public.fee_types where id = v_caution) is null then
    raise exception '0187: retiring a ledger silently unmapped a head';
  end if;

  -- And a ledger is retired rather than removed.
  begin
    delete from public.fee_ledgers where id = v_income;
    raise exception '0187: a ledger was deleted out from under its heads';
  exception when check_violation then null;
  end;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
