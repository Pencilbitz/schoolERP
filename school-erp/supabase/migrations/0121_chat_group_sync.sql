-- =============================================================================
-- 0121 — CLASS / DEPARTMENT CHAT GROUPS: the trigger 0116 reserved a column
-- comment for ("0117, migration adding it comes next") but never shipped —
-- 0117 ended up being an unrelated RLS recursion fix instead. `group_kind`,
-- `sync_section_id`, `sync_department_id` and `conversation_participants
-- .is_synced` have sat unused since. This migration is that trigger.
--
-- One `conversations` row per section and per department, membership kept in
-- sync with `students`/`staff` rather than set once at creation:
--   * a class group's admin is the section's class_teacher_id (0093), members
--     are every student in the section holding a portal login
--     (profile_id is not null, status = 'active'); send_policy = admins_only,
--     because this group mixes staff and guardians and is a broadcast channel,
--     not an open room.
--   * a department group's members are every staff row in the department
--     holding a login; send_policy = everyone, because this is a staff-only
--     coordination channel, not a broadcast.
--
-- Both sync functions reconcile (diff) rather than delete-all/insert-all, so
-- a routine section edit does not bounce every member's Realtime
-- conversation_participants subscription for no reason. Both are safe to call
-- for a section/department with zero eligible members yet — the group is
-- created (empty) so staff can find a section's channel before any student
-- has a portal login.
--
-- add_group_member/remove_group_member/set_group_admin/update_group_conversation
-- (0116) already refuse to touch a `group_kind <> 'custom'` row, so these are
-- the only writers a synced group's participant rows ever get.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. sync_section_chat_group — one class group per section.
-- -----------------------------------------------------------------------------
create or replace function public.sync_section_chat_group(p_section_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_section record;
  v_name    text;
  v_conv_id uuid;
begin
  select s.school_id, s.class_teacher_id, s.name as section_name, c.name as class_name
    into v_section
    from public.sections s
    join public.classes c on c.id = s.class_id
   where s.id = p_section_id;

  if not found then
    return; -- section gone (hard-deleted, or a bad id) — nothing to sync
  end if;

  v_name := v_section.class_name || ' - ' || v_section.section_name;

  select id into v_conv_id
    from public.conversations
   where sync_section_id = p_section_id and group_kind = 'class';

  if v_conv_id is null then
    insert into public.conversations (school_id, kind, name, group_kind, sync_section_id, send_policy)
    values (v_section.school_id, 'group', v_name, 'class', p_section_id, 'admins_only')
    returning id into v_conv_id;
  else
    update public.conversations set name = v_name where id = v_conv_id and name is distinct from v_name;
  end if;

  -- Drop synced members no longer eligible (teacher reassigned, student left
  -- the section, login disabled/deactivated, ...).
  delete from public.conversation_participants cp
   where cp.conversation_id = v_conv_id
     and cp.is_synced = true
     and cp.profile_id not in (
       select st.profile_id from public.staff st
        where st.id = v_section.class_teacher_id and st.profile_id is not null and st.status = 'active'
       union
       select s.profile_id from public.students s
        where s.section_id = p_section_id and s.profile_id is not null and s.status = 'active'
     );

  -- Add/refresh the current target set. `distinct on` collapses the
  -- pathological case of one profile matching both branches (a staff
  -- account's profile also linked to a student row in this same section) to
  -- a single row before the insert — `ON CONFLICT DO UPDATE` errors outright
  -- ("command cannot affect row a second time") if the same conflict target
  -- appears twice in one statement, and admin beats member when it happens.
  insert into public.conversation_participants (conversation_id, profile_id, role, is_synced)
  select v_conv_id, x.profile_id, x.role, true
    from (
      select distinct on (profile_id) profile_id, role
        from (
          select st.profile_id, 'admin' as role
            from public.staff st
           where st.id = v_section.class_teacher_id and st.profile_id is not null and st.status = 'active'
          union all
          select s.profile_id, 'member' as role
            from public.students s
           where s.section_id = p_section_id and s.profile_id is not null and s.status = 'active'
        ) candidates
       order by profile_id, (role = 'admin') desc
    ) x
  on conflict (conversation_id, profile_id) do update set role = excluded.role, is_synced = true;
end $$;


-- -----------------------------------------------------------------------------
-- 2. sync_department_chat_group — one department group per department.
-- -----------------------------------------------------------------------------
create or replace function public.sync_department_chat_group(p_department_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_dept    record;
  v_conv_id uuid;
begin
  select * into v_dept from public.departments where id = p_department_id;
  if not found then
    return;
  end if;

  select id into v_conv_id
    from public.conversations
   where sync_department_id = p_department_id and group_kind = 'department';

  if v_conv_id is null then
    insert into public.conversations (school_id, kind, name, group_kind, sync_department_id, send_policy)
    values (v_dept.school_id, 'group', v_dept.name, 'department', p_department_id, 'everyone')
    returning id into v_conv_id;
  else
    update public.conversations set name = v_dept.name where id = v_conv_id and name is distinct from v_dept.name;
  end if;

  delete from public.conversation_participants cp
   where cp.conversation_id = v_conv_id
     and cp.is_synced = true
     and cp.profile_id not in (
       select st.profile_id from public.staff st
        where st.department_id = p_department_id and st.profile_id is not null and st.status = 'active'
     );

  insert into public.conversation_participants (conversation_id, profile_id, role, is_synced)
  select v_conv_id, st.profile_id, 'member', true
    from public.staff st
   where st.department_id = p_department_id and st.profile_id is not null and st.status = 'active'
  on conflict (conversation_id, profile_id) do update set is_synced = true;
end $$;


-- -----------------------------------------------------------------------------
-- 3. Triggers — sections and departments resync themselves; students and
--    staff resync whichever section/department they touch, and (for staff)
--    any section where they are the class teacher.
-- -----------------------------------------------------------------------------
create or replace function public.trg_sync_section_chat_group_fn()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.sync_section_chat_group(new.id);
  return new;
end $$;

drop trigger if exists trg_sync_section_chat_group on public.sections;
create trigger trg_sync_section_chat_group
  after insert or update of class_id, name, class_teacher_id on public.sections
  for each row execute function public.trg_sync_section_chat_group_fn();

create or replace function public.trg_sync_department_chat_group_fn()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  perform public.sync_department_chat_group(new.id);
  return new;
end $$;

drop trigger if exists trg_sync_department_chat_group on public.departments;
create trigger trg_sync_department_chat_group
  after insert or update of name on public.departments
  for each row execute function public.trg_sync_department_chat_group_fn();

create or replace function public.trg_sync_section_chat_group_on_student()
returns trigger language plpgsql security definer set search_path = public as $$
begin
  if tg_op = 'DELETE' then
    if old.section_id is not null then
      perform public.sync_section_chat_group(old.section_id);
    end if;
    return old;
  end if;

  -- Nested, not one AND expression — see the matching comment in the staff
  -- trigger function below for why (OLD is unassigned, not merely null, on
  -- this same trigger's INSERT-fired invocation).
  if tg_op = 'UPDATE' then
    if old.section_id is not null and old.section_id is distinct from new.section_id then
      perform public.sync_section_chat_group(old.section_id);
    end if;
  end if;

  if new.section_id is not null then
    perform public.sync_section_chat_group(new.section_id);
  end if;

  return new;
end $$;

drop trigger if exists trg_sync_section_chat_group_students on public.students;
create trigger trg_sync_section_chat_group_students
  after insert or update of section_id, profile_id, status or delete on public.students
  for each row execute function public.trg_sync_section_chat_group_on_student();

create or replace function public.trg_sync_department_chat_group_on_staff()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_section_id uuid;
begin
  if tg_op = 'DELETE' then
    if old.department_id is not null then
      perform public.sync_department_chat_group(old.department_id);
    end if;
    for v_section_id in select id from public.sections where class_teacher_id = old.id loop
      perform public.sync_section_chat_group(v_section_id);
    end loop;
    return old;
  end if;

  -- Nested, not `tg_op = 'update' and old.department_id ...` in one AND —
  -- Postgres does not guarantee left-to-right short-circuit evaluation of AND
  -- operands, and OLD is unassigned (not merely null) on an INSERT-fired
  -- invocation of this same trigger, so evaluating `old.department_id` before
  -- `tg_op` has been confirmed to be UPDATE would risk "record old is not
  -- assigned yet". A separate IF is unambiguous control flow, not an
  -- expression Postgres is free to reorder.
  if tg_op = 'UPDATE' then
    if old.department_id is not null and old.department_id is distinct from new.department_id then
      perform public.sync_department_chat_group(old.department_id);
    end if;
  end if;

  if new.department_id is not null then
    perform public.sync_department_chat_group(new.department_id);
  end if;

  -- A staff member's own profile/status change also affects any section
  -- where they are the class teacher.
  for v_section_id in select id from public.sections where class_teacher_id = new.id loop
    perform public.sync_section_chat_group(v_section_id);
  end loop;

  return new;
end $$;

drop trigger if exists trg_sync_department_chat_group_staff on public.staff;
create trigger trg_sync_department_chat_group_staff
  after insert or update of department_id, profile_id, status or delete on public.staff
  for each row execute function public.trg_sync_department_chat_group_on_staff();


-- -----------------------------------------------------------------------------
-- 4. Backfill — every existing section and department gets its group now.
-- -----------------------------------------------------------------------------
do $$
declare
  v_id uuid;
begin
  for v_id in select id from public.sections loop
    perform public.sync_section_chat_group(v_id);
  end loop;
  for v_id in select id from public.departments loop
    perform public.sync_department_chat_group(v_id);
  end loop;
end $$;


-- -----------------------------------------------------------------------------
-- 5. Self-verification — catalogue and backfill-outcome checks only.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_proc where proname = 'sync_section_chat_group') then
    raise exception '0121: sync_section_chat_group was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'sync_department_chat_group') then
    raise exception '0121: sync_department_chat_group was not created';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_sync_section_chat_group') then
    raise exception '0121: sections trigger missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_sync_department_chat_group') then
    raise exception '0121: departments trigger missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_sync_section_chat_group_students') then
    raise exception '0121: students trigger missing';
  end if;
  if not exists (select 1 from pg_trigger where tgname = 'trg_sync_department_chat_group_staff') then
    raise exception '0121: staff trigger missing';
  end if;
  if exists (select 1 from public.sections) and not exists (
    select 1 from public.conversations where group_kind = 'class'
  ) then
    raise exception '0121: backfill produced no class groups despite existing sections';
  end if;
  if exists (select 1 from public.departments) and not exists (
    select 1 from public.conversations where group_kind = 'department'
  ) then
    raise exception '0121: backfill produced no department groups despite existing departments';
  end if;
end $$;

notify pgrst, 'reload schema';
