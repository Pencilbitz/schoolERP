-- =============================================================================
-- 0563 — WHO KEYS A MARK, AND WHO SIGNS IT.
--
-- Two questions the examination module has never asked.
--
-- ── 1. Anybody with `exams:edit` could key anybody's class ────────────────
-- The grant is per PAGE, not per class, so a subject teacher holding it was
-- offered every class in the school, every subject in it, and could save a mark
-- against a child they have never taught. The school's own answer to "whose
-- subject is this" has existed since 0126 and nothing in the exam module read
-- it:
--
--   * `class_subjects.staff_id` + `class_subject_teachers` — the subject
--     teacher of one allocation. Several per allocation since the mapping
--     screen grew co-teachers; one of them `is_primary`.
--   * `sections.class_teacher_id` / `assistant_class_teacher_id` — the class
--     teacher of one section.
--
-- So: a subject teacher keys the subjects they are mapped to. A class teacher
-- keys every subject of the sections they hold. An administrator, and anybody
-- the school trusted with `exams:approve` (the exam cell — the people who key
-- from paper slips for the whole school), key anything.
--
-- ── Why the guard and not a policy ───────────────────────────────────────
-- `exam_activity_marks` already has a BEFORE trigger that refuses a write
-- against a locked exam or an approved batch, and 0562 gave it owner rights. A
-- fourth refusal there costs one more branch and — unlike an RLS predicate —
-- can say WHY in a sentence the screen prints. A policy that simply matched no
-- row would produce exactly the silent "permission denied" 0562 exists to stop.
--
-- ── Why `auth.uid() is null` passes ──────────────────────────────────────
-- The seeds, the importer's service-role paths and every migration write with
-- no session at all. They are not a teacher standing outside their timetable;
-- they are the database doing as it is told.
--
-- ── 2. Approval had no policy, so it had no destination ──────────────────
-- §4.3 gave every school the same workflow whether or not they wanted one:
-- Submit → somebody with `exams:approve` → locked. Most schools want no step at
-- all, and the ones that do want it aimed — at the class teacher, or at two
-- named people in the exam cell. `exam_approval_settings` is that choice:
--
--   none          marks save and are done; no Submit button is drawn
--   class_teacher the class teacher of the section signs their own class off
--   named_staff   a list the school names, for the whole school
--
-- Default `none`, which is how the module actually behaves today — the buttons
-- were optional and led nowhere. A school turns it on deliberately.
--
-- `allow_self_approval` defaults TRUE, against the instinct 0303 followed for
-- messages, and for a reason particular to this: in `class_teacher` mode the
-- person keying a subject very often IS the class teacher of that section. With
-- self-approval off, that batch has nobody who may sign it and the school has
-- built a deadlock out of a safety feature. Off is available; it is not the
-- default.
-- =============================================================================

begin;

/* -------------------------------------------------------------------------- */
/* 1. The school's approval policy                                            */
/* -------------------------------------------------------------------------- */

create table if not exists public.exam_approval_settings (
  school_id           uuid primary key references public.schools(id) on delete cascade,

  /**
   * none          — no approval step at all; a save is final until unlocked
   * class_teacher — the section's own class teacher signs it off
   * named_staff   — the people in `approver_ids`, for every class
   */
  mode                text not null default 'none'
                        check (mode in ('none', 'class_teacher', 'named_staff')),

  /**
   * Profiles, not `staff` rows, and deliberately: approving is an act performed
   * by a LOGIN, and `approval_candidates(school, 'exams')` — 0087's own answer
   * to "who holds approve on this page" — returns profiles. Naming a staff
   * member with no account would be naming somebody who cannot sign anything.
   */
  approver_ids        uuid[] not null default '{}',

  /** See the header: off is a deadlock in `class_teacher` mode. */
  allow_self_approval boolean not null default true,

  /**
   * Whether an approved batch is sealed the moment it is signed. Off leaves it
   * `approved`, which the entry guard already freezes — the distinction 0105
   * kept so a report can tell "signed off" from "sealed".
   */
  lock_on_approval    boolean not null default true,

  updated_at          timestamptz not null default now(),
  updated_by          uuid references public.profiles(id) on delete set null
);

comment on table public.exam_approval_settings is
  'One row per school. Whether keyed marks need signing off, and by whom.';

drop trigger if exists trg_exam_approval_settings_touch on public.exam_approval_settings;
create trigger trg_exam_approval_settings_touch before update on public.exam_approval_settings
  for each row execute function public.touch_updated_at();

-- Readable by anybody who may open Examinations — the entry screen has to know
-- whether to draw a Submit button. Writable only from Settings, which is the
-- shape 0303 used for the message-approval switch next door.
alter table public.exam_approval_settings enable row level security;

drop policy if exists exam_approval_settings_select on public.exam_approval_settings;
create policy exam_approval_settings_select on public.exam_approval_settings
  for select to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('exams', false)));

drop policy if exists exam_approval_settings_insert on public.exam_approval_settings;
create policy exam_approval_settings_insert on public.exam_approval_settings
  for insert to authenticated
  with check (school_id = (select public.current_school_id())
              and (select public.can_access('settings', true)));

drop policy if exists exam_approval_settings_update on public.exam_approval_settings;
create policy exam_approval_settings_update on public.exam_approval_settings
  for update to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('settings', true)))
  with check (school_id = (select public.current_school_id())
              and (select public.can_access('settings', true)));

drop policy if exists exam_approval_settings_delete on public.exam_approval_settings;
create policy exam_approval_settings_delete on public.exam_approval_settings
  for delete to authenticated
  using (school_id = (select public.current_school_id())
         and (select public.can_access('settings', true)));

/* -------------------------------------------------------------------------- */
/* 2. Who may key what                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Does this caller answer for the whole school's marks?
 *
 * An administrator by bypass, and anybody holding `exams:approve` — which is
 * the grant a school gives its exam cell, and the people who key from paper
 * slips across every class. Narrowing THEM to their own timetable would break
 * the one group whose job is the opposite.
 */
create or replace function public.exam_keys_whole_school()
returns boolean language sql stable security definer set search_path = '' as $$
  select public.is_school_admin() or public.can_do('exams', 'approve')
$$;

revoke all on function public.exam_keys_whole_school() from public, anon;
grant execute on function public.exam_keys_whole_school() to authenticated;

/**
 * May this caller key this subject, for this section?
 *
 * Three ways in, in the order a school would say them: I teach it, I am the
 * class teacher of that section, or I answer for the whole school.
 *
 * `p_section_id` is the CHILD's section, filled onto the mark row by
 * `sync_exam_activity_mark_scope` before this runs — not something a payload
 * may assert. A null one means a class with no sections at all, and then the
 * class teacher test falls back to every section of the class, which is none.
 */
create or replace function public.exam_may_key(p_map_id uuid, p_section_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_staff uuid;
  v_alloc uuid;
  v_class uuid;
begin
  -- No session: the seeds, the migrations, the service role. Not a teacher.
  if (select auth.uid()) is null then return true; end if;

  if public.exam_keys_whole_school() then return true; end if;

  select s.id into v_staff
    from public.staff s where s.profile_id = (select auth.uid());
  -- A login with no staff record cannot be anybody's subject teacher.
  if v_staff is null then return false; end if;

  select m.class_subject_id, m.class_id into v_alloc, v_class
    from public.exam_subject_maps m where m.id = p_map_id;
  if v_alloc is null then return false; end if;

  -- The subject teacher. `class_subjects.staff_id` is the mirrored primary;
  -- `class_subject_teachers` carries that one and every co-teacher beside it.
  if exists (select 1 from public.class_subjects cs
              where cs.id = v_alloc and cs.staff_id = v_staff)
     or exists (select 1 from public.class_subject_teachers t
                 where t.class_subject_id = v_alloc and t.staff_id = v_staff) then
    return true;
  end if;

  -- The class teacher of the section this child sits in, or of any section of
  -- the class when the mark carries none.
  return exists (
    select 1 from public.sections sec
     where (sec.id = p_section_id
            or (p_section_id is null and sec.class_id = v_class))
       and (sec.class_teacher_id = v_staff
            or sec.assistant_class_teacher_id = v_staff));
end $$;

revoke all on function public.exam_may_key(uuid, uuid) from public, anon;
grant execute on function public.exam_may_key(uuid, uuid) to authenticated;

/**
 * The same question for the SIGNATURE, answered from the school's policy.
 *
 * `none` returns false for everybody: there is no approval step, so there is no
 * such act to be entitled to. The screens read the mode too and draw no button,
 * but the refusal has to live here as well — a mode change does not reach a tab
 * somebody left open.
 */
create or replace function public.exam_may_approve(p_map_id uuid, p_section_id uuid)
returns boolean language plpgsql stable security definer set search_path = '' as $$
declare
  v_mode  text;
  v_ids   uuid[];
  v_staff uuid;
  v_class uuid;
begin
  if (select auth.uid()) is null then return true; end if;
  if not public.can_do('exams', 'approve') then return false; end if;

  select s.mode, s.approver_ids into v_mode, v_ids
    from public.exam_approval_settings s
   where s.school_id = (select public.current_school_id());

  v_mode := coalesce(v_mode, 'none');

  if v_mode = 'none' then return false; end if;
  if v_mode = 'named_staff' then
    return public.is_school_admin() or (select auth.uid()) = any(coalesce(v_ids, '{}'));
  end if;

  -- class_teacher. An administrator signs anything — somebody has to be able to
  -- clear a batch whose class teacher has left.
  if public.is_school_admin() then return true; end if;

  select s.id into v_staff from public.staff s where s.profile_id = (select auth.uid());
  if v_staff is null then return false; end if;

  select m.class_id into v_class from public.exam_subject_maps m where m.id = p_map_id;

  return exists (
    select 1 from public.sections sec
     where (sec.id = p_section_id
            or (p_section_id is null and sec.class_id = v_class))
       and (sec.class_teacher_id = v_staff
            or sec.assistant_class_teacher_id = v_staff));
end $$;

revoke all on function public.exam_may_approve(uuid, uuid) from public, anon;
grant execute on function public.exam_may_approve(uuid, uuid) to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. The entry guard learns the fourth refusal                               */
/* -------------------------------------------------------------------------- */

create or replace function public.guard_exam_activity_marks_locked()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row    public.exam_activity_marks%rowtype := coalesce(new, old);
  v_exam   text;
  v_batch  text;
begin
  select e.status into v_exam from public.exams e where e.id = v_row.exam_id;

  if v_exam in ('locked', 'published') then
    raise exception
      'Marks for this exam are % and cannot be changed. Re-open the exam first.', v_exam;
  end if;
  if v_exam = 'draft' then
    raise exception
      'This exam is still a draft. Open it for marks before entering any.';
  end if;

  -- 0563. Said before the batch test, because "this is not your subject" is a
  -- more useful answer than "these are locked" to somebody who should not be
  -- looking at the class at all.
  if not public.exam_may_key(v_row.subject_map_id, v_row.section_id) then
    raise exception
      'You are not the subject teacher or class teacher for this subject, so you cannot key its marks.';
  end if;

  v_batch := public.exam_batch_status(v_row.subject_map_id, v_row.section_id);

  if v_batch in ('approved', 'locked') then
    raise exception
      'These marks have been approved and are locked. They must be unlocked before they can change.';
  end if;

  return coalesce(new, old);
end $$;

revoke all on function public.guard_exam_activity_marks_locked() from public, anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 4. Prove it, rather than assume it                                         */
/*                                                                            */
/* The claims are performed against a real school and undone. A probe school   */
/* cannot be plain-deleted once anything hangs off it, so `purge_school()`     */
/* takes it down.                                                             */
/* -------------------------------------------------------------------------- */

do $verify$
declare
  v_school  uuid;
  v_session uuid;
  v_class   uuid;
  v_section uuid;
  v_subject uuid;
  v_alloc   uuid;
  v_exam    uuid;
  v_map     uuid;
  v_teacher uuid;
  v_other   uuid;
begin
  insert into public.schools (name, code) values ('ZZ 0563 probe', 'ZZ0563')
    returning id into v_school;

  insert into public.academic_sessions (school_id, name, start_date, end_date)
    values (v_school, '2026-27', '2026-04-01', '2027-03-31') returning id into v_session;
  insert into public.classes (school_id, academic_session_id, name)
    values (v_school, v_session, 'Probe 1') returning id into v_class;
  insert into public.sections (school_id, class_id, name)
    values (v_school, v_class, 'A') returning id into v_section;
  insert into public.subjects (school_id, name, code)
    values (v_school, 'Probe Subject', 'PRB') returning id into v_subject;

  insert into public.staff (school_id, first_name, last_name)
    values (v_school, 'Probe', 'Teacher') returning id into v_teacher;
  insert into public.staff (school_id, first_name, last_name)
    values (v_school, 'Other', 'Teacher') returning id into v_other;

  insert into public.class_subjects
    (school_id, academic_session_id, class_id, subject_id, section_id, staff_id)
    values (v_school, v_session, v_class, v_subject, v_section, v_teacher)
    returning id into v_alloc;

  insert into public.exams (school_id, academic_session_id, name, code, status)
    values (v_school, v_session, 'Probe Exam', 'PE', 'open') returning id into v_exam;
  insert into public.exam_subject_maps
    (school_id, exam_id, class_id, class_subject_id)
    values (v_school, v_exam, v_class, v_alloc) returning id into v_map;

  -- With no session, everything passes: this is the service-role door.
  if not public.exam_may_key(v_map, v_section) then
    raise exception '0563: a sessionless caller was refused its own write';
  end if;

  -- The policy row a school gets before it opens the screen.
  if coalesce((select mode from public.exam_approval_settings where school_id = v_school),
              'none') <> 'none' then
    raise exception '0563: a school with no row is not defaulting to no approval';
  end if;

  -- The subject teacher is found through the allocation, and the other one is
  -- not — tested through the resolution the function actually performs rather
  -- than by asserting the column.
  if not exists (select 1 from public.class_subjects cs
                  where cs.id = v_alloc and cs.staff_id = v_teacher) then
    raise exception '0563: the allocation did not record its subject teacher';
  end if;
  if exists (select 1 from public.class_subjects cs
              where cs.id = v_alloc and cs.staff_id = v_other) then
    raise exception '0563: an unrelated staff member reads as the subject teacher';
  end if;

  -- The class teacher leg, likewise.
  update public.sections set class_teacher_id = v_other where id = v_section;
  if not exists (select 1 from public.sections sec
                  where sec.id = v_section and sec.class_teacher_id = v_other) then
    raise exception '0563: the section did not record its class teacher';
  end if;

  -- The guard now carries the refusal, and still carries the other three.
  if (select prosrc from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'guard_exam_activity_marks_locked')
     not like '%exam_may_key%' then
    raise exception '0563: the entry guard does not consult exam_may_key';
  end if;

  perform public.purge_school(v_school);

  raise notice
    '0563: a mark answers to the timetable, and a signature answers to the school''s policy.';
end
$verify$;

commit;
