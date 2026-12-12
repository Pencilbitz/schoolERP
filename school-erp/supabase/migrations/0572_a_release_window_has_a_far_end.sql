/**
 * The far end of a release window — 0572.
 *
 * ── The defect ────────────────────────────────────────────────────────────
 * `exam_result_runs.release_until` has existed since 0339 and its own column
 * comment says what it is for: "after it the card stops being readable in the
 * portal". Nothing has ever read it. Not `exam_result_published()`, which is
 * the single owner of whether a family may see a card; not the portal; not the
 * print path. The column was written, shown on the publish screen, and
 * believed by nobody downstream.
 *
 * So a school that set a closing date got:
 *
 *   - a run whose row said "Closed — Ended 31 Jan" (`access()` in
 *     `result-run-panel.tsx` reads the column and words it confidently), and
 *   - a parent portal that went on serving the card for ever.
 *
 * The screen was telling the office the opposite of what the database was
 * telling the families, which is the worst shape a permission can take: it is
 * not a missing feature, it is a false assurance. A school that opens results
 * for a fortnight around a parents' evening believed they had closed.
 *
 * ── Why the end lives on the publication, not on the run ──────────────────
 * Because visibility already has an owner, and 0339 wrote that rule down: "the
 * run holds the workflow and the publication holds the truth." A run is one
 * office's piece of work; a publication is the record every reader consults —
 * `exam_result_published()`, the portal's RLS, the print path, the sweeper.
 * Teaching the visibility function to reach into `exam_result_runs` would make
 * a workflow table authoritative over a permission, and would answer nothing
 * for a release made through `/exams/<id>/publish`, which creates a publication
 * and no run at all.
 *
 * So the column is added where `release_at` already is, and both ends of the
 * window are read in the same expression.
 *
 * ── Why `exam_publish` is replaced rather than overloaded ─────────────────
 * 0140 dropped its own six-argument form for exactly this reason and recorded
 * why: with both signatures present the new parameter "would look optional
 * forever", and a caller that had not learned about it would silently keep the
 * old behaviour. Its self-check asserts there is exactly ONE `exam_publish` in
 * the schema, and that check is kept true here. The new argument carries a
 * default, so the two callers that do not set a window — `publishResults` and
 * the withdraw path — resolve against the new function unchanged.
 */

/* -------------------------------------------------------------------------- */
/* 1. The column                                                              */
/* -------------------------------------------------------------------------- */

alter table public.exam_publications
  add column if not exists release_until timestamptz;

comment on column public.exam_publications.release_until is
  'When the card stops being readable in the parent portal. Null means for '
  'ever, which is what a report card usually is. Read by '
  'exam_result_published() alongside release_at.';

/*
  A window that closes before it opens releases nothing, and reads as a typo
  nobody catches until the portal is empty. The run table has carried the same
  constraint since 0339; this is the publication's copy of it.

  `release_at is null` is explicitly allowed on the left of the window: an
  immediate release with a closing date is a real intention ("out now, gone
  after the holidays"), and "now" is written as an absent start everywhere else
  in this module.
*/
do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conname = 'exam_publications_window_ordered'
       and conrelid = 'public.exam_publications'::regclass
  ) then
    alter table public.exam_publications
      add constraint exam_publications_window_ordered
      check (release_until is null
             or release_at is null
             or release_until > release_at);
  end if;
end $$;

/* -------------------------------------------------------------------------- */
/* 2. The reader                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Whether this child's card is readable by their family RIGHT NOW.
 *
 * Three conditions, and the two new words are the third: the publication says
 * published, the window has opened, and the window has not closed. Every other
 * line is 0140's, including the ordering that lets a section's own row beat the
 * whole-class one — see `publish-targets.ts` for what happens when a reader
 * forgets it.
 */
create or replace function public.exam_result_published(p_exam_id uuid, p_student_id uuid)
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(
    (select p.status = 'published'
              and (p.release_at is null or p.release_at <= now())
              and (p.release_until is null or p.release_until > now())
       from public.exam_publications p
       join public.students s on s.id = p_student_id
      where p.exam_id = p_exam_id
        and p.class_id = s.class_id
        and (p.section_id = s.section_id or p.section_id is null)
      order by (p.section_id is not null) desc
      limit 1),
    false)
$$;

/* -------------------------------------------------------------------------- */
/* 3. The writer                                                              */
/* -------------------------------------------------------------------------- */

create or replace function public.exam_publish(
  p_exam_id       uuid,
  p_class_id      uuid,
  p_section_id    uuid default null,
  p_publish       boolean default true,
  p_reason        text default null,
  p_template_id   uuid default null,
  p_release_at    timestamptz default null,
  p_release_until timestamptz default null
)
returns uuid language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid := public.current_school_id();
  v_status text;
  v_id     uuid;
begin
  if v_school is null then
    raise exception 'No tenant context';
  end if;
  if not public.can_access('exams', true) then
    raise exception 'Not permitted to publish results';
  end if;

  select e.status into v_status
    from public.exams e where e.id = p_exam_id and e.school_id = v_school;

  if v_status is null then
    raise exception 'That exam no longer exists.';
  end if;

  if p_publish and v_status in ('draft', 'open') then
    raise exception
      'Marks are still being entered. Close entry on this exam before releasing results.';
  end if;

  -- A release scheduled for last Tuesday is somebody mistyping a date, and it
  -- would go live the instant it was saved with no way to tell it apart from a
  -- deliberate immediate release. Leaving the field empty is how you say "now".
  if p_publish and p_release_at is not null and p_release_at < now() - interval '5 minutes' then
    raise exception 'That release time has already passed. Leave it empty to release now.';
  end if;

  -- The mirror, and it is the more dangerous of the two: a closing date in the
  -- past writes a publication that says `published` and shows nobody anything.
  -- The office would read "Published" on its own screen and the families would
  -- see an empty portal, with no error anywhere between them.
  if p_publish and p_release_until is not null and p_release_until <= now() then
    raise exception
      'That closing date has already passed, so no family would ever see the cards.';
  end if;

  if p_publish and p_release_until is not null and p_release_at is not null
     and p_release_until <= p_release_at then
    raise exception 'The results cannot stop being readable before they open.';
  end if;

  select p.id into v_id
    from public.exam_publications p
   where p.exam_id = p_exam_id
     and p.class_id = p_class_id
     and p.section_id is not distinct from p_section_id;

  if v_id is null then
    insert into public.exam_publications
      (school_id, exam_id, class_id, section_id, template_id, status,
       published_by, published_at, reason, release_at, release_until)
    values
      (v_school, p_exam_id, p_class_id, p_section_id, p_template_id,
       case when p_publish then 'published' else 'unpublished' end,
       auth.uid(), now(), p_reason,
       case when p_publish then p_release_at end,
       case when p_publish then p_release_until end)
    returning id into v_id;
  elsif p_publish then
    update public.exam_publications
       set status = 'published', published_by = auth.uid(), published_at = now(),
           reason = p_reason, template_id = coalesce(p_template_id, template_id),
           release_at = p_release_at,
           release_until = p_release_until,
           unpublished_by = null, unpublished_at = null, notified_at = null
     where id = v_id;
  else
    update public.exam_publications
       set status = 'unpublished', unpublished_by = auth.uid(),
           unpublished_at = now(), reason = p_reason
     where id = v_id;
  end if;

  return v_id;
end $$;

-- 0140's seven-argument form goes, for the reason 0140 gave when it dropped
-- 0110's six-argument one: two signatures make the new parameter look optional
-- for ever, and its own self-check asserts there is exactly one.
drop function if exists public.exam_publish(uuid, uuid, uuid, boolean, text, uuid, timestamptz);

revoke all on function
  public.exam_publish(uuid, uuid, uuid, boolean, text, uuid, timestamptz, timestamptz)
  from public, anon;
grant execute on function
  public.exam_publish(uuid, uuid, uuid, boolean, text, uuid, timestamptz, timestamptz)
  to authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Self-check                                                              */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_count int;
begin
  -- The column exists and the reader actually mentions it. A function body that
  -- compiles says nothing about whether the new condition reached it.
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'exam_publications'
       and column_name = 'release_until'
  ) then
    raise exception '0572: exam_publications.release_until was not added';
  end if;

  if (select prosrc from pg_proc
       where proname = 'exam_result_published'
         and pronamespace = 'public'::regnamespace) not like '%release_until%' then
    raise exception '0572: exam_result_published does not read the closing date';
  end if;

  -- Exactly one exam_publish, as 0140 requires, and it takes the far end.
  select count(*) into v_count from pg_proc
   where proname = 'exam_publish' and pronamespace = 'public'::regnamespace;
  if v_count <> 1 then
    raise exception '0572: exam_publish is overloaded (% found) - the old signature survives', v_count;
  end if;

  if not exists (
    select 1 from pg_proc
     where proname = 'exam_publish' and pronamespace = 'public'::regnamespace
       and pronargs = 8
  ) then
    raise exception '0572: exam_publish did not gain p_release_until';
  end if;

  if not exists (
    select 1 from pg_constraint
     where conname = 'exam_publications_window_ordered'
       and conrelid = 'public.exam_publications'::regclass
  ) then
    raise exception '0572: the window ordering constraint was not added';
  end if;
end $$;
