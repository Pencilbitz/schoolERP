-- =============================================================================
-- 0072 — THE REPORT CARD.
--
-- The document a parent actually receives, and the only part of the
-- examinations module they ever see. Same machinery as every other printable in
-- this product: a `document_templates` row the school designs, class mappings
-- so a primary card can differ from a senior one, and the repeating `{{line_…}}`
-- row that 0059 added — here one line per subject.
--
-- Nothing is stored. A report card is a RENDERING of marks that already exist,
-- and the marks are frozen by the exam's own lock (0071), so there is nothing
-- for a second table to protect. Storing a copy would create the one thing a
-- school cannot defend: two documents for one child that disagree.
-- =============================================================================

alter table public.document_templates
  drop constraint if exists document_templates_kind_check;

alter table public.document_templates
  add constraint document_templates_kind_check
  check (kind in ('admission', 'letter', 'receipt',
                  'fee_paid_certificate', 'fee_due_certificate', 'fee_challan',
                  'transfer_certificate', 'id_card', 'report_card'));

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'document_templates_kind_check'
       and pg_get_constraintdef(oid) like '%report_card%'
  ) then
    raise exception '0072: a report card cannot be designed';
  end if;

  if exists (
    select 1 from unnest(array[
      'admission', 'letter', 'receipt', 'fee_paid_certificate', 'fee_due_certificate',
      'fee_challan', 'transfer_certificate', 'id_card'
    ]) as v(kind)
     where pg_get_constraintdef(
             (select oid from pg_constraint where conname = 'document_templates_kind_check')
           ) not like '%''' || v.kind || '''%'
  ) then
    raise exception '0072: an existing template kind was dropped from the constraint';
  end if;

  if (select public.is_fee_document('report_card')) then
    raise exception '0072: a report card is being treated as a fee document';
  end if;
end $$;

notify pgrst, 'reload schema';
