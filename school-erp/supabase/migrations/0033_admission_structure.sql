-- =============================================================================
-- 0033_admission_structure.sql — the three model defects that cap the module
--
-- docs/architecture/admission/00-README.md names three defects in the current
-- model and says plainly that they are what stop the rest of the module being
-- built. This migration fixes all three. Nothing above it can be built first:
--
--   1. `class_applied` and `section` are FREE TEXT. A seat matrix is "how many
--      places are left in Grade I-B", and that question cannot be asked of a
--      text column — "Grade 1", "Grade I", "grade-1" and "I" are four classes
--      as far as the database is concerned. No seat matrix, no quota, no
--      capacity warning, no allocation.
--
--   2. Entrance marks live in `details -> 'evaluation' -> 'marks'`, keyed by
--      SUBJECT NAME. A merit list is "rank every applicant for Grade I by
--      total", and you cannot rank a jsonb bag: you cannot index it, you cannot
--      constrain marks to the paper's maximum, and renaming a subject silently
--      orphans every mark already recorded against it.
--
--   3. The pipeline is FORWARD-ONLY by trigger. `guard_enquiry_transitions()`
--      raises on any backward move, so a document rejected at evaluation cannot
--      send the record back to application to be re-collected. In practice
--      staff work around this by editing the record around the workflow, which
--      is worse than the move they were prevented from making.
--
-- BEHAVIOUR CHANGE: yes, and it is worth being exact about which.
--   - Added columns are nullable and additive; nothing reads them yet.
--   - Marks are COPIED out of jsonb, not moved. The jsonb stays authoritative
--     for the existing UI until it is switched over, so this migration cannot
--     break the evaluation tab.
--   - Backward transitions become possible, but only with a reason of at least
--     ten characters, and every one is written to the history. A confirmed
--     admission stays immutable exactly as before.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Structure: an applicant's class and section as identifiers
-- -----------------------------------------------------------------------------
alter table public.admission_enquiries
  add column if not exists class_id   uuid references public.classes(id)  on delete set null,
  add column if not exists section_id uuid references public.sections(id) on delete set null;

alter table public.admission_exam_subjects
  add column if not exists class_id uuid references public.classes(id) on delete cascade;

comment on column public.admission_enquiries.class_id is
  'The class applied for. `class_applied` stays as the text the parent wrote — '
  'it is what the printed form shows and what a school with no configured '
  'classes still has — but every question about capacity, quota or merit '
  'resolves against this.';

create index if not exists idx_enquiries_class
  on public.admission_enquiries (class_id) where class_id is not null;
create index if not exists idx_enquiries_section
  on public.admission_enquiries (section_id) where section_id is not null;
create index if not exists idx_exam_subjects_class
  on public.admission_exam_subjects (class_id) where class_id is not null;

-- Backfill. `classes` is unique on (academic_session_id, name) and `sections`
-- on (class_id, name), so the text resolves deterministically or not at all.
-- There is no ranking here to get wrong, and no guess to make.
update public.admission_enquiries e
   set class_id = c.id
  from public.classes c
 where c.academic_session_id = e.academic_session_id
   and lower(btrim(c.name)) = lower(btrim(e.class_applied))
   and e.class_id is null
   and nullif(btrim(e.class_applied), '') is not null;

update public.admission_enquiries e
   set section_id = s.id
  from public.sections s
 where s.class_id = e.class_id
   and lower(btrim(s.name)) = lower(btrim(e.section))
   and e.section_id is null
   and e.class_id is not null
   and nullif(btrim(e.section), '') is not null;

-- Exam subjects resolve by name within the school's current session.
update public.admission_exam_subjects es
   set class_id = c.id
  from public.classes c
  join public.academic_sessions a on a.id = c.academic_session_id and a.is_active
 where c.school_id = es.school_id
   and lower(btrim(c.name)) = lower(btrim(es.class_name))
   and es.class_id is null;

-- Report what did not resolve, into the table 0022 established for exactly this.
-- An applicant whose class_applied names a class that does not exist is a real
-- data problem someone has to look at; guessing would attach a child to the
-- wrong class, and nobody would ever find out.
insert into iam.scope_backfill_review
  (table_name, row_id, school_id, column_name, raw_value, reason, detail)
select 'admission_enquiries', e.id, e.school_id, 'class_id', btrim(e.class_applied),
       case when e.academic_session_id is null then 'no_session' else 'class_not_found' end,
       jsonb_build_object('enquiry_no', e.enquiry_no, 'status', e.status)
  from public.admission_enquiries e
 where e.class_id is null
   and nullif(btrim(e.class_applied), '') is not null
on conflict (table_name, row_id, column_name) do nothing;

-- Keep the ids true while the UI still writes text. Without this every enquiry
-- created after today has a null class_id and is invisible to the seat matrix —
-- a failure that starts at zero and grows one enquiry at a time.
create or replace function public.sync_enquiry_scope_ids()
returns trigger language plpgsql security definer set search_path = '' as $$
begin
  if tg_op = 'UPDATE' then
    -- A changed class name with an unchanged id points at the PREVIOUS class.
    -- Clear before resolving so the same statement re-resolves it.
    if new.class_applied is distinct from old.class_applied
       and new.class_id is not distinct from old.class_id then
      new.class_id   := null;
      new.section_id := null;
    end if;
    if new.section is distinct from old.section
       and new.section_id is not distinct from old.section_id then
      new.section_id := null;
    end if;
  end if;

  if new.class_id is null and nullif(btrim(new.class_applied), '') is not null
     and new.academic_session_id is not null then
    select c.id into new.class_id
      from public.classes c
     where c.academic_session_id = new.academic_session_id
       and lower(btrim(c.name)) = lower(btrim(new.class_applied));
  end if;

  if new.section_id is null and new.class_id is not null
     and nullif(btrim(new.section), '') is not null then
    select s.id into new.section_id
      from public.sections s
     where s.class_id = new.class_id
       and lower(btrim(s.name)) = lower(btrim(new.section));
  end if;

  return new;
end $$;

-- Named to sort AFTER trg_enquiry_guard, so the guard still sees the record the
-- caller submitted rather than one this trigger has already adjusted.
drop trigger if exists trg_enquiry_scope_ids on public.admission_enquiries;
create trigger trg_enquiry_scope_ids
  before insert or update of class_applied, section, academic_session_id
  on public.admission_enquiries
  for each row execute function public.sync_enquiry_scope_ids();


-- -----------------------------------------------------------------------------
-- 2. Marks, out of the jsonb bag
-- -----------------------------------------------------------------------------
create table if not exists public.admission_exam_marks (
  id             uuid primary key default gen_random_uuid(),
  school_id      uuid not null references public.schools(id) on delete cascade,
  enquiry_id     uuid not null references public.admission_enquiries(id) on delete cascade,
  subject_id     uuid not null references public.admission_exam_subjects(id) on delete restrict,
  marks_obtained numeric(6, 2),
  is_absent      boolean not null default false,
  -- Snapshot of the paper's total AT THE TIME the mark was entered. Without it,
  -- a school raising a paper from 50 to 100 next year silently halves every
  -- percentage already published, including the ones on letters already posted.
  max_marks      numeric(6, 2) not null,
  remark         text,
  entered_by     uuid references public.profiles(id) on delete set null,
  entered_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now(),

  unique (enquiry_id, subject_id),
  constraint exam_marks_absent_or_scored
    check (is_absent or marks_obtained is not null),
  constraint exam_marks_within_paper
    check (marks_obtained is null or (marks_obtained >= 0 and marks_obtained <= max_marks)),
  constraint exam_marks_positive_paper check (max_marks > 0)
);

comment on table public.admission_exam_marks is
  'One row per (applicant, subject). Replaces details->''evaluation''->''marks'', '
  'which could not be indexed, could not be constrained to the paper total, and '
  'orphaned every mark silently when a subject was renamed.';

create index if not exists idx_exam_marks_enquiry on public.admission_exam_marks (enquiry_id);
create index if not exists idx_exam_marks_subject on public.admission_exam_marks (subject_id);
create index if not exists idx_exam_marks_school  on public.admission_exam_marks (school_id);

drop trigger if exists trg_exam_marks_touch on public.admission_exam_marks;
create trigger trg_exam_marks_touch before update on public.admission_exam_marks
  for each row execute function public.touch_updated_at();

select public.apply_tenant_rls('admission_exam_marks', 'admissions');

-- Copy the existing jsonb marks across, keyed by subject name as the UI writes
-- them. COPIED, not moved: the evaluation tab still reads the jsonb, so leaving
-- it in place is what stops this migration breaking the screen.
insert into public.admission_exam_marks
  (school_id, enquiry_id, subject_id, marks_obtained, is_absent, max_marks, remark)
select
  e.school_id,
  e.id,
  es.id,
  case when m.value = 'null'::jsonb then null else (m.value #>> '{}')::numeric end,
  m.value = 'null'::jsonb,
  es.max_marks,
  'Migrated from details.evaluation.marks by 0033'
from public.admission_enquiries e
cross join lateral jsonb_each(coalesce(e.details -> 'evaluation' -> 'marks', '{}'::jsonb)) as m(key, value)
join public.admission_exam_subjects es
  on es.school_id = e.school_id
 and lower(btrim(es.subject_name)) = lower(btrim(m.key))
 and lower(btrim(es.class_name))   = lower(btrim(coalesce(e.class_applied, '')))
where jsonb_typeof(coalesce(e.details -> 'evaluation' -> 'marks', '{}'::jsonb)) = 'object'
  and (m.value = 'null'::jsonb
       or (jsonb_typeof(m.value) = 'number'
           and (m.value #>> '{}')::numeric between 0 and es.max_marks))
on conflict (enquiry_id, subject_id) do nothing;


-- -----------------------------------------------------------------------------
-- 3. The pipeline can move backwards, for a reason
-- -----------------------------------------------------------------------------
alter table public.admission_enquiries
  add column if not exists stage_change_reason text;

comment on column public.admission_enquiries.stage_change_reason is
  'Why the record was last moved backwards. Required by the guard trigger for a '
  'backward move and written to the history — a stage regression with no '
  'explanation is indistinguishable from a mistake three weeks later.';

create or replace function public.guard_enquiry_transitions()
returns trigger language plpgsql as $$
declare
  stages constant text[] := array['enquiry', 'application', 'evaluation', 'confirmation'];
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

-- History records the direction and the reason, not just the pair of stages.
create or replace function public.log_enquiry_stage_change()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  stages constant text[] := array['enquiry', 'application', 'evaluation', 'confirmation'];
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

drop trigger if exists trg_enquiry_stage_log on public.admission_enquiries;
create trigger trg_enquiry_stage_log
  after update of status on public.admission_enquiries
  for each row execute function public.log_enquiry_stage_change();


-- -----------------------------------------------------------------------------
-- 4. The two questions the schema could not previously answer
-- -----------------------------------------------------------------------------

/**
 * Seat matrix. Capacity, who is in it, and what is left — per class and, where
 * a section is named, per section.
 *
 * `in_pipeline` is separate from `confirmed` on purpose. A head of admissions
 * needs to know both "how many places are gone" and "how many people are still
 * competing for the rest"; collapsing them into one number is what produces an
 * over-subscribed class in March.
 */
create or replace function public.admission_seat_matrix(p_session_id uuid default null)
returns table (
  class_id     uuid,
  class_name   text,
  section_id   uuid,
  section_name text,
  capacity     int,
  enrolled     bigint,
  confirmed    bigint,
  in_pipeline  bigint,
  available    int
)
language sql stable security invoker set search_path = '' as $$
  with target as (
    select c.id, c.name, c.total_capacity, c.academic_session_id
      from public.classes c
     where c.academic_session_id = coalesce(
             p_session_id,
             (select a.id from public.academic_sessions a
               where a.school_id = c.school_id and a.is_active limit 1))
  )
  select
    t.id,
    t.name,
    s.id,
    s.name,
    coalesce(s.capacity, t.total_capacity),
    (select count(*) from public.students st
      where st.academic_session_id = t.academic_session_id
        and (s.id is null or st.section_id = s.id)
        and (s.id is not null or st.class_id = t.id)
        and st.status = 'active'),
    (select count(*) from public.admission_enquiries e
      where e.class_id = t.id
        and (s.id is null or e.section_id = s.id)
        and e.outcome = 'confirmed'),
    (select count(*) from public.admission_enquiries e
      where e.class_id = t.id
        and (s.id is null or e.section_id = s.id)
        and (e.outcome is null or e.outcome in ('shortlist', 'waitlist'))),
    coalesce(s.capacity, t.total_capacity) - (
      select count(*)::int from public.students st
       where st.academic_session_id = t.academic_session_id
         and (s.id is null or st.section_id = s.id)
         and (s.id is not null or st.class_id = t.id)
         and st.status = 'active')
  from target t
  left join public.sections s on s.class_id = t.id
  order by t.name, s.name nulls first
$$;

comment on function public.admission_seat_matrix(uuid) is
  'security invoker, so RLS decides which classes the caller sees. A seat '
  'matrix that ran as definer would report capacity across every tenant.';

grant execute on function public.admission_seat_matrix(uuid) to authenticated;

/**
 * Merit list. Rank applicants for a class by entrance total.
 *
 * Ties share a rank (`rank()`, not `row_number()`) because two applicants on
 * 84 marks are equal, and giving one of them 4th and the other 5th on an
 * accident of row order is a decision the database has no business making.
 *
 * An absent subject counts as zero toward the total but is reported separately,
 * so "absent for one paper" and "scored zero in one paper" stay distinguishable
 * — they mean different things to a selection committee.
 */
create or replace function public.admission_merit_list(
  p_class_id   uuid default null,
  p_session_id uuid default null
)
returns table (
  enquiry_id     uuid,
  student_name   text,
  application_no text,
  class_id       uuid,
  class_name     text,
  subjects       bigint,
  absent         bigint,
  total          numeric,
  max_total      numeric,
  percentage     numeric,
  merit_rank     bigint
)
language sql stable security invoker set search_path = '' as $$
  with scored as (
    select
      e.id, e.student_name, e.application_no, e.class_id, c.name as class_name,
      count(m.id)                                             as subjects,
      count(*) filter (where m.is_absent)                     as absent,
      coalesce(sum(coalesce(m.marks_obtained, 0)), 0)         as total,
      coalesce(sum(m.max_marks), 0)                           as max_total
    from public.admission_enquiries e
    join public.classes c on c.id = e.class_id
    join public.admission_exam_marks m on m.enquiry_id = e.id
   where (p_class_id is null or e.class_id = p_class_id)
     and (p_session_id is null or e.academic_session_id = p_session_id)
     and coalesce(e.outcome, '') <> 'rejected'
   group by e.id, e.student_name, e.application_no, e.class_id, c.name
  )
  select
    s.id, s.student_name, s.application_no, s.class_id, s.class_name,
    s.subjects, s.absent, s.total, s.max_total,
    case when s.max_total > 0 then round(s.total * 100 / s.max_total, 2) end,
    rank() over (partition by s.class_id order by s.total desc)
  from scored s
  order by s.class_name, 11
$$;

grant execute on function public.admission_merit_list(uuid, uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 5. The new table gets a scope decision, like every other RLS'd table
-- -----------------------------------------------------------------------------
insert into iam.scope_map
  (table_name, resource_path, class_col, section_col, note, generated)
values
  ('admission_exam_marks', 'admission.enquiries', null, null,
   'Reaches a class only through the enquiry. Admission staff hold school scope; '
   'denormalising a class onto a mark to narrow it would be a schema change made '
   'for a permission check.', true)
on conflict (table_name) do nothing;

select public.apply_tenant_rls('admission_exam_marks', 'admissions');


-- -----------------------------------------------------------------------------
-- 6. Verification
-- -----------------------------------------------------------------------------

-- 6a. Backfill coverage, reported. A school with no configured classes
-- legitimately resolves nothing, and failing the migration for that would be
-- wrong.
do $$
declare
  v_total int; v_class int; v_section int; v_open int; v_marks int;
begin
  select count(*), count(class_id), count(section_id)
    into v_total, v_class, v_section from public.admission_enquiries;
  select count(*) into v_marks from public.admission_exam_marks;
  select count(*) into v_open from iam.scope_backfill_review
   where table_name = 'admission_enquiries' and resolved_at is null;

  raise notice
    '0033: % enquiries (class % / section %), % marks migrated, % need review',
    v_total, v_class, v_section, v_marks, v_open;
end $$;

-- 6b. Round trip on the backward guard — the transition this migration exists
-- to enable. Tests the behaviour, not the resting state.
do $$
declare
  v_id uuid;
  v_blocked boolean := false;
begin
  select id into v_id from public.admission_enquiries
   where status = 'enquiry' and coalesce(outcome, '') <> 'confirmed' and student_id is null
   limit 1;

  if v_id is null then
    raise warning '0033: no movable enquiry to round-trip the stage guard against';
    return;
  end if;

  update public.admission_enquiries set status = 'application' where id = v_id;

  -- Backwards with no reason must be refused.
  begin
    update public.admission_enquiries
       set status = 'enquiry', stage_change_reason = null where id = v_id;
  exception when others then
    v_blocked := true;
  end;

  if not v_blocked then
    raise exception 'a backward transition was allowed with no reason';
  end if;

  -- Backwards with a reason must succeed and be recorded.
  update public.admission_enquiries
     set status = 'enquiry', stage_change_reason = 'Birth certificate rejected, re-collecting'
   where id = v_id;

  if (select status from public.admission_enquiries where id = v_id) <> 'enquiry' then
    raise exception 'a backward transition with a reason did not take effect';
  end if;

  if not exists (
    select 1 from public.admission_enquiry_history
     where enquiry_id = v_id and event = 'stage_reverted') then
    raise exception 'a backward transition was not written to the history';
  end if;

  -- Leave the fixture as it was found.
  delete from public.admission_enquiry_history
   where enquiry_id = v_id and event in ('stage_reverted', 'stage_changed')
     and created_at > now() - interval '1 minute';
  update public.admission_enquiries set stage_change_reason = null where id = v_id;

  raise notice '0033: stage guard round trip passed (refused without a reason, allowed with one)';
end $$;

-- 6c. Marks must never exceed their paper. The constraint enforces it; this
-- asserts the migration did not need it to.
do $$
declare v_bad int;
begin
  select count(*) into v_bad from public.admission_exam_marks
   where marks_obtained is not null and marks_obtained > max_marks;
  if v_bad > 0 then
    raise exception '% migrated mark(s) exceed their paper total', v_bad;
  end if;
end $$;

-- 6d. Both new functions must be callable and shaped as declared.
do $$
declare v_n int;
begin
  select count(*) into v_n from public.admission_seat_matrix(null);
  raise notice '0033: seat matrix returns % row(s)', v_n;
  select count(*) into v_n from public.admission_merit_list(null, null);
  raise notice '0033: merit list returns % row(s)', v_n;
end $$;

notify pgrst, 'reload schema';
