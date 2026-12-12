-- =============================================================================
-- 0339 — The result run: created, generated, published, downloaded.
--
-- ── What was missing ───────────────────────────────────────────────────────
-- Releasing results was one press. `/exams/publish` drew a row per class-
-- section with a Publish button on it, and that button did everything at once:
-- it resolved a design, it made the cards visible to families, and it left
-- behind an `exam_publications` row. There was no object in the database
-- representing "the Half Yearly cards for 6B" as a piece of the office's work,
-- so there was nowhere to stand between deciding to release and having
-- released.
--
-- That gap is where every question the office actually asks lives. Have the
-- cards been built yet? Can I look at one before four hundred parents do? Can
-- I hand the class teacher a PDF? Is it out yet, or does it go out on Friday?
-- None of those had an answer, because none of them had a row.
--
-- ── Why a run, and not more columns on `exam_publications` ─────────────────
-- A publication is a visibility fact: this class-section's results are, or are
-- not, readable by a family right now. It is unique per target by design and it
-- is what the parent portal and the print path both read. Hanging a rendering
-- pipeline off it would mean a row that is simultaneously "what parents can
-- see" and "what the render worker is doing", and the two have different
-- lifetimes — a school regenerates cards after fixing a mark without ever
-- withdrawing the release.
--
-- So the run is the office's workflow object and the publication stays the
-- visibility record. A run PUBLISHES by calling `exam_publish`, exactly as the
-- old button did, and remembers which publication came back. Nothing about how
-- families read results changes, which is the point: this adds a workflow in
-- front of the existing door rather than cutting a second one.
--
-- ── Why the PDF is stored and not rendered per download ────────────────────
-- Rendering forty cards through headless Chrome takes real seconds. The office
-- asked for the cards once; making every download pay that again is how a
-- Download button becomes a thing people stop pressing. More importantly, a
-- stored file is what makes "generated" a state that MEANS something — the
-- download is unavailable because the bytes do not exist yet, not because a
-- flag says so. A gate you can lie about is not a gate.
--
-- The stored PDF is also a stamp. `exam_publications.template_id` records which
-- design was released; this records what that design actually produced, which
-- is the thing a parent disputing a card is holding.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The run                                                                 */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_result_runs (
  id                  uuid primary key default gen_random_uuid(),
  school_id           uuid not null references public.schools(id) on delete cascade,
  -- The list is filtered by the sidebar year, and a run belongs to the session
  -- its exam belongs to. Denormalised so the list does not join through exams.
  academic_session_id uuid references public.academic_sessions(id) on delete set null,

  exam_id             uuid not null references public.exams(id) on delete cascade,
  class_id            uuid not null references public.classes(id) on delete cascade,
  -- Null means the whole class, matching `exam_publications`. A school that
  -- does not release by section must not be forced to invent one here.
  section_id          uuid references public.sections(id) on delete cascade,

  /**
   * The release window.
   *
   * `release_from` null is the case the office asked for out loud: build the
   * cards, look at them, hand the class teacher a PDF, and tell NOBODY. The run
   * sits in the list as generated-and-unreleased and no family ever learns it
   * exists.
   *
   * A date in it means the opposite — the results become visible then, and the
   * sweeper tells the families at that moment. It is passed straight to
   * `exam_publish` as `p_release_at`, which has honoured a future release since
   * 0140, so this invents no scheduling of its own.
   *
   * `release_until` is the far end: after it the card stops being readable in
   * the portal. Null means "for ever", which is what a report card usually is.
   */
  release_from        timestamptz,
  release_until       timestamptz,

  /**
   * draft      — created; nothing has been built
   * generating — the render is in flight. Download is refused here because
   *              there is nothing to download, not because a rule says so.
   * ready      — a PDF exists and can be downloaded. Not visible to families.
   * failed     — the render did not finish. `error` says why, in a sentence.
   * published  — released to families via `exam_publish`
   * withdrawn  — pulled back. The row and its PDF stay; visibility does not.
   */
  status              text not null default 'draft'
                        check (status in ('draft', 'generating', 'ready',
                                          'failed', 'published', 'withdrawn')),

  -- Which design was fetched when the cards were built. Null until generated.
  template_id         uuid references public.document_templates(id) on delete set null,
  -- The visibility record this run created, once it has published one.
  publication_id      uuid references public.exam_publications(id) on delete set null,

  /* ---- What the generate step produced ---------------------------------- */
  -- The object key in the `exam-result-cards` bucket. A signed URL is minted
  -- per download and never stored — same rule as 0256.
  file_path           text,
  file_name           text,
  file_size           integer,
  -- How many children are in the file. Read on the list, so it is not a join.
  card_count          integer not null default 0,
  -- How many were on the roll when it was built, so a partial run is visible
  -- as partial rather than looking complete at a smaller number.
  roll_count          integer not null default 0,
  generated_at        timestamptz,
  generated_by        uuid references public.profiles(id) on delete set null,
  -- Cleared on every attempt, so a stale sentence never explains a fresh run.
  error               text,

  published_at        timestamptz,
  published_by        uuid references public.profiles(id) on delete set null,

  created_by          uuid references public.profiles(id) on delete set null,
  -- Denormalised for the same reason 0256 denormalises it: the list must still
  -- say who built these cards after that person has left the school.
  created_by_name     text,

  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now(),

  -- A generated run has bytes behind it. Without this, `ready` and `published`
  -- could both be reached with a null path and the download would 404 on a
  -- button the screen had just enabled.
  constraint exam_result_runs_generated_has_file
    check (status not in ('ready', 'published') or file_path is not null),

  -- A window that closes before it opens releases nothing and reads as a typo
  -- nobody catches until the portal is empty.
  constraint exam_result_runs_window_ordered
    check (release_until is null or release_from is null or release_until > release_from)
);

/**
 * One live run per target.
 *
 * `exam_publications` is unique per (exam, class, section), so two live runs on
 * one target would be two workflows fighting over one visibility row — press
 * Publish on the older and it silently reverses the newer. Withdrawing frees
 * the target, which is how a school genuinely re-does a release.
 *
 * Two indexes because a null section is not equal to itself, exactly as 0110
 * had to split them.
 */
create unique index if not exists uq_exam_result_runs_section
  on public.exam_result_runs (exam_id, class_id, section_id)
  where section_id is not null and status <> 'withdrawn';

create unique index if not exists uq_exam_result_runs_class
  on public.exam_result_runs (exam_id, class_id)
  where section_id is null and status <> 'withdrawn';

create index if not exists idx_exam_result_runs_list
  on public.exam_result_runs (school_id, academic_session_id, created_at desc);

create index if not exists idx_exam_result_runs_exam
  on public.exam_result_runs (exam_id, status);

/**
 * The sweeper's index — the runs whose release moment has arrived.
 *
 * Partial on the status that can still open, so the scheduled-release sweep
 * reads a handful of rows rather than every run the school has ever built.
 */
create index if not exists idx_exam_result_runs_due
  on public.exam_result_runs (release_from)
  where status = 'ready' and release_from is not null;

comment on table public.exam_result_runs is
  'One row per "build and release these cards" — the office workflow in front '
  'of exam_publications. The PDF lives in the exam-result-cards bucket. See 0339.';

drop trigger if exists trg_exam_result_runs_touch on public.exam_result_runs;
create trigger trg_exam_result_runs_touch before update on public.exam_result_runs
  for each row execute function public.touch_updated_at();

/* -------------------------------------------------------------------------- */
/* 2. Row-level security                                                      */
/*                                                                            */
/* Same scope as the publication it fronts: a run follows the class and        */
/* section whose cards it builds, on the `exams` module.                       */
/* -------------------------------------------------------------------------- */

insert into iam.scope_map
  (table_name, resource_path, branch_col, department_col, class_col, section_col,
   owner_col, owner_kind, note)
values
  ('exam_result_runs', 'academics.exams', null, null, 'class_id', 'section_id', null, null,
   'A result run follows the class and section whose cards it builds.')
on conflict (table_name) do update
  set resource_path = excluded.resource_path,
      class_col     = excluded.class_col,
      section_col   = excluded.section_col,
      note          = excluded.note;

select public.apply_tenant_rls('exam_result_runs', 'exams');

/* -------------------------------------------------------------------------- */
/* 3. The bucket                                                              */
/*                                                                            */
/* Same playbook as 0256: private, objects keyed `{school_id}/{uuid}.pdf`,     */
/* the school segment re-derived from the session in the policy rather than    */
/* trusted from the path, and every reference written `objects.name` so it     */
/* cannot be shadowed (0124).                                                 */
/*                                                                            */
/* 50 MB because a class of sixty cards, each a full-page design with a school */
/* crest embedded, is a large document and the office should not discover the  */
/* ceiling on results day.                                                    */
/* -------------------------------------------------------------------------- */

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'exam-result-cards',
  'exam-result-cards',
  false,
  52428800, -- 50 MB
  array['application/pdf']
)
on conflict (id) do update set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists exam_result_cards_select on storage.objects;
create policy exam_result_cards_select on storage.objects for select to authenticated
  using (
    bucket_id = 'exam-result-cards'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('exams', false))
  );

drop policy if exists exam_result_cards_insert on storage.objects;
create policy exam_result_cards_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'exam-result-cards'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('exams', true))
  );

-- Regenerating overwrites the object at a fresh key and drops the old one, so
-- the delete grant is what keeps the bucket from growing without bound.
drop policy if exists exam_result_cards_delete on storage.objects;
create policy exam_result_cards_delete on storage.objects for delete to authenticated
  using (
    bucket_id = 'exam-result-cards'
    and (storage.foldername(objects.name))[1] = (select public.current_school_id())::text
    and (select public.can_access('exams', true))
  );

/* -------------------------------------------------------------------------- */
/* 4. Self-check                                                              */
/*                                                                            */
/* Structural only, and deliberately so. Proving the workflow end to end would */
/* mean rendering a PDF from inside a migration, which is not something the    */
/* database can do — the render lives in the application. What CAN be checked  */
/* here is that the two states which promise a downloadable file cannot be     */
/* reached without one, because that is the invariant the screen's download    */
/* button rests on.                                                           */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'exam_result_runs'
       and column_name = 'file_path')
  then
    raise exception '0339: exam_result_runs is missing file_path';
  end if;

  if not exists (select 1 from storage.buckets where id = 'exam-result-cards') then
    raise exception '0339: the exam-result-cards bucket was not created';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.exam_result_runs'::regclass
       and conname = 'exam_result_runs_generated_has_file')
  then
    raise exception '0339: a ready run could be reached with no PDF behind it';
  end if;

  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'exam_result_runs')
  then
    raise exception '0339: exam_result_runs has no RLS policy';
  end if;
end $$;
