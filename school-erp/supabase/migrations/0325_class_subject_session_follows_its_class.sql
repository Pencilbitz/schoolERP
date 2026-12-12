-- =============================================================================
-- 0325 — AN ALLOCATION'S YEAR IS ITS CLASS'S YEAR.
--
-- `class_subjects.academic_session_id` records which year a class takes a
-- subject in. It is also completely determined by `class_id`: a class row
-- belongs to exactly one session (`classes.academic_session_id`, NOT NULL on
-- every row in this database), so an allocation cannot be in a year its class
-- is not in.
--
-- A column that is both stored and derivable is a column that can disagree with
-- itself, and on 2026-09-05 it did. Every one of DEMO's 17 allocations carried
-- the 2027-2028 session while the classes they hang off sit in 2026-2027:
--
--     class_subjects.academic_session_id = 85f46f1e…  (2027-2028, inactive)
--     classes.academic_session_id        = 047fbed6…  (2026-2027, ACTIVE)
--
-- ── What that broke, and why nobody noticed ─────────────────────────────────
-- Three readers filter allocations by this column, and all three quietly
-- returned nothing for the year the school is actually working in:
--
--   * /exams/[id]/setup          — the subject picker was empty on a class
--                                  that plainly has eleven subjects
--   * /exams/[id]                — the whole-paper ("legacy") subject list
--   * staff dashboard analytics  — weekly period load counted zero
--
-- None of them errors. An empty picker reads as "this class has no subjects
-- yet", which is a sentence about the school's setup rather than about a
-- mismatched foreign key, so it sends somebody to go and add subjects that are
-- already there.
--
-- DEMO01's 118 allocations were all correct, which is why the seeded tenant
-- every test signs into never showed it.
--
-- ── Why a trigger rather than three query rewrites ──────────────────────────
-- The queries are not wrong. `where academic_session_id = <this year>` is the
-- obvious, cheap and correct way to ask the question — it was the DATA that
-- lied. Rewriting each reader to join through `classes` would make three
-- queries slower to hide one broken invariant, and would leave the fourth
-- reader (the one nobody has written yet) still exposed.
--
-- So the invariant is enforced where it belongs. After this, the column can be
-- trusted, and every existing filter is correct as written.
-- =============================================================================

create or replace function public.class_subject_session_follows_class()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_session uuid;
begin
  select c.academic_session_id into v_session
    from public.classes c where c.id = new.class_id;

  if v_session is null then
    raise exception 'That class does not belong to an academic year'
      using hint = 'Every class is created inside a session; this one appears not to be.';
  end if;

  /**
   * Corrected silently rather than refused.
   *
   * A caller passing the wrong year is not doing anything wrong — the New
   * Subject dialog quite reasonably sends "the year I am looking at", and the
   * class is the authority on which year that allocation is actually in. There
   * is exactly one right answer and it is already known here, so raising would
   * only make somebody type it again.
   *
   * The one case worth an exception is above: a class with no year at all,
   * which no row in this database has and which nothing downstream can handle.
   */
  new.academic_session_id := v_session;
  return new;
end $$;

comment on function public.class_subject_session_follows_class() is
  'Keeps class_subjects.academic_session_id equal to its class''s session '
  '(0325). The column is derivable from class_id, and when the two disagreed '
  'every screen filtering allocations by year came up empty on a class that '
  'plainly had subjects.';

drop trigger if exists class_subjects_session_follows_class on public.class_subjects;
create trigger class_subjects_session_follows_class
  before insert or update of class_id, academic_session_id on public.class_subjects
  for each row execute function public.class_subject_session_follows_class();

-- -----------------------------------------------------------------------------
-- The one-time correction.
--
-- Touches only rows that actually disagree, so a re-run is a no-op and the
-- `updated_at` of correct rows is left alone.
-- -----------------------------------------------------------------------------

update public.class_subjects cs
   set academic_session_id = c.academic_session_id
  from public.classes c
 where c.id = cs.class_id
   and cs.academic_session_id is distinct from c.academic_session_id;

notify pgrst, 'reload schema';

-- =============================================================================
-- Self-verification.
-- =============================================================================

do $$
declare
  v_school  uuid;
  v_session uuid;
  v_other   uuid;
  v_class   uuid;
  v_subject uuid;
  v_alloc   uuid;
  v_got     uuid;
  v_bad     int;
begin
  ---------------------------------------------------------------------------
  -- Nothing anywhere disagrees any more. This is the whole point.
  ---------------------------------------------------------------------------
  select count(*) into v_bad
    from public.class_subjects cs
    join public.classes c on c.id = cs.class_id
   where cs.academic_session_id is distinct from c.academic_session_id;

  if v_bad > 0 then
    raise exception '0325: % allocation(s) still disagree with their class', v_bad;
  end if;

  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0325: no school — trigger created, backfill verified, behaviour unverified';
    return;
  end if;

  select c.id, c.academic_session_id into v_class, v_session
    from public.classes c where c.school_id = v_school order by c.sort_order limit 1;
  if v_class is null then
    raise notice '0325: no class — behaviour unverified';
    return;
  end if;

  -- Any OTHER session, so the trigger has something wrong to correct.
  select id into v_other
    from public.academic_sessions
   where school_id = v_school and id <> v_session
   limit 1;

  insert into public.subjects (school_id, name, code, subject_type)
  values (v_school, '0325 verification', 'V325', 'core')
  returning id into v_subject;

  ---------------------------------------------------------------------------
  -- An insert naming the WRONG year is corrected to the class's own.
  ---------------------------------------------------------------------------
  insert into public.class_subjects (school_id, academic_session_id, class_id, subject_id)
  values (v_school, coalesce(v_other, v_session), v_class, v_subject)
  returning id, academic_session_id into v_alloc, v_got;

  if v_got is distinct from v_session then
    raise exception '0325: an insert kept the wrong year — got %, class is in %', v_got, v_session;
  end if;

  ---------------------------------------------------------------------------
  -- ...and so is an update that tries to move it.
  ---------------------------------------------------------------------------
  if v_other is not null then
    update public.class_subjects set academic_session_id = v_other where id = v_alloc;

    select academic_session_id into v_got from public.class_subjects where id = v_alloc;
    if v_got is distinct from v_session then
      raise exception '0325: an update moved an allocation out of its class''s year';
    end if;
  end if;

  ---------------------------------------------------------------------------
  -- A NULL is filled in rather than stored, so the filters can rely on it.
  ---------------------------------------------------------------------------
  update public.class_subjects set academic_session_id = null where id = v_alloc;

  select academic_session_id into v_got from public.class_subjects where id = v_alloc;
  if v_got is distinct from v_session then
    raise exception '0325: a null was stored instead of being filled from the class';
  end if;

  delete from public.class_subjects where id = v_alloc;
  delete from public.subjects where id = v_subject;

  raise notice '0325: verified — nothing disagrees, and insert, update and null are all corrected to the class''s year';
end $$;

notify pgrst, 'reload schema';
