-- =============================================================================
-- 0251 — The family's copy of their own form
--
-- A parent who has filled in an admission form wants the thing they filled in.
-- To show a grandparent, to carry to the office, to keep. Every school running
-- this already designs that document — `document_templates` of kind
-- `admission`, laid out in the form designer — and until now it existed only
-- behind a staff login.
--
-- ── Why this is a school's decision and not a feature ──────────────────────
-- Schools disagree, and both positions are reasonable:
--
--   download   the family may keep a copy. Most schools.
--   preview    they may READ it on screen but not save a file. A school whose
--              form carries a seal or a serial does not want a PDF of it in
--              circulation before the seat is decided.
--   hidden     not offered at all.
--
-- So it is one setting with three values, stored beside the portal's other
-- switches in `admission_settings.options`, and `portal_journey` publishes it
-- so the page draws what the school chose rather than guessing.
--
-- Preview versus download is enforced in the WEB TIER, not here — it is the
-- difference between returning a document with a print script and one without,
-- and the database has no opinion about Content-Disposition. What the database
-- does is decide WHETHER this family may render this template at all, which is
-- the part that matters.
--
-- ── What it will not do ────────────────────────────────────────────────────
-- It does not render anything. The merge lives in TypeScript (`templates/
-- merge.ts`) and is shared with the office's own print path, deliberately: two
-- renderers is two documents that disagree, and the one the family holds must
-- be the one the school thinks it issued.
--
-- This function's whole job is to answer "may this phone number, holding this
-- reference, produce this template?" — and to hand back the record id so the
-- server action can merge it without ever trusting the browser for either.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. What the family may print
--
-- Returns null for a pair that does not match, for a school that has switched
-- the portal off, and for a school that has set the mode to `hidden`. All three
-- are the same answer to the caller, which is the correct amount to tell it.
--
-- Templates are filtered the way the office's own screen filters them: active,
-- of kind `admission`, and applying to the stage this record is actually at. A
-- school that prints its application form only at Application does not want an
-- enquiry offering it half blank.
-- -----------------------------------------------------------------------------
create or replace function public.portal_printable(
  p_school_id uuid,
  p_phone     text,
  p_reference text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_e     record;
  v_mode  text;
  v_stage text;
  v_docs  jsonb;
begin
  select coalesce(a.options->>'portal_pdf', 'hidden') into v_mode
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
   where s.id = p_school_id and s.is_active and a.portal_enabled;

  if v_mode is null or v_mode not in ('download', 'preview') then
    return null;
  end if;

  select e.* into v_e
    from public.admission_enquiries e
   where e.school_id = p_school_id
     and e.phone = nullif(btrim(p_phone), '')
     and upper(btrim(e.enquiry_no)) = upper(btrim(p_reference))
   limit 1;

  if v_e.id is null then
    return null;
  end if;

  -- The office's own rule, in the office's own words: a template stage of
  -- `both`, or one matching where this record has actually got to. Enquiry and
  -- application are the two the designer offers; anything past them prints the
  -- application form, which is what the record now is.
  v_stage := case when v_e.status = 'enquiry' then 'enquiry' else 'application' end;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id',   t.id,
           'name', t.name,
           'stage', t.stage)
         order by t.name), '[]'::jsonb)
    into v_docs
    from public.document_templates t
   where t.school_id = p_school_id
     and t.kind = 'admission'
     and t.is_active
     and (t.stage is null or t.stage = 'both' or t.stage = v_stage);

  return jsonb_build_object(
    'enquiry_id', v_e.id,
    'reference',  v_e.enquiry_no,
    'mode',       v_mode,
    'templates',  v_docs);
end $$;

comment on function public.portal_printable(uuid, text, text) is
  'Whether this family may print their own admission form, and which designs '
  'apply at the stage their record has reached. Null when the school has the '
  'setting off, when the portal is off, or when the pair does not match (0251).';

revoke all on function public.portal_printable(uuid, text, text) from public;
grant execute on function public.portal_printable(uuid, text, text) to anon, authenticated;


-- -----------------------------------------------------------------------------
-- 2. The journey says which of the three the school chose
--
-- So the page can draw a Download button, a Preview button or nothing at all,
-- in the first render rather than after a second round trip that makes the
-- panel appear a moment late.
-- -----------------------------------------------------------------------------
create or replace function public.portal_journey(
  p_school_id uuid,
  p_phone     text,
  p_reference text
) returns jsonb
language plpgsql security definer set search_path = '' as $$
declare
  v_e      record;
  v_needs  boolean;
  v_fee    numeric;
  v_paid   numeric;
  v_docs   jsonb;
  v_mode   text;
  v_online boolean;
  v_pdf    text;
begin
  select a.portal_requires_approval, coalesce(a.options->>'portal_pdf', 'hidden')
    into v_needs, v_pdf
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
   where s.id = p_school_id and s.is_active and a.portal_enabled;

  if v_needs is null then return null; end if;
  if v_pdf not in ('download', 'preview') then v_pdf := 'hidden'; end if;

  select e.* into v_e
    from public.admission_enquiries e
   where e.school_id = p_school_id
     and e.phone = nullif(btrim(p_phone), '')
     and upper(btrim(e.enquiry_no)) = upper(btrim(p_reference))
   limit 1;

  if v_e.id is null then return null; end if;

  select coalesce(sum(f.amount), 0),
         max(case f.payment_mode when 'both' then 3 when 'online' then 2 else 1 end)
    into v_fee, v_mode
    from public.application_fees f
   where f.academic_session_id = v_e.academic_session_id
     and (
       not exists (select 1 from public.application_fee_classes fc
                    where fc.application_fee_id = f.id)
       or exists (select 1 from public.application_fee_classes fc
                    join public.classes c on c.id = fc.class_id
                   where fc.application_fee_id = f.id
                     and c.name = v_e.class_applied)
     );

  v_mode := case v_mode when '3' then 'both' when '2' then 'online' else 'offline' end;
  if coalesce(v_fee, 0) = 0 then v_fee := null; end if;

  v_online := v_mode in ('online', 'both')
              and public.school_takes_payments_online(p_school_id);

  select coalesce(sum(r.amount), 0) into v_paid
    from public.fee_receipts r
   where r.enquiry_id = v_e.id and r.deleted_at is null;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id',          d.id,
           'name',        d.name,
           'is_required', d.is_required,
           'status',      coalesce(ed.status, 'pending'),
           'uploaded',    ed.file_url is not null)
         order by d.sort_order, d.name), '[]'::jsonb)
    into v_docs
    from public.admission_documents d
    left join public.admission_enquiry_documents ed
           on ed.enquiry_id = v_e.id and ed.document_id = d.id
   where d.school_id = p_school_id
     and (d.class_names is null
          or cardinality(d.class_names) = 0
          or v_e.class_applied = any (d.class_names));

  return jsonb_build_object(
    'reference',        v_e.enquiry_no,
    'student_name',     v_e.student_name,
    'class_applied',    v_e.class_applied,
    'stage',            v_e.status,
    'outcome',          v_e.outcome,
    'submitted_on',     v_e.created_at::date,
    'updated_on',       v_e.updated_at::date,
    'requires_approval', v_needs,
    'can_apply',        (not v_needs or v_e.status <> 'enquiry')
                        and v_e.status in ('enquiry', 'application')
                        and v_e.outcome is null,
    'awaiting_approval', v_needs and v_e.status = 'enquiry',
    'fee_amount',       v_fee,
    'fee_paid',         v_paid,
    'fee_due',          greatest(coalesce(v_fee, 0) - coalesce(v_paid, 0), 0),
    'fee_mode',         v_mode,
    'fee_online',       v_online,
    -- 0251: download, preview or hidden.
    'pdf_mode',         v_pdf,
    'documents',        v_docs);
end $$;


-- =============================================================================
-- 3. Verification — the refusals, again, because they are what matters
-- =============================================================================
do $$
declare
  v_school  uuid;
  v_session uuid;
  v_class   text;
  v_was_on  boolean;
  v_was_opt jsonb;
  v_id      uuid;
  v_ref     text;
begin
  select s.id into v_school
    from public.schools s
    join public.admission_settings a on a.school_id = s.id
    join public.academic_sessions ses on ses.school_id = s.id and ses.admission_enabled
   where s.is_active
   limit 1;

  if v_school is null then
    raise notice '0251: no school with an admission session — verification skipped.';
    return;
  end if;

  select a.portal_enabled, coalesce(a.options, '{}'::jsonb)
    into v_was_on, v_was_opt
    from public.admission_settings a where a.school_id = v_school;

  select ses.id into v_session from public.academic_sessions ses
   where ses.school_id = v_school and ses.admission_enabled
   order by ses.start_date desc nulls last limit 1;

  select c.name into v_class from public.classes c
   where c.academic_session_id = v_session order by c.sort_order, c.name limit 1;

  if v_class is null then
    raise notice '0251: no class — verification skipped.';
    return;
  end if;

  update public.admission_settings
     set portal_enabled = true,
         options = coalesce(options, '{}'::jsonb) || jsonb_build_object('portal_pdf', 'hidden')
   where school_id = v_school;

  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, phone, class_applied, source, status)
  values
    (v_school, v_session, '0251 Probe Child', '9800002510', v_class, 'website', 'enquiry')
  returning id, enquiry_no into v_id, v_ref;

  -- 3a. Hidden means hidden. This is the default, and the one a school that has
  --     never opened the control is entitled to.
  if public.portal_printable(v_school, '9800002510', v_ref) is not null then
    raise exception '0251: a school with the setting off still offered a printable form';
  end if;
  if (public.portal_journey(v_school, '9800002510', v_ref))->>'pdf_mode' <> 'hidden' then
    raise exception '0251: the journey did not report the hidden mode';
  end if;

  -- 3b. Switched on, the family may print — and the mode is carried through so
  --     the page draws the right button.
  update public.admission_settings
     set options = coalesce(options, '{}'::jsonb) || jsonb_build_object('portal_pdf', 'preview')
   where school_id = v_school;

  if public.portal_printable(v_school, '9800002510', v_ref) is null then
    raise exception '0251: preview was switched on and nothing was offered';
  end if;
  if (public.portal_printable(v_school, '9800002510', v_ref))->>'mode' <> 'preview' then
    raise exception '0251: the mode was not carried to the caller';
  end if;

  -- 3c. Another number prints nobody's form. The pair is still the key.
  if public.portal_printable(v_school, '9800002511', v_ref) is not null then
    raise exception '0251: a wrong phone number was offered a printable form';
  end if;
  if public.portal_printable(v_school, '9800002510', 'ZZ-NOT-A-REF') is not null then
    raise exception '0251: a wrong reference was offered a printable form';
  end if;

  delete from public.admission_enquiries where id = v_id;
  update public.admission_settings
     set portal_enabled = coalesce(v_was_on, false), options = v_was_opt
   where school_id = v_school;

  raise notice '0251: verified — three modes, and the pair is still the key.';
exception
  when others then
    delete from public.admission_enquiries where id = v_id;
    update public.admission_settings
       set portal_enabled = coalesce(v_was_on, false), options = v_was_opt
     where school_id = v_school;
    raise;
end $$;
