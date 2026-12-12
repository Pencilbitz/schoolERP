-- =============================================================================
-- 0079 — Smart validations: the conditions a record must meet to move on.
--
-- A school's admission policy is mostly a list of "not until": not until the
-- fee is paid, not until the documents are in, not until the test is marked.
-- Today those live in the head of whoever is at the desk, which means they hold
-- on a quiet Tuesday and not on the last day of admissions.
--
-- ── Enforced in the guard, not in the screen ───────────────────────────────
-- Every one of these is a rule about a stage CHANGE, and the stage change is
-- already guarded (0005, 0033, 0077, 0078). Putting them anywhere else means an
-- import, a bulk action or a second screen can walk a record past a rule the
-- first screen refused — and the school would not know which records went
-- round the side.
--
-- ── Every rule is off by default ───────────────────────────────────────────
-- These are policy, not correctness. A school running fine without them must
-- keep running fine after this migration: switching one on is a decision with a
-- date, taken by somebody who knows what it will stop.
--
-- ── What is deliberately NOT here ──────────────────────────────────────────
-- "…only if student achieves evaluation criteria" needs a pass mark that no
-- table holds — admission_exam_marks records what was scored, not what was
-- needed. A rule that cannot say what it is comparing against would refuse
-- records for reasons nobody could explain, so it waits for the criteria to
-- exist. Same for the elective-subject and fee-category rules, which describe
-- state on a student record that does not exist until confirmation creates it.
-- =============================================================================

alter table public.admission_settings
  add column if not exists validations jsonb not null default '{}'::jsonb;

alter table public.admission_settings
  add column if not exists options jsonb not null default '{}'::jsonb;

-- The reference product opens the online form on a date as well as closing on
-- one; only the closing date existed.
alter table public.admission_settings
  add column if not exists portal_opens_on date;

comment on column public.admission_settings.validations is
  'Stage-change conditions this school enforces. Keys: require_fee, '
  'require_documents, require_marks, require_custom_fields. All default false '
  '— they are policy, not correctness.';

comment on column public.admission_settings.options is
  'Online admission switches that do not change what the database will accept: '
  'email_mandatory, otp_validation, allow_multiple, hide_confirmation, '
  'allow_online_payment, enable_siblings, terms_enabled, terms_text.';

/* -------------------------------------------------------------------------- */
/* The guard                                                                  */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_enquiry_transitions()
returns trigger language plpgsql set search_path = '' as $$
declare
  stages constant text[] := public.admission_stages();
  v_from int := array_position(stages, old.status);
  v_to   int := array_position(stages, new.status);
  v_settings public.admission_settings%rowtype;
  v_rules jsonb;
  v_missing int;
begin
  if old.outcome = 'confirmed' and old.student_id is not null then
    if new.status is distinct from old.status
       or new.outcome is distinct from old.outcome
       or new.student_name is distinct from old.student_name
       or new.class_applied is distinct from old.class_applied then
      raise exception 'This admission is confirmed and can no longer be modified';
    end if;
  end if;

  if new.status is distinct from old.status then
    select * into v_settings
      from public.admission_settings a
     where a.school_id = new.school_id;

    if new.status = any (coalesce(v_settings.skipped_stages, '{}'::text[])) then
      raise exception
        'This school does not use the % stage.', new.status
        using hint = 'Turn it on under Settings → Admission, or move the record to the next stage it does use.';
    end if;
  end if;

  if v_to < v_from then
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

    -- Backwards is a correction. Holding a correction to the conditions for
    -- going forward would trap a record exactly where somebody has decided it
    -- should not be.
    return new;
  end if;

  /* ---- Forward only, and only when the stage actually changed ------------ */
  if new.status is not distinct from old.status then
    return new;
  end if;

  v_rules := coalesce(v_settings.validations, '{}'::jsonb);

  -- Everything past Application is "committed" territory: the fee, the papers
  -- and the school's own questions are what make a record ready for it.
  if v_to > array_position(stages, 'application') then

    if coalesce((v_rules->>'require_fee')::boolean, false)
       and not exists (
         select 1 from public.fee_receipts r
          where r.enquiry_id = new.id and r.deleted_at is null) then
      raise exception
        'The application fee has not been received, so this record cannot move to %.', new.status
        using hint = 'Take the fee on the Fees tab, or switch the rule off under Settings → Admission.';
    end if;

    if coalesce((v_rules->>'require_documents')::boolean, false) then
      select count(*) into v_missing
        from public.admission_documents d
       where d.school_id = new.school_id
         and d.is_required
         and (d.class_names is null
              or cardinality(d.class_names) = 0
              or new.class_applied = any (d.class_names))
         and not exists (
           select 1 from public.admission_enquiry_documents ed
            where ed.enquiry_id = new.id
              and ed.document_id = d.id
              and ed.status in ('collected', 'soft_copy'));

      if v_missing > 0 then
        raise exception
          '% required document(s) are still outstanding, so this record cannot move to %.',
          v_missing, new.status
          using hint = 'Record them on the Documents tab, or switch the rule off under Settings → Admission.';
      end if;
    end if;

    if coalesce((v_rules->>'require_custom_fields')::boolean, false) then
      select count(*) into v_missing
        from public.custom_field_definitions cd
        join public.custom_field_placements p on p.field_id = cd.id
       where cd.school_id = new.school_id
         and cd.is_active
         and p.is_visible
         and p.is_required
         and p.form_key in ('enquiry', 'application')
         and nullif(btrim(coalesce(new.custom_fields ->> cd.field_key, '')), '') is null;

      if v_missing > 0 then
        raise exception
          '% required question(s) have not been answered, so this record cannot move to %.',
          v_missing, new.status
          using hint = 'Fill them in on the record, or switch the rule off under Settings → Admission.';
      end if;
    end if;
  end if;

  -- Marks are asked for only at the door of Confirmation: an unmarked paper is
  -- an ordinary state right up until somebody decides the outcome.
  if new.status = 'confirmation'
     and coalesce((v_rules->>'require_marks')::boolean, false)
     and not exists (
       select 1 from public.admission_exam_marks m where m.enquiry_id = new.id) then
    raise exception
      'No evaluation marks have been entered, so this record cannot be confirmed.'
      using hint = 'Enter them on the Evaluation tab, or switch the rule off under Settings → Admission.';
  end if;

  return new;
end $$;

/* -------------------------------------------------------------------------- */
/* Self-verification — each rule refuses, then permits once satisfied         */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_id      uuid;
  v_doc     uuid;
  v_subject uuid;
begin
  insert into public.schools (name, code) values ('zz-probe-0079', 'zzp0079')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.admission_settings (school_id) values (v_school)
    on conflict (school_id) do nothing;

  -- Created at the enquiry and moved on, rather than inserted at the
  -- application stage: since 0082 a record may only be created at a stage the
  -- school starts records at, and this probe school has configured nothing.
  -- Nothing below is switched on yet, so the move itself is unguarded.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, status)
  values (v_school, v_session, 'Probe Child', 'I', 'enquiry')
    returning id into v_id;
  update public.admission_enquiries set status = 'application' where id = v_id;

  -- Nothing switched on: the record moves as it always did.
  update public.admission_enquiries set status = 'registration' where id = v_id;
  update public.admission_enquiries
     set status = 'application', stage_change_reason = 'Rewinding for the probe run'
   where id = v_id;

  /* ---- require_fee ----------------------------------------------------- */
  update public.admission_settings
     set validations = '{"require_fee": true}'::jsonb where school_id = v_school;

  begin
    update public.admission_enquiries set status = 'registration' where id = v_id;
    raise exception '0079: a record moved on with no fee received';
  exception when others then
    if sqlerrm not like '%application fee has not been received%' then raise; end if;
  end;

  -- The other half of this rule is proved by switching it OFF rather than by
  -- taking a payment: `guard_receipt_delete` refuses to delete a receipt at
  -- all — cancellation is a soft delete — so a probe that writes one can never
  -- remove its own school again. Two stranded probe schools in this database
  -- are what that mistake looks like afterwards. Turning the rule off isolates
  -- it as the cause of the refusal just as exactly, and leaves nothing behind.
  update public.admission_settings
     set validations = '{}'::jsonb where school_id = v_school;

  update public.admission_enquiries set status = 'registration' where id = v_id;
  if (select status from public.admission_enquiries where id = v_id) <> 'registration' then
    raise exception '0079: the fee rule was not what blocked the move';
  end if;

  /* ---- require_documents ----------------------------------------------- */
  update public.admission_settings
     set validations = '{"require_documents": true}'::jsonb where school_id = v_school;
  insert into public.admission_documents (school_id, name, is_required)
  values (v_school, 'Birth certificate', true) returning id into v_doc;

  begin
    update public.admission_enquiries set status = 'evaluation' where id = v_id;
    raise exception '0079: a record moved on with a required document outstanding';
  exception when others then
    if sqlerrm not like '%required document%' then raise; end if;
  end;

  insert into public.admission_enquiry_documents
    (school_id, enquiry_id, document_id, name, status)
  values (v_school, v_id, v_doc, 'Birth certificate', 'collected');

  update public.admission_enquiries set status = 'evaluation' where id = v_id;

  /* ---- require_marks --------------------------------------------------- */
  update public.admission_settings
     set validations = '{"require_marks": true}'::jsonb where school_id = v_school;

  begin
    update public.admission_enquiries set status = 'confirmation' where id = v_id;
    raise exception '0079: a record was confirmed with no evaluation marks';
  exception when others then
    if sqlerrm not like '%No evaluation marks%' then raise; end if;
  end;

  insert into public.admission_exam_subjects (school_id, class_name, subject_name)
  values (v_school, 'I', 'Written test') returning id into v_subject;
  insert into public.admission_exam_marks
    (school_id, enquiry_id, subject_id, marks_obtained, max_marks)
  values (v_school, v_id, v_subject, 42, 50);

  update public.admission_enquiries set status = 'confirmation' where id = v_id;
  if (select status from public.admission_enquiries where id = v_id) <> 'confirmation' then
    raise exception '0079: the record was not confirmed once marks existed';
  end if;

  /* ---- backwards is never blocked by a forward rule --------------------- */
  update public.admission_settings
     set validations = '{"require_fee": true, "require_marks": true}'::jsonb
   where school_id = v_school;
  update public.admission_enquiries
     set status = 'evaluation', stage_change_reason = 'Marks were entered against the wrong child'
   where id = v_id;
  if (select status from public.admission_enquiries where id = v_id) <> 'evaluation' then
    raise exception '0079: a correction backwards was blocked by a forward rule';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0079: four validations verified, probe school removed';
end $$;

notify pgrst, 'reload schema';
