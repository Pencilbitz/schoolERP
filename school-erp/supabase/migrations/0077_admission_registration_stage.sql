-- =============================================================================
-- 0077 — REGISTRATION: a fifth stage, and one place that says what the stages are.
--
-- ── The stage ──────────────────────────────────────────────────────────────
-- The pipeline has run enquiry -> application -> evaluation -> confirmation
-- since 0005. Registration sits between application and evaluation: the point
-- at which a family who has applied commits — the registration fee is taken and
-- the record is entered for assessment. Schools that do not charge one still
-- use it as the line between "we have their form" and "they are in the running",
-- which is the distinction the evaluation list needs and could not make.
--
-- Inserted mid-sequence rather than appended, because the array position IS the
-- order: the forward-only rule, the backwards-needs-a-reason rule and the
-- history entries all compare positions in it. Appending would have put
-- registration after confirmation and made moving to it a step backwards.
--
-- Existing rows are untouched. Nothing is at 'registration' until somebody puts
-- it there, and a record already past that point stays where it is — this adds
-- a stage, it does not re-file anybody's application.
--
-- ── Why the list becomes a function ────────────────────────────────────────
-- It was written out three times: the CHECK constraint, guard_enquiry_
-- transitions and log_enquiry_stage_change, each with its own `stages constant
-- text[]`. Three copies of an ordered list is three chances for the next stage
-- to be added to two of them, and the one that would silently disagree is the
-- guard — it would let a record move backwards without a reason, and the
-- history would record it as forward. So the list lives in one function and the
-- other three read it.
-- =============================================================================

create or replace function public.admission_stages()
returns text[] language sql immutable set search_path = '' as $$
  select array['enquiry', 'application', 'registration', 'evaluation', 'confirmation']
$$;

comment on function public.admission_stages() is
  'The admission pipeline, in order. The single source of that order: the '
  'status CHECK, the transition guard and the history logger all read it. '
  'Position in this array is what "forward" means.';

revoke all on function public.admission_stages() from public, anon;
grant execute on function public.admission_stages() to authenticated;

/* -------------------------------------------------------------------------- */
/* The constraint                                                             */
/* -------------------------------------------------------------------------- */

alter table public.admission_enquiries
  drop constraint if exists admission_enquiries_status_check;
alter table public.admission_enquiries
  add constraint admission_enquiries_status_check
  check (status = any (public.admission_stages()));

/* -------------------------------------------------------------------------- */
/* The guard — unchanged in behaviour, reading the list instead of holding it  */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_enquiry_transitions()
returns trigger language plpgsql as $$
declare
  stages constant text[] := public.admission_stages();
  v_from int := array_position(stages, old.status);
  v_to   int := array_position(stages, new.status);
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

create or replace function public.log_enquiry_stage_change()
returns trigger language plpgsql as $$
declare
  stages constant text[] := public.admission_stages();
  v_back boolean;
begin
  if new.status is distinct from old.status then
    v_back := array_position(stages, new.status) < array_position(stages, old.status);

    insert into public.admission_enquiry_history (school_id, enquiry_id, event, detail, actor)
    values (
      new.school_id, new.id,
      case when v_back then 'stage_reverted' else 'stage_changed' end,
      case
        when v_back then
          'Moved back from ' || old.status || ' to ' || new.status ||
          ' — ' || coalesce(new.stage_change_reason, 'no reason given')
        else 'Moved from ' || old.status || ' to ' || new.status
      end,
      auth.uid());
  end if;
  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* Self-verification — drives a record through the pipeline                   */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_id      uuid;
  v_ok      boolean;
begin
  if public.admission_stages() <> array['enquiry','application','registration','evaluation','confirmation'] then
    raise exception '0077: the stage list is not in pipeline order: %', public.admission_stages();
  end if;

  insert into public.schools (name, code) values ('zz-probe-0077', 'zzp0077')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;

  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status)
  values (v_school, v_session, 'Probe Child', 'I', 'enquiry')
    returning id into v_id;

  -- Forward through every stage, including the new one.
  update public.admission_enquiries set status = 'application' where id = v_id;
  update public.admission_enquiries set status = 'registration' where id = v_id;
  update public.admission_enquiries set status = 'evaluation' where id = v_id;

  if (select status from public.admission_enquiries where id = v_id) <> 'evaluation' then
    raise exception '0077: the record did not reach evaluation through registration';
  end if;

  -- An application number was issued on leaving the enquiry stage, and the new
  -- stage did not disturb that.
  if (select application_no from public.admission_enquiries where id = v_id) is null then
    raise exception '0077: leaving the enquiry stage no longer issues an application number';
  end if;

  -- Backwards into registration still demands a reason.
  begin
    update public.admission_enquiries set status = 'registration' where id = v_id;
    raise exception '0077: a record moved backwards with no reason given';
  exception when others then
    if sqlerrm not like '%needs a reason%' then raise; end if;
  end;

  -- And is allowed with one, recorded as a reversion rather than a move.
  update public.admission_enquiries
     set status = 'registration', stage_change_reason = 'Documents were incomplete on review'
   where id = v_id;

  select exists (
    select 1 from public.admission_enquiry_history
     where enquiry_id = v_id and event = 'stage_reverted'
       and detail like '%evaluation to registration%'
  ) into v_ok;
  if not v_ok then
    raise exception '0077: the reversion was not recorded against the new stage';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0077: registration verified across five stages, probe school removed';
end $$;

notify pgrst, 'reload schema';
