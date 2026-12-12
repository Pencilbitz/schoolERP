-- =============================================================================
-- 0506 — a card prints at card size
--
-- ── What was wrong ──────────────────────────────────────────────────────────
-- Every identity card run came out A4, whatever the design said. `card-sheet`
-- wrote `@page { size: 210mm 297mm; margin: 8mm }` as a constant, and since
-- Download renders the same markup through headless Chrome with
-- `preferCSSPageSize`, the PDF reproduced that constant faithfully: a school
-- that set its card design to A5 downloaded an A4 page with an A5-shaped card
-- in the corner of it.
--
-- Every other printable in the product already writes its `@page` from the
-- design's own `page_size` — the receipts, the challans, the certificates, the
-- letters, the admission forms. The card sheet was the one that did not.
--
-- ── What this migration is for ──────────────────────────────────────────────
-- The fix is in the sheet builder. What needs the database is the SIZE ITSELF:
-- a school feeding blanks through a card printer wants the page to BE the card,
-- and `is_page_size` — the check both `document_templates` and
-- `template_library` answer to — had no name for one. A school could type
-- `54mm x 86mm` and it would have been accepted, but nobody discovers a free
-- text box by guessing the millimetres of CR80.
--
-- So CR80 is named, in both orientations. The sheet builder treats these two as
-- ONE CARD PER PAGE: no 8mm margin (that is a sixth of a 54mm card) and no
-- dashed cut guide (there is nothing to cut). Any other size — A4, A5, or a
-- figure the school typed — stays a sheet of cards in a grid, as before.
-- =============================================================================

create or replace function public.is_page_size(p_value text)
returns boolean language sql immutable as $$
  select p_value = any (array[
           'A4'::text, 'A5'::text, 'A6'::text, 'Letter'::text,
           'A4 Landscape'::text, 'A5 Landscape'::text, 'Letter Landscape'::text,
           -- CR80, the blank every lanyard holder and card printer expects.
           -- The identity card designs have always been drawn at 54×86mm; this
           -- is the paper that matches them.
           'ID Card'::text, 'ID Card Landscape'::text
         ])
      or p_value ~* '^[0-9]+(\.[0-9]+)?\s*(mm|cm|in)?\s*[x×*]\s*[0-9]+(\.[0-9]+)?\s*(mm|cm|in)?$';
$$;

comment on function public.is_page_size(text) is
  'The paper a design may name: a size from the list, or one typed as '
  '"215mm x 330mm". 0506 added the two CR80 card sizes.';

-- The constraints call the function by name, so both tables pick this up with
-- no ALTER. Re-validated here so a row that somehow predates the rule is found
-- now rather than on the school's next save.
do $$
begin
  if exists (select 1 from public.document_templates where not public.is_page_size(page_size)) then
    raise exception '0506: a document_templates row carries a page size the rule refuses';
  end if;
  if exists (select 1 from public.template_library where not public.is_page_size(page_size)) then
    raise exception '0506: a template_library row carries a page size the rule refuses';
  end if;
end $$;
