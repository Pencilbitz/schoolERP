-- =============================================================================
-- 0207 — LIBRARY MANAGEMENT: the book catalogue (increment L2 of the Library
-- delivery plan, docs/architecture/20-library-module.md).
--
-- Book Master and Book Copy are separate from day one, matching the brief's
-- own §6 and the `fixed_assets`-style "one row is one physical unit" pattern
-- already used elsewhere: a title is catalogued once; a school then holds
-- several physical copies of it, each independently issuable, located and
-- conditioned. Conflating them would need every future circulation record to
-- migrate onto a copy invented retroactively.
--
-- The brief's Book Master (§5) runs to sixteen field groups. This migration
-- keeps the ones a librarian actually fills in and that later increments
-- (search, circulation, reports) actually read — bibliographic identity,
-- classification, one academic-mapping field (class), primary language, a
-- handful of physical facts, and the three yes/no circulation overrides
-- (§5.15). Deliberately NOT built here, and not a gap: acquisition/purchase
-- fields (§5.10, → L8's PO/receiving workflow), the multi-document cover &
-- attachment set (§5.13, needs a real file-storage decision), digital library
-- fields (§5.14, → L12), and a handful of near-duplicate free-text remarks
-- fields §5.16 lists separately (one `librarian_remarks` column covers the
-- same need without six overlapping columns).
--
-- Numbering: `book_code`, `accession_number` and `barcode` are stamped by
-- `before insert` triggers calling the shared `next_series_no()` engine
-- (0089/0094) — the same allocator staff letters and refunds use — rather
-- than a parallel per-module sequence table. They are not yet exposed on the
-- general Settings -> Numbering screen (not added to `SERIES_CATALOGUE`),
-- so a school gets the built-in shape and cannot yet re-prefix them; that is
-- a follow-up, not a blocker, exactly as `enquiry`/`employee` worked before
-- anyone customised them.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Numbering: three new document types                                    */
/* -------------------------------------------------------------------------- */

alter table public.number_series drop constraint if exists number_series_doc_type_check;
alter table public.number_series add constraint number_series_doc_type_check
  check (doc_type in (
    'enquiry', 'application', 'admission',
    'receipt', 'challan', 'refund',
    'transfer_certificate', 'letter',
    'employee', 'staff_letter',
    'fee_paid_certificate', 'fee_due_certificate',
    'library_book_code', 'library_accession', 'library_barcode'
  ));

create or replace function public.number_series_defaults(p_doc_type text)
returns table (
  prefix text, suffix text, padding int,
  start_number int, scope text, reset_period text
) language sql immutable set search_path = '' as $$
  select d.prefix, d.suffix, d.padding, d.start_number, d.scope, d.reset_period
    from (values
      ('enquiry',              'ENQ',            '', 4, 1, 'school',         'never'),
      ('application',          'APP',            '', 4, 1, 'school',         'never'),
      ('admission',            'ADM',            '', 4, 1, 'school',         'never'),
      ('receipt',              'RCP',            '', 4, 1, 'school',         'never'),
      ('challan',              'CHL',            '', 4, 1, 'school',         'never'),
      ('refund',               'RF',             '', 4, 1, 'school',         'never'),
      ('transfer_certificate', 'TC',             '', 4, 1, 'school',         'never'),
      ('letter',               '{code}/{class}/','', 3, 1, 'template_class', 'never'),
      ('employee',             'EMP',            '', 4, 1, 'school',         'never'),
      ('staff_letter',         '{code}/{dept}/', '', 3, 1, 'template_class', 'never'),
      -- Book code and barcode never restart; the accession register does,
      -- once a year, because that is how the brief's own example number
      -- (LIB-2026-000001) reads.
      ('library_book_code',    'BOOK-',          '', 6, 1, 'school',         'never'),
      ('library_accession',    'LIB-{session}-', '', 6, 1, 'school',         'yearly'),
      ('library_barcode',      'BC-',            '', 6, 1, 'school',         'never')
    ) as d(doc_type, prefix, suffix, padding, start_number, scope, reset_period)
   where d.doc_type = p_doc_type
$$;

/* -------------------------------------------------------------------------- */
/* 2. Book Master                                                             */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_books (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,

  book_code           text,
  title               text not null check (length(btrim(title)) >= 1),
  subtitle            text,
  short_title         text,

  book_type_id        uuid not null references public.library_book_types(id) on delete restrict,
  category_id         uuid not null references public.library_categories(id) on delete restrict,
  status              text not null default 'active' check (status in ('active', 'inactive')),

  isbn_10             text,
  isbn_13             text,
  issn                text,
  series_name         text,
  series_number       text,
  volume_number       text,
  edition             text,
  edition_number      text,
  publication_year    integer check (publication_year is null or publication_year between 1400 and 2200),
  publication_date    date,
  description         text,
  keywords            text,

  publisher_id        uuid references public.library_publishers(id) on delete set null,

  primary_language_id uuid not null references public.library_languages(id) on delete restrict,
  language_type       text not null default 'original'
                        check (language_type in ('original', 'translated', 'bilingual', 'multilingual')),

  genre               text,
  call_number         text,
  classification_number text,

  class_id            uuid references public.classes(id) on delete set null,
  board               text,
  curriculum          text,

  number_of_pages     integer check (number_of_pages is null or number_of_pages >= 0),
  binding_type        text,
  cover_type          text,
  cover_image_url     text,

  can_issue           boolean not null default true,
  can_renew           boolean not null default true,
  can_reserve         boolean not null default true,
  reference_only      boolean not null default false,

  librarian_remarks   text,

  archived_at         timestamptz,
  archived_by         uuid references public.profiles(id) on delete set null,
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

create unique index if not exists idx_library_books_code
  on public.library_books (school_id, lower(book_code)) where book_code is not null;
create index if not exists idx_library_books_title on public.library_books (school_id, title);
create index if not exists idx_library_books_category on public.library_books (category_id);
create index if not exists idx_library_books_book_type on public.library_books (book_type_id);
create index if not exists idx_library_books_publisher on public.library_books (publisher_id) where publisher_id is not null;
create index if not exists idx_library_books_class on public.library_books (class_id) where class_id is not null;

drop trigger if exists trg_library_books_touch on public.library_books;
create trigger trg_library_books_touch before update on public.library_books
  for each row execute function public.touch_updated_at();

create or replace function public.assign_library_book_code()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.book_code is null then
    new.book_code := public.next_series_no(new.school_id, 'library_book_code');
  end if;
  return new;
end $$;

drop trigger if exists trg_library_books_code on public.library_books;
create trigger trg_library_books_code before insert on public.library_books
  for each row execute function public.assign_library_book_code();

/* -------------------------------------------------------------------------- */
/* 3. Book Authors — many-to-many, with a role                                */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_book_authors (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  book_id    uuid not null references public.library_books(id) on delete cascade,
  author_id  uuid not null references public.library_authors(id) on delete restrict,
  role       text not null default 'main_author'
               check (role in ('main_author', 'co_author', 'editor', 'translator', 'illustrator', 'contributor')),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (book_id, author_id)
);

create index if not exists idx_library_book_authors_book on public.library_book_authors (book_id, sort_order);
create index if not exists idx_library_book_authors_author on public.library_book_authors (author_id);

/* -------------------------------------------------------------------------- */
/* 4. Book Subjects — many-to-many onto the school's existing subject list    */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_book_subjects (
  id         uuid primary key default gen_random_uuid(),
  school_id  uuid not null references public.schools(id) on delete cascade,
  book_id    uuid not null references public.library_books(id) on delete cascade,
  subject_id uuid not null references public.subjects(id) on delete restrict,
  created_at timestamptz not null default now(),
  unique (book_id, subject_id)
);

create index if not exists idx_library_book_subjects_book on public.library_book_subjects (book_id);
create index if not exists idx_library_book_subjects_subject on public.library_book_subjects (subject_id);

/* -------------------------------------------------------------------------- */
/* 5. Book Copies — one row per physical copy                                 */
/* -------------------------------------------------------------------------- */

create table if not exists public.library_book_copies (
  id                uuid primary key default gen_random_uuid(),
  school_id         uuid not null references public.schools(id) on delete cascade,
  book_id           uuid not null references public.library_books(id) on delete cascade,
  library_id        uuid not null references public.libraries(id) on delete restrict,

  copy_number       integer not null,
  accession_number  text,
  barcode           text,
  qr_code           text,

  location_id       uuid references public.library_locations(id) on delete set null,

  condition         text not null default 'new'
                      check (condition in ('new', 'good', 'fair', 'poor', 'damaged', 'under_repair')),
  -- 'issued' / 'reserved' / 'overdue' are set by circulation (L4), not by
  -- hand — the Add/Edit Copy screen only offers the at-rest subset.
  status            text not null default 'available'
                      check (status in (
                        'available', 'issued', 'reserved', 'overdue',
                        'lost', 'damaged', 'repair', 'archived', 'withdrawn'
                      )),

  acquisition_date  date,
  purchase_price    numeric(10, 2) check (purchase_price is null or purchase_price >= 0),
  current_value     numeric(10, 2) check (current_value is null or current_value >= 0),
  remarks           text,

  created_at        timestamptz not null default now(),
  updated_at        timestamptz not null default now(),
  unique (book_id, copy_number)
);

create unique index if not exists idx_library_book_copies_accession
  on public.library_book_copies (school_id, lower(accession_number)) where accession_number is not null;
create unique index if not exists idx_library_book_copies_barcode
  on public.library_book_copies (school_id, lower(barcode)) where barcode is not null;
create index if not exists idx_library_book_copies_book on public.library_book_copies (book_id);
create index if not exists idx_library_book_copies_library on public.library_book_copies (library_id);
create index if not exists idx_library_book_copies_location on public.library_book_copies (location_id) where location_id is not null;
create index if not exists idx_library_book_copies_status on public.library_book_copies (school_id, status);

drop trigger if exists trg_library_book_copies_touch on public.library_book_copies;
create trigger trg_library_book_copies_touch before update on public.library_book_copies
  for each row execute function public.touch_updated_at();

create or replace function public.assign_library_book_copy_defaults()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if new.copy_number is null or new.copy_number = 0 then
    select coalesce(max(copy_number), 0) + 1 into new.copy_number
      from public.library_book_copies where book_id = new.book_id;
  end if;
  if new.accession_number is null then
    new.accession_number := public.next_series_no(new.school_id, 'library_accession');
  end if;
  if new.barcode is null then
    new.barcode := public.next_series_no(new.school_id, 'library_barcode');
  end if;
  return new;
end $$;

drop trigger if exists trg_library_book_copies_defaults on public.library_book_copies;
create trigger trg_library_book_copies_defaults before insert on public.library_book_copies
  for each row execute function public.assign_library_book_copy_defaults();

/* -------------------------------------------------------------------------- */
/* 6. Catalogue view — the one query Book Search & Filters and Book 360°     */
/*    both read, so the two screens cannot disagree about a book's counts.   */
/* -------------------------------------------------------------------------- */

create or replace view public.vw_library_book_catalogue as
select
  b.id, b.school_id, b.book_code, b.title, b.subtitle, b.status,
  b.cover_image_url, b.publication_year, b.reference_only,
  b.category_id, c.name as category_name,
  b.book_type_id, bt.name as book_type_name,
  b.publisher_id, p.name as publisher_name,
  b.primary_language_id, l.name as language_name,
  b.class_id, cl.name as class_name,
  b.archived_at,
  coalesce((
    select string_agg(a.name, ', ' order by ba.sort_order)
      from public.library_book_authors ba
      join public.library_authors a on a.id = ba.author_id
     where ba.book_id = b.id
  ), '') as authors,
  coalesce((select count(*) from public.library_book_copies cp where cp.book_id = b.id), 0) as total_copies,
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

/* -------------------------------------------------------------------------- */
/* 7. Scope and RLS                                                           */
/*                                                                            */
/* library_book_authors and library_book_subjects are narrowed only by their */
/* parent book, exactly like `nurse_visit_medicines` — no scope_map row.      */
/* -------------------------------------------------------------------------- */

select public.apply_tenant_rls('library_books', 'library');
select public.apply_tenant_rls('library_book_authors', 'library');
select public.apply_tenant_rls('library_book_subjects', 'library');
select public.apply_tenant_rls('library_book_copies', 'library');

grant select on public.vw_library_book_catalogue to authenticated;

/* -------------------------------------------------------------------------- */
/* 8. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school     uuid;
  v_book_type  uuid;
  v_category   uuid;
  v_language   uuid;
  v_library    uuid;
  v_author     uuid;
  v_book       uuid;
  v_copy1      uuid;
  v_copy2      uuid;
  v_code       text;
  v_row        record;
begin
  insert into public.schools (name, code) values ('zz-probe-0207', 'zzp0207') returning id into v_school;

  insert into public.library_book_types (school_id, name) values (v_school, 'Textbook') returning id into v_book_type;
  insert into public.library_categories (school_id, name) values (v_school, 'Science') returning id into v_category;
  insert into public.library_languages (school_id, name) values (v_school, 'English') returning id into v_language;
  insert into public.libraries (school_id, library_name, library_code) values (v_school, 'Main Library', 'MAIN') returning id into v_library;
  insert into public.library_authors (school_id, name) values (v_school, 'Probe Author') returning id into v_author;

  insert into public.library_books (school_id, title, book_type_id, category_id, primary_language_id)
  values (v_school, 'Probe Book', v_book_type, v_category, v_language)
  returning id, book_code into v_book, v_code;

  if v_code is null or v_code !~ '^BOOK-\d{6}$' then
    raise exception '0207: book_code was not stamped in the expected shape, got %', coalesce(v_code, 'null');
  end if;

  insert into public.library_book_authors (school_id, book_id, author_id, role)
  values (v_school, v_book, v_author, 'main_author');

  insert into public.library_book_copies (school_id, book_id, library_id)
  values (v_school, v_book, v_library) returning id into v_copy1;
  insert into public.library_book_copies (school_id, book_id, library_id)
  values (v_school, v_book, v_library) returning id into v_copy2;

  select copy_number into v_row from public.library_book_copies where id = v_copy2;
  if v_row.copy_number <> 2 then
    raise exception '0207: second copy should be copy_number 2, got %', v_row.copy_number;
  end if;

  select accession_number, barcode into v_row
    from public.library_book_copies where id = v_copy1;
  if v_row.accession_number is null or v_row.barcode is null then
    raise exception '0207: accession_number/barcode were not stamped';
  end if;

  select * into v_row from public.vw_library_book_catalogue where id = v_book;
  if v_row.authors <> 'Probe Author' then
    raise exception '0207: catalogue view authors column wrong, got %', coalesce(v_row.authors, 'null');
  end if;
  if v_row.total_copies <> 2 or v_row.available_copies <> 2 then
    raise exception '0207: catalogue view copy counts wrong, got total=% available=%',
      v_row.total_copies, v_row.available_copies;
  end if;

  perform public.purge_school(v_school);
end $$;

notify pgrst, 'reload schema';
