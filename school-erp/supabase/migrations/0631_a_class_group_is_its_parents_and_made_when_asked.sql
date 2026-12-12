-- =============================================================================
-- 0631 — a class group is its parents and its teachers, and it is made when
--        somebody asks for it
--
-- ── What a class group was ─────────────────────────────────────────────────
-- 0121 gave every section a chat group the moment the section existed, and
-- filled it with the class teacher and every STUDENT holding a portal login
-- (`students.profile_id`). That was 0093's model of a family: one login per
-- child. 0133 replaced it with `guardians` — one login per parent, many
-- children per parent — and the schools running today hand out parent logins
-- only. So every class group in the estate held one person, the class
-- teacher, talking to nobody: the parents the group exists for were never in
-- it, and the subject teachers who post the homework were not in it either.
--
-- ── What it is now ─────────────────────────────────────────────────────────
-- Members, worked out from the school record and kept in step with it:
--
--   * admin  — the class teacher, the assistant class teacher, and every
--              subject teacher of the section (a class-wide allocation counts
--              for every section, a section allocation for its own), from both
--              `class_subjects.staff_id` and `class_subject_teachers` (0148).
--              Admin because the group is `send_policy = 'admins_only'`: the
--              teachers post, the families read.
--   * member — every parent login (`guardians.profile_id`) linked to a student
--              of the section whose status is 'active'.
--
-- A login that has been shut (`profiles.is_active = false`, which is what
-- `setGuardianLoginEnabled` and the staff equivalent write — see 0606) is not a
-- member. Student logins are no longer members at all.
--
-- When a student is marked inactive their parents leave the group; marked
-- active again, they come back. The same for a new admission, a section
-- change, a parent's login being made or shut, a class teacher or a subject
-- teacher being reassigned, and a staff member leaving. Every one of those
-- reaches `sync_section_chat_group` through a trigger below.
--
-- ── Made when asked, not for every section ─────────────────────────────────
-- `sync_section_chat_group` no longer creates a group. It reconciles one that
-- exists and returns at once for a section that has none — which also makes
-- the per-student trigger cheaper than it was for every section that never
-- wanted a group. Groups are made by `create_class_chat_groups`, from the
-- Class groups dialog in /chat: pick the classes, press Create.
--
-- Administrators may always create them. Staff may when the school turns on
-- `chat_settings.staff_class_group_creation`, and then only for sections they
-- teach (class teacher, assistant, or subject teacher) — the same teaching
-- relationship every other chat setting is written in.
--
-- ── The groups 0121 made on its own ────────────────────────────────────────
-- Every section already has one. Those that have never carried a message (and
-- have nothing scheduled into them) are deleted here: nobody asked for them,
-- nothing is lost, and leaving them would make every section read "already
-- created" in the dialog that is supposed to let a school choose. Their
-- `chat_activity_log` rows go with them (the FK cascades), and those rows are
-- only the sync's own "member synced in/out" lines. A group somebody has
-- written in is kept and re-filled under the new rule.
--
-- ── The staff picker's parent rows ─────────────────────────────────────────
-- `chat_family_directory` is the new "Parents" bucket of the staff recipient
-- picker: one row per parent per child — parent's name, father/mother, the
-- child's name, class, section and roll number — filterable by class, section
-- and relation. `chat_directory` (0300) is untouched because the Flutter app
-- reads its columns as they are (mobile/lib/chat_data.dart).
-- =============================================================================

begin;

/* -------------------------------------------------------------------------- */
/* 1. The setting                                                             */
/* -------------------------------------------------------------------------- */

alter table public.chat_settings
  add column if not exists staff_class_group_creation boolean not null default false;

comment on column public.chat_settings.staff_class_group_creation is
  'Staff may create class groups (parents + teachers of a section, kept in step '
  'with the roll) for the sections they teach. Administrators always may. 0631.';

/*
 * 0296's body with 0344's one-line fix (`v_role := public.active_role()`),
 * restated whole because it lists every column by name and the new flag has to
 * be one of them.
 */
create or replace function public.save_chat_settings(p_settings jsonb)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_school uuid := public.current_school_id();
  v_role   text;
begin
  -- 0343: the role of THIS session, not of the account.
  v_role := public.active_role();
  if v_role is null or v_role not in ('admin', 'super_admin') then
    raise exception 'Only an administrator can change chat settings';
  end if;

  insert into public.chat_settings as c (
    school_id, staff_group_creation, staff_direct_messages, teacher_parent_group_creation,
    class_teacher_initiates, subject_teacher_initiates, parent_initiates_class_teacher,
    parent_initiates_subject_teacher, additional_class_teacher, additional_subject_teacher,
    staff_class_group_creation,
    updated_at, updated_by
  )
  values (
    v_school,
    coalesce((p_settings->>'staff_group_creation')::boolean, false),
    coalesce((p_settings->>'staff_direct_messages')::boolean, false),
    coalesce((p_settings->>'teacher_parent_group_creation')::boolean, false),
    coalesce((p_settings->>'class_teacher_initiates')::boolean, false),
    coalesce((p_settings->>'subject_teacher_initiates')::boolean, false),
    coalesce((p_settings->>'parent_initiates_class_teacher')::boolean, false),
    coalesce((p_settings->>'parent_initiates_subject_teacher')::boolean, false),
    coalesce((p_settings->>'additional_class_teacher')::boolean, false),
    coalesce((p_settings->>'additional_subject_teacher')::boolean, false),
    coalesce((p_settings->>'staff_class_group_creation')::boolean, false),
    now(), auth.uid()
  )
  on conflict (school_id) do update set
    staff_group_creation             = excluded.staff_group_creation,
    staff_direct_messages            = excluded.staff_direct_messages,
    teacher_parent_group_creation    = excluded.teacher_parent_group_creation,
    class_teacher_initiates          = excluded.class_teacher_initiates,
    subject_teacher_initiates        = excluded.subject_teacher_initiates,
    parent_initiates_class_teacher   = excluded.parent_initiates_class_teacher,
    parent_initiates_subject_teacher = excluded.parent_initiates_subject_teacher,
    additional_class_teacher         = excluded.additional_class_teacher,
    additional_subject_teacher       = excluded.additional_subject_teacher,
    staff_class_group_creation       = excluded.staff_class_group_creation,
    updated_at                       = now(),
    updated_by                       = auth.uid()
  where c.school_id = v_school;
end
$function$;

/*
 * 0540's body plus the one field. A composite variable starts with every field
 * null, so without this line a school with no settings row would read the new
 * flag as null rather than false.
 */
create or replace function public.get_chat_settings(p_school_id uuid default null)
returns public.chat_settings
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_school uuid := coalesce(p_school_id, public.current_school_id());
  v_row    public.chat_settings;
begin
  perform public.assert_tenant(v_school);

  select * into v_row from public.chat_settings where school_id = v_school;
  if found then
    return v_row;
  end if;

  v_row.school_id                        := v_school;
  v_row.staff_group_creation             := false;
  v_row.staff_direct_messages            := false;
  v_row.teacher_parent_group_creation    := false;
  v_row.class_teacher_initiates          := false;
  v_row.subject_teacher_initiates        := false;
  v_row.parent_initiates_class_teacher   := false;
  v_row.parent_initiates_subject_teacher := false;
  v_row.additional_class_teacher         := false;
  v_row.additional_subject_teacher       := false;
  v_row.staff_class_group_creation       := false;
  v_row.updated_at                       := now();
  v_row.updated_by                       := null;

  return v_row;
end
$function$;

-- CREATE OR REPLACE keeps the ACL, but say it again: 0540's whole point.
revoke all on function public.get_chat_settings(uuid) from public, anon, authenticated;


/* -------------------------------------------------------------------------- */
/* 2. Who belongs in a section's class group — the rule, in one place         */
/* -------------------------------------------------------------------------- */

create or replace function public.class_chat_group_targets(p_section_id uuid)
returns table (profile_id uuid, role text)
language sql
stable
security definer
set search_path to 'public'
as $function$
  with sec as (
    select s.id, s.class_id, s.class_teacher_id, s.assistant_class_teacher_id
      from public.sections s
     where s.id = p_section_id
  ),
  teacher_ids as (
    select sec.class_teacher_id as staff_id from sec
    union
    select sec.assistant_class_teacher_id from sec
    union
    -- A class-wide allocation (section_id null) is every section's; a section
    -- allocation is its own section's only — the rule 0404 uses.
    select cs.staff_id
      from public.class_subjects cs
      join sec on cs.class_id = sec.class_id
     where cs.section_id is null or cs.section_id = sec.id
    union
    select cst.staff_id
      from public.class_subject_teachers cst
      join public.class_subjects cs on cs.id = cst.class_subject_id
      join sec on cs.class_id = sec.class_id
     where cs.section_id is null or cs.section_id = sec.id
  ),
  teachers as (
    select st.profile_id, 'admin'::text as role
      from teacher_ids t
      join public.staff    st on st.id = t.staff_id
      join public.profiles p  on p.id  = st.profile_id
     where coalesce(st.status, 'active') = 'active'
       and p.is_active
  ),
  parents as (
    select g.profile_id, 'member'::text as role
      from public.students s
      join public.guardian_students gs on gs.student_id = s.id
      join public.guardians         g  on g.id = gs.guardian_id
      join public.profiles          p  on p.id = g.profile_id
     where s.section_id = p_section_id
       and s.status = 'active'
       and g.is_active
       and p.is_active
  )
  -- One row per person; a teacher who is also a parent in the class is an
  -- admin, because that is the role that lets them post.
  select distinct on (x.profile_id) x.profile_id, x.role
    from (select * from teachers union all select * from parents) x
   order by x.profile_id, (x.role = 'admin') desc
$function$;

comment on function public.class_chat_group_targets(uuid) is
  'Who belongs in a section''s class chat group: class/assistant/subject '
  'teachers (admin) and the parent logins of its active students (member). '
  'Trigger-only. 0631.';


/* -------------------------------------------------------------------------- */
/* 3. The sync — reconciles a group that exists, never makes one              */
/* -------------------------------------------------------------------------- */

create or replace function public.sync_section_chat_group(p_section_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_section record;
  v_name    text;
  v_conv_id uuid;
begin
  -- 0631: a class group exists only once somebody has created it. Checked
  -- first, because this runs on every student and staff edit and nearly every
  -- call is for a section without a group.
  select c.id into v_conv_id
    from public.conversations c
   where c.sync_section_id = p_section_id
     and c.group_kind = 'class';

  if v_conv_id is null then
    return;
  end if;

  select s.school_id, s.name as section_name, k.name as class_name
    into v_section
    from public.sections s
    join public.classes  k on k.id = s.class_id
   where s.id = p_section_id;

  if not found then
    return;
  end if;

  v_name := v_section.class_name || ' - ' || v_section.section_name;
  update public.conversations
     set name = v_name
   where id = v_conv_id and name is distinct from v_name;

  -- Out: synced members the rule no longer names. A row that is not synced —
  -- the administrator who created the group — is never touched.
  with removed as (
    delete from public.conversation_participants cp
     where cp.conversation_id = v_conv_id
       and cp.is_synced
       and cp.profile_id not in (
         select t.profile_id from public.class_chat_group_targets(p_section_id) t
       )
    returning cp.profile_id
  )
  insert into public.chat_activity_log (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  select v_section.school_id, v_conv_id, null, 'System · Smart Group Sync', 'group_member_synced_out', profile_id, v_name,
         jsonb_build_object('group_kind', 'class', 'section_id', p_section_id)
    from removed;

  -- In: everyone the rule names. An existing synced row only changes when its
  -- role does, so a routine edit does not rewrite forty rows to themselves.
  with upserted as (
    insert into public.conversation_participants as cp (conversation_id, profile_id, role, is_synced)
    select v_conv_id, t.profile_id, t.role, true
      from public.class_chat_group_targets(p_section_id) t
    on conflict (conversation_id, profile_id) do update
       set role = excluded.role
     where cp.is_synced
       and cp.role is distinct from excluded.role
    returning cp.profile_id, (xmax = 0) as inserted
  )
  insert into public.chat_activity_log (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  select v_section.school_id, v_conv_id, null, 'System · Smart Group Sync', 'group_member_synced_in', profile_id, v_name,
         jsonb_build_object('group_kind', 'class', 'section_id', p_section_id)
    from upserted
   where inserted;
end
$function$;

/* Fan-out helpers: everything a change to one person or one allocation touches. */

create or replace function public.sync_class_chat_groups_for_class(p_class_id uuid, p_section_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  for v_id in
    select s.id
      from public.sections s
      join public.conversations c on c.sync_section_id = s.id and c.group_kind = 'class'
     where s.class_id = p_class_id
       and (p_section_id is null or s.id = p_section_id)
  loop
    perform public.sync_section_chat_group(v_id);
  end loop;
end
$function$;

create or replace function public.sync_class_chat_groups_for_staff(p_staff_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  for v_id in
    select distinct s.id
      from public.sections s
      join public.conversations c on c.sync_section_id = s.id and c.group_kind = 'class'
     where s.class_teacher_id = p_staff_id
        or s.assistant_class_teacher_id = p_staff_id
        or exists (
             select 1
               from public.class_subjects cs
              where cs.class_id = s.class_id
                and (cs.section_id is null or cs.section_id = s.id)
                and (cs.staff_id = p_staff_id
                     or exists (select 1 from public.class_subject_teachers cst
                                 where cst.class_subject_id = cs.id and cst.staff_id = p_staff_id))
           )
  loop
    perform public.sync_section_chat_group(v_id);
  end loop;
end
$function$;

create or replace function public.sync_class_chat_groups_for_guardian(p_guardian_id uuid)
returns void
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  for v_id in
    select distinct st.section_id
      from public.guardian_students gs
      join public.students st on st.id = gs.student_id
      join public.conversations c on c.sync_section_id = st.section_id and c.group_kind = 'class'
     where gs.guardian_id = p_guardian_id
  loop
    perform public.sync_section_chat_group(v_id);
  end loop;
end
$function$;


/* -------------------------------------------------------------------------- */
/* 4. Triggers — every edit that can change the answer                        */
/* -------------------------------------------------------------------------- */

-- Sections: no longer on INSERT (a new section has no group to sync), and now
-- on the assistant class teacher too.
drop trigger if exists trg_sync_section_chat_group on public.sections;
create trigger trg_sync_section_chat_group
  after update of class_id, name, class_teacher_id, assistant_class_teacher_id on public.sections
  for each row execute function public.trg_sync_section_chat_group_fn();

-- Classes: renaming "Grade 1" renames "Grade 1 - A".
create or replace function public.trg_sync_class_chat_groups_on_class()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  perform public.sync_class_chat_groups_for_class(new.id, null);
  return null;
end
$function$;

drop trigger if exists trg_sync_class_chat_groups_classes on public.classes;
create trigger trg_sync_class_chat_groups_classes
  after update of name on public.classes
  for each row when (old.name is distinct from new.name)
  execute function public.trg_sync_class_chat_groups_on_class();

-- Students: 0121's trigger stands as it is (insert, delete, section_id,
-- profile_id, status). Active → inactive and back is the `status` column.

-- The parent ↔ child link.
create or replace function public.trg_sync_class_chat_groups_on_link()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_section uuid;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    select section_id into v_section from public.students where id = old.student_id;
    if v_section is not null then
      perform public.sync_section_chat_group(v_section);
    end if;
  end if;

  if tg_op in ('INSERT', 'UPDATE') then
    select section_id into v_section from public.students where id = new.student_id;
    if v_section is not null then
      perform public.sync_section_chat_group(v_section);
    end if;
  end if;

  return null;
end
$function$;

drop trigger if exists trg_sync_class_chat_groups_links on public.guardian_students;
create trigger trg_sync_class_chat_groups_links
  after insert or delete or update of student_id, guardian_id on public.guardian_students
  for each row execute function public.trg_sync_class_chat_groups_on_link();

-- The parent: a login made (profile_id), or the parent record switched off.
create or replace function public.trg_sync_class_chat_groups_on_guardian()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  perform public.sync_class_chat_groups_for_guardian(new.id);
  return null;
end
$function$;

drop trigger if exists trg_sync_class_chat_groups_guardians on public.guardians;
create trigger trg_sync_class_chat_groups_guardians
  after update of profile_id, is_active on public.guardians
  for each row
  when (old.profile_id is distinct from new.profile_id or old.is_active is distinct from new.is_active)
  execute function public.trg_sync_class_chat_groups_on_guardian();

-- The login itself shut or reopened. Fires only when `is_active` actually
-- changes, so `touchLastSeen` and every other profile write pass straight by.
create or replace function public.trg_sync_class_chat_groups_on_profile()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_id uuid;
begin
  for v_id in select g.id from public.guardians g where g.profile_id = new.id loop
    perform public.sync_class_chat_groups_for_guardian(v_id);
  end loop;
  for v_id in select st.id from public.staff st where st.profile_id = new.id loop
    perform public.sync_class_chat_groups_for_staff(v_id);
  end loop;
  return null;
end
$function$;

drop trigger if exists trg_sync_class_chat_groups_profiles on public.profiles;
create trigger trg_sync_class_chat_groups_profiles
  after update of is_active on public.profiles
  for each row when (old.is_active is distinct from new.is_active)
  execute function public.trg_sync_class_chat_groups_on_profile();

-- Staff: 0121's department half, line for line, with the class half widened
-- from "sections where I am the class teacher" to every section I teach.
create or replace function public.trg_sync_department_chat_group_on_staff()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op = 'DELETE' then
    if old.department_id is not null then
      perform public.sync_department_chat_group(old.department_id);
    end if;
    -- The allocations that named this person are cascade-deleted or nulled,
    -- and their own triggers resync those sections.
    return old;
  end if;

  -- Nested IFs, not one AND: OLD is unassigned on the INSERT-fired call (0121).
  if tg_op = 'UPDATE' then
    if old.department_id is not null and old.department_id is distinct from new.department_id then
      perform public.sync_department_chat_group(old.department_id);
    end if;
  end if;

  if new.department_id is not null then
    perform public.sync_department_chat_group(new.department_id);
  end if;

  perform public.sync_class_chat_groups_for_staff(new.id);

  return new;
end
$function$;

-- Subject allocations: who teaches what, in which class or section.
create or replace function public.trg_sync_class_chat_groups_on_class_subject()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
begin
  if tg_op in ('UPDATE', 'DELETE') then
    perform public.sync_class_chat_groups_for_class(old.class_id, old.section_id);
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    perform public.sync_class_chat_groups_for_class(new.class_id, new.section_id);
  end if;
  return null;
end
$function$;

drop trigger if exists trg_sync_class_chat_groups_class_subjects on public.class_subjects;
create trigger trg_sync_class_chat_groups_class_subjects
  after insert or delete or update of staff_id, section_id, class_id on public.class_subjects
  for each row execute function public.trg_sync_class_chat_groups_on_class_subject();

create or replace function public.trg_sync_class_chat_groups_on_subject_teacher()
returns trigger
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_cs record;
begin
  if tg_op in ('UPDATE', 'DELETE') then
    -- On a cascade from class_subjects the parent row is already gone; its own
    -- trigger has resynced the sections, so there is nothing to look up.
    select class_id, section_id into v_cs from public.class_subjects where id = old.class_subject_id;
    if found then
      perform public.sync_class_chat_groups_for_class(v_cs.class_id, v_cs.section_id);
    end if;
  end if;
  if tg_op in ('INSERT', 'UPDATE') then
    select class_id, section_id into v_cs from public.class_subjects where id = new.class_subject_id;
    if found then
      perform public.sync_class_chat_groups_for_class(v_cs.class_id, v_cs.section_id);
    end if;
  end if;
  return null;
end
$function$;

drop trigger if exists trg_sync_class_chat_groups_subject_teachers on public.class_subject_teachers;
create trigger trg_sync_class_chat_groups_subject_teachers
  after insert or delete or update of staff_id, class_subject_id on public.class_subject_teachers
  for each row execute function public.trg_sync_class_chat_groups_on_subject_teacher();


/* -------------------------------------------------------------------------- */
/* 5. Who may create, and for which sections                                  */
/* -------------------------------------------------------------------------- */

create or replace function public.staff_teaches_section(p_staff_id uuid, p_section_id uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
      from public.sections s
     where s.id = p_section_id
       and (
            s.class_teacher_id = p_staff_id
         or s.assistant_class_teacher_id = p_staff_id
         or exists (
              select 1
                from public.class_subjects cs
               where cs.class_id = s.class_id
                 and (cs.section_id is null or cs.section_id = s.id)
                 and (cs.staff_id = p_staff_id
                      or exists (select 1 from public.class_subject_teachers cst
                                  where cst.class_subject_id = cs.id and cst.staff_id = p_staff_id))
            )
       )
  )
$function$;

/**
 * The caller's standing to create class groups: 'admin' (every section),
 * 'staff' (the sections they teach) or null (none). Reads the session, never
 * an argument.
 */
create or replace function public.class_chat_group_creator()
returns table (kind text, staff_id uuid)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_school uuid := public.current_school_id();
  v_uid    uuid := auth.uid();
  v_staff  uuid;
begin
  if v_school is null or v_uid is null then
    return;
  end if;

  if public.is_school_admin() then
    kind := 'admin';
    staff_id := null;
    return next;
    return;
  end if;

  if not exists (
    select 1 from public.chat_settings c
     where c.school_id = v_school and c.staff_class_group_creation
  ) then
    return;
  end if;

  select st.id into v_staff
    from public.staff st
   where st.profile_id = v_uid
     and st.school_id = v_school
     and coalesce(st.status, 'active') = 'active'
   limit 1;

  if v_staff is null then
    return;
  end if;

  kind := 'staff';
  staff_id := v_staff;
  return next;
end
$function$;


/* -------------------------------------------------------------------------- */
/* 6. The dialog's list: every section of the year, and its group if any      */
/* -------------------------------------------------------------------------- */

create or replace function public.chat_class_group_overview()
returns table (
  section_id          uuid,
  class_id            uuid,
  class_name          text,
  section_name        text,
  conversation_id     uuid,
  member_count        int,
  parent_count        int,
  teacher_count       int,
  class_teacher_name  text
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_school  uuid := public.current_school_id();
  v_kind    text;
  v_staff   uuid;
  v_active  uuid;
begin
  select c.kind, c.staff_id into v_kind, v_staff from public.class_chat_group_creator() c;
  if v_kind is null then
    raise exception 'You are not allowed to create class groups. An administrator can allow staff to under Chat settings.'
      using errcode = '42501';
  end if;

  -- The year the school is standing in. With none active, every section —
  -- a school mid-setup still sees its classes.
  select a.id into v_active
    from public.academic_sessions a
   where a.school_id = v_school and a.is_active
   limit 1;

  return query
  select s.id,
         k.id,
         k.name,
         s.name,
         conv.id,
         coalesce(mem.n, 0)::int,
         coalesce(tgt.parents, 0)::int,
         coalesce(tgt.teachers, 0)::int,
         ct.full_name
    from public.sections s
    join public.classes  k on k.id = s.class_id
    left join public.conversations conv
           on conv.sync_section_id = s.id and conv.group_kind = 'class'
    left join lateral (
           select count(*) as n
             from public.conversation_participants cp
            where cp.conversation_id = conv.id
         ) mem on true
    left join lateral (
           select count(*) filter (where t.role = 'member') as parents,
                  count(*) filter (where t.role = 'admin')  as teachers
             from public.class_chat_group_targets(s.id) t
         ) tgt on true
    left join public.staff ct on ct.id = s.class_teacher_id
   where s.school_id = v_school
     and (v_active is null or k.academic_session_id = v_active)
     and (v_kind = 'admin' or public.staff_teaches_section(v_staff, s.id))
   order by k.sort_order, k.name, s.sort_order, s.name;
end
$function$;

comment on function public.chat_class_group_overview() is
  'Sections of the active year the caller may create class chat groups for, '
  'with the group if it exists and how many parents and teachers it would '
  'hold. Admins see every section; staff (when chat_settings allows) the '
  'sections they teach. 0631.';


/* -------------------------------------------------------------------------- */
/* 7. Create — pick the classes, press Create                                 */
/* -------------------------------------------------------------------------- */

create or replace function public.create_class_chat_groups(p_section_ids uuid[])
returns table (section_id uuid, conversation_id uuid, created boolean)
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_school  uuid := public.current_school_id();
  v_uid     uuid := auth.uid();
  v_kind    text;
  v_staff   uuid;
  v_active  uuid;
  v_sec     record;
  v_conv    uuid;
begin
  select c.kind, c.staff_id into v_kind, v_staff from public.class_chat_group_creator() c;
  if v_kind is null then
    raise exception 'Your school''s chat settings do not allow you to create class groups. An administrator can turn this on under Chat settings.'
      using errcode = '42501';
  end if;

  select a.id into v_active
    from public.academic_sessions a
   where a.school_id = v_school and a.is_active
   limit 1;

  for v_sec in
    select s.id, s.name as section_name, k.name as class_name, k.academic_session_id
      from public.sections s
      join public.classes  k on k.id = s.class_id
     where s.id = any(coalesce(p_section_ids, '{}'::uuid[]))
       -- Another school's section is not refused with a message, it is simply
       -- not found: the id says nothing about anything the caller may see.
       and s.school_id = v_school
     order by k.sort_order, k.name, s.sort_order, s.name
     -- Two administrators pressing Create on the same class at once must not
     -- make two groups. The row lock queues the second behind the first, and
     -- the second then finds the first one's group.
       for update of s
  loop
    if v_kind = 'staff' and not public.staff_teaches_section(v_staff, v_sec.id) then
      raise exception 'You can only create class groups for the classes you teach, and % - % is not one of them.',
        v_sec.class_name, v_sec.section_name
        using errcode = '42501';
    end if;

    select c.id into v_conv
      from public.conversations c
     where c.sync_section_id = v_sec.id and c.group_kind = 'class';

    if v_conv is not null then
      section_id := v_sec.id;
      conversation_id := v_conv;
      created := false;
      return next;
      continue;
    end if;

    insert into public.conversations
      (school_id, kind, name, group_kind, sync_section_id, send_policy, created_by, archived_at)
    values
      (v_school, 'group', v_sec.class_name || ' - ' || v_sec.section_name, 'class', v_sec.id,
       'admins_only', v_uid,
       -- 0544's rule: a group of a year the school is not standing in is born
       -- archived.
       case when v_active is not null and v_sec.academic_session_id is distinct from v_active
            then now() end)
    returning id into v_conv;

    -- An administrator who made the group is in it and may post, whether or
    -- not they teach the class. Not synced, so the roll never takes them out.
    -- A teacher who made it is already in it as one of its teachers.
    if v_kind = 'admin' then
      insert into public.conversation_participants (conversation_id, profile_id, role, is_synced)
      values (v_conv, v_uid, 'admin', false)
      on conflict do nothing;
    end if;

    perform public.sync_section_chat_group(v_sec.id);

    section_id := v_sec.id;
    conversation_id := v_conv;
    created := true;
    return next;
  end loop;
end
$function$;

comment on function public.create_class_chat_groups(uuid[]) is
  'Creates the class chat group of each named section that has none, fills it '
  '(parents of active students + class/subject teachers) and returns one row '
  'per section. Admins: any section. Staff: sections they teach, when '
  'chat_settings.staff_class_group_creation is on. 0631.';


/* -------------------------------------------------------------------------- */
/* 8. The staff picker's parent rows                                          */
/* -------------------------------------------------------------------------- */

create or replace function public.chat_family_directory(
  p_query      text default '',
  p_class_id   uuid default null,
  p_section_id uuid default null,
  p_relation   text default null,
  p_limit      int  default 200
)
returns table (
  id            uuid,
  full_name     text,
  role          text,
  avatar_url    text,
  last_seen_at  timestamptz,
  relation      text,
  student_id    uuid,
  student_name  text,
  class_id      uuid,
  class_name    text,
  section_id    uuid,
  section_name  text,
  roll_no       int,
  admission_no  text
)
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_uid      uuid := auth.uid();
  v_school   uuid := public.current_school_id();
  v_role     text := public.active_role();
  v_trimmed  text := btrim(coalesce(p_query, ''));
  v_relation text := nullif(btrim(coalesce(p_relation, '')), '');
  v_limit    int  := least(greatest(coalesce(p_limit, 200), 1), 500);
  v_active   uuid;
begin
  if v_school is null or v_uid is null then
    return;
  end if;

  -- Staff only. A child's name, class and roll number are the school's to
  -- show its own staff; a family must not be able to page through other
  -- families' children by calling this from the portal.
  if v_role is null or v_role in ('parent', 'student') then
    return;
  end if;

  select a.id into v_active
    from public.academic_sessions a
   where a.school_id = v_school and a.is_active
   limit 1;

  return query
  select c.id, c.full_name, c.role, c.avatar_url, c.last_seen_at,
         c.relation, c.student_id, c.student_name,
         c.class_id, c.class_name, c.section_id, c.section_name,
         c.roll_no, c.admission_no
    from (
      select p.id, p.full_name, p.role, p.avatar_url, p.last_seen_at,
             -- The link says how this adult is related to THIS child; the
             -- guardian row is the fallback when the link was left generic.
             case when gs.relation <> 'guardian' then gs.relation else g.relation end as relation,
             s.id as student_id,
             btrim(s.first_name || ' ' || coalesce(s.last_name, '')) as student_name,
             k.id as class_id, k.name as class_name,
             sec.id as section_id, sec.name as section_name,
             s.roll_no, s.admission_no
        from public.students s
        join public.sections          sec on sec.id = s.section_id
        join public.classes           k   on k.id   = sec.class_id
        join public.guardian_students gs  on gs.student_id = s.id
        join public.guardians         g   on g.id   = gs.guardian_id
        join public.profiles          p   on p.id   = g.profile_id
       where s.school_id = v_school
         and s.status = 'active'
         and (v_active is null or k.academic_session_id = v_active)
         and g.is_active
         and p.is_active
         and p.id <> v_uid
         and (p_class_id   is null or k.id   = p_class_id)
         and (p_section_id is null or sec.id = p_section_id)
         and (v_relation is null
              or (case when gs.relation <> 'guardian' then gs.relation else g.relation end) = v_relation)
         and (
              v_trimmed = ''
           or p.full_name ilike '%' || v_trimmed || '%'
           or (s.first_name || ' ' || coalesce(s.last_name, '')) ilike '%' || v_trimmed || '%'
           or s.admission_no ilike '%' || v_trimmed || '%'
           or s.roll_no::text = v_trimmed
         )
       -- Every key qualified: a bare `student_name` here would collide with
       -- the OUT parameter of the same name.
       order by k.sort_order, k.name, sec.sort_order, sec.name,
                s.roll_no nulls last, s.first_name, s.last_name,
                case (case when gs.relation <> 'guardian' then gs.relation else g.relation end)
                  when 'father' then 0 when 'mother' then 1 else 2 end,
                p.full_name
      -- A fence: the reachability check below is the expensive part, and it
      -- must run over the sorted stream and stop at the limit, not over every
      -- family in the school before the sort.
      offset 0
    ) c
   where public.chat_roles_may_interact(v_uid, c.id)
   limit v_limit;
end
$function$;

comment on function public.chat_family_directory(text, uuid, uuid, text, int) is
  'Staff recipient picker, Parents bucket: one row per parent login per active '
  'child of the current year — relation, child, class, section, roll number — '
  'filterable by class, section and relation, gated by chat_roles_may_interact '
  'like chat_directory. Returns nothing to a parent or student session. 0631.';


/* -------------------------------------------------------------------------- */
/* 9. Doors                                                                   */
/*                                                                            */
/* `from public` does the work — Postgres grants EXECUTE to PUBLIC on every new */
/* function (0540). The trigger-only helpers take an id and write, so nobody   */
/* signed in may call them; the triggers run them as their owner regardless.   */
/* -------------------------------------------------------------------------- */

revoke all on function public.class_chat_group_targets(uuid)              from public, anon, authenticated;
revoke all on function public.sync_section_chat_group(uuid)               from public, anon, authenticated;
revoke all on function public.sync_class_chat_groups_for_class(uuid, uuid) from public, anon, authenticated;
revoke all on function public.sync_class_chat_groups_for_staff(uuid)      from public, anon, authenticated;
revoke all on function public.sync_class_chat_groups_for_guardian(uuid)   from public, anon, authenticated;
revoke all on function public.staff_teaches_section(uuid, uuid)           from public, anon, authenticated;
revoke all on function public.class_chat_group_creator()                  from public, anon;

revoke all on function public.chat_class_group_overview()                 from public, anon;
revoke all on function public.create_class_chat_groups(uuid[])            from public, anon;
revoke all on function public.chat_family_directory(text, uuid, uuid, text, int) from public, anon;

grant execute on function public.class_chat_group_creator()                to authenticated;
grant execute on function public.chat_class_group_overview()               to authenticated;
grant execute on function public.create_class_chat_groups(uuid[])          to authenticated;
grant execute on function public.chat_family_directory(text, uuid, uuid, text, int) to authenticated;


/* -------------------------------------------------------------------------- */
/* 10. The groups nobody asked for                                            */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_deleted int;
  v_kept    int;
  v_id      uuid;
begin
  with gone as (
    delete from public.conversations c
     where c.group_kind = 'class'
       and not exists (select 1 from public.messages m where m.conversation_id = c.id)
       and not exists (select 1 from public.chat_scheduled_messages sm where sm.conversation_id = c.id)
    returning c.id
  )
  select count(*) into v_deleted from gone;

  -- What is left was written in. Refill it under the new rule: students out,
  -- parents and subject teachers in.
  v_kept := 0;
  for v_id in
    select c.sync_section_id from public.conversations c
     where c.group_kind = 'class' and c.sync_section_id is not null
  loop
    perform public.sync_section_chat_group(v_id);
    v_kept := v_kept + 1;
  end loop;

  raise notice '0631: removed % unused class group(s); kept and refilled % in use.', v_deleted, v_kept;
end $$;


/* -------------------------------------------------------------------------- */
/* 11. Self-verification                                                      */
/* -------------------------------------------------------------------------- */

do $$
declare
  v_fn  text;
  v_bad text;
begin
  -- Trigger-only helpers: no signed-in role may call them.
  foreach v_fn in array array[
    'public.class_chat_group_targets(uuid)',
    'public.sync_section_chat_group(uuid)',
    'public.sync_class_chat_groups_for_class(uuid, uuid)',
    'public.sync_class_chat_groups_for_staff(uuid)',
    'public.sync_class_chat_groups_for_guardian(uuid)',
    'public.staff_teaches_section(uuid, uuid)'
  ] loop
    if to_regprocedure(v_fn) is null then
      raise exception '0631: % is missing', v_fn;
    end if;
    if has_function_privilege('anon', to_regprocedure(v_fn), 'EXECUTE')
       or has_function_privilege('authenticated', to_regprocedure(v_fn), 'EXECUTE') then
      raise exception '0631: % must not be callable by anon or authenticated', v_fn;
    end if;
  end loop;

  -- The three the app calls.
  foreach v_fn in array array[
    'public.chat_class_group_overview()',
    'public.create_class_chat_groups(uuid[])',
    'public.chat_family_directory(text, uuid, uuid, text, int)'
  ] loop
    if not has_function_privilege('authenticated', to_regprocedure(v_fn), 'EXECUTE') then
      raise exception '0631: % is not callable by authenticated', v_fn;
    end if;
    if has_function_privilege('anon', to_regprocedure(v_fn), 'EXECUTE') then
      raise exception '0631: % is callable by anon', v_fn;
    end if;
  end loop;

  if has_function_privilege('authenticated', to_regprocedure('public.get_chat_settings(uuid)'), 'EXECUTE') then
    raise exception '0631: get_chat_settings is callable by authenticated again (see 0540)';
  end if;

  -- The sync must no longer create.
  if (select prosrc from pg_proc where oid = to_regprocedure('public.sync_section_chat_group(uuid)'))
       like '%insert into public.conversations%' then
    raise exception '0631: sync_section_chat_group still creates groups';
  end if;

  -- Every trigger in place.
  if not exists (select 1 from pg_trigger where tgname = 'trg_sync_class_chat_groups_links'
                  and tgrelid = 'public.guardian_students'::regclass) then
    raise exception '0631: guardian_students trigger missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_sync_class_chat_groups_guardians'
                  and tgrelid = 'public.guardians'::regclass) then
    raise exception '0631: guardians trigger missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_sync_class_chat_groups_profiles'
                  and tgrelid = 'public.profiles'::regclass) then
    raise exception '0631: profiles trigger missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_sync_class_chat_groups_class_subjects'
                  and tgrelid = 'public.class_subjects'::regclass) then
    raise exception '0631: class_subjects trigger missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_sync_class_chat_groups_subject_teachers'
                  and tgrelid = 'public.class_subject_teachers'::regclass) then
    raise exception '0631: class_subject_teachers trigger missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_sync_section_chat_group_students'
                  and tgrelid = 'public.students'::regclass) then
    raise exception '0631: the students trigger from 0121 is gone';
  end if;

  -- No student login is left in a class group as a synced member.
  select string_agg(distinct c.name, ', ') into v_bad
    from public.conversation_participants cp
    join public.conversations c on c.id = cp.conversation_id
    join public.profiles p on p.id = cp.profile_id
   where c.group_kind = 'class' and cp.is_synced and p.role = 'student';
  if v_bad is not null then
    raise exception '0631: student logins still synced into: %', v_bad;
  end if;

  raise notice '0631: class groups are parents and teachers, and are made when asked.';
end $$;

commit;

notify pgrst, 'reload schema';
