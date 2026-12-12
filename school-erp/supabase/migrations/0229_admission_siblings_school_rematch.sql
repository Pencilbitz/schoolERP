-- =============================================================================
-- 0229 — the school-wide pass, for the two moments 0228 could not cover.
--
-- 0228 matches an admission record to the siblings already on the roll, and it
-- runs when the record is WRITTEN. That is the right trigger for the record's
-- own life, and it leaves exactly two holes — both of them at the setting, not
-- at the record:
--
--   * Switched ON. The school ticks "Find siblings already studying here" and
--     nothing happens. Every record it has was written before the setting was
--     on, so no trigger has anything to re-run; the pipeline shows no badge and
--     the office concludes the feature does not work. It would come right one
--     record at a time, as each is next edited, which is to say never for the
--     records nobody edits.
--
--   * Switched OFF. The matcher writes nothing while the setting is off, but
--     the rows it already wrote are still there, so the badges stay on the
--     screen after the school has said it does not want them. A setting that
--     cannot be un-set is worse than one that was never offered.
--
-- One function answers both, because both are the same question asked at the
-- same moment: "what should this school's records say NOW". Off, it clears; on,
-- it re-runs the matcher over every record. `match_admission_siblings` decides
-- which of the two happens — it is the copy of the rule, and this only walks
-- the rows.
--
-- ── Why a loop and not one set-based statement ─────────────────────────────
-- The matching rule lives in `match_admission_siblings` and is not simple: five
-- signals, a strength, a cap per record. Restating it as a join here would be a
-- second copy that drifts from the first, and the first is the one the trigger
-- uses on every write. A loop over some hundreds of records on a settings save
-- is cheap; two versions of "what makes a sibling" is not.
--
-- ── Why it takes no school id ──────────────────────────────────────────────
-- It acts on the caller's own school and nothing else. A parameter would be a
-- parameter somebody could pass another school's id to, and the check that it
-- was their own would then be the only thing standing between a signed-in user
-- and every family in the district.
-- =============================================================================

create or replace function public.recheck_school_admission_siblings()
returns integer language plpgsql security definer set search_path = '' as $$
declare
  v_school uuid;
  v_id     uuid;
  v_total  integer := 0;
begin
  v_school := public.current_school_id();

  if v_school is null then
    raise exception 'No school is selected.';
  end if;

  if not public.can_access('admissions', true) then
    raise exception 'You do not have permission to edit admission records.';
  end if;

  -- Not filtered by outcome or stage: a confirmed record keeps its sibling
  -- links, because the family is still the family, and the Fees tab of a record
  -- being confirmed is exactly where the concession question is asked.
  for v_id in
    select id from public.admission_enquiries where school_id = v_school
  loop
    v_total := v_total + public.match_admission_siblings(v_id);
  end loop;

  return v_total;
end $$;

comment on function public.recheck_school_admission_siblings() is
  'Re-run sibling matching over every admission record in the caller''s own '
  'school. Called when the enable_siblings setting is switched, which is the '
  'one moment every record''s answer changes at once — on, it fills them in; '
  'off, the matcher clears them. See 0229.';

revoke all on function public.recheck_school_admission_siblings() from public, anon;
grant execute on function public.recheck_school_admission_siblings() to authenticated;

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
--
-- The gate is not exercised here and cannot be: this connection has no school
-- and no grants, which is precisely what the gate refuses. What is proved is
-- the sweep itself — that switching the setting changes every record at once,
-- in both directions — by walking the same rows the function walks.
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_id      uuid;
  v_total   integer := 0;
begin
  insert into public.schools (name, code) values ('zz-probe-0229', 'zzp0229')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.admission_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;

  insert into public.students
    (school_id, academic_session_id, first_name, last_name, class_name,
     father_name, phone, status)
  values (v_school, v_session, 'Elder', 'Iyer', 'VII',
          'Anand Iyer', '9812345670', 'active');

  -- Two records taken while the setting was OFF: the case that made the sweep
  -- necessary. Neither has a link, and neither ever would on its own.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status,
     parent_name, phone)
  values (v_school, v_session, 'Younger Iyer', 'I', 'enquiry', 'Anand Iyer', '9812345670'),
         (v_school, v_session, 'Third Iyer', 'II', 'enquiry', 'Anand Iyer', '98123 45670');

  if exists (select 1 from public.admission_enquiry_siblings where school_id = v_school) then
    raise exception '0229: records were matched with the setting switched off';
  end if;

  /* ---- Switched on: every record catches up at once --------------------- */
  update public.admission_settings
     set options = coalesce(options, '{}'::jsonb) || '{"enable_siblings": true}'::jsonb
   where school_id = v_school;

  for v_id in select id from public.admission_enquiries where school_id = v_school loop
    v_total := v_total + public.match_admission_siblings(v_id);
  end loop;

  if v_total <> 2 then
    raise exception '0229: the sweep linked % records, expected both', v_total;
  end if;

  /* ---- Switched off: the screen stops claiming it ----------------------- */
  update public.admission_settings
     set options = coalesce(options, '{}'::jsonb) || '{"enable_siblings": false}'::jsonb
   where school_id = v_school;

  for v_id in select id from public.admission_enquiries where school_id = v_school loop
    perform public.match_admission_siblings(v_id);
  end loop;

  if exists (select 1 from public.admission_enquiry_siblings where school_id = v_school) then
    raise exception '0229: sibling links survived the setting being switched off';
  end if;

  perform public.purge_school(v_school);
  raise notice '0229: the school-wide sibling sweep verified, probe school removed';
end $$;

notify pgrst, 'reload schema';
