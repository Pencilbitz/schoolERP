-- =============================================================================
-- 0155 — CHAT ACTIVITY LOG: the logging backbone the Communication Module
-- rollout plan's Day-3 "Reports & Audit" step needs (chat activity report,
-- Smart Group sync log, monitoring audit log) but that never existed —
-- nothing has ever recorded that a message was sent, a group's Smart Group
-- sync added/removed someone, or an admin flipped a group's send policy.
--
-- Neither existing generic log fits:
--   * audit_logs / log_audit() (0011) is for ADMINISTRATIVE mutations —
--     with-audit.ts's auditedAction() requires requirePage(page,'edit')
--     before the mutation runs. Wrong shape for a parent sending a message —
--     they don't hold (and shouldn't need) page-edit rights to chat.
--   * activity_logs / log_activity() (0011) is the closer precedent (no
--     admin gate, just auth.uid()/current_school_id()) but its `action`
--     column is CHECK-constrained to a fixed, unrelated list
--     ('login','logout','view','export','print','download','search') —
--     widening a shared cross-module table's semantics for chat verbs would
--     be the wrong place to put this.
--
-- So: one new table, `event_type text` with NO check constraint (dot-
-- namespaced, e.g. 'message.sent') so future event types — monitoring,
-- moderation, block/report — never need a schema migration to be added.
-- Read access reuses the existing `audit_logs` PageKey ("Audit & Activity")
-- rather than `roles` (wrong semantics — that key is for defining roles, not
-- reading a trail) or registering a new PageKey (0151/0152 show that's a
-- separate multi-step process, not warranted here).
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. chat_activity_log
-- -----------------------------------------------------------------------------
create table if not exists public.chat_activity_log (
  id              uuid primary key default gen_random_uuid(),
  school_id       uuid not null references public.schools(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete cascade,
  actor_id        uuid references public.profiles(id) on delete set null,
  actor_name      text,
  event_type      text not null,
  entity_id       uuid,
  entity_label    text,
  meta            jsonb not null default '{}'::jsonb,
  created_at      timestamptz not null default now()
);

create index if not exists idx_chat_activity_log_school_time
  on public.chat_activity_log (school_id, created_at desc);
create index if not exists idx_chat_activity_log_conversation
  on public.chat_activity_log (conversation_id, created_at desc);
create index if not exists idx_chat_activity_log_event_type
  on public.chat_activity_log (school_id, event_type, created_at desc);
create index if not exists idx_chat_activity_log_actor
  on public.chat_activity_log (school_id, actor_id, created_at desc);

alter table public.chat_activity_log enable row level security;
alter table public.chat_activity_log force row level security;

-- No insert/update/delete policy — append-only from the app's point of view,
-- same as audit_logs/activity_logs. The only writers are log_chat_activity()
-- below and the two Smart Group sync functions (section 3), both security
-- definer.
drop policy if exists chat_activity_log_select on public.chat_activity_log;
create policy chat_activity_log_select on public.chat_activity_log for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('audit_logs', false))
  );


-- -----------------------------------------------------------------------------
-- 2. log_chat_activity — app-context writer. Fire-and-forget from
--    src/features/chat/activity-log.ts: returns null (writes nothing) rather
--    than raising, so a logging hiccup can never fail the chat action it's
--    attached to.
-- -----------------------------------------------------------------------------
create or replace function public.log_chat_activity(
  p_conversation_id uuid default null,
  p_event_type      text default null,
  p_entity_id       uuid default null,
  p_entity_label    text default null,
  p_meta            jsonb default '{}'::jsonb
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_actor     public.profiles%rowtype;
  v_id        uuid;
begin
  if v_school_id is null or p_event_type is null then
    return null;
  end if;

  select * into v_actor from public.profiles where id = auth.uid();

  insert into public.chat_activity_log
    (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  values
    (v_school_id, p_conversation_id, v_actor.id, v_actor.full_name, p_event_type, p_entity_id, p_entity_label, coalesce(p_meta, '{}'::jsonb))
  returning id into v_id;

  return v_id;
end $$;

grant execute on function public.log_chat_activity(uuid, text, uuid, text, jsonb) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. Smart Group sync logging — sync_section_chat_group/sync_department_chat_
--    group (0121) reconcile (diff) rather than delete-all/insert-all, so a
--    routine re-sync that changes nothing must not log anything. The DELETE's
--    own `returning` naturally only fires for genuine removals; the INSERT's
--    `on conflict ... do update` always "touches" every current member on
--    every sync, so `returning (xmax = 0) as inserted` is what distinguishes
--    a genuinely new row from a refreshed existing one.
--
--    actor_id is null here (not auth.uid(), and not routed through
--    log_chat_activity(), which assumes that app-context session) — these
--    functions run from a trigger on `sections`/`students`/`staff` edits, and
--    attributing the membership change to whoever edited the section would
--    misrepresent it as a chat action they took, when it's the sync's doing.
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
  with removed as (
    delete from public.conversation_participants cp
     where cp.conversation_id = v_conv_id
       and cp.is_synced = true
       and cp.profile_id not in (
         select st.profile_id from public.staff st
          where st.id = v_section.class_teacher_id and st.profile_id is not null and st.status = 'active'
         union
         select s.profile_id from public.students s
          where s.section_id = p_section_id and s.profile_id is not null and s.status = 'active'
       )
    returning cp.profile_id
  )
  insert into public.chat_activity_log (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  select v_section.school_id, v_conv_id, null, 'System · Smart Group Sync', 'group_member_synced_out', profile_id, v_name,
         jsonb_build_object('group_kind', 'class', 'section_id', p_section_id)
    from removed;

  -- Add/refresh the current target set. `distinct on` collapses the
  -- pathological case of one profile matching both branches (a staff
  -- account's profile also linked to a student row in this same section) to
  -- a single row before the insert — `ON CONFLICT DO UPDATE` errors outright
  -- ("command cannot affect row a second time") if the same conflict target
  -- appears twice in one statement, and admin beats member when it happens.
  with upserted as (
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
    on conflict (conversation_id, profile_id) do update set role = excluded.role, is_synced = true
    returning profile_id, (xmax = 0) as inserted
  )
  insert into public.chat_activity_log (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  select v_section.school_id, v_conv_id, null, 'System · Smart Group Sync', 'group_member_synced_in', profile_id, v_name,
         jsonb_build_object('group_kind', 'class', 'section_id', p_section_id)
    from upserted
   where inserted;
end $$;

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

  with removed as (
    delete from public.conversation_participants cp
     where cp.conversation_id = v_conv_id
       and cp.is_synced = true
       and cp.profile_id not in (
         select st.profile_id from public.staff st
          where st.department_id = p_department_id and st.profile_id is not null and st.status = 'active'
       )
    returning cp.profile_id
  )
  insert into public.chat_activity_log (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  select v_dept.school_id, v_conv_id, null, 'System · Smart Group Sync', 'group_member_synced_out', profile_id, v_dept.name,
         jsonb_build_object('group_kind', 'department', 'department_id', p_department_id)
    from removed;

  with upserted as (
    insert into public.conversation_participants (conversation_id, profile_id, role, is_synced)
    select v_conv_id, st.profile_id, 'member', true
      from public.staff st
     where st.department_id = p_department_id and st.profile_id is not null and st.status = 'active'
    on conflict (conversation_id, profile_id) do update set is_synced = true
    returning profile_id, (xmax = 0) as inserted
  )
  insert into public.chat_activity_log (school_id, conversation_id, actor_id, actor_name, event_type, entity_id, entity_label, meta)
  select v_dept.school_id, v_conv_id, null, 'System · Smart Group Sync', 'group_member_synced_in', profile_id, v_dept.name,
         jsonb_build_object('group_kind', 'department', 'department_id', p_department_id)
    from upserted
   where inserted;
end $$;


-- -----------------------------------------------------------------------------
-- 4. Self-verification — catalogue only.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.chat_activity_log') is null then
    raise exception '0155: chat_activity_log was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'log_chat_activity') then
    raise exception '0155: log_chat_activity was not created';
  end if;
  if not exists (select 1 from pg_policy where polname = 'chat_activity_log_select') then
    raise exception '0155: chat_activity_log_select policy missing';
  end if;
end $$;

notify pgrst, 'reload schema';
