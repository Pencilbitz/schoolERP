-- 0621 — an invoice taxed wrongly is replaced, not amended.
--
-- 0620 gave the platform a home state. Every invoice raised BEFORE that value
-- existed was computed with `v_intra` false — because it reads
-- `billing_settings.home_state_code`, which was NULL and had no screen that
-- could set it — so each one was classified `gst_inter` and carries a single
-- IGST line, including the ones billed to a school in the platform's own state.
--
-- ── Why this is not a rounding problem, and not nothing ───────────────────
-- The TOTAL is identical: 18% is 18% whether it arrives as one IGST line or as
-- CGST 9 + SGST 9. Nobody was overcharged and nobody is owed money. What is
-- wrong is the CLASSIFICATION, and that is what a GST return is made of — an
-- intra-state supply reported as inter-state puts the tax in the wrong hands
-- and reconciles against nothing at the other end. It is also invisible: an
-- IGST line looks exactly as correct as a CGST+SGST pair to anybody reading
-- the document.
--
-- ── Why replace rather than amend ─────────────────────────────────────────
-- `billing_invoice_immutable` (0588) does NOT list `tax_kind` or
-- `place_of_supply`, so an UPDATE would be allowed to change them, and the two
-- bad invoices could be quietly corrected in place. That is precisely the thing
-- immutability exists to stop. The school holds a PDF that says IGST; a
-- database that now says CGST+SGST without a trace is a document nobody can
-- reconcile and an audit trail that has been edited.
--
-- So the correction takes the shape the statute already has for it: a credit
-- note reversing the original in full, and a fresh, separately numbered invoice
-- carrying the right split. The original is voided once the credit note has
-- neutralised it, the payments move across, and the two documents name each
-- other so the chain can be walked in either direction.

-- -----------------------------------------------------------------------------
-- 1. The chain, in both directions.
-- -----------------------------------------------------------------------------
alter table public.billing_invoices
  add column if not exists replaces_invoice_id uuid
    references public.billing_invoices(id) on delete set null,
  add column if not exists replaced_by_invoice_id uuid
    references public.billing_invoices(id) on delete set null;

create index if not exists idx_billing_invoices_replaces
  on public.billing_invoices(replaces_invoice_id)
  where replaces_invoice_id is not null;

comment on column public.billing_invoices.replaces_invoice_id is
  'The invoice this one was raised to correct. Set by reissue_invoice_for_tax; '
  'the superseded invoice points back through replaced_by_invoice_id.';

-- An invoice may be replaced once. A second correction replaces the
-- REPLACEMENT, so the chain stays a line rather than becoming a fan that no
-- reader can order.
create unique index if not exists idx_billing_invoices_replaced_once
  on public.billing_invoices(replaces_invoice_id)
  where replaces_invoice_id is not null;

-- -----------------------------------------------------------------------------
-- 2. What the tax on an existing invoice SHOULD be.
-- -----------------------------------------------------------------------------
-- Read rather than assumed, so the console can show "this one is wrong" without
-- anybody deciding by eye, and so the correction refuses to run on an invoice
-- that is already right.
create or replace function public.billing_invoice_tax_verdict(p_invoice uuid)
returns jsonb language plpgsql stable set search_path = public as $$
declare
  v_inv    public.billing_invoices;
  v_acct   public.billing_accounts;
  v_set    public.billing_settings;
  v_intra  boolean;
  v_should text;
begin
  select * into v_inv from public.billing_invoices where id = p_invoice;
  if not found then
    return jsonb_build_object('known', false);
  end if;

  select * into v_set  from public.billing_settings where id;
  select * into v_acct from public.billing_accounts where id = v_inv.billing_account_id;

  v_intra := v_set.gst_enabled
             and not coalesce(v_acct.is_tax_exempt, false)
             and v_acct.state_code is not null
             and v_set.home_state_code is not null
             and v_acct.state_code = v_set.home_state_code;

  v_should := case
                when not v_set.gst_enabled or coalesce(v_acct.is_tax_exempt, false) then 'none'
                when v_intra then 'gst_intra'
                else 'gst_inter'
              end;

  return jsonb_build_object(
    'known', true,
    'is', v_inv.tax_kind,
    'should_be', v_should,
    -- An invoice nobody has seen is corrected by regenerating it, not by this.
    'correctable', v_inv.status not in ('draft','pending_approval','rejected','void')
                   and v_inv.tax_kind is distinct from v_should,
    'wrong', v_inv.tax_kind is distinct from v_should,
    'buyer_state', v_acct.state_code,
    'home_state', v_set.home_state_code);
end $$;

comment on function public.billing_invoice_tax_verdict(uuid) is
  'Whether an invoice''s tax classification still matches what the current '
  'settings would produce. "wrong" is a fact; "correctable" adds that it is '
  'issued, so replacing it is the remedy rather than regenerating it.';

-- -----------------------------------------------------------------------------
-- 3. The replacement.
-- -----------------------------------------------------------------------------
-- One transaction, because a half-done correction is worse than none: a credit
-- note with no replacement invoice reads as a refund the school never got, and
-- a replacement with no credit note bills the same period twice.
--
-- The replacement copies the original's LINES verbatim — same descriptions,
-- same quantities, same amounts — and re-splits only the tax. Regenerating
-- from the purchase order instead would re-count the roll, and a correction
-- that silently changes the headcount from 77 to 81 is not a correction.
create or replace function public.reissue_invoice_for_tax(
  p_invoice uuid,
  p_actor   uuid default null,
  p_note    text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_inv     public.billing_invoices;
  v_acct    public.billing_accounts;
  v_set     public.billing_settings;
  v_verdict jsonb;
  v_intra   boolean;
  v_line    record;
  v_split   jsonb;
  v_rate    numeric;
  v_new     uuid;
  v_number  text;
  v_cn      text;
  v_sub     numeric(14,2) := 0;
  v_tax     numeric(14,2) := 0;
begin
  select * into v_inv from public.billing_invoices where id = p_invoice for update;
  if not found then
    raise exception 'EO_INVOICE_MISSING: no such invoice';
  end if;

  v_verdict := public.billing_invoice_tax_verdict(p_invoice);

  if not (v_verdict ->> 'correctable')::boolean then
    if (v_verdict ->> 'wrong')::boolean then
      raise exception
        'EO_INVOICE_NOT_ISSUED: this invoice has not been issued — withdraw it and generate the period again';
    end if;
    raise exception
      'EO_INVOICE_TAX_OK: this invoice is already taxed %, which is what the current settings produce',
      v_inv.tax_kind;
  end if;

  if v_inv.replaced_by_invoice_id is not null then
    raise exception 'EO_INVOICE_REPLACED: this invoice has already been replaced';
  end if;

  select * into v_set  from public.billing_settings where id;
  select * into v_acct from public.billing_accounts where id = v_inv.billing_account_id;

  v_intra := (v_verdict ->> 'should_be') = 'gst_intra';

  /*
    The credit note first.

    Its number comes off the same gapless series the invoices do, and it
    reverses the original IN FULL — not the tax alone. A credit note for
    ₹1,663.20 of tax would leave an invoice of ₹9,240 standing against a
    replacement of ₹10,903.20, and the account would show the school owing the
    period twice over.
  */
  v_cn := public.billing_next_number('credit_note', public.billing_fy(v_inv.issued_at::date));

  insert into public.billing_credit_notes (
      number, kind, invoice_id, billing_account_id, school_id,
      reason_code, reason, currency, subtotal, tax_total, total,
      status, issued_at, created_by)
    values (
      v_cn, 'credit', v_inv.id, v_inv.billing_account_id, v_inv.school_id,
      'tax_correction',
      coalesce(nullif(p_note, ''),
               'Replaced by a corrected invoice: the supply was classified '
               || coalesce(v_inv.tax_kind, 'untaxed') || ' and is '
               || (v_verdict ->> 'should_be') || '.'),
      v_inv.currency, v_inv.subtotal, v_inv.tax_total, v_inv.total,
      'issued', now(), p_actor);

  /*
    The original is voided BEFORE the replacement is inserted, which is forced
    rather than chosen: `idx_billing_invoices_po_period` and
    `idx_billing_invoices_period` are both unique on the service period and
    both exclude only `void` and `rejected`. Inserting the replacement first
    collides with the very invoice it exists to replace.

    `replaced_by_invoice_id` therefore has to be stamped afterwards, in a
    second update — there is no id to point at yet.
  */
  update public.billing_invoices
     set status = 'void',
         voided_at = now(),
         void_reason = 'Taxed ' || coalesce(v_inv.tax_kind, 'untaxed')
                       || '; credited by ' || v_cn || ' and replaced.'
   where id = v_inv.id;

  /*
    The totals are worked out BEFORE the replacement exists.

    `billing_invoice_immutable` (0588) refuses any change to `subtotal`,
    `tax_total` or `total` on an invoice that is not pre-issue — correctly — so
    the replacement cannot be inserted at zero and totted up afterwards the way
    the generator does with its `pending_approval` rows. It has to be born
    right.

    The subtotal is summed from the lines rather than copied off the original:
    they must agree, and summing is the version that says so.
  */
  select coalesce(sum(l.amount), 0),
         coalesce(sum((public.billing_gst_split(
             l.amount,
             coalesce((select sum((c ->> 'rate')::numeric)
                         from jsonb_array_elements(l.tax_components) c), 0),
             v_intra) ->> 'tax')::numeric), 0)
    into v_sub, v_tax
    from public.billing_invoice_lines l
   where l.invoice_id = v_inv.id;

  -- The replacement, issued immediately. It is not a claim anybody needs to
  -- approve: every figure on it was approved once already, on the document it
  -- replaces, and the only thing that changed is a split this function
  -- computed rather than a person.
  v_number := public.billing_next_number('invoice');

  insert into public.billing_invoices (
      number, billing_account_id, school_id, purchase_order_id, kind, status,
      currency, cycle, subtotal, tax_total, total,
      place_of_supply, tax_kind, period_start, period_end,
      usage_period_start, usage_period_end,
      student_count, billable_students, rate_per_student, counted_on,
      issued_at, due_date, notes,
      submitted_at, approved_by, approved_at,
      replaces_invoice_id, created_by)
    values (
      v_number, v_inv.billing_account_id, v_inv.school_id, v_inv.purchase_order_id,
      v_inv.kind, 'open',
      v_inv.currency, v_inv.cycle, v_sub, v_tax, v_sub + v_tax,
      v_acct.state_code, v_verdict ->> 'should_be', v_inv.period_start, v_inv.period_end,
      v_inv.usage_period_start, v_inv.usage_period_end,
      v_inv.student_count, v_inv.billable_students, v_inv.rate_per_student, v_inv.counted_on,
      -- The ORIGINAL's dates. A corrected invoice that falls due a fortnight
      -- after the correction gives a school that has already paid a fresh
      -- fortnight of credit, and one that has not pays late twice.
      v_inv.issued_at, v_inv.due_date,
      'Replaces ' || v_inv.number || ', which classified this supply as '
        || coalesce(v_inv.tax_kind, 'untaxed') || '. Credit note ' || v_cn || '.',
      v_inv.submitted_at, coalesce(p_actor, v_inv.approved_by), now(),
      v_inv.id, p_actor)
    returning id into v_new;

  -- The lines, verbatim but for the split. The same arithmetic as the totals
  -- above, per line, so a reader can add the column up and get the figure.
  for v_line in
    select * from public.billing_invoice_lines where invoice_id = v_inv.id order by line_no
  loop
    /*
      The line's rate, recovered by summing its own components — CGST 9 + SGST 9
      and IGST 18 both come to 18. Reading it off the service catalogue instead
      would re-price a line whose rate may since have changed, which is a second
      silent correction nobody asked for.
    */
    v_rate := coalesce((
      select sum((c ->> 'rate')::numeric)
        from jsonb_array_elements(v_line.tax_components) c), 0);

    v_split := public.billing_gst_split(v_line.amount, v_rate, v_intra);

    insert into public.billing_invoice_lines (
        invoice_id, line_no, description, detail, hsn_sac,
        quantity, unit_price, discount, amount, tax_components, tax_amount)
      values (
        v_new, v_line.line_no, v_line.description, v_line.detail, v_line.hsn_sac,
        v_line.quantity, v_line.unit_price, v_line.discount, v_line.amount,
        v_split -> 'components', (v_split ->> 'tax')::numeric);

  end loop;

  /*
    The money follows the document.

    A payment left pointing at the void original is money the ledger cannot
    account for: `billing_recalc_invoice` skips void invoices entirely, so the
    replacement would show a full balance outstanding against a school that
    paid months ago.
  */
  update public.billing_payments
     set invoice_id = v_new
   where invoice_id = v_inv.id;

  /*
    `amount_paid` is deliberately LEFT on the voided original, stale though it
    is now that the payment has moved.

    It cannot be made truthful either way: `balance` is a generated column
    (`total - amount_paid`), so zeroing the one sets the other to the full
    invoice value, and a void document that reads "owes ₹10,903.20" is a worse
    lie than one reading "paid, owes nothing". Neither expresses "void"; the
    STATUS expresses void, and every summary in the codebase already filters on
    it — `summariseInvoices` drops void from both collected and outstanding, as
    does the tenant's own ledger. Of the two unreachable states, the one that
    reads as settled is the safer thing for a report that forgets.
  */

  -- Now the original can name its successor, and the void reason can quote the
  -- number it was replaced by.
  update public.billing_invoices
     set void_reason = 'Taxed ' || coalesce(v_inv.tax_kind, 'untaxed')
                       || '; replaced by ' || v_number || ' and credited by ' || v_cn || '.',
         replaced_by_invoice_id = v_new
   where id = v_inv.id;

  -- Drives the replacement to paid / partially_paid / open from the payments
  -- that just moved onto it.
  perform public.billing_recalc_invoice(v_new);

  return v_new;
end $$;

comment on function public.reissue_invoice_for_tax(uuid, uuid, text) is
  'Credit-note an issued invoice whose GST classification is wrong, raise a '
  'correctly-split replacement carrying the same lines and dates, move the '
  'payments across, and void the original. One transaction.';

-- -----------------------------------------------------------------------------
-- 4. Grants.
-- -----------------------------------------------------------------------------
-- A definer that takes an invoice id and mints document numbers. Service role
-- only, for the reason 0588 §9 sets out at length.
revoke all on function public.reissue_invoice_for_tax(uuid, uuid, text) from public, authenticated;
grant execute on function public.reissue_invoice_for_tax(uuid, uuid, text) to service_role;

-- The verdict is invoker-rights and reads nothing privileged, so RLS on
-- billing_invoices already scopes it to whoever asks.
grant execute on function public.billing_invoice_tax_verdict(uuid) to authenticated, service_role;

-- -----------------------------------------------------------------------------
-- 5. Self-verification.
-- -----------------------------------------------------------------------------
do $$
declare
  v_wrong int;
begin
  select count(*) into v_wrong
    from public.billing_invoices i
   where i.number is not null
     and (public.billing_invoice_tax_verdict(i.id) ->> 'correctable')::boolean;

  raise notice '0621: % issued invoice(s) carry a tax classification the current settings disagree with', v_wrong;
end $$;
