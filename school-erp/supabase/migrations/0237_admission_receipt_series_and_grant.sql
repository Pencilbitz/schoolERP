-- =============================================================================
-- 0237 — the database's copy of "which run, which desk" learns the new kind.
--
-- 0235 added `admission_receipt` as a design kind. Two facts about a kind are
-- held in BOTH the application and the database, and G14 exists to make sure
-- they never drift:
--
--   template_series_doc_type(kind)  -> which number series numbers it
--   template_page_key(kind)         -> which grant may design it
--
-- It caught this one immediately: SQL said the new kind was numbered by nothing
-- and belonged to `admission_forms`, while `catalogue.ts` said `application_fee`
-- and `actions.ts` said `admission_fees`. Left alone, that is not a cosmetic
-- disagreement — `template_page_key` is what the RLS policies on
-- `document_template_classes` and its siblings consult, so the admission fees
-- clerk would have been offered a gallery they could not save a mapping from.
--
-- ── Why the grant is `admission_fees` and not `admission_forms` ────────────
-- The same line 0235 drew: everything before a child is a student belongs to
-- the admission office. Application Fees is already gated on `admission_fees`,
-- and the receipt for those fees is the same subject and the same desk. Whoever
-- designs the school's letters has no reason to be handed the counter's money.
--
-- `is_fee_document` is deliberately still NOT extended — that predicate hands a
-- design to the FEES grant, and this one is not theirs either.
-- =============================================================================

create or replace function public.template_series_doc_type(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case p_kind
           when 'letter'               then 'letter'
           when 'transfer_certificate' then 'transfer_certificate'
           when 'receipt'              then 'receipt'
           when 'fee_challan'          then 'challan'
           when 'fee_paid_certificate' then 'fee_paid_certificate'
           when 'fee_due_certificate'  then 'fee_due_certificate'
           when 'staff_letter'         then 'staff_letter'
           -- 0233 gave the application fee its own run; 0235 gave it a design.
           when 'admission_receipt'    then 'application_fee'
         end;
$$;

create or replace function public.template_page_key(p_kind text)
returns text language sql immutable set search_path = '' as $$
  select case
           when p_kind in ('receipt', 'fee_paid_certificate',
                           'fee_due_certificate', 'fee_challan') then 'fees'
           when p_kind in ('staff_letter', 'staff_id_card')      then 'staff'
           when p_kind = 'admission_receipt'                     then 'admission_fees'
           else 'admission_forms'
         end;
$$;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
begin
  if public.template_series_doc_type('admission_receipt') is distinct from 'application_fee' then
    raise exception '0237: the admission receipt is not numbered by the application fee series';
  end if;
  if public.template_page_key('admission_receipt') is distinct from 'admission_fees' then
    raise exception '0237: the admission receipt did not land on the admission fees grant';
  end if;

  -- The eleven that were already right stay right.
  if public.template_page_key('receipt') is distinct from 'fees' then
    raise exception '0237: the fee receipt moved desks';
  end if;
  if public.template_series_doc_type('letter') is distinct from 'letter' then
    raise exception '0237: the letter series was disturbed';
  end if;
  if public.is_fee_document('admission_receipt') then
    raise exception '0237: the admission receipt was handed to the fees grant';
  end if;

  raise notice '0237: both copies agree about the admission receipt.';
end $$;

notify pgrst, 'reload schema';
