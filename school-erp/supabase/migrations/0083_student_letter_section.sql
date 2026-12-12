-- =============================================================================
-- 0083 — The section a letter was issued in.
--
-- `student_letters` already denormalises `class_name`, and for the right
-- reason: a bonafide certificate says the child was in Class V, and it goes on
-- saying so after they move up to VI. The section was left out, which makes the
-- register unable to answer the one question an office actually asks of it —
-- "print me what went out for V-B this term" — and makes a reissued letter
-- unable to reproduce what the original said.
--
-- ── Why old rows are left null rather than backfilled ──────────────────────
-- The only section available now is the one the child is in TODAY, which for
-- any letter older than a promotion is not the section the letter was issued
-- in. Writing today's answer into a historical row would be inventing a fact
-- that reads exactly like a recorded one. Null means "not recorded", which is
-- true, and the register prints the class alone for those rows.
-- =============================================================================

alter table public.student_letters
  add column if not exists section text;

comment on column public.student_letters.section is
  'The section the student was in when the letter was issued, alongside '
  'class_name. Null on rows issued before 0083 — not backfilled, because the '
  'section a child is in today is not the one a two-year-old letter names.';

-- The register is read filtered by type and by class, newest first. The
-- existing (school_id, created_at desc) index carries the sort; this one
-- carries the filter that the Letter Type dropdown applies to every query.
create index if not exists idx_student_letters_template
  on public.student_letters(school_id, template_id, created_at desc);

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_student  uuid;
  v_letter   uuid;
  v_section  text;
begin
  insert into public.schools (name, code) values ('zz-probe-0083', 'zzp0083')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;

  insert into public.students
    (school_id, academic_session_id, first_name, admission_no, class_name, section)
  values (v_school, v_session, 'Probe Child', 'ZZ0083', 'V', 'B')
    returning id into v_student;

  insert into public.student_letters
    (school_id, student_id, template_name, class_name, section, letter_no)
  values (v_school, v_student, 'Bonafide Certificate', 'V', 'B', 'BON/V/001')
    returning id into v_letter;

  select section into v_section from public.student_letters where id = v_letter;
  if v_section is distinct from 'B' then
    raise exception '0083: the section was not kept on the letter (got %)', v_section;
  end if;

  -- The child moves up. The letter keeps saying what it said.
  update public.students set class_name = 'VI', section = 'A' where id = v_student;

  select section into v_section from public.student_letters where id = v_letter;
  if v_section is distinct from 'B' then
    raise exception '0083: a promotion rewrote a letter that had already been issued';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0083: letter section verified, probe school removed';
end $$;

notify pgrst, 'reload schema';
