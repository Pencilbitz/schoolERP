-- =============================================================================
-- 0012 — NOTIFICATION CENTRE.
--
-- Phase 0 backfill. The in-app bell, distinct from `communications` (0008):
-- communications are campaigns a school *sends out*; notifications are what the
-- system tells a user *inside* the app — an approval is waiting, a fee bounced,
-- an enquiry was assigned to them.
--
-- Notifications are fanned out at write time: one row per recipient. That keeps
-- read state, RLS and the unread count trivial, at a row cost that is nothing
-- at school scale.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

create table if not exists public.notifications (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  user_id      uuid not null references public.profiles(id) on delete cascade,
  title        text not null,
  body         text,
  kind         text not null default 'info'
                 check (kind in ('info', 'success', 'warning', 'error')),
  category     text,                    -- 'admission', 'fees', 'attendance', …
  link         text,                    -- in-app href the bell item navigates to
  entity_type  text,
  entity_id    uuid,
  actor_id     uuid references public.profiles(id) on delete set null,
  read_at      timestamptz,
  created_at   timestamptz not null default now()
);

comment on table public.notifications is
  'Per-recipient in-app notifications. Fanned out at write time by notify_users()/notify_role().';

-- The bell's query is "my unread, newest first" — this index serves it directly.
create index if not exists idx_notifications_user_unread
  on public.notifications(user_id, created_at desc)
  where read_at is null;

create index if not exists idx_notifications_user_time
  on public.notifications(user_id, created_at desc);

alter table public.notifications enable row level security;

-- A user sees only their own. Writes go through the SECURITY DEFINER senders;
-- the only thing a user may change is the read flag on their own row.
drop policy if exists notifications_read on public.notifications;
create policy notifications_read on public.notifications
  for select to authenticated
  using (user_id = auth.uid());

drop policy if exists notifications_update on public.notifications;
create policy notifications_update on public.notifications
  for update to authenticated
  using (user_id = auth.uid())
  with check (user_id = auth.uid());

drop policy if exists notifications_delete on public.notifications;
create policy notifications_delete on public.notifications
  for delete to authenticated
  using (user_id = auth.uid());

-- -----------------------------------------------------------------------------
-- notify_users — fan out to an explicit recipient list.
-- Recipients outside the caller's tenant are silently skipped.
-- Returns the number of rows written.
-- -----------------------------------------------------------------------------
create or replace function public.notify_users(
  p_user_ids    uuid[],
  p_title       text,
  p_body        text default null,
  p_kind        text default 'info',
  p_category    text default null,
  p_link        text default null,
  p_entity_type text default null,
  p_entity_id   uuid default null
)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_count     integer;
begin
  if v_school_id is null or p_user_ids is null or array_length(p_user_ids, 1) is null then
    return 0;
  end if;

  insert into public.notifications (
    school_id, user_id, title, body, kind, category, link,
    entity_type, entity_id, actor_id
  )
  select
    v_school_id, p.id, p_title, p_body, coalesce(p_kind, 'info'), p_category, p_link,
    p_entity_type, p_entity_id, auth.uid()
  from public.profiles p
  where p.id = any(p_user_ids)
    and p.school_id = v_school_id
    and p.is_active;

  get diagnostics v_count = row_count;
  return v_count;
end $$;

grant execute on function public.notify_users(uuid[], text, text, text, text, text, text, uuid)
  to authenticated;

-- -----------------------------------------------------------------------------
-- notify_role — fan out to everyone holding a coarse role ('admin', 'teacher'…)
-- or, when p_role_id is given, everyone assigned that specific custom role.
-- -----------------------------------------------------------------------------
create or replace function public.notify_role(
  p_role        text default null,
  p_role_id     uuid default null,
  p_title       text default '',
  p_body        text default null,
  p_kind        text default 'info',
  p_category    text default null,
  p_link        text default null,
  p_entity_type text default null,
  p_entity_id   uuid default null
)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_count     integer;
begin
  if v_school_id is null or coalesce(trim(p_title), '') = '' then
    return 0;
  end if;
  if p_role is null and p_role_id is null then
    return 0;
  end if;

  insert into public.notifications (
    school_id, user_id, title, body, kind, category, link,
    entity_type, entity_id, actor_id
  )
  select
    v_school_id, p.id, p_title, p_body, coalesce(p_kind, 'info'), p_category, p_link,
    p_entity_type, p_entity_id, auth.uid()
  from public.profiles p
  where p.school_id = v_school_id
    and p.is_active
    and (p_role is null or p.role = p_role)
    and (p_role_id is null or p.role_id = p_role_id);

  get diagnostics v_count = row_count;
  return v_count;
end $$;

grant execute on function public.notify_role(text, uuid, text, text, text, text, text, text, uuid)
  to authenticated;

-- -----------------------------------------------------------------------------
-- Read state.
--
-- `mark_notifications_read(null)` marks everything the caller has unread; pass
-- an id array to mark only those. Returns rows affected.
-- -----------------------------------------------------------------------------
create or replace function public.mark_notifications_read(p_ids uuid[] default null)
returns integer language plpgsql security definer set search_path = public as $$
declare v_count integer;
begin
  if auth.uid() is null then
    return 0;
  end if;

  update public.notifications
  set read_at = now()
  where user_id = auth.uid()
    and read_at is null
    and (p_ids is null or id = any(p_ids));

  get diagnostics v_count = row_count;
  return v_count;
end $$;

grant execute on function public.mark_notifications_read(uuid[]) to authenticated;

create or replace function public.unread_notification_count()
returns integer language sql stable security definer set search_path = public as $$
  select count(*)::integer
  from public.notifications
  where user_id = auth.uid() and read_at is null
$$;

grant execute on function public.unread_notification_count() to authenticated;

notify pgrst, 'reload schema';
