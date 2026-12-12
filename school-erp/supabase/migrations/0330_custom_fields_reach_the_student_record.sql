-- =============================================================================
-- 0330 — A question asked at admission is readable on the record it becomes
--
-- A custom field is *defined* once and *placed* on the forms that ask it, and a
-- placement is the only thing that makes an answer visible: the form draws an
-- input for it, the student reports offer it as a column, the bulk-upload
-- catalogue lists it. No placement, no answer — anywhere.
--
-- `confirm_admission()` copies the enquiry's whole `custom_fields` bag onto the
-- new student row (0251), so the answers are already in `students.custom_fields`
-- on the day the child joins. What was missing is the placement that shows
-- them. Every custom field in this database is placed on `portal` and on
-- nothing else: seventeen questions per school, answered online by every
-- family, landing on the enquiry and then on the student, and readable on
-- neither the office's admission form nor the student record. A school with an
-- Aadhaar number, an APAAR ID and a mother tongue for every child could not see
-- one of them.
--
-- ── The rule ───────────────────────────────────────────────────────────────
-- A placement carries to every form downstream of it, the way the record does:
--
--   online form  →  enquiry  →  application  →  student record
--
-- This backfills that chain for the fields that already exist. It only ever
-- ADDS a placement, never removes or alters one: a form somebody has already
-- made a decision about is left exactly as they left it, and every new
-- placement is optional (`is_required = false`) and visible.
--
-- New fields get the same treatment at the point of creation — the field dialog
-- and the arrange-a-form screen both tick the chain from `CARRIES_ANSWER_TO`,
-- shown and removable, so this is a one-off catch-up rather than a rule that
-- has to be re-run.
--
-- Placement is not authorisation and never was. `custom_fields_for_form` is
-- read through the tenant's own client, `resolveCustomFields` still refuses
-- keys that are not placed on the form being saved, and nothing here widens
-- what any role may read or write — it decides which questions a form draws.
-- =============================================================================

with chain (from_form, to_form) as (
  values
    ('portal',      'enquiry'),
    ('portal',      'application'),
    ('portal',      'student'),
    ('enquiry',     'application'),
    ('enquiry',     'student'),
    ('application', 'student')
)
insert into public.custom_field_placements
  (school_id, field_id, form_key, is_required, sort_order, is_visible)
select
  p.school_id,
  p.field_id,
  c.to_form,
  -- Never compulsory. A question that was optional where it was asked cannot
  -- become one that blocks a save on a form nobody has arranged yet.
  false,
  -- The position it holds where it is already asked, so the new form lists the
  -- questions in the order the school put them in rather than alphabetically or
  -- by creation date.
  min(p.sort_order),
  true
from public.custom_field_placements p
join chain c
  on c.from_form = p.form_key
join public.custom_field_definitions d
  on d.id = p.field_id
-- The guard trigger refuses these anyway; filtering here means a staff-only
-- field is skipped rather than aborting the whole backfill.
where public.custom_field_form_allowed(d.stakeholders, c.to_form)
  and not exists (
    select 1
      from public.custom_field_placements q
     where q.field_id = p.field_id
       and q.form_key = c.to_form
  )
-- One row per field per target form: a field placed on both the online form and
-- the enquiry reaches `student` down two paths, and that is one placement.
group by p.school_id, p.field_id, c.to_form;

-- ── Verification ────────────────────────────────────────────────────────────
-- Nothing asked at admission may be left unreadable on the student record.
do $$
declare
  v_missing int;
begin
  select count(*) into v_missing
    from public.custom_field_placements p
    join public.custom_field_definitions d on d.id = p.field_id
   where p.form_key in ('enquiry', 'application', 'portal')
     and public.custom_field_form_allowed(d.stakeholders, 'student')
     and not exists (
       select 1
         from public.custom_field_placements q
        where q.field_id = p.field_id
          and q.form_key = 'student'
     );

  if v_missing > 0 then
    raise exception
      '0330 left % admission placement(s) with no student-record placement', v_missing;
  end if;
end $$;
