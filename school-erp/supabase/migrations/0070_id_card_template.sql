-- =============================================================================
-- 0070 — IDENTITY CARDS.
--
-- ── Why this is a template kind and not a screen ───────────────────────────
-- Every school's card is different — the crest, the colours, the fields, which
-- side the photo sits on, whether the bus route is printed. A hard-coded layout
-- would be one school's card that every other school asks us to change.
--
-- It is therefore the same machinery as the receipt, the challan and the
-- transfer certificate: a `document_templates` row the school designs, class
-- mappings so a primary card can differ from a senior one, and merge tokens
-- filled at print time.
--
-- ── Why there is no card-sized page ────────────────────────────────────────
-- The obvious move is a new `page_size` of 54×86mm. A school with one A4 laser
-- printer cannot use it: they print a SHEET of cards and cut them apart. So the
-- template describes ONE card and the print path lays as many as fit onto A4
-- with cut guides — which is what the office actually does, and which needs no
-- new page size at all.
-- =============================================================================

alter table public.document_templates
  drop constraint if exists document_templates_kind_check;

alter table public.document_templates
  add constraint document_templates_kind_check
  check (kind in ('admission', 'letter', 'receipt',
                  'fee_paid_certificate', 'fee_due_certificate', 'fee_challan',
                  'transfer_certificate', 'id_card'));

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'document_templates_kind_check'
       and pg_get_constraintdef(oid) like '%id_card%'
  ) then
    raise exception '0070: an identity card cannot be designed';
  end if;

  -- Every kind that existed before must still be accepted; widening a
  -- constraint by rewriting its list is how an old value gets dropped.
  if exists (
    select 1 from unnest(array[
      'admission', 'letter', 'receipt', 'fee_paid_certificate',
      'fee_due_certificate', 'fee_challan', 'transfer_certificate'
    ]) as v(kind)
     where pg_get_constraintdef(
             (select oid from pg_constraint where conname = 'document_templates_kind_check')
           ) not like '%''' || v.kind || '''%'
  ) then
    raise exception '0070: an existing template kind was dropped from the constraint';
  end if;

  -- A student document: the fee grant must not reach it.
  if (select public.is_fee_document('id_card')) then
    raise exception '0070: an identity card is being treated as a fee document';
  end if;
end $$;

notify pgrst, 'reload schema';
