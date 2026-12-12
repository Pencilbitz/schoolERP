-- =============================================================================
-- 0078 — Stages a school does not use.
--
-- Not every school runs all five. A school with no entrance test has no
-- Evaluation; one that takes walk-ins straight to a registration fee has no
-- separate Application. Until now the pipeline was the same five steps for
-- everyone, so those schools clicked a record through a stage that meant
-- nothing to them — and a stage everybody skips is worse than no stage, because
-- the counts on it are noise that still has to be read.
--
-- ── Two stages cannot be switched off ──────────────────────────────────────
-- `enquiry`, because every record is created there and there is nowhere else
-- for a new one to land. `confirmation`, because that is where the student
-- record is made — a pipeline that can be configured to have no end can be
-- configured to never admit anybody. The three in between are the school's
-- choice.
--
-- ── The rule that matters: you cannot switch off an occupied stage ─────────
-- The obvious implementation lets a school skip whatever it likes and leaves
-- existing records where they are. Then a record sits in Evaluation, the
-- Evaluation tile disappears from the pipeline, and that family's application
-- is invisible and unworkable — present in the table, reachable by nothing.
--
-- So switching a stage off is refused while records are in it, and the message
-- says how many and where. It reads as friction; it is the difference between
-- a setting and a way to lose an applicant.
--
-- ── Skipped, not deleted ───────────────────────────────────────────────────
-- Records that passed through a stage before it was switched off keep their
-- history, and the stage keeps its place in the order. This decides where a
-- record may GO, never where it has BEEN.
-- =============================================================================

alter table public.admission_settings
  add column if not exists skipped_stages text[] not null default '{}';

comment on column public.admission_settings.skipped_stages is
  'Stages this school does not use. Records cannot be moved into them. '
  'enquiry and confirmation can never be listed here — see 0078.';

alter table public.admission_settings
  drop constraint if exists admission_settings_skipped_stages_check;
alter table public.admission_settings
  add constraint admission_settings_skipped_stages_check
  check (skipped_stages <@ array['application', 'registration', 'evaluation']);

/* -------------------------------------------------------------------------- */
/* The stages a given school actually runs, in order                          */
/* -------------------------------------------------------------------------- */

create or replace function public.admission_active_stages(p_school_id uuid)
returns text[] language sql stable set search_path = '' as $$
  select coalesce(
    (select array_agg(s.stage order by s.ord)
       from unnest(public.admission_stages()) with ordinality as s(stage, ord)
      where not (s.stage = any (
        coalesce((select a.skipped_stages
                    from public.admission_settings a
                   where a.school_id = p_school_id), '{}'::text[])))),
    public.admission_stages())
$$;

comment on function public.admission_active_stages(uuid) is
  'The pipeline this school runs, in order, with its skipped stages removed. '
  'A school with no settings row runs all of them.';

revoke all on function public.admission_active_stages(uuid) from public, anon;
grant execute on function public.admission_active_stages(uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* A record cannot be moved into a stage the school does not run              */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_enquiry_transitions()
returns trigger language plpgsql set search_path = '' as $$
declare
  stages constant text[] := public.admission_stages();
  v_from int := array_position(stages, old.status);
  v_to   int := array_position(stages, new.status);
  v_skipped text[];
begin
  -- A confirmed admission remains immutable. Unchanged from 0005: once a
  -- student record exists, the enquiry is history and history is not editable.
  if old.outcome = 'confirmed' and old.student_id is not null then
    if new.status is distinct from old.status
       or new.outcome is distinct from old.outcome
       or new.student_name is distinct from old.student_name
       or new.class_applied is distinct from old.class_applied then
      raise exception 'This admission is confirmed and can no longer be modified';
    end if;
  end if;

  -- Only checked when the stage actually changes, so a record already sitting
  -- in a stage that was switched off underneath it can still be edited and
  -- moved onwards. Stranding those records is the thing 0078 exists to avoid.
  if new.status is distinct from old.status then
    select a.skipped_stages into v_skipped
      from public.admission_settings a
     where a.school_id = new.school_id;

    if new.status = any (coalesce(v_skipped, '{}'::text[])) then
      raise exception
        'This school does not use the % stage.', new.status
        using hint = 'Turn it on under Settings → Admission, or move the record to the next stage it does use.';
    end if;
  end if;

  if v_to < v_from then
    -- Backwards. Permitted, because the alternative is what staff actually do
    -- when it is forbidden: edit the record around the workflow, leaving no
    -- trace at all. A rejected document has to be able to send an applicant
    -- back to collect it again.
    if nullif(btrim(coalesce(new.stage_change_reason, '')), '') is null
       or length(btrim(new.stage_change_reason)) < 10 then
      raise exception
        'Moving this record back from % to % needs a reason of at least 10 characters.',
        old.status, new.status
        using hint = 'Set stage_change_reason in the same update.';
    end if;

    if new.outcome = 'confirmed' then
      raise exception 'A record cannot be moved backwards while its outcome is confirmed';
    end if;
  end if;

  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* A stage holding records cannot be switched off                            */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_skipped_stages()
returns trigger language plpgsql set search_path = '' as $$
declare
  v_stage text;
  v_count bigint;
begin
  foreach v_stage in array coalesce(new.skipped_stages, '{}'::text[]) loop
    -- Newly switched off, rather than already off. Re-saving an unchanged
    -- setting must not fail because of records that were already there.
    if not (v_stage = any (coalesce(old.skipped_stages, '{}'::text[]))) then
      select count(*) into v_count
        from public.admission_enquiries e
       where e.school_id = new.school_id
         and e.status = v_stage;

      if v_count > 0 then
        raise exception
          '% record(s) are in the % stage, so it cannot be switched off.', v_count, v_stage
          using hint = 'Move them to another stage first — switching it off would leave them unreachable.';
      end if;
    end if;
  end loop;

  return new;
end $$;

drop trigger if exists trg_admission_skipped_stages on public.admission_settings;
create trigger trg_admission_skipped_stages
  before update of skipped_stages on public.admission_settings
  for each row execute function public.guard_skipped_stages();

/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_id      uuid;
begin
  insert into public.schools (name, code) values ('zz-probe-0078', 'zzp0078')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  -- A trigger on `schools` already creates this row; do not assume either way.
  insert into public.admission_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;

  -- All five by default.
  if array_length(public.admission_active_stages(v_school), 1) <> 5 then
    raise exception '0078: a school with no stages skipped does not run all five';
  end if;

  update public.admission_settings
     set skipped_stages = array['registration', 'evaluation']
   where school_id = v_school;

  if public.admission_active_stages(v_school) <> array['enquiry','application','confirmation'] then
    raise exception '0078: the active pipeline is %', public.admission_active_stages(v_school);
  end if;

  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status)
  values (v_school, v_session, 'Probe Child', 'I', 'enquiry')
    returning id into v_id;

  -- Into a stage this school does not run.
  begin
    update public.admission_enquiries set status = 'registration' where id = v_id;
    raise exception '0078: a record entered a stage the school does not use';
  exception when others then
    if sqlerrm not like '%does not use%' then raise; end if;
  end;

  -- Straight past it, to the next stage the school does run.
  update public.admission_enquiries set status = 'application' where id = v_id;
  if (select status from public.admission_enquiries where id = v_id) <> 'application' then
    raise exception '0078: a record could not move past the disabled stage';
  end if;

  -- THE RULE THAT MATTERS: application now holds a record, so switching it off
  -- must be refused, and the refusal must say how many are in the way.
  begin
    update public.admission_settings
       set skipped_stages = array['application', 'registration', 'evaluation']
     where school_id = v_school;
    raise exception '0078: an occupied stage was switched off, stranding its records';
  exception when others then
    if sqlerrm not like '%cannot be switched off%' then raise; end if;
  end;

  -- A stage nobody is in switches off without complaint.
  update public.admission_settings
     set skipped_stages = array['registration']
   where school_id = v_school;
  if public.admission_active_stages(v_school)
     <> array['enquiry','application','evaluation','confirmation'] then
    raise exception '0078: switching off an empty stage gave %',
      public.admission_active_stages(v_school);
  end if;

  -- A record already sitting in a stage can still be moved onwards after the
  -- settings change — the stranding this migration exists to prevent.
  update public.admission_enquiries set status = 'evaluation' where id = v_id;

  -- Neither end of the pipeline can ever be switched off.
  begin
    update public.admission_settings
       set skipped_stages = array['confirmation']
     where school_id = v_school;
    raise exception '0078: confirmation was allowed into skipped_stages';
  exception when others then
    if sqlerrm not like '%violates check constraint%' then raise; end if;
  end;

  delete from public.schools where id = v_school;
  raise notice '0078: skipped stages verified, probe school removed';
end $$;

notify pgrst, 'reload schema';
