-- =============================================================================
-- 0501 — a family may have either form, whatever step they are on
--
-- ── What this changes ───────────────────────────────────────────────────────
-- `portal_printable` filtered the designs it offered to the stage the record
-- had reached:
--
--     and (t.stage is null or t.stage = 'both' or t.stage = v_stage)
--
-- 0251 argued for it: "a school that prints its application form only at
-- Application does not want an enquiry offering it half blank." The office
-- half of the same rule came out of `print-actions.ts` in the same change as
-- this one, for reasons that read identically from the family's side:
--
--   * a parent at enquiry is told to download and fill in the application form
--     — and the portal did not list it
--   * a parent whose child was admitted last month wants the enquiry slip they
--     filled in for their own file — and the portal stopped listing it the
--     moment the record moved on
--
-- Neither is a form "offered half blank". They are the two ordinary reasons a
-- family asks for a piece of paper, and the filter answered both by silently
-- not showing it.
--
-- ── What still decides ──────────────────────────────────────────────────────
-- Everything that was ever load-bearing. The pair must still match, the school
-- must still have the portal on, the mode must still be `download` or
-- `preview`, and the design must still be active and of kind `admission`. A
-- blank line is still a blank line and the school can still switch a design
-- off. Only the stage stopped deciding — it is returned as a LABEL, which is
-- what `templates[].stage` was already being used for on the page.
--
-- ── `v_stage` is kept ───────────────────────────────────────────────────────
-- Still computed and still returned, because the portal page shows which step
-- a form belongs to beside its name, and dropping it from the payload would
-- have been a second, unrelated change to the same function.
-- =============================================================================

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

  -- Where the record has actually got to. A label now, not a filter — see the
  -- header. Returned so the page can still say which step each form belongs to.
  v_stage := case when v_e.status = 'enquiry' then 'enquiry' else 'application' end;

  select coalesce(jsonb_agg(jsonb_build_object(
           'id',   t.id,
           'name', t.name,
           'stage', t.stage)
         order by t.stage nulls last, t.name), '[]'::jsonb)
    into v_docs
    from public.document_templates t
   where t.school_id = p_school_id
     and t.kind = 'admission'
     and t.is_active
     -- A design with no body is not a design: every print path refuses it, and
     -- listing it gives a family a button with their child's name on it that
     -- can only produce an error. See 0500 §4.
     and coalesce(btrim(t.html), '') <> '';

  return jsonb_build_object(
    'enquiry_id', v_e.id,
    'reference',  v_e.enquiry_no,
    'stage',      v_stage,
    'mode',       v_mode,
    'templates',  v_docs);
end $$;

comment on function public.portal_printable(uuid, text, text) is
  'Whether this family may print their own admission forms, and which designs '
  'the school has. Null when the school has the setting off, when the portal '
  'is off, or when the pair does not match. Every active design is offered at '
  'every step; `stage` is returned as a label (0251, 0501).';


/* -------------------------------------------------------------------------- */
/* Prove it                                                                   */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_school uuid;
  v_ref    text;
  v_answer jsonb;
  v_n      int;
begin
  insert into public.schools (name, code) values ('zz-probe-0501', 'ZZ0501')
  returning id into v_school;

  -- 0500 gives it both admission designs; the portal has to be on and offering.
  insert into public.admission_settings (school_id, portal_enabled, options)
  values (v_school, true, jsonb_build_object('portal_pdf', 'download'))
  on conflict (school_id) do update
    set portal_enabled = true,
        options = coalesce(public.admission_settings.options, '{}'::jsonb)
                  || jsonb_build_object('portal_pdf', 'download');

  insert into public.admission_enquiries (school_id, student_name, phone, status)
  values (v_school, 'Zz Probe', '9800005010', 'enquiry')
  returning enquiry_no into v_ref;

  -- At ENQUIRY, the application form must now be offered too.
  v_answer := public.portal_printable(v_school, '9800005010', v_ref);
  if v_answer is null then
    raise exception '0501: the probe family was offered nothing at all';
  end if;

  select count(*) into v_n from jsonb_array_elements(v_answer->'templates');
  if v_n <> 2 then
    raise exception '0501: % design(s) offered at the enquiry step, expected 2', v_n;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_answer->'templates') t
     where t->>'stage' = 'application')
  then
    raise exception '0501: the application form is still hidden at the enquiry step';
  end if;

  -- And at APPLICATION, the enquiry slip must not disappear.
  update public.admission_enquiries set status = 'application' where school_id = v_school;

  v_answer := public.portal_printable(v_school, '9800005010', v_ref);
  select count(*) into v_n from jsonb_array_elements(v_answer->'templates');
  if v_n <> 2 then
    raise exception '0501: % design(s) offered at the application step, expected 2', v_n;
  end if;
  if not exists (
    select 1 from jsonb_array_elements(v_answer->'templates') t
     where t->>'stage' = 'enquiry')
  then
    raise exception '0501: the enquiry form vanished once the record moved on';
  end if;

  -- What still decides, still decides.
  if public.portal_printable(v_school, '9800005011', v_ref) is not null then
    raise exception '0501: a wrong phone number was answered';
  end if;
  if public.portal_printable(v_school, '9800005010', 'ZZ-NOT-A-REF') is not null then
    raise exception '0501: a wrong reference was answered';
  end if;

  update public.admission_settings
     set options = coalesce(options, '{}'::jsonb) || jsonb_build_object('portal_pdf', 'hidden')
   where school_id = v_school;
  if public.portal_printable(v_school, '9800005010', v_ref) is not null then
    raise exception '0501: a school with the setting off still offered a form';
  end if;

  -- An empty design is not listed.
  update public.admission_settings
     set options = coalesce(options, '{}'::jsonb) || jsonb_build_object('portal_pdf', 'download')
   where school_id = v_school;
  update public.document_templates set html = ''
   where school_id = v_school and kind = 'admission' and stage = 'enquiry';

  v_answer := public.portal_printable(v_school, '9800005010', v_ref);
  select count(*) into v_n from jsonb_array_elements(v_answer->'templates');
  if v_n <> 1 then
    raise exception '0501: % design(s) offered with one emptied, expected 1', v_n;
  end if;

  perform public.purge_school(v_school);

  raise notice '0501 ok — both forms are offered at both steps';
end $$;
