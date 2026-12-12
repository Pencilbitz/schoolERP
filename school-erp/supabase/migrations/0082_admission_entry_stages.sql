-- =============================================================================
-- 0082 — Where a record is allowed to start.
--
-- Every admission record has begun life at `enquiry`, because that is the only
-- stage the New button has ever created one at. For a school that runs the full
-- pipeline that is right: a family walks in, an enquiry is taken, and it grows
-- into an application.
--
-- It is wrong for the office that is handed a completed application form over
-- the counter, or that admits a child directly in the middle of a session.
-- Those records have to be typed in as an enquiry and then clicked forward
-- through stages nobody performed, which leaves a history saying the school did
-- work it never did — and staff who learn that the stages are a formality.
--
-- ── The setting, and why it is a list rather than a switch ─────────────────
-- "Allow direct entry" as a single switch answers the wrong question: a school
-- that takes completed applications at the counter has no wish to let anybody
-- create a record already sitting in Evaluation. So the school names the stages
-- a record may START at, and every screen that offers to add one offers exactly
-- those.
--
-- `enquiry` is always one of them, and the CHECK says so: a pipeline a record
-- cannot begin at is a pipeline nothing enters.
--
-- ── A stage the school does not run cannot be a starting point ─────────────
-- Derived rather than constrained. `admission_entry_stages()` intersects the
-- school's list with the stages it actually runs (0078), so switching a stage
-- off never fails because it was also a starting point, and switching it back
-- on restores the starting point the school had chosen. The alternative — a
-- cross-column CHECK — would refuse an unrelated save on the Stages card and
-- make the school delete a preference to get their save through.
--
-- This also closes a hole 0078 left open: its guard only ever ran on UPDATE, so
-- nothing stopped an INSERT landing straight in a stage the school had switched
-- off — a record in a stage the pipeline does not draw, present in the table
-- and reachable by nothing.
--
-- ── What this deliberately does NOT do ─────────────────────────────────────
-- The conditions in 0079 — fee taken, documents in, marks entered — are rules
-- about a stage CHANGE, and a record that starts at a stage has not changed
-- stage. They are not applied to it, and they cannot be: there is no record to
-- hang a receipt or a document on until the insert has happened.
--
-- That is a real consequence of switching a later stage on here, and it is
-- stated on the settings card in those words rather than left for a school to
-- discover from a record that walked past a rule they believed was universal.
-- =============================================================================

alter table public.admission_settings
  add column if not exists entry_stages text[] not null default array['enquiry'];

comment on column public.admission_settings.entry_stages is
  'The stages a NEW record may be created at. Always contains enquiry — see '
  '0082. A stage listed here that the school does not run is ignored rather '
  'than refused, so switching a stage off and on again keeps this choice.';

alter table public.admission_settings
  drop constraint if exists admission_settings_entry_stages_check;
alter table public.admission_settings
  add constraint admission_settings_entry_stages_check
  check (entry_stages <@ public.admission_stages() and 'enquiry' = any (entry_stages));

/* -------------------------------------------------------------------------- */
/* The stages a given school may start a record at, in pipeline order         */
/* -------------------------------------------------------------------------- */

create or replace function public.admission_entry_stages(p_school_id uuid)
returns text[] language sql stable set search_path = '' as $$
  select coalesce(
    (select array_agg(s.stage order by s.ord)
       from unnest(public.admission_stages()) with ordinality as s(stage, ord)
      where s.stage = any (public.admission_active_stages(p_school_id))
        and s.stage = any (
          coalesce((select a.entry_stages
                      from public.admission_settings a
                     where a.school_id = p_school_id),
                   array['enquiry']))),
    array['enquiry'])
$$;

comment on function public.admission_entry_stages(uuid) is
  'The stages this school may create a record at, in pipeline order: its '
  'chosen list, intersected with the stages it actually runs. A school with no '
  'settings row starts records at the enquiry, as every school did before 0082.';

revoke all on function public.admission_entry_stages(uuid) from public, anon;
grant execute on function public.admission_entry_stages(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* A record cannot be created at a stage the school does not start records at */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_enquiry_entry_stage()
returns trigger language plpgsql set search_path = '' as $$
begin
  if not (new.status = any (public.admission_entry_stages(new.school_id))) then
    raise exception
      'A new admission record cannot be created at the % stage.', new.status
      using hint = 'Settings -> Admission setup -> Where a record starts decides this. '
                   'Create the record at a stage listed there and move it on, or add this stage to that list.';
  end if;
  return new;
end $$;

-- Named to sort before `trg_enquiry_numbers`, which is what decides the order
-- two BEFORE INSERT triggers on the same table run in. The refusal therefore
-- happens before a number is drawn from the school's sequence — the rollback
-- would return it either way, but a guard that runs after the work it is
-- guarding is a guard waiting to be moved.
drop trigger if exists trg_enquiry_entry_stage on public.admission_enquiries;
create trigger trg_enquiry_entry_stage
  before insert on public.admission_enquiries
  for each row execute function public.guard_enquiry_entry_stage();

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_id      uuid;
begin
  insert into public.schools (name, code) values ('zz-probe-0082', 'zzp0082')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  -- A trigger on `schools` already creates this row; do not assume either way.
  insert into public.admission_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;

  -- Nothing configured: records begin where they always have, and nowhere else.
  if public.admission_entry_stages(v_school) <> array['enquiry'] then
    raise exception '0082: a school that has configured nothing starts records at %',
      public.admission_entry_stages(v_school);
  end if;

  begin
    insert into public.admission_enquiries
      (school_id, academic_session_id, student_name, class_applied, status)
    values (v_school, v_session, 'Probe Child', 'I', 'application');
    raise exception '0082: a record was created straight at application with that stage not offered';
  exception when others then
    if sqlerrm not like '%cannot be created at%' then raise; end if;
  end;

  -- The enquiry itself is never refused.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status)
  values (v_school, v_session, 'Probe Walk-in', 'I', 'enquiry');

  /* ---- Switched on for the application stage --------------------------- */
  update public.admission_settings
     set entry_stages = array['enquiry', 'application']
   where school_id = v_school;

  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status)
  values (v_school, v_session, 'Probe Applicant', 'I', 'application')
    returning id into v_id;

  -- 0005 assigns the application number on insert whenever the record does not
  -- start at the enquiry. A record created as an application must therefore
  -- carry one from the moment it exists, not from the first time it is moved.
  if (select application_no from public.admission_enquiries where id = v_id) is null then
    raise exception '0082: a record created at the application stage has no application number';
  end if;

  /* ---- A stage the school does not run is not a starting point ---------- */
  update public.admission_settings
     set entry_stages = array['enquiry', 'application', 'evaluation'],
         skipped_stages = array['evaluation']
   where school_id = v_school;

  if 'evaluation' = any (public.admission_entry_stages(v_school)) then
    raise exception '0082: a stage the school does not run was offered as a starting point';
  end if;

  begin
    insert into public.admission_enquiries
      (school_id, academic_session_id, student_name, class_applied, status)
    values (v_school, v_session, 'Probe Candidate', 'I', 'evaluation');
    raise exception '0082: a record was created in a stage the school does not run';
  exception when others then
    if sqlerrm not like '%cannot be created at%' then raise; end if;
  end;

  -- Switching the stage back on restores the choice rather than losing it.
  update public.admission_settings set skipped_stages = '{}' where school_id = v_school;
  if not ('evaluation' = any (public.admission_entry_stages(v_school))) then
    raise exception '0082: switching a stage back on did not restore it as a starting point';
  end if;

  /* ---- The enquiry can never be taken away ------------------------------ */
  begin
    update public.admission_settings
       set entry_stages = array['application'] where school_id = v_school;
    raise exception '0082: enquiry was removed from the stages a record may start at';
  exception when others then
    if sqlerrm not like '%violates check constraint%' then raise; end if;
  end;

  delete from public.schools where id = v_school;
  raise notice '0082: entry stages verified, probe school removed';
end $$;

notify pgrst, 'reload schema';
