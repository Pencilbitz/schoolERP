-- =============================================================================
-- 0053 — A receipt says what it settles
--
-- `fee_receipts` records an amount and `fee_for`, which is free text. So the
-- application can total what a family has paid and cannot say what they have
-- paid FOR. Everything a school actually asks of a fee module sits on the far
-- side of that gap:
--
--   which instalments are still open        · which are overdue, and by how long
--   whether a part payment cleared a head   · what a late fee should attach to
--   an ageing report                        · a reminder that names what is due
--
-- None of those can be built on a sentence. This is the missing column, as a
-- table.
--
-- ── Why a table and not two columns on the receipt ──────────────────────────
-- One payment routinely settles several things: a family clears Tuition
-- Instalment 2 and the Transport instalment in one transfer, and a school
-- writes one receipt for it. Two columns would force either one receipt per
-- head — which is not how a receipt book works — or an arbitrary choice about
-- which head the payment "really" belonged to.
--
-- ── Why allocation is optional ──────────────────────────────────────────────
-- Every receipt already written has none, and refusing unallocated receipts
-- would make this migration a data-entry demand on every school using the
-- product. An unallocated receipt still counts toward what a family has paid;
-- it simply cannot say which instalment it cleared. The screens distinguish
-- "paid" from "paid, unattributed" rather than pretending the second is the
-- first.
-- =============================================================================

create table if not exists public.fee_receipt_allocations (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  receipt_id     uuid not null references public.fee_receipts(id) on delete cascade,
  fee_type_id    uuid not null references public.fee_types(id) on delete restrict,

  -- Null for a head charged for the year with no schedule. Not "unknown" — the
  -- head genuinely has no instalment to point at, which is a different thing
  -- from a receipt nobody allocated.
  installment_id uuid references public.fee_schedule_installments(id) on delete restrict,

  amount         numeric(12, 2) not null check (amount > 0),
  created_at     timestamptz not null default now(),

  -- One line per head per instalment. A clerk settling the same instalment
  -- twice on one receipt means one larger line, not two.
  unique (receipt_id, fee_type_id, installment_id)
);

comment on table public.fee_receipt_allocations is
  'What a receipt settled: head, instalment, amount. Optional — an unallocated '
  'receipt still counts toward what a family has paid, it just cannot say which '
  'instalment it cleared.';

comment on column public.fee_receipt_allocations.installment_id is
  'Null means a head charged for the year with no schedule — not "unknown". A '
  'receipt with no allocation rows at all is the unattributed case.';

create index if not exists idx_receipt_alloc_receipt
  on public.fee_receipt_allocations (receipt_id);

-- The lookup every fee screen makes: what has been settled against this
-- instalment, across all of a student's receipts.
create index if not exists idx_receipt_alloc_target
  on public.fee_receipt_allocations (school_id, fee_type_id, installment_id);


-- -----------------------------------------------------------------------------
-- A receipt cannot allocate more than it collected
--
-- Enforced in the database rather than the form, because the form is one of
-- several ways rows arrive and the invariant is not a matter of opinion: money
-- attributed to instalments that was never received would make every dues
-- figure in the product overstate collection.
--
-- Checked on the allocation side AND on the receipt side: editing a receipt's
-- amount downward would otherwise leave allocations that no longer fit.
-- -----------------------------------------------------------------------------
create or replace function public.check_receipt_allocation()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_receipt uuid := coalesce(new.receipt_id, old.receipt_id);
  v_total   numeric(12, 2);
  v_amount  numeric(12, 2);
begin
  select coalesce(sum(a.amount), 0) into v_total
    from public.fee_receipt_allocations a
   where a.receipt_id = v_receipt;

  select r.amount into v_amount
    from public.fee_receipts r
   where r.id = v_receipt;

  if v_total > v_amount then
    raise exception
      'This receipt is for % but % has been allocated against it.', v_amount, v_total;
  end if;

  return new;
end $$;

drop trigger if exists trg_receipt_alloc on public.fee_receipt_allocations;
create constraint trigger trg_receipt_alloc
  after insert or update on public.fee_receipt_allocations
  deferrable initially deferred
  for each row execute function public.check_receipt_allocation();

create or replace function public.check_receipt_amount()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_total numeric(12, 2);
begin
  if new.amount >= old.amount then
    return new;
  end if;

  select coalesce(sum(a.amount), 0) into v_total
    from public.fee_receipt_allocations a
   where a.receipt_id = new.id;

  if v_total > new.amount then
    raise exception
      'This receipt already has % allocated against it and cannot be reduced to %.',
      v_total, new.amount;
  end if;

  return new;
end $$;

drop trigger if exists trg_receipt_amount on public.fee_receipts;
create trigger trg_receipt_amount
  before update of amount on public.fee_receipts
  for each row execute function public.check_receipt_amount();


-- -----------------------------------------------------------------------------
-- RLS. Child of the receipt, under the same page.
-- -----------------------------------------------------------------------------
-- Filed under the same resource as `fee_receipts` itself (`admission.fees`,
-- from 0022) rather than a new one. This table is the receipt's own detail:
-- anyone who may read a receipt may read what it settled, and a separate
-- resource would be a permission nobody would ever grant differently.
--
-- `fees.collection` looked like the obvious path and does not exist —
-- `iam.resources` has exactly one fees entry, `fees.configuration`, and
-- resource_path is a foreign key. Checked rather than assumed, after the
-- insert refused it.
insert into iam.scope_map (table_name, resource_path, note, generated)
values
  ('fee_receipt_allocations', 'admission.fees',
   'Child of fee_receipts — what one receipt settled.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('fee_receipt_allocations', 'fees');
