-- =============================================================================
-- 0271 — The adhoc head, raised.
--
-- ── The hole this fills ────────────────────────────────────────────────────
-- `fee_types.nature = 'adhoc'` has been an accepted answer on the fee-type
-- editor since 0044, and it has never been able to charge anybody. Every price
-- list deliberately excludes it (`structure-data.ts` filters it out, and rightly
-- — an adhoc head is not a class's standing price), and nothing anywhere else
-- put one on a bill. So a school creating "Breakage", "Late Library Return" or
-- "Excursion — Ooty" as adhoc got a head with a name, a ledger, a tax rate, and
-- no path to a rupee. That is worse than an unsupported nature: the editor
-- accepted it and the money silently never appeared.
--
-- This is the runtime half. An adhoc head carries a CEILING (`max_amount`) and
-- nothing else; the figure itself is decided per child, at the moment the
-- school decides to charge it, and stored here.
--
-- ── Why a charge row rather than a take-up row ─────────────────────────────
-- 0267 records that a family is IN something — one live row per child per head
-- per year, with dates, priced by the structure. An adhoc charge is the
-- opposite shape: it carries its own amount, and the same head is raised on the
-- same child more than once in a year as a matter of course. A child breaks a
-- window in July and another in November: that is two charges, each with its own
-- date, its own reason and its own receipt, and squeezing them into one take-up
-- row would lose the July one the moment November was entered.
--
-- ── Why the ceiling is on the head and not here ────────────────────────────
-- It is a policy the school sets once — "a breakage charge may not exceed
-- ₹2,000 without going somewhere else" — and a limit stored per charge is a
-- limit the person raising the charge picks, which is not a limit at all. Null
-- is no ceiling, which is where every adhoc head created before today sits.
-- =============================================================================

/* ---- The ceiling ---------------------------------------------------------- */

alter table public.fee_types
  add column if not exists max_amount numeric(12, 2);

do $$ begin
  alter table public.fee_types
    add constraint fee_types_max_amount_sane
      check (max_amount is null or max_amount > 0);
exception when duplicate_object then null; end $$;

comment on column public.fee_types.max_amount is
  'The most one adhoc charge on this head may be raised for. Null is no ceiling. '
  'Meaningless on a head of any other nature — those are priced by a structure. See 0271.';

/* ---- The charge ----------------------------------------------------------- */

create table if not exists public.fee_adhoc_charges (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  academic_session_id uuid not null references public.academic_sessions(id) on delete cascade,

  /**
   * The head charged under. Restricted, not cascaded, unlike 0267's take-up:
   * this row is a demand for money and, once a receipt points at it, evidence.
   * A head cannot be deleted at all (0126 refuses it), so this only ever fires
   * on a school being removed — and then the fee types go first.
   */
  fee_type_id         uuid not null references public.fee_types(id) on delete restrict,
  student_id          uuid not null references public.students(id) on delete cascade,

  /** Denormalised for the class-at-a-time screen, the shape 0267 uses. */
  class_id            uuid references public.classes(id) on delete set null,

  amount              numeric(12, 2) not null check (amount > 0),

  /** The day the school decided to charge it. What the register is ordered by. */
  charged_on          date not null default current_date,
  /**
   * When it is payable by. Null is "now" — an adhoc charge with no date is due
   * on sight, which is what a breakage slip handed to a parent means.
   */
  due_on              date,

  /**
   * Why. Not optional, and deliberately so: an adhoc charge is the one line on
   * a bill that no price list explains, and a parent asking "what is this
   * ₹1,500" must be answerable from the row rather than from somebody's memory.
   */
  reason              text not null check (length(btrim(reason)) >= 3),

  created_by          uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  constraint fee_adhoc_charges_dates_ordered
    check (due_on is null or due_on >= charged_on)
);

create index if not exists idx_fee_adhoc_charges_head
  on public.fee_adhoc_charges (school_id, fee_type_id, academic_session_id);
create index if not exists idx_fee_adhoc_charges_student
  on public.fee_adhoc_charges (student_id, academic_session_id);
create index if not exists idx_fee_adhoc_charges_class
  on public.fee_adhoc_charges (school_id, class_id, academic_session_id);

/**
 * Two things the application must not be the only one saying.
 *
 * The nature check, because a charge raised against a mandatory head is a
 * second price for something the structure already bills — the family would be
 * charged twice and the two figures would disagree. The ceiling, because it is
 * the entire point of `max_amount`: a limit only the form enforces is a limit
 * that an import, a fixture or next year's second screen walks straight past.
 */
create or replace function public.check_fee_adhoc_charge()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_nature text;
  v_max    numeric(12, 2);
  v_name   text;
begin
  select t.nature, t.max_amount, t.name
    into v_nature, v_max, v_name
    from public.fee_types t
   where t.id = new.fee_type_id;

  if v_nature is null then
    raise exception 'That fee head does not exist';
  end if;

  if v_nature <> 'adhoc' then
    raise exception '% is a % head — only an adhoc head is charged case by case', v_name, v_nature;
  end if;

  if v_max is not null and new.amount > v_max then
    raise exception '% is capped at % per charge, and % was entered', v_name, v_max, new.amount;
  end if;

  -- Written from the roll rather than trusted from the caller, for the reason
  -- 0267 gives: a denormalised class is one a promotion silently falsifies.
  select s.class_id into new.class_id
    from public.students s where s.id = new.student_id;

  return new;
end $$;

drop trigger if exists trg_fee_adhoc_charges_check on public.fee_adhoc_charges;
create trigger trg_fee_adhoc_charges_check
  before insert or update of student_id, fee_type_id, amount on public.fee_adhoc_charges
  for each row execute function public.check_fee_adhoc_charge();

drop trigger if exists trg_fee_adhoc_charges_touch on public.fee_adhoc_charges;
create trigger trg_fee_adhoc_charges_touch before update on public.fee_adhoc_charges
  for each row execute function public.touch_updated_at();

/**
 * Read and written with the fees page, on 0267's reasoning: this says what a
 * family is charged, not who the child is.
 *
 * Deletable while nothing has been received against it — the restrict on the
 * allocation column below is what stops a paid charge from being deleted, so a
 * clerk correcting the same afternoon's mistake can, and one trying to erase a
 * charge a receipt settled cannot.
 */
select public.apply_tenant_rls('fee_adhoc_charges', 'fees');

comment on table public.fee_adhoc_charges is
  'One raised adhoc charge: head, student, amount, why. The runtime half of '
  'fee_types.nature = ''adhoc'', which no price list can carry — see 0271.';

/* ---- What a receipt settled ----------------------------------------------- */

/**
 * Which charge a line closed.
 *
 * Without it, two adhoc charges on the same head are indistinguishable to
 * `paidByLine`: both carry a null `installment_id`, both key to
 * "<head>:year", and paying the July breakage would show the November one
 * settled too. The column is the only thing that tells them apart.
 */
alter table public.fee_receipt_allocations
  add column if not exists adhoc_charge_id uuid
    references public.fee_adhoc_charges(id) on delete restrict;

alter table public.fee_refund_allocations
  add column if not exists adhoc_charge_id uuid
    references public.fee_adhoc_charges(id) on delete restrict;

-- One line per charge per receipt, on the same reasoning as 0053's unique on
-- (receipt, head, instalment): a clerk settling the same charge twice on one
-- receipt means one larger line.
create unique index if not exists uq_receipt_alloc_adhoc
  on public.fee_receipt_allocations (receipt_id, adhoc_charge_id)
  where adhoc_charge_id is not null;
create unique index if not exists uq_refund_alloc_adhoc
  on public.fee_refund_allocations (refund_id, adhoc_charge_id)
  where adhoc_charge_id is not null;

create index if not exists idx_receipt_alloc_adhoc
  on public.fee_receipt_allocations (adhoc_charge_id) where adhoc_charge_id is not null;
create index if not exists idx_refund_alloc_adhoc
  on public.fee_refund_allocations (adhoc_charge_id) where adhoc_charge_id is not null;

comment on column public.fee_receipt_allocations.adhoc_charge_id is
  'The adhoc charge this line settled (0271). Null for everything a price list raised.';
