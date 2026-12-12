-- =============================================================================
-- 0285 — THE SQL COPY OF THE TEMPLATE CONTRACT CATCHES UP WITH THE TYPESCRIPT.
--
-- ── What these two functions are for ───────────────────────────────────────
-- Nothing in the database calls either of them. They exist so that the two
-- statements the application makes about every design kind — which numbering
-- book it comes out of, and which grant it answers to — are written down on
-- BOTH sides, and G14 (`scripts/ci/number-series.mjs`) fails the build when the
-- two copies disagree.
--
-- That is a good arrangement and it has been quietly failing. G14 has been red
-- on three kinds:
--
--   admission              the catalogue numbers it from the `application`
--                          book; the SQL said nothing at all
--   fee_cancellation_note  numbered from `cancellation` since 0276, and
--                          answering to `fees` since 0276 — the SQL said null
--                          and `admission_forms`
--   fee_refund_voucher     the same, from `refund`
--
-- 0283 then added a fourth of exactly the same shape. Fixing one and leaving
-- three is not a smaller change than fixing four; it is the same change with a
-- decision somebody has to justify later attached to it.
--
-- ── Which side is right ────────────────────────────────────────────────────
-- The TypeScript, on both counts, and it is not a close call:
--
--   The GRANT is already enforced by `is_fee_document` (0276, widened by
--   0283), which IS what the twelve template policies from 0061 test. So the
--   RLS in force already treats a refund voucher as a fee document; only this
--   declaration disagreed with it, and it disagreed with 0276's own header,
--   which says in as many words that money going back out is the fees office's
--   business and not the admission desk's.
--
--   The BOOK is already enforced by `assign_refund_no` and
--   `assign_cancellation_no`, which take their numbers from the `refund` and
--   `cancellation` series. Again the behaviour was right and only the
--   declaration was silent.
--
-- So nothing here changes what the database does. It changes what the database
-- SAYS it does, to what it has been doing since 0276 — and it turns G14 back
-- into a guard that fails only when something is genuinely wrong, which is the
-- only state in which anybody reads it.
-- =============================================================================


/**
 * Which grant a design kind answers to.
 *
 * Must agree with `PAGE_FOR_KIND` in `features/templates/actions.ts` and with
 * `is_fee_document` — which is the one of the three that the RLS policies
 * actually test, and therefore the one the other two are catching up with.
 */
create or replace function public.template_page_key(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case
           when p_kind in ('receipt', 'fee_paid_certificate',
                           'fee_due_certificate', 'fee_challan',
                           -- Money going back out (0276) and money held
                           -- rather than earned (0283) are the fees office's
                           -- business. `is_fee_document` has listed all three
                           -- since they existed; this declaration had not.
                           'fee_cancellation_note', 'fee_refund_voucher',
                           'fee_wallet_receipt')                then 'fees'
           when p_kind in ('staff_letter', 'staff_id_card')      then 'staff'
           when p_kind = 'admission_receipt'                     then 'admission_fees'
           else 'admission_forms'
         end;
$$;

revoke all on function public.template_page_key(text) from public, anon;
grant execute on function public.template_page_key(text) to authenticated;

/**
 * Which numbering book a design of this kind is issued from.
 *
 * Must agree with `templateKinds` on each entry of
 * `features/numbering/catalogue.ts`, read backwards. A `null` here means "this
 * kind has no number of its own", which is true of an id card and a report card
 * and was NOT true of the three below.
 */
create or replace function public.template_series_doc_type(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case p_kind
           when 'letter'                then 'letter'
           when 'transfer_certificate'  then 'transfer_certificate'
           when 'receipt'               then 'receipt'
           when 'fee_challan'           then 'challan'
           when 'fee_paid_certificate'  then 'fee_paid_certificate'
           when 'fee_due_certificate'   then 'fee_due_certificate'
           when 'staff_letter'          then 'staff_letter'
           -- 0233 gave the application fee its own run; 0235 gave it a design.
           when 'admission_receipt'     then 'application_fee'
           -- A printed admission form quotes the admission record's number,
           -- which comes out of the `application` book. Stated at last.
           when 'admission'             then 'application'
           -- 0276's two, and 0283's one. Their numbers have always come from
           -- these books; only this declaration was silent.
           when 'fee_cancellation_note' then 'cancellation'
           when 'fee_refund_voucher'    then 'refund'
           when 'fee_wallet_receipt'    then 'wallet_deposit'
         end;
$$;

revoke all on function public.template_series_doc_type(text) from public, anon;
grant execute on function public.template_series_doc_type(text) to authenticated;


/* -------------------------------------------------------------------------- */
/* Verification                                                               */
/*                                                                            */
/* Reads only — nothing is written, so there is no probe school to purge. Each */
/* assertion is one G14 was failing on, stated here so a deployment that       */
/* somehow skipped this file fails at apply time rather than at CI time.       */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_kind   text;
  v_series text;
  v_page   text;
begin
  for v_kind, v_series in
    select * from (values
      ('admission',             'application'),
      ('fee_cancellation_note', 'cancellation'),
      ('fee_refund_voucher',    'refund'),
      ('fee_wallet_receipt',    'wallet_deposit')
    ) as t(kind, series)
  loop
    if public.template_series_doc_type(v_kind) is distinct from v_series then
      raise exception '0285: % is still not numbered from the % book — got %',
        v_kind, v_series, coalesce(public.template_series_doc_type(v_kind), 'null');
    end if;
  end loop;

  foreach v_page in array array['fee_cancellation_note', 'fee_refund_voucher',
                                'fee_wallet_receipt']
  loop
    if public.template_page_key(v_page) <> 'fees' then
      raise exception '0285: % still answers to % rather than to fees',
        v_page, public.template_page_key(v_page);
    end if;

    -- The two declarations must not be able to drift apart again in one
    -- direction only: anything answering to `fees` here is a fee document
    -- there, which is what the RLS policies test.
    if not public.is_fee_document(v_page) then
      raise exception '0285: % answers to fees but is not a fee document', v_page;
    end if;
  end loop;

  -- And nothing that had a book lost it.
  if public.template_series_doc_type('receipt') <> 'receipt'
     or public.template_series_doc_type('fee_challan') <> 'challan'
     or public.template_series_doc_type('admission_receipt') <> 'application_fee'
     or public.template_series_doc_type('staff_letter') <> 'staff_letter' then
    raise exception '0285: restating the case dropped a book that already worked';
  end if;

  if public.template_page_key('staff_letter') <> 'staff'
     or public.template_page_key('admission_receipt') <> 'admission_fees'
     or public.template_page_key('receipt') <> 'fees'
     or public.template_page_key('id_card') <> 'admission_forms' then
    raise exception '0285: restating the case moved a grant that already worked';
  end if;
end $$;

notify pgrst, 'reload schema';
