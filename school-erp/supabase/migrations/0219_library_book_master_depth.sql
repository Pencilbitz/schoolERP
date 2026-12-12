-- =============================================================================
-- 0219 — LIBRARY MANAGEMENT: Book Master field depth (gap close-out against
-- brief §5.2–§5.16). Additive only — every column below is nullable or has a
-- default, so an existing book reads back unchanged.
--
-- L2 (0207) deliberately trimmed the brief's sixteen field groups "to what a
-- librarian fills in and a later screen reads". This restores the rest, now
-- that later screens (Book 360° history, advanced search, acquisition,
-- digital library) exist to consume them:
--
--   §5.2  bibliographic  — doi, part number, table of contents
--   §5.5  classification — collection, Dewey, Library of Congress
--   §5.6  academic       — section, academic year
--   §5.7  edition        — reprint no/year, copyright year, original pub year, place
--   §5.8  language       — additional languages (array)
--   §5.9  physical       — height/width/thickness/weight, paper type, 4 "included" flags
--   §5.10 acquisition    — how this title was acquired (was deferred to L8's PO flow,
--                          but the brief also wants it on the book itself)
--   §5.13 attachments    — cover images + documents, as a jsonb list of bucket paths
--   §5.14 digital        — digital-available flag + URLs/licence/expiry on the title
--   §5.15 circulation    — per-book max loan days, special fine note, member restriction note
--   §5.16 additional     — internal remarks, special instructions, source, replacement info, notes
--
--   §5.11 copy           — RFID Tag ID (the one copy-level field 0207 skipped)
--
-- The catalogue view gains the columns Book Search & Filters (§24) needs to
-- filter and search on: subject names, ISBN/ISSN, acquisition type, and a
-- concatenation of every copy's accession number + barcode so a scan code
-- resolves to its title from the search box.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. library_books — the field groups L2 trimmed
-- -----------------------------------------------------------------------------
alter table public.library_books
  -- §5.2
  add column if not exists doi                     text,
  add column if not exists part_number             text,
  add column if not exists table_of_contents       text,
  -- §5.5
  add column if not exists collection              text,
  add column if not exists dewey_decimal           text,
  add column if not exists lc_number               text,
  -- §5.6
  add column if not exists section_id              uuid references public.sections(id) on delete set null,
  add column if not exists academic_year           text,
  -- §5.7
  add column if not exists reprint_number          text,
  add column if not exists reprint_year            integer check (reprint_year is null or reprint_year between 1400 and 2200),
  add column if not exists copyright_year          integer check (copyright_year is null or copyright_year between 1400 and 2200),
  add column if not exists original_publication_year integer check (original_publication_year is null or original_publication_year between 1400 and 2200),
  add column if not exists publication_place       text,
  -- §5.8
  add column if not exists additional_language_ids uuid[] not null default '{}',
  -- §5.9
  add column if not exists height_cm               numeric(6, 2) check (height_cm is null or height_cm >= 0),
  add column if not exists width_cm                numeric(6, 2) check (width_cm is null or width_cm >= 0),
  add column if not exists thickness_cm            numeric(6, 2) check (thickness_cm is null or thickness_cm >= 0),
  add column if not exists weight_g                numeric(8, 2) check (weight_g is null or weight_g >= 0),
  add column if not exists paper_type              text,
  add column if not exists illustrations_included  boolean,
  add column if not exists maps_included           boolean,
  add column if not exists index_included          boolean,
  add column if not exists bibliography_included   boolean,
  -- §5.10 — acquisition, on the title
  add column if not exists acquisition_type        text check (acquisition_type is null or acquisition_type in
                            ('purchase', 'donation', 'gift', 'transfer', 'subscription', 'other')),
  add column if not exists vendor_id               uuid references public.inventory_suppliers(id) on delete set null,
  add column if not exists invoice_number          text,
  add column if not exists purchase_date           date,
  add column if not exists unit_price              numeric(12, 2) check (unit_price is null or unit_price >= 0),
  add column if not exists discount                numeric(12, 2) check (discount is null or discount >= 0),
  add column if not exists tax                     numeric(12, 2) check (tax is null or tax >= 0),
  add column if not exists funding_source          text,
  add column if not exists donor                   text,
  add column if not exists donation_date           date,
  add column if not exists donation_value          numeric(12, 2) check (donation_value is null or donation_value >= 0),
  -- §5.13 — [{ "kind": "cover_front"|"cover_back"|"spine"|"invoice"|"po"|"publisher_doc"|
  --            "donation_letter"|"copyright_doc"|"other", "path": "...", "name": "...",
  --            "size": 1234, "type": "application/pdf" }]
  add column if not exists attachments             jsonb not null default '[]'::jsonb,
  -- §5.14 — digital, on the title (the Digital Library module, 0218, is the
  -- richer surface; these are the brief's own book-level fields)
  add column if not exists digital_available       boolean not null default false,
  add column if not exists ebook_url               text,
  add column if not exists preview_url             text,
  add column if not exists digital_access_type     text,
  add column if not exists license_info            text,
  add column if not exists digital_expiry_date     date,
  -- §5.15
  add column if not exists max_loan_days           integer check (max_loan_days is null or max_loan_days > 0),
  add column if not exists special_fine_note       text,
  add column if not exists member_restrictions_note text,
  -- §5.16
  add column if not exists internal_remarks        text,
  add column if not exists special_instructions    text,
  add column if not exists source                  text,
  add column if not exists replacement_info        text,
  add column if not exists notes                   text;

create index if not exists idx_library_books_section
  on public.library_books (section_id) where section_id is not null;
create index if not exists idx_library_books_isbn13
  on public.library_books (school_id, isbn_13) where isbn_13 is not null;


-- -----------------------------------------------------------------------------
-- 2. library_book_copies — RFID (§5.11)
-- -----------------------------------------------------------------------------
alter table public.library_book_copies
  add column if not exists rfid_tag_id text;

create unique index if not exists idx_library_book_copies_rfid
  on public.library_book_copies (school_id, rfid_tag_id) where rfid_tag_id is not null;


-- -----------------------------------------------------------------------------
-- 3. Duplicate-detection helper (§29): ISBN + edition + publisher
-- -----------------------------------------------------------------------------
-- Returns matching books for the (isbn, edition, publisher) triple, scoped to
-- the caller's school. Used by createLibraryBook to offer "View existing /
-- Add copy / New edition" instead of a blind insert. security invoker — it
-- reads library_books, which the caller already has the grant for.
create or replace function public.library_find_duplicate_books(
  p_isbn_13 text, p_isbn_10 text, p_edition text, p_publisher_id uuid
) returns table (id uuid, title text, edition text, book_code text, publisher_id uuid)
language sql stable set search_path = public as $$
  select b.id, b.title, b.edition, b.book_code, b.publisher_id
    from public.library_books b
   where b.school_id = public.current_school_id()
     and b.archived_at is null
     and (
       (p_isbn_13 is not null and p_isbn_13 <> '' and b.isbn_13 = p_isbn_13)
       or (p_isbn_10 is not null and p_isbn_10 <> '' and b.isbn_10 = p_isbn_10)
     )
     and coalesce(nullif(btrim(lower(b.edition)), ''), '') = coalesce(nullif(btrim(lower(p_edition)), ''), '')
     and b.publisher_id is not distinct from p_publisher_id
$$;

grant execute on function public.library_find_duplicate_books(text, text, text, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 4. Catalogue view — columns Book Search & Filters (§24) needs
-- -----------------------------------------------------------------------------
-- `create or replace view` can only append columns, and this rebuild inserts
-- the new ISBN/master columns mid-list. Nothing depends on this view, and the
-- grant below is re-applied, so dropping it first is safe.
drop view if exists public.vw_library_book_catalogue;
create view public.vw_library_book_catalogue as
select
  b.id, b.school_id, b.book_code, b.title, b.subtitle, b.status,
  b.cover_image_url, b.publication_year, b.reference_only,
  b.isbn_10, b.isbn_13, b.issn,
  b.category_id, c.name as category_name,
  b.book_type_id, bt.name as book_type_name,
  b.publisher_id, p.name as publisher_name,
  b.primary_language_id, l.name as language_name,
  b.class_id, cl.name as class_name,
  b.acquisition_type,
  b.digital_available,
  b.archived_at,
  coalesce((
    select string_agg(a.name, ', ' order by ba.sort_order)
      from public.library_book_authors ba
      join public.library_authors a on a.id = ba.author_id
     where ba.book_id = b.id
  ), '') as authors,
  coalesce((
    select array_agg(bs.subject_id)
      from public.library_book_subjects bs
     where bs.book_id = b.id
  ), '{}') as subject_ids,
  coalesce((
    select string_agg(s.name, ', ' order by s.name)
      from public.library_book_subjects bs
      join public.subjects s on s.id = bs.subject_id
     where bs.book_id = b.id
  ), '') as subject_names,
  coalesce((
    select string_agg(coalesce(cp.accession_number, '') || ' ' || coalesce(cp.barcode, '') || ' ' || coalesce(cp.rfid_tag_id, ''), ' ')
      from public.library_book_copies cp
     where cp.book_id = b.id
  ), '') as copy_codes,
  coalesce((
    select count(*) from public.library_book_copies cp
     where cp.book_id = b.id and cp.status <> 'withdrawn'
  ), 0) as total_copies,
  coalesce((
    select count(*) from public.library_book_copies cp
     where cp.book_id = b.id and cp.status = 'available'
  ), 0) as available_copies
from public.library_books b
left join public.library_categories c on c.id = b.category_id
left join public.library_book_types bt on bt.id = b.book_type_id
left join public.library_publishers p on p.id = b.publisher_id
left join public.library_languages l on l.id = b.primary_language_id
left join public.classes cl on cl.id = b.class_id;

grant select on public.vw_library_book_catalogue to authenticated;


-- -----------------------------------------------------------------------------
-- 5. Verification
-- -----------------------------------------------------------------------------
do $$
declare
  v_cols int;
begin
  select count(*) into v_cols from information_schema.columns
   where table_schema = 'public' and table_name = 'library_books'
     and column_name in ('doi', 'attachments', 'acquisition_type', 'digital_available',
                         'additional_language_ids', 'internal_remarks');
  if v_cols < 6 then
    raise exception '0219: book master depth columns did not all apply (got % of 6)', v_cols;
  end if;

  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'library_book_copies'
       and column_name = 'rfid_tag_id'
  ) then
    raise exception '0219: library_book_copies.rfid_tag_id did not apply';
  end if;

  perform 1 from pg_views where schemaname = 'public' and viewname = 'vw_library_book_catalogue';
  if not found then
    raise exception '0219: vw_library_book_catalogue is missing after rebuild';
  end if;

  raise notice '0219: verified — book master depth, RFID, duplicate helper, catalogue search columns';
end $$;

notify pgrst, 'reload schema';
