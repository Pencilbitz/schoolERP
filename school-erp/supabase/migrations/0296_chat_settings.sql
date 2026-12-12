-- =============================================================================
-- 0296 — Chat settings: who may START a conversation, by relationship.
--
-- `chat_permission_matrix` (0125) answers this by ROLE PAIR, which is as far as
-- a matrix can go. It cannot say "a class teacher may open a chat with a parent
-- of their own section, but a subject teacher may not", because both are the
-- Teacher role and both parents are the portal subject. The distinctions a
-- school actually asks for are about the RELATIONSHIP between two people, not
-- their roles.
--
-- One row per school, created on demand. Every flag defaults to FALSE — the
-- same posture as an unset matrix — so nothing is opened up by upgrading; a
-- school switches on what it wants.
--
-- Both gates apply: the matrix must allow the role pair AND these settings must
-- allow the relationship. Admins keep the bypass they have everywhere else.
-- =============================================================================

create table if not exists public.chat_settings (
  school_id  uuid primary key references public.schools(id) on delete cascade,

  -- ── Staff ↔ Staff ───────────────────────────────────────────────────────
  /** Any staff member may create a group of staff. Admins always may, regardless. */
  staff_group_creation           boolean not null default false,
  /** Staff may open a 1-1 chat with another staff member. */
  staff_direct_messages          boolean not null default false,

  -- ── Staff ↔ Parent ──────────────────────────────────────────────────────
  /** Teachers may create groups that include parents. */
  teacher_parent_group_creation  boolean not null default false,
  /** A class teacher may open a 1-1 with a parent of their own section. */
  class_teacher_initiates        boolean not null default false,
  /** A subject teacher may open a 1-1 with a parent of a section they teach. */
  subject_teacher_initiates      boolean not null default false,
  /** A parent may open a 1-1 with their child's class teacher. */
  parent_initiates_class_teacher boolean not null default false,
  /** A parent may open a 1-1 with a subject teacher of their child's section. */
  parent_initiates_subject_teacher boolean not null default false,
  /**
   * The assistant class teacher counts as the class teacher for all of the
   * above — `sections.assistant_class_teacher_id`.
   */
  additional_class_teacher       boolean not null default false,
  /**
   * A non-primary subject teacher counts as the subject teacher for all of the
   * above — `class_subject_teachers.is_primary = false`.
   */
  additional_subject_teacher     boolean not null default false,

  updated_at timestamptz not null default now(),
  updated_by uuid references public.profiles(id)
);

alter table public.chat_settings enable row level security;

do $$
begin
  if not exists (select 1 from pg_policies where tablename = 'chat_settings' and policyname = 'chat_settings_select') then
    create policy chat_settings_select on public.chat_settings
      for select using (school_id = (select public.current_school_id()));
  end if;
  -- Writes go through `save_chat_settings` below, which checks the caller is an
  -- admin. No direct insert/update/delete policy exists, so the table cannot be
  -- written any other way.
end $$;

/** The school's settings, with every flag defaulted when no row exists yet. */
create or replace function public.get_chat_settings(p_school_id uuid default null)
returns public.chat_settings
language sql
stable
security definer
set search_path to 'public'
as $function$
  select coalesce(
    (select s from public.chat_settings s
      where s.school_id = coalesce(p_school_id, public.current_school_id())),
    (coalesce(p_school_id, public.current_school_id()), false, false, false, false, false, false, false, false, false, now(), null)::public.chat_settings
  );
$function$;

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
  select role into v_role from public.profiles where id = auth.uid();
  if v_role is null or v_role not in ('admin', 'super_admin') then
    raise exception 'Only an administrator can change chat settings';
  end if;

  insert into public.chat_settings as c (
    school_id, staff_group_creation, staff_direct_messages, teacher_parent_group_creation,
    class_teacher_initiates, subject_teacher_initiates, parent_initiates_class_teacher,
    parent_initiates_subject_teacher, additional_class_teacher, additional_subject_teacher,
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
    updated_at                       = now(),
    updated_by                       = auth.uid()
  where c.school_id = v_school;
end
$function$;

-- ── The relationship tests the settings switch on ───────────────────────────

/**
 * Is `p_staff_profile` the class teacher of a section one of `p_parent_profile`'s
 * children is in? `p_include_assistant` folds in the assistant class teacher.
 */
create or replace function public.chat_is_class_teacher_of_child(
  p_staff_profile uuid,
  p_parent_profile uuid,
  p_include_assistant boolean
)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
      from public.guardians g
      join public.guardian_students gs on gs.guardian_id = g.id
      join public.students st on st.id = gs.student_id
      join public.sections sec on sec.id = st.section_id
      join public.staff sf on sf.profile_id = p_staff_profile
     where g.profile_id = p_parent_profile
       and (sec.class_teacher_id = sf.id
            or (p_include_assistant and sec.assistant_class_teacher_id = sf.id))
  );
$function$;

/**
 * Does `p_staff_profile` teach a subject to a section one of
 * `p_parent_profile`'s children is in? `p_include_additional` folds in
 * non-primary (supervising) subject teachers.
 */
create or replace function public.chat_is_subject_teacher_of_child(
  p_staff_profile uuid,
  p_parent_profile uuid,
  p_include_additional boolean
)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $function$
  select exists (
    select 1
      from public.guardians g
      join public.guardian_students gs on gs.guardian_id = g.id
      join public.students st on st.id = gs.student_id
      join public.class_subjects cs on cs.section_id = st.section_id
      join public.class_subject_teachers cst on cst.class_subject_id = cs.id
      join public.staff sf on sf.profile_id = p_staff_profile
     where g.profile_id = p_parent_profile
       and cst.staff_id = sf.id
       and (p_include_additional or cst.is_primary)
  );
$function$;

-- ── The gate itself ─────────────────────────────────────────────────────────

/**
 * Whether these two people may START a conversation, under the school's chat
 * settings. Called ALONGSIDE `chat_roles_may_interact`, not instead of it —
 * the matrix still has to allow the role pair.
 *
 * Symmetric, like the matrix: a pair is either allowed to talk or it is not,
 * and which of them tapped "New chat" first does not change whether the
 * conversation should exist. The "who initiates" flags are therefore ORed —
 * if either direction is switched on, the pair may talk.
 */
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
  v_a       record;
  v_b       record;
  v_set     public.chat_settings;
  v_staff   uuid;
  v_parent  uuid;
begin
  select role, school_id into v_a from public.profiles where id = p_profile_a;
  select role, school_id into v_b from public.profiles where id = p_profile_b;
  if v_a.role is null or v_b.role is null then
    return false;
  end if;

  -- Same bypass as everywhere else: an administrator stays reachable.
  if v_a.role in ('admin', 'super_admin') or v_b.role in ('admin', 'super_admin') then
    return true;
  end if;
  if v_a.school_id is distinct from v_b.school_id then
    return false;
  end if;

  v_set := public.get_chat_settings(v_a.school_id);

  -- Staff ↔ staff.
  if v_a.role in ('staff', 'teacher') and v_b.role in ('staff', 'teacher') then
    return v_set.staff_direct_messages;
  end if;

  -- Staff ↔ parent/student portal.
  if v_a.role in ('staff', 'teacher') and v_b.role not in ('staff', 'teacher') then
    v_staff := p_profile_a; v_parent := p_profile_b;
  elsif v_b.role in ('staff', 'teacher') and v_a.role not in ('staff', 'teacher') then
    v_staff := p_profile_b; v_parent := p_profile_a;
  else
    -- Two portal users. There is no setting for this on purpose: guardians
    -- messaging each other through the school is the matrix's call alone.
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

  -- A staff member who is neither this child's class teacher nor one of its
  -- subject teachers — office, accounts, front desk — is governed by the role
  -- matrix alone; these settings are only about the teaching relationship.
  if not exists (select 1 from public.staff sf where sf.profile_id = v_staff) then
    return true;
  end if;
  return not (
    public.chat_is_class_teacher_of_child(v_staff, v_parent, true)
    or public.chat_is_subject_teacher_of_child(v_staff, v_parent, true)
  );
end
$function$;

notify pgrst, 'reload schema';

-- ── Enforce it where a conversation is actually started ─────────────────────
--
-- Both gates apply, and each says which one refused: "your school's chat
-- policy" (the role matrix) and "your school's chat settings" (this) are
-- different things for an administrator to go and fix, so they must not share
-- one message.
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

  if not public.chat_roles_may_interact(v_uid, p_other_profile_id) then
    raise exception 'Your school''s chat policy does not allow this conversation';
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

-- ── Correction: an unconfigured school must not be quietly locked down ──────
--
-- The flags default to false, and the gate above read that as "refuse". For a
-- school that has never opened this screen — which is every school on the day
-- this migration lands — that TIGHTENS chat: staff-to-staff DMs the role matrix
-- already allowed would start being refused, with no UI yet to turn them back
-- on. An upgrade must not take away what was working.
--
-- So the settings only bind once a school HAS a row, i.e. once an administrator
-- has actually saved them. Until then this gate abstains and the role matrix
-- decides alone, exactly as before 0296.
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
  v_a       record;
  v_b       record;
  v_set     public.chat_settings;
  v_staff   uuid;
  v_parent  uuid;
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

  -- Never configured — abstain.
  if not exists (select 1 from public.chat_settings s where s.school_id = v_a.school_id) then
    return true;
  end if;

  select * into v_set from public.chat_settings where school_id = v_a.school_id;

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

  if not exists (select 1 from public.staff sf where sf.profile_id = v_staff) then
    return true;
  end if;
  return not (
    public.chat_is_class_teacher_of_child(v_staff, v_parent, true)
    or public.chat_is_subject_teacher_of_child(v_staff, v_parent, true)
  );
end
$function$;

notify pgrst, 'reload schema';
