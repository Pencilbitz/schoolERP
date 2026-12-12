-- =============================================================================
-- 0011 — AUDIT TRAIL: audit logs, activity logs, login history, devices.
--
-- Phase 0 backfill. Two distinct trails, deliberately not merged:
--   * audit_logs    — data mutations, with the before/after diff. "What changed."
--   * activity_logs — user actions that change nothing (view, export, print,
--                     sign-in). "Who did what."
--
-- Both are append-only from the app's point of view: writes go exclusively
-- through the SECURITY DEFINER recorders below, so a caller cannot forge an
-- actor or backdate an entry. No UPDATE or DELETE policy exists on either table.
--
-- Idempotent — safe to run repeatedly.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Audit log — one row per mutation.
-- -----------------------------------------------------------------------------
create table if not exists public.audit_logs (
  id           uuid primary key default gen_random_uuid(),
  school_id    uuid not null references public.schools(id) on delete cascade,
  actor_id     uuid references public.profiles(id) on delete set null,
  -- Denormalised so the trail survives the actor being deleted.
  actor_name   text,
  actor_role   text,
  action       text not null
                 check (action in ('create', 'update', 'delete', 'restore', 'approve', 'reject')),
  entity_type  text not null,        -- 'student', 'fee_receipt', 'role', …
  entity_id    uuid,
  entity_label text,                 -- human name at the time of the change
  -- { "before": {...}, "after": {...} } — only the keys that actually differ.
  changes      jsonb not null default '{}'::jsonb,
  summary      text,
  ip_address   inet,
  user_agent   text,
  created_at   timestamptz not null default now()
);

comment on table public.audit_logs is
  'Append-only mutation trail. Written only via log_audit(); no update/delete policy exists.';

create index if not exists idx_audit_logs_school_time
  on public.audit_logs(school_id, created_at desc);
create index if not exists idx_audit_logs_entity
  on public.audit_logs(school_id, entity_type, entity_id);
create index if not exists idx_audit_logs_actor
  on public.audit_logs(school_id, actor_id, created_at desc);

alter table public.audit_logs enable row level security;

-- Read is gated on the audit_logs page grant. There is intentionally no
-- insert/update/delete policy — log_audit() is SECURITY DEFINER.
drop policy if exists audit_logs_read on public.audit_logs;
create policy audit_logs_read on public.audit_logs
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (select public.can_access('audit_logs', false))
  );

-- -----------------------------------------------------------------------------
-- Activity log — non-mutating user actions.
-- -----------------------------------------------------------------------------
create table if not exists public.activity_logs (
  id          uuid primary key default gen_random_uuid(),
  school_id   uuid not null references public.schools(id) on delete cascade,
  actor_id    uuid references public.profiles(id) on delete set null,
  actor_name  text,
  action      text not null
                check (action in ('login', 'logout', 'view', 'export', 'print', 'download', 'search')),
  page_key    text,
  detail      text,
  meta        jsonb not null default '{}'::jsonb,
  ip_address  inet,
  user_agent  text,
  created_at  timestamptz not null default now()
);

create index if not exists idx_activity_logs_school_time
  on public.activity_logs(school_id, created_at desc);
create index if not exists idx_activity_logs_actor
  on public.activity_logs(school_id, actor_id, created_at desc);

alter table public.activity_logs enable row level security;

drop policy if exists activity_logs_read on public.activity_logs;
create policy activity_logs_read on public.activity_logs
  for select to authenticated
  using (
    school_id = (select public.current_school_id())
    and (
      actor_id = auth.uid()                              -- everyone sees their own
      or (select public.can_access('audit_logs', false)) -- auditors see all
    )
  );

-- -----------------------------------------------------------------------------
-- Login history — every sign-in attempt, successful or not.
--
-- Failed attempts are recorded before any session exists, so this table is
-- written by an anon-callable SECURITY DEFINER function and carries the attempted
-- email rather than a user id.
-- -----------------------------------------------------------------------------
create table if not exists public.login_history (
  id          uuid primary key default gen_random_uuid(),
  user_id     uuid references public.profiles(id) on delete set null,
  school_id   uuid references public.schools(id) on delete cascade,
  email       text,
  school_code text,
  status      text not null check (status in ('success', 'failed', 'locked', 'logout')),
  reason      text,
  ip_address  inet,
  user_agent  text,
  device_id   text,
  created_at  timestamptz not null default now()
);

create index if not exists idx_login_history_user
  on public.login_history(user_id, created_at desc);
create index if not exists idx_login_history_school
  on public.login_history(school_id, created_at desc);
create index if not exists idx_login_history_email
  on public.login_history(lower(email), created_at desc);

alter table public.login_history enable row level security;

drop policy if exists login_history_read on public.login_history;
create policy login_history_read on public.login_history
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      school_id = (select public.current_school_id())
      and (select public.can_access('audit_logs', false))
    )
  );

-- -----------------------------------------------------------------------------
-- Devices — the "active sessions" list a user can review and revoke.
--
-- Supabase owns the refresh tokens; this table is the human-readable mirror the
-- UI renders. Revoking marks the row and the app signs that device out.
-- -----------------------------------------------------------------------------
create table if not exists public.user_devices (
  id            uuid primary key default gen_random_uuid(),
  user_id       uuid not null references public.profiles(id) on delete cascade,
  school_id     uuid references public.schools(id) on delete cascade,
  device_id     text not null,          -- stable per browser/app install
  label         text,                   -- "Chrome on macOS"
  platform      text,
  ip_address    inet,
  user_agent    text,
  is_current    boolean not null default false,
  last_seen_at  timestamptz not null default now(),
  revoked_at    timestamptz,
  revoked_by    uuid references public.profiles(id) on delete set null,
  created_at    timestamptz not null default now(),
  unique (user_id, device_id)
);

create index if not exists idx_user_devices_user
  on public.user_devices(user_id, last_seen_at desc);
create index if not exists idx_user_devices_school
  on public.user_devices(school_id, last_seen_at desc);

alter table public.user_devices enable row level security;

drop policy if exists user_devices_read on public.user_devices;
create policy user_devices_read on public.user_devices
  for select to authenticated
  using (
    user_id = auth.uid()
    or (
      school_id = (select public.current_school_id())
      and (select public.is_school_admin())
    )
  );

-- A user may revoke their own device; an admin may revoke anyone's in the tenant.
drop policy if exists user_devices_update on public.user_devices;
create policy user_devices_update on public.user_devices
  for update to authenticated
  using (
    user_id = auth.uid()
    or (
      school_id = (select public.current_school_id())
      and (select public.is_school_admin())
    )
  )
  with check (
    user_id = auth.uid()
    or (
      school_id = (select public.current_school_id())
      and (select public.is_school_admin())
    )
  );

-- =============================================================================
-- Recorders
-- =============================================================================

-- -----------------------------------------------------------------------------
-- log_audit — the only way a row reaches audit_logs.
--
-- `p_before` / `p_after` are whole row snapshots; the function stores just the
-- keys that differ, so an update touching one column does not archive fifty.
-- Returns the new log id (null when there was nothing to record).
-- -----------------------------------------------------------------------------
create or replace function public.log_audit(
  p_action       text,
  p_entity_type  text,
  p_entity_id    uuid    default null,
  p_entity_label text    default null,
  p_before       jsonb   default null,
  p_after        jsonb   default null,
  p_summary      text    default null,
  p_ip           text    default null,
  p_user_agent   text    default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_actor     public.profiles%rowtype;
  v_changes   jsonb := '{}'::jsonb;
  v_before    jsonb := '{}'::jsonb;
  v_after     jsonb := '{}'::jsonb;
  v_key       text;
  v_id        uuid;
begin
  if v_school_id is null then
    return null;
  end if;

  select * into v_actor from public.profiles where id = auth.uid();

  -- Diff: keep only keys whose value actually moved.
  if p_before is not null or p_after is not null then
    for v_key in
      select k from jsonb_object_keys(coalesce(p_after, p_before, '{}'::jsonb)) k
      union
      select k from jsonb_object_keys(coalesce(p_before, '{}'::jsonb)) k
    loop
      if coalesce(p_before -> v_key, 'null'::jsonb)
         is distinct from coalesce(p_after -> v_key, 'null'::jsonb) then
        v_before := v_before || jsonb_build_object(v_key, coalesce(p_before -> v_key, 'null'::jsonb));
        v_after  := v_after  || jsonb_build_object(v_key, coalesce(p_after  -> v_key, 'null'::jsonb));
      end if;
    end loop;

    -- An update that changed nothing is not worth a row.
    if p_action = 'update' and v_after = '{}'::jsonb then
      return null;
    end if;

    v_changes := jsonb_build_object('before', v_before, 'after', v_after);
  end if;

  insert into public.audit_logs (
    school_id, actor_id, actor_name, actor_role, action,
    entity_type, entity_id, entity_label, changes, summary, ip_address, user_agent
  )
  values (
    v_school_id, v_actor.id, v_actor.full_name, v_actor.role, p_action,
    p_entity_type, p_entity_id, p_entity_label, v_changes, p_summary,
    nullif(p_ip, '')::inet, p_user_agent
  )
  returning id into v_id;

  return v_id;
end $$;

grant execute on function public.log_audit(text, text, uuid, text, jsonb, jsonb, text, text, text)
  to authenticated;

-- -----------------------------------------------------------------------------
-- log_activity — non-mutating actions.
-- -----------------------------------------------------------------------------
create or replace function public.log_activity(
  p_action     text,
  p_page_key   text  default null,
  p_detail     text  default null,
  p_meta       jsonb default '{}'::jsonb,
  p_ip         text  default null,
  p_user_agent text  default null
)
returns uuid language plpgsql security definer set search_path = public as $$
declare
  v_school_id uuid := public.current_school_id();
  v_actor     public.profiles%rowtype;
  v_id        uuid;
begin
  if v_school_id is null then
    return null;
  end if;

  select * into v_actor from public.profiles where id = auth.uid();

  insert into public.activity_logs (
    school_id, actor_id, actor_name, action, page_key, detail, meta, ip_address, user_agent
  )
  values (
    v_school_id, v_actor.id, v_actor.full_name, p_action, p_page_key, p_detail,
    coalesce(p_meta, '{}'::jsonb), nullif(p_ip, '')::inet, p_user_agent
  )
  returning id into v_id;

  return v_id;
end $$;

grant execute on function public.log_activity(text, text, text, jsonb, text, text)
  to authenticated;

-- -----------------------------------------------------------------------------
-- record_login — callable by anon, because a failed sign-in has no session.
--
-- The email is resolved to a profile when one exists so successful logins link
-- to the user; failures against an unknown address still leave a trace.
-- -----------------------------------------------------------------------------
create or replace function public.record_login(
  p_email       text,
  p_status      text,
  p_school_code text default null,
  p_reason      text default null,
  p_ip          text default null,
  p_user_agent  text default null,
  p_device_id   text default null
)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_user_id   uuid;
  v_school_id uuid;
begin
  if p_status not in ('success', 'failed', 'locked', 'logout') then
    return;
  end if;

  select id, school_id into v_user_id, v_school_id
  from public.profiles
  where lower(email) = lower(trim(p_email))
  limit 1;

  insert into public.login_history (
    user_id, school_id, email, school_code, status, reason, ip_address, user_agent, device_id
  )
  values (
    v_user_id, v_school_id, lower(trim(p_email)), p_school_code, p_status, p_reason,
    nullif(p_ip, '')::inet, p_user_agent, p_device_id
  );
end $$;

grant execute on function public.record_login(text, text, text, text, text, text, text)
  to anon, authenticated;

-- -----------------------------------------------------------------------------
-- touch_device — upsert the caller's device on each authenticated request that
-- cares to report one, so "active sessions" stays current.
-- -----------------------------------------------------------------------------
create or replace function public.touch_device(
  p_device_id  text,
  p_label      text default null,
  p_platform   text default null,
  p_ip         text default null,
  p_user_agent text default null
)
returns void language plpgsql security definer set search_path = public as $$
begin
  if auth.uid() is null or coalesce(trim(p_device_id), '') = '' then
    return;
  end if;

  insert into public.user_devices (
    user_id, school_id, device_id, label, platform, ip_address, user_agent, last_seen_at
  )
  values (
    auth.uid(), public.current_school_id(), p_device_id, p_label, p_platform,
    nullif(p_ip, '')::inet, p_user_agent, now()
  )
  on conflict (user_id, device_id) do update set
    label        = coalesce(excluded.label, public.user_devices.label),
    platform     = coalesce(excluded.platform, public.user_devices.platform),
    ip_address   = coalesce(excluded.ip_address, public.user_devices.ip_address),
    user_agent   = coalesce(excluded.user_agent, public.user_devices.user_agent),
    last_seen_at = now(),
    -- Signing in again on a revoked device reinstates it.
    revoked_at   = null,
    revoked_by   = null;
end $$;

grant execute on function public.touch_device(text, text, text, text, text) to authenticated;

-- -----------------------------------------------------------------------------
-- revoke_device — force logout. A user may revoke their own; an admin may
-- revoke any device belonging to their tenant.
-- -----------------------------------------------------------------------------
create or replace function public.revoke_device(p_device_row_id uuid)
returns void language plpgsql security definer set search_path = public as $$
declare
  v_device public.user_devices%rowtype;
begin
  select * into v_device from public.user_devices where id = p_device_row_id;
  if not found then
    raise exception 'Device not found';
  end if;

  if v_device.user_id <> auth.uid()
     and not (v_device.school_id = public.current_school_id() and public.is_school_admin()) then
    raise exception 'Not permitted to revoke this device';
  end if;

  update public.user_devices
  set revoked_at = now(), revoked_by = auth.uid(), is_current = false
  where id = p_device_row_id;
end $$;

grant execute on function public.revoke_device(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Grant the new audit page to every existing Administrator role, so the module
-- is reachable immediately after this migration rather than only for schools
-- created afterwards.
-- -----------------------------------------------------------------------------
insert into public.role_permissions (school_id, role_id, page_key, can_view, can_edit)
select r.school_id, r.id, 'audit_logs', true, true
from public.roles r
where r.is_system
on conflict (role_id, page_key) do nothing;

notify pgrst, 'reload schema';
