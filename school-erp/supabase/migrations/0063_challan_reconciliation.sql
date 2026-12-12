-- =============================================================================
-- 0063 — CLOSING A CHALLAN.
--
-- 0062 issued them and said so plainly: `status` started at 'issued' and nothing
-- moved it. This is the other half — how a demand stops being one.
--
-- ── The rule this migration exists to enforce ──────────────────────────────
-- A challan cannot be marked paid without a receipt.
--
-- Money enters this system in exactly one place: `fee_receipts`. Everything
-- that counts cash — the day book, the collection register, a family's balance,
-- the paid fee certificate — reads from there. A challan register with its own
-- "paid" tick would be a second, quieter set of books: ₹2,00,000 settled here
-- and ₹0 collected there, with nothing in the schema to say which is lying.
--
-- So reconciliation ATTACHES a challan to money already recorded. It never
-- creates money. `settled_receipt_id` is not optional decoration on a status
-- field — the check constraint below is what makes 'paid' mean something.
--
-- ── And what happens when that receipt is cancelled ────────────────────────
-- The money went back out, so the demand is live again. A trigger reopens the
-- challan, keeping the link to the reversed receipt: a challan that is 'issued'
-- while carrying a `settled_receipt_id` is one that was paid and un-paid, and
-- the register says so rather than quietly showing it as though it had never
-- been settled at all.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Superseded, as distinct from cancelled.
--
-- A parent standing at the counter with an old slip is in one of two different
-- situations: the school withdrew this demand, or the school replaced it with a
-- larger/smaller one. Collapsing both into 'cancelled' loses the only fact that
-- tells the clerk what to hand over next.
-- -----------------------------------------------------------------------------
alter table public.fee_challans drop constraint if exists fee_challans_status_check;

alter table public.fee_challans
  add constraint fee_challans_status_check
  check (status in ('issued', 'paid', 'cancelled', 'superseded'));

alter table public.fee_challans
  add column if not exists settled_receipt_id uuid references public.fee_receipts(id) on delete set null,
  add column if not exists settled_at         timestamptz,
  add column if not exists settled_by         uuid references public.profiles(id) on delete set null,
  add column if not exists closed_at          timestamptz,
  add column if not exists closed_by          uuid references public.profiles(id) on delete set null,
  add column if not exists close_reason       text;

-- 'paid' is a claim about money. This is the claim's evidence, required.
alter table public.fee_challans drop constraint if exists fee_challans_paid_needs_receipt;

alter table public.fee_challans
  add constraint fee_challans_paid_needs_receipt
  check (status <> 'paid' or settled_receipt_id is not null);

-- One receipt settles at most one challan. Without this, a single ₹15,000
-- payment could be used to close three ₹15,000 demands and the register would
-- show ₹45,000 collected against a day book showing ₹15,000.
create unique index if not exists fee_challans_settled_receipt_uq
  on public.fee_challans (settled_receipt_id)
  where settled_receipt_id is not null;

-- The register's default view is "what is still owed", filtered by school.
create index if not exists idx_challans_status
  on public.fee_challans (school_id, status, created_at desc);

-- -----------------------------------------------------------------------------
-- Cancelling the receipt reopens the demand.
--
-- `after update`, not `before`: the receipt's own cancellation must succeed on
-- its own terms first. Fires only on the transition into cancelled, so an edit
-- to an already-cancelled receipt does not keep re-opening challans.
--
-- `settled_receipt_id` is deliberately LEFT IN PLACE. Nulling it would erase
-- the only evidence that this demand was ever settled, and the register would
-- show an ordinary open challan with no hint that money had come and gone.
-- -----------------------------------------------------------------------------
create or replace function public.reopen_challan_on_receipt_cancel()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  update public.fee_challans
     set status = 'issued'
   where settled_receipt_id = new.id
     and status = 'paid';
  return new;
end $$;

drop trigger if exists trg_challan_reopen on public.fee_receipts;
create trigger trg_challan_reopen
  after update of deleted_at on public.fee_receipts
  for each row
  when (new.deleted_at is not null and old.deleted_at is null)
  execute function public.reopen_challan_on_receipt_cancel();

-- -----------------------------------------------------------------------------
-- Self-verification — catalogue only. `supabase db push` swallows the message a
-- failing do-block raises; behaviour is proven from outside by
-- scripts/ci/challan-reconciliation.mjs against the live database.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'fee_challans_paid_needs_receipt'
  ) then
    raise exception '0063: paid challans are not required to carry a receipt';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'fee_challans_status_check'
       and pg_get_constraintdef(oid) like '%superseded%'
  ) then
    raise exception '0063: superseded is not an accepted status';
  end if;

  if to_regclass('public.fee_challans_settled_receipt_uq') is null then
    raise exception '0063: one receipt could settle several challans';
  end if;

  if not exists (
    select 1 from pg_trigger where tgname = 'trg_challan_reopen'
  ) then
    raise exception '0063: cancelling a receipt would leave its challan paid';
  end if;
end $$;

notify pgrst, 'reload schema';
