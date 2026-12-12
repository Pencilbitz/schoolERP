-- =============================================================================
-- 0391 — A new school can print something on its first day
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- `document_templates` is empty for a newly created school, and nothing seeds
-- it. During end-to-end testing this was a hard stop, not a cosmetic gap: the
-- report card run refused to build with
--
--   "No report card design resolves for this class. Map one to the assessment
--    before building."
--
-- Marks could still be RELEASED to families as figures, but no card could be
-- printed, by anybody, ever, until somebody sat down and designed one. Two of
-- the four established tenants (GREEN, OAK) are in exactly that state today.
--
-- A school signing up in October and expecting to hand out report cards in
-- December has to discover this for itself.
--
-- ── What this does ─────────────────────────────────────────────────────────
-- The product already has the right machinery: `template_library` holds
-- published designs and `adoptLibraryTemplate` copies one into a school,
-- stamping `source_library_id`. Two things were missing — the library had no
-- report card at all, and nothing ran the adoption for a new tenant.
--
--   1. `is_starter` marks the designs a new school begins with. A flag rather
--      than a hardcoded list, so the platform console can change what ships
--      without another migration.
--   2. A generic report card is promoted INTO the library from the one design
--      in the estate that is exam-agnostic (DEMO's "Report Card": A4, no
--      `exam_id`, so it resolves for any assessment and any class).
--   3. `seed_school_starter_templates()` copies every active starter into a
--      school, and the create trigger calls it.
--   4. Schools that have no templates at all are backfilled.
--
-- A school still edits or replaces these — that is what the designer is for.
-- The point is that it starts from something that prints rather than from
-- nothing.
-- =============================================================================

-- ── 1. Which library designs a new school begins with ───────────────────────

alter table public.template_library
  add column if not exists is_starter boolean not null default false;

comment on column public.template_library.is_starter is
  'Copied into every newly created school by `seed_school_starter_templates()`. '
  'A school can then edit or replace it. See 0391.';


-- ── 2. A report card in the library ─────────────────────────────────────────
--
-- Promoted from the estate rather than written here: this is the design the
-- print path already produces real cards from, so it is known to render with
-- the merge fields the report-card builder emits. It is taken only if the
-- library has no report card yet, so re-running this changes nothing.

insert into public.template_library (kind, name, description, html, page_size, is_active, sort_order, is_starter)
select 'report_card',
       'Report Card — Standard (A4)',
       'Subject table with marks, grade, result and rank. Resolves for any assessment and any class; edit it under Settings → Report Card.',
       d.html,
       coalesce(d.page_size, 'A4'),
       true,
       10,
       true
  from public.document_templates d
 where d.kind = 'report_card'
   and d.exam_id is null           -- generic: not pinned to one assessment
   and d.term_id is null
   and coalesce(d.html, '') <> ''
   and not exists (select 1 from public.template_library l where l.kind = 'report_card')
 order by length(d.html) desc
 limit 1;


-- ── 3. Mark the rest of the starting set ────────────────────────────────────
--
-- One design per kind a school cannot operate without on day one: a receipt so
-- it can take money, a report card so it can publish results. Everything else
-- in the library stays available to adopt by hand — a school that wants three
-- challan copies or four identity card layouts should choose for itself rather
-- than be given one.

update public.template_library
   set is_starter = true
 where kind = 'receipt'
   and name = 'Fee Receipt — Letterhead, Full Page'
   and is_active;

update public.template_library set is_starter = true
 where kind = 'report_card' and is_active
   and id = (select id from public.template_library where kind = 'report_card' and is_active
             order by sort_order, name limit 1);


-- ── 4. Copy the starters into a school ──────────────────────────────────────

create or replace function public.seed_school_starter_templates(p_school_id uuid)
returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_added integer := 0;
begin
  insert into public.document_templates
    (school_id, kind, name, html, page_size, is_active, source_library_id)
  select p_school_id, l.kind, l.name, l.html, l.page_size, true, l.id
    from public.template_library l
   where l.is_active
     and l.is_starter
     -- Never a second copy of a kind the school already has. A school that has
     -- designed its own report card must not be handed ours underneath it.
     and not exists (
       select 1 from public.document_templates d
        where d.school_id = p_school_id and d.kind = l.kind);

  get diagnostics v_added = row_count;
  return v_added;
end $$;

revoke all on function public.seed_school_starter_templates(uuid) from public, anon, authenticated;

comment on function public.seed_school_starter_templates(uuid) is
  'Copies every active starter design from the template library into a school, '
  'skipping any kind the school already has. Safe to re-run. See 0391.';


-- ── 5. Fire it when a school is created ─────────────────────────────────────

create or replace function public.on_school_created()
returns trigger
language plpgsql
security definer
set search_path to ''
as $$
begin
  perform public.seed_school_defaults(new.id);
  perform public.seed_school_starting_roles(new.id);   -- 0388
  perform public.seed_school_starter_templates(new.id); -- 0391
  return new;
end $$;


-- ── 6. Backfill every school missing a starter kind ─────────────────────────
--
-- Not only the empty ones. The first draft of this backfill covered schools
-- with NO templates at all, and left the sharpest case behind: DEMO01 holds
-- eleven designs — admission forms, identity cards, staff letters — and neither
-- a receipt nor a report card, while having issued fifteen real receipts. It is
-- a school in daily use that cannot print either of the two documents a school
-- exists to produce.
--
-- The function adds only kinds a school does not already have, so this reaches
-- into nobody's choices: GREEN and OAK, which designed a receipt and a report
-- card of their own, are untouched.

do $$
declare
  r record;
  v_total integer := 0;
  v_n     integer;
begin
  for r in select s.id from public.schools s loop
    v_n := public.seed_school_starter_templates(r.id);
    v_total := v_total + v_n;
  end loop;
  raise notice '0391: seeded % starter template(s) across the estate', v_total;
end $$;


-- ── Self-check ──────────────────────────────────────────────────────────────
-- The state this migration exists to end: a school that cannot print a report
-- card because no design resolves for it.

do $$
declare
  v_missing int;
begin
  select count(*) into v_missing
    from public.schools s
   where not exists (
     select 1 from public.document_templates d
      where d.school_id = s.id and d.kind = 'report_card' and d.is_active
        and coalesce(d.html, '') <> '');

  if v_missing > 0 then
    raise exception '0391 incomplete: % school(s) still have no printable report card', v_missing;
  end if;
end $$;
