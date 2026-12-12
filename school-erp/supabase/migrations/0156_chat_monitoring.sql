-- =============================================================================
-- 0156 — CHAT MONITORING: an admin assigns specific staff as read-only
-- monitors over a class (section) or a staff department, so they can view —
-- never send into, never mark read — that scope's Smart Group conversation
-- without being a `conversation_participants` row.
--
-- `is_conversation_participant()`/`is_conversation_admin()` (0117) already
-- gate every chat SELECT policy; this adds a second, narrower "may read"
-- path — `is_conversation_monitor()` — that the SELECT policies OR in
-- alongside participancy, while every INSERT/write policy (`messages_insert`,
-- `conversation_state_insert`) stays exactly as 0117 left it. A monitor who
-- could write would not be a monitor.
--
-- Deliberately scoped to `kind = 'group' AND group_kind IN ('class',
-- 'department')` only — never a DM, never a manual/custom group, never (once
-- 0158 exists) a broadcast list. A monitor oversees a Smart Group's scope,
-- not private conversations or an admin's hand-picked committee.
-- =============================================================================


-- -----------------------------------------------------------------------------
-- 1. chat_monitors
-- -----------------------------------------------------------------------------
create table if not exists public.chat_monitors (
  id                 uuid primary key default gen_random_uuid(),
  school_id          uuid not null references public.schools(id) on delete cascade,
  monitor_profile_id uuid not null references public.profiles(id) on delete cascade,
  scope_kind         text not null check (scope_kind in ('section', 'department')),
  section_id         uuid references public.sections(id) on delete cascade,
  department_id      uuid references public.departments(id) on delete cascade,
  is_active          boolean not null default true,
  created_by         uuid references public.profiles(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  check (
    (scope_kind = 'section' and section_id is not null and department_id is null)
    or (scope_kind = 'department' and department_id is not null and section_id is null)
  ),
  unique (monitor_profile_id, scope_kind, section_id, department_id)
);

create index if not exists idx_chat_monitors_school on public.chat_monitors (school_id, monitor_profile_id);
create index if not exists idx_chat_monitors_section on public.chat_monitors (section_id) where scope_kind = 'section';
create index if not exists idx_chat_monitors_department on public.chat_monitors (department_id) where scope_kind = 'department';

alter table public.chat_monitors enable row level security;
alter table public.chat_monitors force row level security;

-- Read: an audit-log reader sees the whole assignment list ("who is
-- watching this scope's chat" is a governance fact, same openness as
-- chat_permission_matrix) — OR a monitor reads their own row(s), since
-- listMonitoredConversationSummaries has to work for a plain teacher who
-- holds no audit_logs grant at all. Write: reuses the audit_logs 'edit'
-- grant rather than registering a new PageKey (0151/0152 make that a
-- multi-step process), since assigning a monitor sits next to the Chat
-- Activity report under the same grant, not day-to-day chat administration.
drop policy if exists chat_monitors_select on public.chat_monitors;
create policy chat_monitors_select on public.chat_monitors for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (monitor_profile_id = auth.uid() or (select public.can_access('audit_logs', false)))
  );

drop policy if exists chat_monitors_insert on public.chat_monitors;
create policy chat_monitors_insert on public.chat_monitors for insert to authenticated
  with check (school_id = (select public.current_school_id()) and (select public.can_do('audit_logs', 'edit')));

drop policy if exists chat_monitors_update on public.chat_monitors;
create policy chat_monitors_update on public.chat_monitors for update to authenticated
  using (school_id = (select public.current_school_id()) and (select public.can_do('audit_logs', 'edit')))
  with check (school_id = (select public.current_school_id()) and (select public.can_do('audit_logs', 'edit')));

drop policy if exists chat_monitors_delete on public.chat_monitors;
create policy chat_monitors_delete on public.chat_monitors for delete to authenticated
  using (school_id = (select public.current_school_id()) and (select public.can_do('audit_logs', 'edit')));


-- -----------------------------------------------------------------------------
-- 2. is_conversation_monitor — mirrors is_conversation_participant's shape
--    (0117). Granted to authenticated so the client can distinguish "I'm
--    here as a participant" from "I'm here as a monitor" when rendering the
--    read-only banner.
-- -----------------------------------------------------------------------------
create or replace function public.is_conversation_monitor(p_conversation_id uuid)
returns boolean language sql stable security definer set search_path = public as $$
  select exists (
    select 1
      from public.conversations c
      join public.chat_monitors m
        on m.school_id = c.school_id
       and m.is_active = true
       and m.monitor_profile_id = auth.uid()
       and (
         (m.scope_kind = 'section' and c.group_kind = 'class' and c.sync_section_id = m.section_id)
         or (m.scope_kind = 'department' and c.group_kind = 'department' and c.sync_department_id = m.department_id)
       )
     where c.id = p_conversation_id
       and c.kind = 'group'
  )
$$;

grant execute on function public.is_conversation_monitor(uuid) to authenticated;


-- -----------------------------------------------------------------------------
-- 3. Policy amendments — reproduce 0117's current text verbatim, each with
--    one `or is_conversation_monitor(...)` clause added. messages_insert and
--    conversation_state_insert are untouched: monitors get no write access
--    anywhere, checked by the self-verification block below.
-- -----------------------------------------------------------------------------
drop policy if exists conversations_select on public.conversations;
create policy conversations_select on public.conversations for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (public.is_conversation_participant(id) or public.is_conversation_monitor(id))
  );

drop policy if exists messages_select on public.messages;
create policy messages_select on public.messages for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (public.is_conversation_participant(conversation_id) or public.is_conversation_monitor(conversation_id))
  );

drop policy if exists conversation_participants_select on public.conversation_participants;
create policy conversation_participants_select on public.conversation_participants for select to authenticated
  using (public.is_conversation_participant(conversation_id) or public.is_conversation_monitor(conversation_id));

drop policy if exists message_attachments_select on public.message_attachments;
create policy message_attachments_select on public.message_attachments for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and exists (
      select 1 from public.messages m
      where m.id = message_attachments.message_id
        and (public.is_conversation_participant(m.conversation_id) or public.is_conversation_monitor(m.conversation_id))
    )
  );

-- `objects.name`, not the bare `name` — 0124 already fixed exactly this
-- column-shadowing bug once (conversations.name silently wins scoping over
-- storage.objects.name once conversations gained its own `name` column), and
-- rewriting this policy without carrying that qualification forward would
-- reintroduce it.
drop policy if exists chat_attachments_select on storage.objects;
create policy chat_attachments_select on storage.objects for select to authenticated
  using (
    bucket_id = 'chat-attachments'
    and exists (
      select 1 from public.conversations c
      where c.id::text = (storage.foldername(objects.name))[2]
        and c.school_id::text = (storage.foldername(objects.name))[1]
        and (public.is_conversation_participant(c.id) or public.is_conversation_monitor(c.id))
    )
  );


-- -----------------------------------------------------------------------------
-- 4. Self-verification.
-- -----------------------------------------------------------------------------
do $$
begin
  if to_regclass('public.chat_monitors') is null then
    raise exception '0156: chat_monitors was not created';
  end if;
  if not exists (select 1 from pg_proc where proname = 'is_conversation_monitor') then
    raise exception '0156: is_conversation_monitor was not created';
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_select'
       and qual ilike '%is_conversation_monitor%'
  ) then
    raise exception '0156: messages_select was not widened for monitors';
  end if;
  -- Regression guard: a monitor must never gain write access.
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'messages' and policyname = 'messages_insert'
       and (with_check ilike '%is_conversation_monitor%' or qual ilike '%is_conversation_monitor%')
  ) then
    raise exception '0156: messages_insert must never reference is_conversation_monitor';
  end if;
  if exists (
    select 1 from pg_policies
     where schemaname = 'public' and tablename = 'conversation_state' and policyname = 'conversation_state_insert'
       and (with_check ilike '%is_conversation_monitor%' or qual ilike '%is_conversation_monitor%')
  ) then
    raise exception '0156: conversation_state_insert must never reference is_conversation_monitor';
  end if;
  -- Regression guard for the 0124 column-shadowing fix: this migration's own
  -- rewrite of chat_attachments_select must keep qualifying as objects.name.
  if exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and policyname = 'chat_attachments_select'
       and qual ilike '%foldername(c.name)%'
  ) then
    raise exception '0156: chat_attachments_select was shadowed by conversations.name again';
  end if;
  if not exists (
    select 1 from pg_policies
     where schemaname = 'storage' and tablename = 'objects' and policyname = 'chat_attachments_select'
       and qual ilike '%foldername(objects.name)%'
  ) then
    raise exception '0156: chat_attachments_select does not reference objects.name';
  end if;
end $$;

notify pgrst, 'reload schema';
