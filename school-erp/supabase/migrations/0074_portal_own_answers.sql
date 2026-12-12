-- =============================================================================
-- 0074 — The applicant's own answers, given back to them.
--
-- ── What 0037 got right, and where it went too far ─────────────────────────
-- `portal_my_application` enumerates its columns and excludes three things:
-- staff notes, stage-change reasons, and `custom_fields`. The first two are the
-- office writing about a family and must never be readable by that family.
--
-- The third was a blanket rule over a mixed bag, and it excluded too much.
-- `custom_fields` holds answers to whatever a school chose to ask, and the same
-- bag is written by two very different hands:
--
--   a question placed on the PORTAL form   — the parent typed it themselves
--   a question placed on any other form    — the office typed it about them
--
-- Showing a parent the first is showing them their own answer. So the rule is
-- not "custom fields are internal", it is "the placement decides" — the same
-- authority `portal_submit_enquiry` already uses when it accepts an answer.
-- A question is readable back exactly when it was askable in the first place.
--
-- ── Why current placement, not placement at the time of answering ──────────
-- A school that takes a question off the public form stops seeing it here, even
-- for applications that answered it while it was up. That is the fail-closed
-- direction: the alternative needs a record of what the form looked like on the
-- day, and would keep publishing a question the school has since withdrawn.
--
-- ── Why unanswered questions are absent rather than blank ──────────────────
-- A required question cannot be unanswered — the submit function refuses. An
-- optional one left blank is not information, and a column of dashes reads as
-- the school having lost something.
-- =============================================================================

-- Dropped rather than replaced: adding a column to a RETURNS TABLE changes the
-- function's return type, and `create or replace` refuses that outright. The
-- grant is reissued below, because dropping takes it with it.
drop function if exists public.portal_my_application(text);

create function public.portal_my_application(p_token text)
returns table (
  reference       text,
  application_no  text,
  student_name    text,
  parent_name     text,
  phone           text,
  email           text,
  class_applied   text,
  dob             date,
  gender          text,
  address         text,
  previous_school text,
  stage           text,
  outcome         text,
  submitted_on    date,
  updated_on      date,
  fee_paid        boolean,
  fee_amount      numeric,
  documents       jsonb,
  -- Only what the public form asked. See the header.
  own_answers     jsonb
)
language sql stable security definer set search_path = pg_catalog, extensions, public as $$
  select
    e.enquiry_no, e.application_no, e.student_name, e.parent_name, e.phone,
    e.email, e.class_applied, e.dob, e.gender, e.address, e.previous_school,
    e.status, e.outcome, e.created_at::date, e.updated_at::date,
    exists (select 1 from public.fee_receipts r
             where r.enquiry_id = e.id and r.deleted_at is null),
    (select f.amount
       from public.application_fees f
       join public.classes c on c.id = f.class_id
      where c.academic_session_id = e.academic_session_id
        and c.name = e.class_applied
      limit 1),
    coalesce((
      select jsonb_agg(jsonb_build_object('name', d.name, 'status', d.status)
                       order by d.name)
        from public.admission_enquiry_documents d
       where d.enquiry_id = e.id), '[]'::jsonb),
    coalesce((
      select jsonb_agg(
               jsonb_build_object(
                 'key',   d.field_key,
                 'label', d.label,
                 'type',  d.field_type,
                 'value', e.custom_fields -> d.field_key)
               order by p.sort_order, d.label)
        from public.custom_field_definitions d
        join public.custom_field_placements p on p.field_id = d.id
       where d.school_id = e.school_id
         and p.form_key = 'portal'
         and p.is_visible
         and d.is_active
         -- Answered. An optional question left blank is not information.
         and e.custom_fields ? d.field_key
         and nullif(btrim(coalesce(e.custom_fields ->> d.field_key, '')), '') is not null
    ), '[]'::jsonb)
  from public.admission_portal_sessions s
  join public.admission_enquiries e on e.id = s.enquiry_id
  where s.token_hash = encode(digest(coalesce(p_token, ''), 'sha256'), 'hex')
    and s.revoked_at is null
    and s.expires_at > now()
$$;

comment on function public.portal_my_application(text) is
  'The applicant''s own application, to a caller holding a live session token. '
  'Columns are enumerated: staff notes and stage-change reasons are deliberately '
  'not among them. Custom answers are returned only for questions placed on the '
  'portal form — the ones the applicant answered themselves.';

grant execute on function public.portal_my_application(text) to anon, authenticated;

-- -----------------------------------------------------------------------------
-- Self-verification — a round trip, not a catalogue lookup.
--
-- 0071's verification passed while its bug was in it because it asked whether a
-- row existed rather than what the database would do. This one builds a school
-- with two custom questions — one on the public form, one only on the office's
-- application form — answers both, opens a session, and calls the function as a
-- caller would. The office's question must not come back.
-- -----------------------------------------------------------------------------
do $$
declare
  v_school   uuid;
  v_session  uuid;
  v_class    uuid;
  v_enquiry  uuid;
  v_public   uuid;
  v_private  uuid;
  v_token    text := 'zz-probe-0074-token';
  v_answers  jsonb;
begin
  insert into public.schools (name, code) values ('zz-probe-0074', 'zzp0074')
    returning id into v_school;
  insert into public.academic_sessions (school_id, name, is_active)
    values (v_school, '2026-27', true) returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'I') returning id into v_class;

  insert into public.custom_field_definitions
    (school_id, stakeholder, field_key, label, field_type, is_active)
  values (v_school, 'student', 'zz_bus_route', 'Bus route needed', 'text', true)
    returning id into v_public;
  insert into public.custom_field_definitions
    (school_id, stakeholder, field_key, label, field_type, is_active)
  values (v_school, 'student', 'zz_staff_note', 'Interview impression', 'text', true)
    returning id into v_private;

  -- One question on the public form, one only on the office's application form.
  insert into public.custom_field_placements (school_id, field_id, form_key, is_visible)
  values (v_school, v_public, 'portal', true),
         (v_school, v_private, 'application', true);

  -- Created at the enquiry and moved on, rather than inserted at the
  -- application stage: since 0082 a record may only be created at a stage the
  -- school starts records at, and this probe school has configured nothing.
  -- The stage is all this probe wants from it, and moving is how a record
  -- reaches one.
  insert into public.admission_enquiries
    (school_id, academic_session_id, student_name, class_applied, phone, status, custom_fields)
  values (v_school, v_session, 'Probe Child', 'I', '9000000074', 'enquiry',
          jsonb_build_object('zz_bus_route', 'Route 4', 'zz_staff_note', 'Confident'))
    returning id into v_enquiry;
  update public.admission_enquiries set status = 'application' where id = v_enquiry;

  insert into public.admission_portal_sessions (school_id, enquiry_id, token_hash, expires_at)
  values (v_school, v_enquiry,
          encode(extensions.digest(v_token, 'sha256'), 'hex'), now() + interval '1 hour');

  select own_answers into v_answers from public.portal_my_application(v_token);

  if v_answers is null or jsonb_array_length(v_answers) <> 1 then
    raise exception '0074: expected exactly one own answer, got %', coalesce(v_answers::text, 'null');
  end if;

  if v_answers -> 0 ->> 'key' <> 'zz_bus_route' then
    raise exception '0074: the answer returned was %, not the one on the public form',
      v_answers -> 0 ->> 'key';
  end if;

  if v_answers::text like '%zz_staff_note%' or v_answers::text like '%Confident%' then
    raise exception '0074: an office-only question was shown to the applicant';
  end if;

  if v_answers -> 0 ->> 'label' <> 'Bus route needed' then
    raise exception '0074: the question came back without its label';
  end if;

  -- Taking the question off the public form withdraws it from the applicant too.
  update public.custom_field_placements set is_visible = false
   where field_id = v_public and form_key = 'portal';
  select own_answers into v_answers from public.portal_my_application(v_token);
  if jsonb_array_length(v_answers) <> 0 then
    raise exception '0074: a withdrawn question is still being shown';
  end if;

  delete from public.schools where id = v_school;
  raise notice '0074: own answers verified, and the probe school removed';
end $$;

notify pgrst, 'reload schema';
