-- =============================================================================
-- 0126 — A FEE RECORD IS NOT DELETED.
--
-- Every other module in this product can afford a delete button. A wrongly
-- typed exam mark is corrected by overwriting it and nobody is worse off. The
-- fee module cannot, because what it holds is not data about the school — it is
-- the school's account of money it says it received, and an account that can
-- lose a line is not an account.
--
-- Three things go wrong today, and they are three different bugs wearing the
-- same button:
--
--   1. `deleteFeeType`, `deleteFeeCategory`, `deleteConcession`, `deleteFine`,
--      `deleteBankAccount`, `deleteFeeStructure` and `deleteFeeSequence` are
--      hard deletes on masters that RECEIPTS ALREADY POINT AT. `bank_accounts`
--      is the plainest: `fee_receipts.bank_account_id` is `on delete set null`,
--      so deleting a closed bank account does not fail — it silently blanks the
--      bank off every receipt ever settled into it. Last year's daybook stops
--      reconciling and nothing anywhere says why.
--
--   2. `withdrawConcession` deletes a pending `student_fee_concessions` row. It
--      guards approved ones, which is right, but a rejected-then-withdrawn
--      request leaves no trace that a discount was ever asked for — which is
--      exactly the record an audit wants.
--
--   3. `deleteFeeSequence` deletes a numbering run. A run that has ISSUED
--      numbers is the only thing that knows where the receipt book had got to;
--      delete it and the next receipt starts again at one, on top of numbers
--      already printed and handed over.
--
-- ── Why the database and not the actions ───────────────────────────────────
-- The actions are fixed alongside this, and the actions are not the guarantee.
-- A delete can also arrive from a restored backup script, a future importer, a
-- direct fix at the SQL prompt at nine on a Sunday, or the next feature written
-- by somebody who did not read this file. The trigger is the thing that says no
-- to all of them; the application change is only what makes the refusal
-- readable before it is reached.
--
-- ── ARCHIVE is the replacement, and it is not `is_active` ──────────────────
-- Most of these masters already carry `is_active`, and it is a different fact:
--
--     is_active = false   still offered on screens, not applied to new bills.
--                         A head switched off for a term and back on in April.
--     archived_at set     retired. Gone from every picker and every list, kept
--                         forever because receipts point at it, restorable by
--                         somebody who can explain why.
--
-- Collapsing them would mean a school could not retire a fee head without it
-- continuing to appear in every dropdown, or could not pause one without it
-- vanishing from the reports that still have to add it up.
--
-- ── What is deliberately NOT blocked ───────────────────────────────────────
-- The mapping tables — `fee_type_classes`, `fee_category_classes`,
-- `fee_schedule_classes`, `fee_schedule_installments`,
-- `fee_concession_targets`, `fee_structure_item_installments` — are rewritten
-- on every save: the editor deletes the stale set and inserts the new one.
-- Blocking those would not preserve a record, it would break every edit in the
-- module.
--
-- `fee_structure_items` is also left alone, and that one is a judgement rather
-- than a mechanic. A structure item is a PRICE, not a payment; the pricing grid
-- rewrites it, and the copy tool's `replace` option clears a class's list
-- before writing the new one. Nothing in the ledger points at a structure item
-- — allocations carry the fee type and the instalment — so removing one loses
-- no account of money. Blocking it would break the grid and the copy tool to
-- protect a row that is not evidence of anything.
--
-- ── The one escape hatch, and why it exists ────────────────────────────────
-- `schools` cascades to all of these. A super-admin removing a tenant would hit
-- the trigger on the way down and the deletion would fail halfway, leaving a
-- half-erased school. `app.purge_tenant` is the door for exactly that, it is
-- transaction-local (`set_config(..., true)`), and nothing in the application
-- sets it.
-- =============================================================================


/* -------------------------------------------------------------------------- */
/* 1. Archiving: who retired this, and when                                   */
/*                                                                            */
/* Two columns rather than one boolean, because "archived" without "by whom"   */
/* is the same dead end the delete button was: the row survives and the        */
/* decision behind it does not.                                               */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'fee_types',
    'student_fee_categories',
    'fee_concessions',
    'fee_fines',
    'bank_accounts',
    'fee_structures',
    'fee_schedules',
    'fee_number_sequences'
  ] loop
    execute format(
      'alter table public.%I
         add column if not exists archived_at timestamptz,
         add column if not exists archived_by uuid references public.profiles(id) on delete set null',
      v_table);

    execute format(
      'comment on column public.%I.archived_at is %L',
      v_table,
      'Retired, not deleted. Hidden from pickers and lists; kept because '
      'receipts point at it. Null means live. Distinct from is_active, which '
      'only pauses it.');

    -- The index every list screen needs, since "live rows" is now a filter
    -- rather than "all rows".
    execute format(
      'create index if not exists idx_%s_live on public.%I (school_id) where archived_at is null',
      v_table, v_table);
  end loop;
end $$;


/* -------------------------------------------------------------------------- */
/* 2. The refusal                                                             */
/*                                                                            */
/* One function, and the message names the table it fired on so the person     */
/* reading the error knows which button they pressed. `TG_ARGV[0]` carries the */
/* sentence for the ledger tables, which need a different one from the masters */
/* — a receipt is never archivable, it is cancelled, and telling somebody to   */
/* archive it would send them looking for a control that does not exist.       */
/* -------------------------------------------------------------------------- */
create or replace function public.refuse_fee_delete()
returns trigger language plpgsql set search_path = '' as $$
begin
  -- The tenant purge, and nothing else. Transaction-local by construction: a
  -- `set_config(..., true)` cannot outlive the statement that set it, so this
  -- cannot be left switched on by a connection that goes back into the pool.
  if coalesce(current_setting('app.purge_tenant', true), '') = 'on' then
    return old;
  end if;

  raise exception '%', coalesce(
    tg_argv[0],
    format('A %s record cannot be deleted.', tg_table_name))
    using errcode = 'check_violation';
end $$;

comment on function public.refuse_fee_delete() is
  'Refuses DELETE on the fee ledger and its masters. The application no longer '
  'offers the button; this is what answers everything that is not the '
  'application. Bypassed only by app.purge_tenant, for removing a whole school.';


do $$
declare
  v_spec record;
begin
  for v_spec in
    select *
      from (values
        -- The ledger. Money that was received, promised, returned or routed.
        ('fee_receipts',
         'A receipt is never deleted. Cancel it instead — the cancelled receipt stays on the daybook with its reason, which is what makes the day still add up.'),
        ('fee_receipt_allocations',
         'A receipt line is never deleted. Cancel the receipt it belongs to.'),
        ('fee_refunds',
         'A refund is never deleted. It is money that left the school and the record of it is the only proof.'),
        ('fee_refund_allocations',
         'A refund line is never deleted. Cancel the refund it belongs to.'),
        ('fee_payment_orders',
         'A payment order is never deleted. An order the gateway may still settle must stay findable, and an abandoned one is the answer to "the parent says they paid".'),
        ('fee_challans',
         'A challan is never deleted. It was handed to a family and may be paid at a bank counter tomorrow.'),
        ('student_fee_concessions',
         'A concession request is never deleted. Withdraw it — a withdrawn request keeps the record that a discount was asked for and by whom.'),

        -- The masters. Receipts point at every one of these.
        ('fee_types',
         'A fee head is never deleted — receipts are allocated against it. Archive it instead.'),
        ('student_fee_categories',
         'A fee category is never deleted — structures are priced against it and students are assigned to it. Archive it instead.'),
        ('fee_concessions',
         'A concession scheme is never deleted — bills have been computed against it. Archive it instead.'),
        ('fee_fines',
         'A fine rule is never deleted — receipts carry fines charged under it. Archive it instead.'),
        ('bank_accounts',
         'A bank account is never deleted — receipts were settled into it, and removing it would blank the bank off every one of them. Archive it instead.'),
        ('fee_structures',
         'A fee structure is never deleted — it is what a family was billed. Archive it instead.'),
        ('fee_schedules',
         'A schedule is never deleted — its instalments are what receipts were allocated to. Archive it instead.'),
        ('fee_number_sequences',
         'A numbering run is never deleted — it is the only record of where the receipt book has got to. Archive it instead.')
      ) as t(table_name, message)
  loop
    execute format('drop trigger if exists trg_%s_no_delete on public.%I',
                   v_spec.table_name, v_spec.table_name);
    execute format(
      'create trigger trg_%s_no_delete before delete on public.%I
         for each row execute function public.refuse_fee_delete(%L)',
      v_spec.table_name, v_spec.table_name, v_spec.message);
  end loop;
end $$;


/* -------------------------------------------------------------------------- */
/* 3. Withdrawing a concession request, now that deleting one is refused       */
/*                                                                            */
/* `withdrawConcession` deleted the row. It becomes a status, which is what it */
/* always should have been: the approval queue already filters on status, and  */
/* a withdrawn request is a decision somebody took, not an absence.            */
/* -------------------------------------------------------------------------- */
alter table public.student_fee_concessions
  drop constraint if exists student_fee_concessions_status_check;

alter table public.student_fee_concessions
  add constraint student_fee_concessions_status_check
  check (status in ('pending', 'approved', 'rejected', 'withdrawn'));

comment on column public.student_fee_concessions.status is
  'pending → awaiting a decision. approved → applied to the bill. rejected → '
  'decided against. withdrawn → taken back by the requester before it was '
  'decided. Only approved rows reduce what a family owes.';


/* -------------------------------------------------------------------------- */
/* 4. Verification                                                            */
/*                                                                            */
/* A do-block that only re-read the catalogue would pass while the trigger did */
/* nothing — the catalogue records that a trigger EXISTS, not that it fires.   */
/* So this actually attempts a delete, inside a savepoint, and fails the       */
/* migration if the row goes.                                                 */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school uuid;
  v_id     uuid;
  v_left   int;
begin
  -- Every trigger must be attached, whether or not this database has data.
  if (select count(*) from pg_trigger
       where tgname like 'trg_%_no_delete' and not tgisinternal) <> 15 then
    raise exception '0126: expected 15 delete guards, found %',
      (select count(*) from pg_trigger
        where tgname like 'trg_%_no_delete' and not tgisinternal);
  end if;

  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0126: no school to test against — trigger presence checked only';
    return;
  end if;

  insert into public.bank_accounts (school_id, name)
  values (v_school, '0126 delete guard probe')
  returning id into v_id;

  begin
    delete from public.bank_accounts where id = v_id;
    raise exception '0126: the delete guard did not fire — a bank account was deleted';
  exception
    when check_violation then
      null;  -- refused, which is the point
  end;

  select count(*) into v_left from public.bank_accounts where id = v_id;
  if v_left <> 1 then
    raise exception '0126: the probe row is gone, so the refusal did not protect it';
  end if;

  -- The escape hatch has to work, or removing a tenant becomes impossible.
  perform set_config('app.purge_tenant', 'on', true);
  delete from public.bank_accounts where id = v_id;
  perform set_config('app.purge_tenant', 'off', true);

  if exists (select 1 from public.bank_accounts where id = v_id) then
    raise exception '0126: app.purge_tenant did not let the cleanup through';
  end if;

  -- And it must be off again for the rest of this transaction.
  insert into public.bank_accounts (school_id, name)
  values (v_school, '0126 delete guard probe 2')
  returning id into v_id;

  begin
    delete from public.bank_accounts where id = v_id;
    raise exception '0126: app.purge_tenant stayed on after being turned off';
  exception
    when check_violation then
      null;
  end;

  perform set_config('app.purge_tenant', 'on', true);
  delete from public.bank_accounts where id = v_id;
end $$;

notify pgrst, 'reload schema';
