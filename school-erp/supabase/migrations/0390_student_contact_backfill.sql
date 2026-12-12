-- =============================================================================
-- 0390 — The family's number, onto the column the screens actually read
--
-- The admission form captures the father's, mother's and guardian's mobiles
-- into the `details` bag. Every screen that SHOWS a contact number reads the
-- columns instead — the roll, the CSV export and the fee counter all resolve
-- `guardian_phone ?? phone` — and the form never wrote either. So a child
-- admitted through the form with a mobile typed in showed an em dash on the
-- roll and "No number on file" at the fee counter, which is the screen somebody
-- is looking at when they are about to ring the family about an overdue bill.
--
-- `createStudent`/`updateStudent` now carry it across on save. This does the
-- same for the records already on file, which would otherwise stay blank until
-- somebody happened to re-save them one by one.
--
-- Only ever FILLS A BLANK, and never overwrites: a number the office typed
-- straight into the field is the office's, and this is not a sync.
-- =============================================================================

with filled as (
  update public.students s
     set phone = coalesce(
           nullif(btrim(s.details ->> 'father_mobile'), ''),
           nullif(btrim(s.details ->> 'mother_mobile'), '')
         )
   where s.phone is null
     and coalesce(
           nullif(btrim(s.details ->> 'father_mobile'), ''),
           nullif(btrim(s.details ->> 'mother_mobile'), '')
         ) is not null
  returning 1
)
select count(*) as students_given_a_phone from filled;

with filled as (
  update public.students s
     set guardian_phone = nullif(btrim(s.details ->> 'guardian_mobile'), '')
   where s.guardian_phone is null
     and nullif(btrim(s.details ->> 'guardian_mobile'), '') is not null
  returning 1
)
select count(*) as students_given_a_guardian_phone from filled;

-- What is left is a record that genuinely has no number anywhere, which is an
-- office task rather than a bug: somebody has to ask the family for one.
select count(*) as still_without_any_number
  from public.students
 where phone is null
   and guardian_phone is null
   and nullif(btrim(details ->> 'father_mobile'), '') is null
   and nullif(btrim(details ->> 'mother_mobile'), '') is null
   and nullif(btrim(details ->> 'guardian_mobile'), '') is null;
