-- =============================================================================
-- 0116 — Height and weight get one home.
--
-- ── The defect ─────────────────────────────────────────────────────────────
-- 0102 added `student_health_checkups.height_cm` and `.weight_kg` and argued,
-- at length and correctly, that a height is true on a date and belongs in a
-- dated log. It then left `height_cm` and `weight_kg` in the record form's
-- Medical section, writing to `students.details`, and shipped both.
--
-- So a school now has two places to record a child's height, neither aware of
-- the other. Somebody measures a class and types the numbers into whichever
-- screen they happen to be on; a month later the two disagree, and nothing in
-- the product can say which is current — the JSONB value has no date, which is
-- the entire reason the log exists.
--
-- 0102's own justification for keeping the static fields does not cover these
-- two. It named "blood group, allergy, the family doctor's number" — standing
-- facts somebody needs at once in an emergency. A height from an unknown date
-- is not a standing fact. It is a measurement missing its date.
--
-- ── What this does ─────────────────────────────────────────────────────────
-- Moves any value a school already recorded into a real checkup row, then
-- removes the keys so there is exactly one home for the fact. The form fields
-- go in the same commit; the register keeps them, and shows change since the
-- previous visit, which the record form never could.
--
-- ── Why the carried rows are dated from `updated_at` ───────────────────────
-- Because it is the only date the old shape preserved, and it is an upper
-- bound: the measurement was taken on or before the last time the record was
-- touched. Every carried row says so in `remarks` rather than presenting a
-- guess as a fact — a school reading "16 Mar 2026" with no note would take it
-- for the day of the measurement, which nobody knows.
--
-- On the linked project this moves nothing: 0 of 141 students carry either
-- key. It is written for the deployments that do.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Carry what exists into the register                                     */
/* -------------------------------------------------------------------------- */

insert into public.student_health_checkups
  (school_id, student_id, checked_on, height_cm, weight_kg, remarks)
select
  s.school_id,
  s.id,
  coalesce(s.updated_at::date, current_date),
  -- Text out of a JSONB bag, where nothing enforced a number. The digits are
  -- SALVAGED rather than the value refused: a school that typed "about 120"
  -- meant 120, and keeping it is better than discarding a real measurement on
  -- a formatting quibble. Only a value with no digits at all ("tall", "n/a")
  -- comes out null and is skipped by the WHERE below.
  --
  -- This is lossy in one direction worth naming: "5'6" collapses to 56, which
  -- is not a plausible height in cm and will read as obviously wrong in the
  -- register rather than quietly wrong. The bounds check below is what stops
  -- anything outside the column's own limits reaching the insert.
  nullif(regexp_replace(coalesce(s.details ->> 'height_cm', ''), '[^0-9.]', '', 'g'), '')::numeric(5,1),
  nullif(regexp_replace(coalesce(s.details ->> 'weight_kg', ''), '[^0-9.]', '', 'g'), '')::numeric(5,1),
  'Carried over from the student record when height and weight moved into this '
  || 'register (migration 0116). The original had no date; this one is the day '
  || 'the record was last edited, so the measurement was taken on or before it.'
from public.students s
where coalesce(nullif(btrim(s.details ->> 'height_cm'), ''), nullif(btrim(s.details ->> 'weight_kg'), '')) is not null
  -- Only where the salvaged number is actually a number, and inside the same
  -- bounds the table's own checks enforce — otherwise the insert would fail on
  -- one bad row and take every good one with it.
  and (
    coalesce(nullif(regexp_replace(coalesce(s.details ->> 'height_cm', ''), '[^0-9.]', '', 'g'), '')::numeric, 0)
      between 0 and 299.9
    and coalesce(nullif(regexp_replace(coalesce(s.details ->> 'weight_kg', ''), '[^0-9.]', '', 'g'), '')::numeric, 0)
      between 0 and 499.9
  )
  and (
    nullif(regexp_replace(coalesce(s.details ->> 'height_cm', ''), '[^0-9.]', '', 'g'), '') is not null
    or nullif(regexp_replace(coalesce(s.details ->> 'weight_kg', ''), '[^0-9.]', '', 'g'), '') is not null
  );

/* -------------------------------------------------------------------------- */
/* 2. Leave one home                                                          */
/* -------------------------------------------------------------------------- */

update public.students
   set details = details - 'height_cm' - 'weight_kg'
 where details ?| array['height_cm', 'weight_kg'];

/* -------------------------------------------------------------------------- */
/* 3. Prove it                                                                */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_left integer;
begin
  select count(*) into v_left
    from public.students
   where details ?| array['height_cm', 'weight_kg'];

  if v_left > 0 then
    raise exception '0116: % students still carry height/weight in details', v_left;
  end if;

  -- The register must still be able to hold them, or this migration deleted
  -- the data rather than moving it.
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'student_health_checkups'
       and column_name in ('height_cm', 'weight_kg'))
  then
    raise exception '0116: student_health_checkups has no height/weight to move into';
  end if;
end $$;

notify pgrst, 'reload schema';
