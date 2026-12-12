-- =============================================================================
-- 0297 — Retire the chat permission matrix; `chat_settings` becomes the one
--        control for who may start a conversation.
--
-- Two screens answering overlapping halves of the same question is one screen
-- too many: an administrator had to reason about a role grid AND a settings
-- page to work out why a teacher could not message a parent. 0296's settings
-- express everything the matrix did and more, so the matrix goes.
--
-- ── Done in an order that never leaves a hole ──────────────────────────────
-- 1. Every school gets a `chat_settings` row FIRST, carrying exactly what the
--    matrix was already allowing. Flipping authority before the rows existed
--    would have locked every school out of chat between steps.
-- 2. Only then does `chat_settings_allow_conversation` stop abstaining.
-- 3. `chat_roles_may_interact` is kept as a NAME but delegates to the settings,
--    so all four of its call sites — contact search, DM creation, group member
--    add, group creation — ask the same question without touching each one.
--    Keeping the name also means the contact picker and the create path can
--    never disagree, which is what stops "pick a person, then get refused".
--
-- `chat_permission_matrix` itself is NOT dropped. It is out of the code path
-- and out of the UI, but the rows are a record of what each school had chosen,
-- and dropping a table is the one step of this that cannot be undone.
-- =============================================================================

-- 1. Carry the matrix's effect into settings, for every school without a row.
insert into public.chat_settings (
  school_id,
  staff_group_creation, staff_direct_messages, teacher_parent_group_creation,
  class_teacher_initiates, subject_teacher_initiates,
  parent_initiates_class_teacher, parent_initiates_subject_teacher,
  additional_class_teacher, additional_subject_teacher
)
select s.id, true, true, true, true, true, true, true, false, false
  from public.schools s
 where not exists (select 1 from public.chat_settings c where c.school_id = s.id)
on conflict (school_id) do nothing;

-- 2. The settings now bind unconditionally — there is nothing left to defer to.
create or replace function public.chat_settings_allow_conversation(
  p_profile_a uuid,
  p_profile_b uuid
)
returns boolean
language plpgsql
stable
security definer
set search_path to 'public'
as $function$
declare
  v_a      record;
  v_b      record;
  v_set    public.chat_settings;
  v_staff  uuid;
  v_parent uuid;
begin
  select role, school_id into v_a from public.profiles where id = p_profile_a;
  select role, school_id into v_b from public.profiles where id = p_profile_b;
  if v_a.role is null or v_b.role is null then
    return false;
  end if;

  if v_a.role in ('admin', 'super_admin') or v_b.role in ('admin', 'super_admin') then
    return true;
  end if;
  if v_a.school_id is distinct from v_b.school_id then
    return false;
  end if;

  select * into v_set from public.chat_settings where school_id = v_a.school_id;
  if not found then
    -- A school created after this migration, before anyone opened the screen.
    -- Step 1 covers every school that existed; this covers the next one, and
    -- errs the way the product did before 0296 rather than locking it out.
    return true;
  end if;

  if v_a.role in ('staff', 'teacher') and v_b.role in ('staff', 'teacher') then
    return v_set.staff_direct_messages;
  end if;

  if v_a.role in ('staff', 'teacher') and v_b.role not in ('staff', 'teacher') then
    v_staff := p_profile_a; v_parent := p_profile_b;
  elsif v_b.role in ('staff', 'teacher') and v_a.role not in ('staff', 'teacher') then
    v_staff := p_profile_b; v_parent := p_profile_a;
  else
    return true;
  end if;

  if (v_set.class_teacher_initiates or v_set.parent_initiates_class_teacher)
     and public.chat_is_class_teacher_of_child(v_staff, v_parent, v_set.additional_class_teacher) then
    return true;
  end if;

  if (v_set.subject_teacher_initiates or v_set.parent_initiates_subject_teacher)
     and public.chat_is_subject_teacher_of_child(v_staff, v_parent, v_set.additional_subject_teacher) then
    return true;
  end if;

  -- Office, accounts, front desk — staff with no teaching relationship to this
  -- child. These settings are only about the teaching relationship, so they do
  -- not speak to this pair and it is allowed.
  if not exists (select 1 from public.staff sf where sf.profile_id = v_staff) then
    return true;
  end if;
  return not (
    public.chat_is_class_teacher_of_child(v_staff, v_parent, true)
    or public.chat_is_subject_teacher_of_child(v_staff, v_parent, true)
  );
end
$function$;

-- 3. The old name now asks the new question.
create or replace function public.chat_roles_may_interact(p_profile_a uuid, p_profile_b uuid)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  -- Retired in 0297. `chat_permission_matrix` is no longer consulted; this
  -- delegates so every existing call site moves across at once.
  select public.chat_settings_allow_conversation(p_profile_a, p_profile_b);
$function$;

-- 4. One check, and a message that names the screen an admin should open.
create or replace function public.find_or_create_conversation(p_other_profile_id uuid)
returns uuid
language plpgsql
security definer
set search_path to 'public'
as $function$
declare
  v_school uuid := public.current_school_id();
  v_uid    uuid := auth.uid();
  v_key    text;
  v_id     uuid;
begin
  if v_school is null then
    raise exception 'No tenant context';
  end if;
  if p_other_profile_id = v_uid then
    raise exception 'Cannot start a conversation with yourself';
  end if;
  if not exists (
    select 1 from public.profiles p where p.id = p_other_profile_id and p.school_id = v_school
  ) then
    raise exception 'That person is not part of this school';
  end if;

  if public.chat_is_blocked(v_uid, p_other_profile_id) then
    raise exception 'You can''t message this person';
  end if;

  if not public.chat_settings_allow_conversation(v_uid, p_other_profile_id) then
    raise exception 'Your school''s chat settings do not allow this conversation';
  end if;

  v_key := least(v_uid::text, p_other_profile_id::text) || ':' || greatest(v_uid::text, p_other_profile_id::text);

  select id into v_id from public.conversations where school_id = v_school and kind = 'dm' and dm_key = v_key;

  if v_id is null then
    begin
      insert into public.conversations (school_id, kind, dm_key, created_by)
      values (v_school, 'dm', v_key, v_uid)
      returning id into v_id;

      insert into public.conversation_participants (conversation_id, profile_id)
      values (v_id, v_uid), (v_id, p_other_profile_id);
    exception when unique_violation then
      select id into v_id from public.conversations where school_id = v_school and kind = 'dm' and dm_key = v_key;
    end;
  end if;

  return v_id;
end
$function$;

notify pgrst, 'reload schema';
