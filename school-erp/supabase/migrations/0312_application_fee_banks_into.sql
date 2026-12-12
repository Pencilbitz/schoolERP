-- =============================================================================
-- 0312 — AN APPLICATION FEE SAYS WHICH ACCOUNT IT BELONGS TO.
--
-- ── The hole ───────────────────────────────────────────────────────────────
-- Every other rupee this system takes can be attributed to a bank account.
-- Student fee money is mapped by `fee_payment_routes` (0130/0268) and stamped
-- onto the receipt by `bankForReceipt`; online money is routed to a gateway and,
-- since 0310, split into the linked account that bank settles through.
--
-- Application fee money is attributed to nothing at all.
-- `collectApplicationFee` inserts a `fee_receipts` row and never sets
-- `bank_account_id` — the column exists on that table and has simply never been
-- written by the admission path. So a school that banks its admission income
-- separately (which is the common arrangement, because it is refundable in a way
-- tuition is not) has no way to say so, and no way to see afterwards where it
-- was meant to go.
--
-- ── Why a column and not a routing rule ────────────────────────────────────
-- `fee_payment_routes` exists because a STUDENT fee is billed across three
-- axes — class, head, instalment — and a rule has to generalise across them. It
-- resolves by counting non-null scoping columns, and 0130 plus 0268 needed
-- eight partial unique indexes between them to make "one scope, one account"
-- true.
--
-- An application fee has nothing to generalise. It is one named row with one
-- price and its own class list, and "which account does this money belong to" is
-- a property OF THAT ROW. Adding `application_fee_id` as a fourth axis would
-- take the eight index shapes to sixteen and add a fourth level to the
-- specificity count — real risk in the one function that decides where all fee
-- money goes, bought for a generalisation nobody needs.
--
-- ── What this gets for free, and why the join was worth building ───────────
-- Nothing here mentions a gateway, a merchant account or a linked account, and
-- yet an application fee mapped to the Transport account will settle into that
-- account's Route destination the moment online application payment exists.
--
-- That is 0310's bank-as-join-key decision paying for itself: destinations
-- attach to BANKS, so anything in this system that can name a bank has named a
-- settlement destination too, without knowing that linked accounts exist.
--
-- ── Null keeps meaning what it already means ───────────────────────────────
-- "Not stated" — the school's default account takes it, exactly as today. This
-- migration adds an option and changes no existing behaviour, which is the only
-- safe shape for a column on a table that is already collecting money.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The column                                                              */
/*                                                                            */
/* Composite foreign key, the same discipline 0310 used for linked accounts   */
/* and 0130 used for a route's class: both sides are per-school, but nothing  */
/* would otherwise FORCE the bank to belong to the same school as the fee, and */
/* an id pasted from another tenant would be accepted and settle real money    */
/* into a stranger's account.                                                 */
/*                                                                            */
/* `on delete set null` rather than cascade. It is a backstop rather than a    */
/* live path: `refuse_fee_delete()` already refuses to delete a bank account   */
/* at all — receipts were settled into it — so accounts are ARCHIVED, and an   */
/* archived account keeps its id and keeps this mapping intact. The clause     */
/* matters only where the guard is bypassed, as `purge_school` does, and there */
/* it is the right answer: unmap the fee, do not delete money configuration.   */
/* -------------------------------------------------------------------------- */
alter table public.application_fees
  add column if not exists bank_account_id uuid;

alter table public.application_fees
  drop constraint if exists application_fees_bank_fk;

alter table public.application_fees
  add constraint application_fees_bank_fk
  foreign key (bank_account_id, school_id)
  references public.bank_accounts (id, school_id) on delete set null;

comment on column public.application_fees.bank_account_id is
  'Which of the school''s accounts this fee''s money belongs to. Null means the '
  'school default, which is what every fee was before 0312. Stamped onto the '
  'receipt at the counter, and — once an applicant can be charged online — the '
  'account whose linked settlement destination (0310) the payment is split '
  'into. A property of the fee rather than a routing rule: an application fee '
  'is one row with one price and has nothing to generalise across.';

create index if not exists idx_application_fees_bank
  on public.application_fees (bank_account_id)
  where bank_account_id is not null;


/* -------------------------------------------------------------------------- */
/* 2. Verification                                                            */
/*                                                                            */
/* Three claims: a fee can name an account, it cannot name another school's,   */
/* and archiving the account — which is how accounts are actually retired —    */
/* leaves the mapping in place rather than silently unmapping the fee.         */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_other   uuid;
  v_session uuid;
  v_bank    uuid;
  v_alien   uuid;
  v_fee     uuid;
  v_got     uuid;
  v_refused boolean;
begin
  insert into public.schools (name, code)
  values ('0312 probe', '0312-' || substr(gen_random_uuid()::text, 1, 8))
  returning id into v_school;

  insert into public.schools (name, code)
  values ('0312 other', '0312b-' || substr(gen_random_uuid()::text, 1, 8))
  returning id into v_other;

  insert into public.academic_sessions (school_id, name, start_date, end_date, is_active)
  values (v_school, '0312', current_date, current_date + 300, true)
  returning id into v_session;

  insert into public.bank_accounts (school_id, name, is_default, is_active)
  values (v_school, 'Admission A/c', false, true) returning id into v_bank;

  insert into public.bank_accounts (school_id, name, is_active)
  values (v_other, 'Not ours', true) returning id into v_alien;

  -- No class_id: 0233 moved the class list off this table into
  -- `application_fee_classes`, and an empty list means "every class".
  insert into public.application_fees
    (school_id, academic_session_id, name, amount, bank_account_id)
  values (v_school, v_session, 'Prospectus', 500, v_bank)
  returning id into v_fee;

  select f.bank_account_id into v_got
    from public.application_fees f where f.id = v_fee;
  if v_got is distinct from v_bank then
    raise exception '0312: an application fee could not name its own bank account';
  end if;

  /* Another school's account is refused. */
  v_refused := false;
  begin
    update public.application_fees set bank_account_id = v_alien where id = v_fee;
  exception when foreign_key_violation then v_refused := true;
  end;
  if not v_refused then
    raise exception '0312: an application fee was mapped to another school''s bank';
  end if;

  /*
   * Retiring an account is an ARCHIVE, not a delete.
   *
   * `refuse_fee_delete()` refuses the delete outright — receipts were settled
   * into that account and blanking the bank off every one of them is not a
   * retirement, it is data loss. Asserted here rather than assumed, because the
   * `on delete set null` clause above reads like the live path and is not one.
   */
  v_refused := false;
  begin
    delete from public.bank_accounts where id = v_bank;
  exception when check_violation or raise_exception then v_refused := true;
  end;
  if not v_refused then
    raise exception '0312: a bank account with money against it was deleted outright';
  end if;

  update public.bank_accounts
     set archived_at = now(), is_active = false
   where id = v_bank;

  select f.bank_account_id into v_got
    from public.application_fees f where f.id = v_fee;
  if v_got is distinct from v_bank then
    raise exception '0312: archiving an account silently unmapped the fee that banks into it';
  end if;

  perform public.purge_school(v_school);
  perform public.purge_school(v_other);
end $$;

notify pgrst, 'reload schema';
