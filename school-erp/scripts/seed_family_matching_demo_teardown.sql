-- =============================================================================
-- Remove the family-matching fixture from both demo schools.
--
-- Keys on `details ->> 'seed_batch' = 'family-demo'`, which is on every row the
-- seed wrote and on nothing else. The derived matches and the decisions go with
-- their subjects by foreign key, so only the three parent tables are named
-- here.
--
-- ── The one thing that cannot simply be deleted ───────────────────────────
-- A fixture APPLICANT that somebody confirmed and then admitted has become a
-- student, and 0005 refuses to delete an enquiry that has one. That is the
-- guard doing its job, so the link is released first — the student row it
-- created is left behind on purpose, because by then it is a child on the roll
-- rather than part of a fixture, and deleting it would take its fees with it.
--
-- ── What is deliberately NOT undone ───────────────────────────────────────
-- `enable_siblings` and `enable_staff_children`. The seed switches them on; a
-- teardown that switched them off again would take the badges off every screen
-- for the school's own records too, which have nothing to do with this fixture.
-- Turn them off under Settings → Admission setup if that is what you want.
--
--   supabase db query --remote -f scripts/seed_family_matching_demo_teardown.sql
-- =============================================================================

do $$
declare
  v_code    text;
  v_school  uuid;
  v_kept    integer;
begin
 foreach v_code in array array['DEMO', 'DEMO01'] loop
  select id into v_school from public.schools where code = v_code;
  if v_school is null then
    raise notice 'No school with code % — nothing to remove.', v_code;
    continue;
  end if;

  -- Confirmed-then-admitted applicants: release the student before the delete
  -- reaches `guard_enquiry_delete`. See the note above.
  select count(*) into v_kept
    from public.admission_enquiries
   where school_id = v_school
     and details ->> 'seed_batch' = 'family-demo'
     and student_id is not null;

  if v_kept > 0 then
    raise notice '% fixture applicant(s) had been admitted — their student records are being kept.', v_kept;
    update public.admission_enquiries
       set student_id = null, outcome = null
     where school_id = v_school
       and details ->> 'seed_batch' = 'family-demo'
       and student_id is not null;
  end if;

  delete from public.admission_enquiries
   where school_id = v_school and details ->> 'seed_batch' = 'family-demo';

  delete from public.students
   where school_id = v_school and details ->> 'seed_batch' = 'family-demo';

  delete from public.staff
   where school_id = v_school and details ->> 'seed_batch' = 'family-demo';

  raise notice 'Family fixture removed for %.', v_code;
 end loop;
end $$;

select
  (select count(*) from public.admission_enquiries
    where details ->> 'seed_batch' = 'family-demo')                 as applicants_left,
  (select count(*) from public.students
    where details ->> 'seed_batch' = 'family-demo')                 as students_left,
  (select count(*) from public.staff
    where details ->> 'seed_batch' = 'family-demo')                 as staff_left;
