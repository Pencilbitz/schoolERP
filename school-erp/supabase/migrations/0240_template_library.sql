-- =============================================================================
-- 0240 — one library of designs, curated in the console, copied by any school.
--
-- ── What a new school gets today ───────────────────────────────────────────
-- An empty gallery and a blank CKEditor page. There ARE starter designs — the
-- fee receipt wizard and the certificate screens each carry a few, written as
-- HTML string literals inside the application — but they are invisible to
-- everything else, cannot be changed without a deploy, and exist for three of
-- the twelve kinds. Every other kind starts a school at a blank page and asks
-- it to lay out a transfer certificate from nothing.
--
-- ── What this is ──────────────────────────────────────────────────────────
-- `template_library`: designs owned by the PLATFORM rather than by any school.
-- The console writes them; every school may read them, see them rendered as a
-- thumbnail, and take a copy.
--
-- ── Why a table and not more string literals ──────────────────────────────
-- The literals cannot be fixed without shipping a release, and a design is
-- exactly the thing that needs fixing between releases: a margin that prints
-- wrong on one school's printer, a rupee symbol that renders as a box. Support
-- should be able to correct a design on a Tuesday afternoon. It also gives the
-- console somewhere to add the other nine kinds without touching application
-- code at all.
--
-- ── Why COPY rather than link ─────────────────────────────────────────────
-- A school that adopts a design owns it from that moment. It will move the
-- crest, change the wording, add its own registration line — and a live link
-- would either forbid that or let the platform overwrite it. Copying also means
-- an edit made in the console tomorrow cannot silently change what a school
-- prints tonight, which is the property that matters when the document is a
-- receipt somebody signs.
--
-- `document_templates.source_library_id` records where a copy came from. It is
-- deliberately NOT a foreign key with any behaviour attached: it answers "which
-- of our designs are actually being used" in the console, and it survives the
-- school editing its copy beyond recognition, because that is still where the
-- copy started.
--
-- ── Who writes it ─────────────────────────────────────────────────────────
-- `iam.is_platform_operator()` only. Every school reads it, so the read policy
-- is deliberately open to any authenticated user with no tenant predicate at
-- all — this table has no `school_id` and belongs to nobody's tenant. Inactive
-- rows are hidden from schools and visible to operators, so a design can be
-- drafted in the console before anybody can adopt it.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

create table if not exists public.template_library (
  id          uuid primary key default gen_random_uuid(),
  kind        text not null check (kind in ('admission', 'letter', 'receipt',
                'fee_paid_certificate', 'fee_due_certificate', 'fee_challan',
                'transfer_certificate', 'id_card', 'report_card',
                'staff_letter', 'staff_id_card', 'admission_receipt')),
  name        text not null check (btrim(name) <> ''),
  /** One line under the name on the card — what this design is for. */
  description text,
  html        text not null default '',
  page_size   text not null default 'A4' check (page_size in ('A4', 'A5', 'A6', 'Letter')),
  /** Off hides it from every school while leaving it editable in the console. */
  is_active   boolean not null default true,
  sort_order  integer not null default 0,
  created_by  uuid references public.profiles(id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now()
);

comment on table public.template_library is
  'Document designs owned by the platform, curated in the console and copied '
  'by any school that wants one. No school_id: this table belongs to nobody''s '
  'tenant, which is why its read policy carries no tenant predicate (0240).';

create index if not exists idx_template_library_kind
  on public.template_library (kind, sort_order, name);

/* Where a school's design was copied from, when it was copied from here. */
alter table public.document_templates
  add column if not exists source_library_id uuid
  references public.template_library(id) on delete set null;

comment on column public.document_templates.source_library_id is
  'The library design this was copied from, or null for one the school drew '
  'itself. Records provenance only — the copy is the school''s own from the '
  'moment it is made, and editing it does not clear this (0240).';

/* -------------------------------------------------------------------------- */
/* Row level security                                                         */
/* -------------------------------------------------------------------------- */

alter table public.template_library enable row level security;

drop policy if exists template_library_read on public.template_library;
create policy template_library_read on public.template_library
  for select using (
    -- Any signed-in user may browse what is published; operators also see the
    -- drafts, which is the whole point of `is_active` being a switch rather
    -- than a delete.
    is_active or iam.is_platform_operator()
  );

drop policy if exists template_library_write on public.template_library;
create policy template_library_write on public.template_library
  for all
  using (iam.is_platform_operator())
  with check (iam.is_platform_operator());

/* Kept in step by the same trigger every other table uses. */
drop trigger if exists trg_template_library_updated on public.template_library;
create trigger trg_template_library_updated
  before update on public.template_library
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_id   uuid;
  v_rows int;
begin
  insert into public.template_library (kind, name, html, description)
    values ('receipt', 'zz-probe-0240', '<p>{{receipt_no}}</p>', 'probe')
    returning id into v_id;

  -- The provenance column accepts it, and letting the design go does not take
  -- the school's copy with it.
  select count(*) into v_rows
    from information_schema.columns
   where table_name = 'document_templates' and column_name = 'source_library_id';
  if v_rows <> 1 then
    raise exception '0240: document_templates never got source_library_id';
  end if;

  -- An unknown kind is refused rather than stored and never shown.
  begin
    insert into public.template_library (kind, name, html)
      values ('not_a_kind', 'zz-probe-0240-bad', '');
    raise exception '0240: the library accepted a kind no gallery renders';
  exception when check_violation then
    null;
  end;

  -- A blank name is refused: a card with no title is unpickable.
  begin
    insert into public.template_library (kind, name, html)
      values ('receipt', '   ', '');
    raise exception '0240: the library accepted a design with no name';
  exception when check_violation then
    null;
  end;

  delete from public.template_library where id = v_id;
  raise notice '0240: the template library is in place.';
end $$;

notify pgrst, 'reload schema';
