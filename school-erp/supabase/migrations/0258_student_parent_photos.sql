-- =============================================================================
-- 0258 — The father's face and the mother's, next to the child's.
--
-- ── What was missing ───────────────────────────────────────────────────────
-- `students.photo_url` (0004) holds the child. Nothing holds the parents, and
-- a school is asked for them constantly: the gate will not release a child to
-- an adult nobody at the gate can recognise, the ID card back carries the two
-- faces authorised to collect, and the transport register wants to know who is
-- allowed at the stop. Schools solve this today with a printed sheet in a
-- drawer at reception, which is to say they do not solve it.
--
-- ── Why two columns on `students` and not a table ──────────────────────────
-- `guardians` (0133) is keyed on phone per school precisely so one family is
-- one row across three children, and that is right for a login. It is wrong
-- for a photograph filed by admission number: the photographer hands over
-- `ADM1041_f.jpg`, which names a CHILD's father, and the school that has two
-- children of the same father expects the same face on both records. Two
-- columns beside `photo_url` keep the child's file complete on its own, read
-- by the same one query every card, letter and register already runs.
--
-- Both hold a public URL in the `student-docs` bucket, exactly like
-- `photo_url` — same bucket, same policies, same unguessable path. Nothing
-- new to grant.
--
-- ── BEHAVIOUR CHANGE ───────────────────────────────────────────────────────
-- Additive. Two nullable columns. No existing read changes shape; every
-- existing row reads null, which is what "no photograph on file" already
-- meant everywhere else.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

alter table public.students
  add column if not exists father_photo_url text,
  add column if not exists mother_photo_url text;

comment on column public.students.father_photo_url is
  'Public URL of the father''s photograph in the student-docs bucket. Loaded '
  'one at a time from the record, or in bulk from files named '
  '<admission_no>_f.<ext> — see 0258.';

comment on column public.students.mother_photo_url is
  'Public URL of the mother''s photograph in the student-docs bucket. Bulk '
  'loaded from files named <admission_no>_m.<ext> — see 0258.';

-- Which children still have no photographs on file is the question the bulk
-- loader is opened to answer, and it is asked of a whole roll at once. Partial
-- indexes so the cost is carried by the rows that are missing rather than by
-- every row on the roll.
create index if not exists idx_students_missing_photo
  on public.students (school_id, academic_session_id)
  where photo_url is null and status = 'active';

/* -------------------------------------------------------------------------- */
/* Self-verification                                                           */
/* -------------------------------------------------------------------------- */

do $$
begin
  if not exists (
    select 1 from information_schema.columns
    where table_schema = 'public' and table_name = 'students'
      and column_name in ('father_photo_url', 'mother_photo_url')
    having count(*) = 2
  ) then
    raise exception '0258 did not add both parent photo columns';
  end if;
end $$;
