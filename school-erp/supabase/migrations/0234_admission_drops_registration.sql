-- =============================================================================
-- 0234 — the pipeline goes back to four steps.
--
-- 0077 added Registration between Application and Evaluation, on the reasoning
-- that a family committing and paying is a distinct thing from having applied.
-- In use it is not: the schools running this take the fee against the
-- application, and the step became one more click on the way to the assessment
-- — a stage every record passed through and none of them stopped in.
--
-- A stage nobody stops in is worse than a missing one. It shows up as a tile on
-- Manage Admission, a colour in the stepper, a starting point on the New menu,
-- a row in every stage-wise report, and a thing to explain to each new
-- registrar. So it goes, and the pipeline is enquiry → application →
-- evaluation → confirmation.
--
-- ── This is not the same as switching it off ──────────────────────────────
-- 0078 already lets a school skip a stage, and skipping is the right tool for
-- "we do not do this". This is the other case: the stage does not exist for
-- anybody, so the column that lists skippable stages no longer offers it, the
-- CHECK no longer admits it, and `admission_stages()` — the single source of
-- what "forward" means — is four long.
--
-- ── Where the records that were sitting there go ───────────────────────────
-- Registration meant "committed, and entered for assessment". The step that
-- says that now is Evaluation, so that is where they go — forward, not back:
-- moving them to Application would tell the office to collect a form it already
-- has.
--
-- But only where the school RUNS Evaluation. A school that skips it would get
-- records parked in a stage its pipeline does not draw, which is precisely the
-- unreachable-record problem 0082 was written to stop. So the target is the
-- first stage the school actually runs, tried in order: evaluation, then
-- application, then confirmation — and each moved record carries a
-- `stage_change_reason` saying why it moved, because a record whose history
-- shows a jump nobody made is a record the office does not trust.
--
-- The stage guard is disabled for that one statement. It refuses backward moves
-- without a reason and forward moves that skip a step, and both are exactly
-- what this migration is doing on purpose, once, with the reason written down.
-- The history triggers stay ON: the move belongs in each record's history.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. Move the records that are sitting in the stage being removed            */
/* -------------------------------------------------------------------------- */

alter table public.admission_enquiries disable trigger trg_enquiry_guard;

update public.admission_enquiries e
   set status = coalesce(
         (select s.stage
            from unnest(array['evaluation', 'application', 'confirmation']) as s(stage)
           where s.stage = any (public.admission_active_stages(e.school_id))
           limit 1),
         'evaluation'),
       stage_change_reason =
         'Moved automatically: the Registration step was removed from the admission pipeline.'
 where e.status = 'registration';

alter table public.admission_enquiries enable trigger trg_enquiry_guard;

/* -------------------------------------------------------------------------- */
/* 2. The pipeline itself                                                     */
/* -------------------------------------------------------------------------- */

create or replace function public.admission_stages()
returns text[] language sql immutable set search_path = '' as $$
  select array['enquiry', 'application', 'evaluation', 'confirmation']
$$;

comment on function public.admission_stages() is
  'The admission pipeline, in order. The single source of that order: the '
  'status CHECK, the transition guard and the history logger all read it. '
  'Position in this array is what "forward" means. Four since 0234, which '
  'removed Registration — a step every record passed through and none '
  'stopped in.';

-- Re-added rather than left alone, so it is VALIDATED against every existing
-- row. If anything is still sitting at 'registration' after step 1, this
-- migration fails here rather than leaving a row no screen can render.
alter table public.admission_enquiries
  drop constraint if exists admission_enquiries_status_check;
alter table public.admission_enquiries
  add constraint admission_enquiries_status_check
  check (status = any (public.admission_stages()));

/* -------------------------------------------------------------------------- */
/* 3. The settings that named it                                              */
/* -------------------------------------------------------------------------- */

-- Stored choices are cleaned before the constraints are tightened, or the next
-- unrelated save on either card fails on a value the school cannot even see.
update public.admission_settings
   set skipped_stages = array_remove(skipped_stages, 'registration')
 where 'registration' = any (skipped_stages);

update public.admission_settings
   set entry_stages = array_remove(entry_stages, 'registration')
 where 'registration' = any (entry_stages);

alter table public.admission_settings
  drop constraint if exists admission_settings_skipped_stages_check;
alter table public.admission_settings
  add constraint admission_settings_skipped_stages_check
  check (skipped_stages <@ array['application', 'evaluation']);

-- entry_stages is checked against `admission_stages()` (0082) and therefore
-- narrowed by this migration on its own. It is re-added anyway, for the same
-- reason the status check is: to be validated against the rows that exist.
alter table public.admission_settings
  drop constraint if exists admission_settings_entry_stages_check;
alter table public.admission_settings
  add constraint admission_settings_entry_stages_check
  check (entry_stages <@ public.admission_stages() and 'enquiry' = any (entry_stages));

/* -------------------------------------------------------------------------- */
/* 4. Self-verification                                                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_id      uuid;
  v_status  text;
begin
  if public.admission_stages()
     <> array['enquiry', 'application', 'evaluation', 'confirmation'] then
    raise exception '0234: the pipeline is %', public.admission_stages();
  end if;

  if exists (select 1 from public.admission_enquiries where status = 'registration') then
    raise exception '0234: records are still sitting at the removed stage';
  end if;

  if exists (select 1 from public.admission_settings
              where 'registration' = any (skipped_stages)
                 or 'registration' = any (entry_stages)) then
    raise exception '0234: a settings row still names the removed stage';
  end if;

  insert into public.schools (name, code) values ('zz-probe-0234', 'zzp0234')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.admission_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;

  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status)
  values (v_school, v_session, 'Probe Child', 'I', 'enquiry')
    returning id into v_id;

  /* ---- The stage is refused outright now -------------------------------- */
  begin
    update public.admission_enquiries set status = 'registration' where id = v_id;
    raise exception '0234: a record was moved to the stage that no longer exists';
  exception when others then
    if sqlerrm not like '%violates check constraint%'
       and sqlerrm not like '%not a stage%'
       and sqlerrm not like '%cannot%' then raise; end if;
  end;

  /* ---- And application still leads straight to evaluation --------------- */
  update public.admission_enquiries set status = 'application' where id = v_id;
  update public.admission_enquiries set status = 'evaluation' where id = v_id;

  select status into v_status from public.admission_enquiries where id = v_id;
  if v_status <> 'evaluation' then
    raise exception '0234: application no longer leads to evaluation (record is at %)', v_status;
  end if;

  /* ---- The settings card can no longer offer it ------------------------- */
  begin
    update public.admission_settings
       set skipped_stages = array['registration'] where school_id = v_school;
    raise exception '0234: a school was allowed to skip a stage that does not exist';
  exception when others then
    if sqlerrm not like '%violates check constraint%' then raise; end if;
  end;

  perform public.purge_school(v_school);
  raise notice '0234: the pipeline is four steps, probe school removed';
end $$;

notify pgrst, 'reload schema';
