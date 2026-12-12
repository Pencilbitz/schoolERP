-- =============================================================================
-- 0384 — CHAT 2.0, part two: the monitor's console, in one round trip.
--
-- 0383 answered "may this person read that conversation", one conversation at a
-- time, which is the shape RLS needs. A supervision screen asks the opposite
-- question — "everything this person may read, newest first, searchable" — and
-- answering it by calling the per-conversation check over every row in the
-- tenant is how a page that is fine in DEMO takes ten seconds in a real school.
--
-- So the reach is inverted here: start from the caller's own assignments, fan
-- each one out to the conversations it covers, then fold. An administrator
-- short-circuits the whole thing with a single school-wide branch.
--
-- The scope's roster is pulled out into set-returning twins of 0383's boolean
-- `chat_profile_in_*` checks. Both shapes are wanted: a policy asks "is THIS
-- profile inside", a listing asks "give me every profile inside", and writing
-- the second as repeated calls to the first is exactly the per-row check this
-- migration exists to avoid.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. Who is inside a scope — as a set.
--
-- Deliberately the same four sources as `chat_profile_in_section` (0383): its
-- children, their guardians, the class teacher and their assistant, and whoever
-- teaches the section a subject. If one gains a source the other has to.
-- -----------------------------------------------------------------------------
create or replace function public.chat_section_profile_ids(p_section_id uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select s.profile_id
    from public.students s
   where s.section_id = p_section_id and s.profile_id is not null
  union
  select g.profile_id
    from public.guardian_students gs
    join public.students s on s.id = gs.student_id and s.section_id = p_section_id
    join public.guardians g on g.id = gs.guardian_id
   where g.profile_id is not null
  union
  select st.profile_id
    from public.sections sec
    join public.staff st on st.id in (sec.class_teacher_id, sec.assistant_class_teacher_id)
   where sec.id = p_section_id and st.profile_id is not null
  union
  select st.profile_id
    from public.sections sec
    join public.class_subjects cs
      on cs.class_id = sec.class_id
     and (cs.section_id is null or cs.section_id = sec.id)
    left join public.class_subject_teachers cst on cst.class_subject_id = cs.id
    join public.staff st on st.id in (cs.staff_id, cst.staff_id)
   where sec.id = p_section_id and st.profile_id is not null
$$;

create or replace function public.chat_department_profile_ids(p_department_id uuid)
returns setof uuid language sql stable security definer set search_path = public as $$
  select st.profile_id
    from public.staff st
   where st.department_id = p_department_id and st.profile_id is not null
$$;

grant execute on function public.chat_section_profile_ids(uuid) to authenticated;
grant execute on function public.chat_department_profile_ids(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 2. chat_monitored_conversations — the console's whole listing.
--
-- `reach` says WHY a row is on the list, because a monitor holding three
-- assignments cannot otherwise tell which of them put a stranger's DM in front
-- of them, and "why am I being shown this" is the first question supervision
-- has to be able to answer.
--
-- `total_matches` is counted before the limit on purpose. A console that
-- silently shows the newest 200 of 4,000 reads as "this is all of it", and the
-- reader has no way to discover otherwise — see the screen's own footer.
-- -----------------------------------------------------------------------------
create or replace function public.chat_monitored_conversations(
  p_search text default null,
  p_limit  integer default 200
)
returns table (
  conversation_id      uuid,
  kind                 text,
  group_kind           text,
  name                 text,
  last_message_at      timestamptz,
  last_message_preview text,
  member_count         integer,
  reach                text,
  can_intervene        boolean,
  total_matches        integer
)
language sql stable security definer set search_path = public as $$
  with caller as (
    select (select public.current_school_id()) as school_id,
           public.is_school_admin()            as is_admin
  ),
  scopes as (
    select m.*
      from public.chat_monitors m, caller
     where m.monitor_profile_id = auth.uid()
       and m.is_active = true
       and m.school_id = caller.school_id
  ),
  reachable as (
    -- An administrator oversees the tenant without an assignment existing.
    select c.id, 'administrator'::text as reach, true as can_intervene
      from public.conversations c, caller
     where caller.is_admin and c.school_id = caller.school_id

    union all
    -- A school-wide assignment: same breadth, but its own intervene grant.
    select c.id, 'school'::text, s.can_intervene
      from public.conversations c
      join caller on c.school_id = caller.school_id
      join scopes s on s.scope_kind = 'school'

    union all
    -- The class's own Smart Group — 0156's original reach.
    select c.id, 'section'::text, s.can_intervene
      from scopes s
      join public.conversations c
        on c.group_kind = 'class' and c.sync_section_id = s.section_id
     where s.scope_kind = 'section'

    union all
    -- and the one-to-one chats of the people in it.
    select c.id, 'section'::text, s.can_intervene
      from scopes s
      join public.conversation_participants cp
        on cp.profile_id in (select public.chat_section_profile_ids(s.section_id))
      join public.conversations c
        on c.id = cp.conversation_id and c.kind = 'dm'
     where s.scope_kind = 'section' and s.include_direct

    union all
    select c.id, 'department'::text, s.can_intervene
      from scopes s
      join public.conversations c
        on c.group_kind = 'department' and c.sync_department_id = s.department_id
     where s.scope_kind = 'department'

    union all
    select c.id, 'department'::text, s.can_intervene
      from scopes s
      join public.conversation_participants cp
        on cp.profile_id in (select public.chat_department_profile_ids(s.department_id))
      join public.conversations c
        on c.id = cp.conversation_id and c.kind = 'dm'
     where s.scope_kind = 'department' and s.include_direct
  ),
  folded as (
    select r.id,
           -- The broadest reason wins the label; any one grant that allows
           -- stepping in allows it.
           min(case r.reach
                 when 'administrator' then 1
                 when 'school'        then 2
                 when 'section'       then 3
                 else 4
               end)             as reach_rank,
           bool_or(r.can_intervene) as can_intervene
      from reachable r
     group by r.id
  ),
  matched as (
    select c.id,
           c.kind::text                   as kind,
           c.group_kind::text             as group_kind,
           c.name,
           c.last_message_at,
           c.last_message_preview,
           (select count(*)::integer
              from public.conversation_participants cp
             where cp.conversation_id = c.id) as member_count,
           case f.reach_rank
             when 1 then 'administrator'
             when 2 then 'school'
             when 3 then 'section'
             else        'department'
           end                            as reach,
           f.can_intervene
      from folded f
      join public.conversations c on c.id = f.id
     where (
       coalesce(btrim(p_search), '') = ''
       or c.name ilike '%' || btrim(p_search) || '%'
       or exists (
         select 1
           from public.conversation_participants cp
           join public.profiles p on p.id = cp.profile_id
          where cp.conversation_id = c.id
            and p.full_name ilike '%' || btrim(p_search) || '%'
       )
     )
  )
  select m.id, m.kind, m.group_kind, m.name, m.last_message_at, m.last_message_preview,
         m.member_count, m.reach, m.can_intervene,
         count(*) over ()::integer as total_matches
    from matched m
   order by m.last_message_at desc nulls last, m.name
   limit greatest(1, least(coalesce(p_limit, 200), 500))
$$;

grant execute on function public.chat_monitored_conversations(text, integer) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. Indexes the fan-out leans on. `conversation_participants(profile_id)` is
--    the join this listing makes once per scope; without it every DM branch is
--    a sequential scan of the whole participation table.
-- -----------------------------------------------------------------------------
create index if not exists idx_conversation_participants_profile
  on public.conversation_participants (profile_id);

create index if not exists idx_students_section_profile
  on public.students (section_id) where profile_id is not null;

create index if not exists idx_staff_department_profile
  on public.staff (department_id) where profile_id is not null;


-- -----------------------------------------------------------------------------
-- 4. Self-verification.
-- -----------------------------------------------------------------------------
do $$
begin
  if not exists (select 1 from pg_proc where proname = 'chat_monitored_conversations') then
    raise exception '0384: chat_monitored_conversations was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'chat_section_profile_ids') then
    raise exception '0384: chat_section_profile_ids was not created';
  end if;
  -- It must never be callable with a school to act in — a definer function
  -- handed its own tenant is a definer function that will act in any of them.
  if exists (
    select 1 from pg_proc
     where proname in ('chat_monitored_conversations', 'chat_monitor_intervene')
       and pg_get_function_identity_arguments(oid) ilike '%p_school%'
  ) then
    raise exception '0384: a chat oversight function takes a school as an argument';
  end if;
end $$;

notify pgrst, 'reload schema';
