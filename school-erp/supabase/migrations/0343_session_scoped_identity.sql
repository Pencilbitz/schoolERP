-- =============================================================================
-- 0343 — the active school and role belong to a SESSION, not to an account.
--
-- ── The bug ────────────────────────────────────────────────────────────────
-- "Which school am I in, and as what?" was answered by three columns on the
-- single `profiles` row: `school_id`, `role`, `role_id`. `activate_membership`
-- (0195) and `enter_parent_door` (0224) wrote them; `current_school_id()`,
-- `current_role()`, `can_access()` and `my_active_roles()` read them; every RLS
-- policy in the database goes through one of those four.
--
-- One row per ACCOUNT. So an account signed in twice — a laptop at the office
-- and a phone at home, or two browsers on one desk — had one active identity
-- between them. Walking through a door on either machine rewrote the row under
-- both. The second session's cookie stayed valid and its token unchanged, so
-- nothing announced the move: the next click simply rendered another school's
-- rows, under another role, with no error and nothing on the page to say so.
--
-- That is worst for exactly the people the door chooser was built for — the
-- teacher whose child attends the school she teaches at (0195's opening
-- example). She cannot hold the register open in one tab and her daughter's
-- report in another, because the two tabs are one identity.
--
-- ── The fix, and why it needs no auth hook ─────────────────────────────────
-- Every Supabase access token already carries a `session_id` claim — one per
-- refresh-token family, which is to say one per browser that signed in. It is
-- in the token this project already verifies locally (see `getSession`), so the
-- database can read it out of `auth.jwt()` for free.
--
-- So the identity moves into `session_identity`, keyed on that claim. Nothing
-- has to be stamped into the token by a `custom_access_token` hook, which means
-- no Auth-hook configuration to enable, no forced `refreshSession()` after a
-- door switch, and no window where a stale token carries the old school. A door
-- entered in one tab is in effect on that tab's very next query, and on no
-- other tab at all.
--
-- ── Why `profiles` still gets written ──────────────────────────────────────
-- The three columns stay, and the door functions keep updating them, because
-- they are the FALLBACK: a session with no `session_identity` row — a token
-- issued before this migration, or an operator who never walks through a door —
-- resolves exactly as it did yesterday. That makes this deployable under live
-- sessions rather than a flag day, and it means anything reading the columns
-- directly that this migration missed degrades to the old behaviour instead of
-- to no behaviour. `adopt_session_identity()` below closes the gap for sessions
-- already in flight.
--
-- The precedence is strictly "row if there is one, profile if there is not" —
-- never a column-by-column coalesce. A parent door legitimately carries a null
-- `role_id` in a school that has no Parent role yet, and coalescing that single
-- column would hand the portal session the staff `role_id` sitting on the
-- profile. Presence of the ROW is the switch, not the nullness of a field.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The table                                                               */
/*                                                                            */
/* Keyed on `auth.sessions.id` with `on delete cascade`, which is the whole    */
/* of the garbage collection: GoTrue deletes the session row on sign-out and   */
/* when it expires, and this row goes with it. Nothing to sweep, and no way to */
/* leave an identity behind for a session that has ended.                      */
/* -------------------------------------------------------------------------- */

create table if not exists public.session_identity (
  session_id uuid primary key references auth.sessions(id) on delete cascade,
  user_id    uuid not null references auth.users(id) on delete cascade,
  school_id  uuid references public.schools(id) on delete cascade,
  role       text,
  role_id    uuid references public.roles(id) on delete set null,
  entered_at timestamptz not null default now()
);

create index if not exists session_identity_user_idx
  on public.session_identity (user_id);

comment on table public.session_identity is
  'The active school and role for ONE signed-in session (0343), keyed on the '
  'session_id claim every Supabase access token carries. Absent a row, the '
  'profiles columns answer, exactly as they did before this table existed.';

/*
  No policy is ever added: every reader below is `security definer`, and the
  writers are the door functions, which are revoked from `authenticated` and
  reached only through the service role. RLS on with no policy is the closed
  door — a browser asking PostgREST for this table gets nothing, which is the
  correct answer for a table whose whole content is "who is where right now".
*/
alter table public.session_identity enable row level security;
revoke all on public.session_identity from anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 2. Reading the identity                                                    */
/* -------------------------------------------------------------------------- */

/*
  The session behind this request. Plain `stable`, no definer: it reads a GUC
  the request already carries, and touches no table.

  `nullif(..., '')` because a request with no JWT at all — the service role, a
  migration, `psql` — leaves the claim absent rather than null, and casting ''
  to uuid is an error rather than a null.
*/
create or replace function public.active_session_id()
returns uuid
language sql
stable
as $$
  select nullif(auth.jwt() ->> 'session_id', '')::uuid
$$;

grant execute on function public.active_session_id() to authenticated;

/*
  The three resolvers. Each is one row by construction: `k` is a single-row
  source, and both joins are LEFT, so the `case` always has a row to decide on
  and `si.session_id is not null` is exactly the "is there a row?" test the
  header insists on.
*/
create or replace function public.active_school_id()
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when si.session_id is not null then si.school_id else p.school_id end
    from (select (select auth.uid()) as uid,
                 (select public.active_session_id()) as sid) k
    left join public.session_identity si on si.session_id = k.sid
    left join public.profiles p on p.id = k.uid
$$;

create or replace function public.active_role()
returns text
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when si.session_id is not null then si.role else p.role end
    from (select (select auth.uid()) as uid,
                 (select public.active_session_id()) as sid) k
    left join public.session_identity si on si.session_id = k.sid
    left join public.profiles p on p.id = k.uid
$$;

create or replace function public.active_role_id()
returns uuid
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when si.session_id is not null then si.role_id else p.role_id end
    from (select (select auth.uid()) as uid,
                 (select public.active_session_id()) as sid) k
    left join public.session_identity si on si.session_id = k.sid
    left join public.profiles p on p.id = k.uid
$$;

grant execute on function public.active_school_id() to authenticated;
grant execute on function public.active_role() to authenticated;
grant execute on function public.active_role_id() to authenticated;

/* -------------------------------------------------------------------------- */
/* 3. The readers every policy already goes through                           */
/*                                                                            */
/* Bodies are unchanged in shape; only the source of the identity moves. That  */
/* is the point of routing every policy through these four in the first place  */
/* — the tenancy rule is stated once, so it can be changed once.               */
/* -------------------------------------------------------------------------- */

create or replace function public.current_school_id()
returns uuid language sql stable security definer set search_path to 'public' as $$
  select public.active_school_id()
$$;

create or replace function public."current_role"()
returns text language sql stable security definer set search_path to 'public' as $$
  select public.active_role()
$$;

create or replace function public.is_super_admin()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.active_role() = 'super_admin', false)
$$;

create or replace function public.is_school_admin()
returns boolean language sql stable security definer set search_path to 'public' as $$
  select coalesce(public.active_role() in ('admin', 'super_admin'), false)
$$;

-- 0016's helper, which `role_permissions_select` reads to let somebody see
-- their OWN grants. Pointed at the session's role rather than the profile's, or
-- a second session would read the first session's permission map.
create or replace function public.current_role_id()
returns uuid language sql stable security definer set search_path to 'public' as $$
  select public.active_role_id()
$$;

/* -------------------------------------------------------------------------- */
/* 4. `can_access` — 0195's two branches, re-sourced                          */
/*                                                                            */
/* Structurally identical to the body 0195 installed. Every place it read a    */
/* column off the profile row now asks the resolver instead:                   */
/*                                                                            */
/*   p.role_id   -> active_role_id()      p.school_id -> active_school_id()    */
/*   p.id = auth.uid() (as the join to the membership) -> m.user_id = auth.uid */
/*                                                                            */
/* `profiles` therefore leaves the query entirely, which also drops a join     */
/* from a function called by every policy in the database.                     */
/* -------------------------------------------------------------------------- */

create or replace function public.can_access(p_page_key text, p_need_edit boolean default false)
returns boolean
language sql
stable
security definer
set search_path to 'public'
as $$
  select case
    when public.is_school_admin() then true
    else
      exists (
        select 1
        from public.role_permissions rp
        join public.roles r on r.id = rp.role_id
        where rp.role_id  = (select public.active_role_id())
          and r.school_id = (select public.active_school_id())
          and rp.page_key = p_page_key
          and rp.can_view
          and (not p_need_edit or rp.can_edit)
      )
      or exists (
        select 1
        from public.school_members m
        join public.school_member_roles mr on mr.member_id = m.id
        join public.roles r on r.id = mr.role_id and r.school_id = m.school_id
        join public.role_permissions rp on rp.role_id = mr.role_id
        where m.user_id   = (select auth.uid())
          and m.school_id = (select public.active_school_id())
          and m.is_active
          and rp.page_key = p_page_key
          and rp.can_view
          and (not p_need_edit or rp.can_edit)
      )
  end
$$;

-- 0198, re-sourced the same way: the names in the header must be the roles held
-- in the school THIS session is standing in.
create or replace function public.my_active_roles()
returns table (role_id uuid, role_name text)
language sql
stable
security definer
set search_path to 'public'
as $$
  select r.id, r.name
  from public.school_members m
  join public.school_member_roles mr on mr.member_id = m.id
  join public.roles r on r.id = mr.role_id and r.school_id = m.school_id
  where m.user_id   = (select auth.uid())
    and m.school_id = (select public.active_school_id())
    and m.is_active
  order by r.name
$$;

grant execute on function public.my_active_roles() to authenticated;

/* -------------------------------------------------------------------------- */
/* 5. The IAM schema's own copies (0017)                                      */
/*                                                                            */
/* They duplicate the public helpers on purpose — one `search_path` convention */
/* per schema, without exception — so they are re-sourced rather than made to  */
/* call across. `active_school_id()` is fully qualified, which is what that    */
/* convention actually asks for.                                              */
/* -------------------------------------------------------------------------- */

create or replace function iam.current_school_id()
returns uuid language sql stable security definer set search_path = '' as $$
  select public.active_school_id()
$$;

create or replace function iam.current_role_text()
returns text language sql stable security definer set search_path = '' as $$
  select public.active_role()
$$;

create or replace function iam.is_admin_bypass()
returns boolean language sql stable security definer set search_path = '' as $$
  select coalesce(public.active_role() in ('admin', 'super_admin'), false)
$$;

/* -------------------------------------------------------------------------- */
/* 6. Two policies that read the profile row directly                         */
/*                                                                            */
/* 0183 and 0185 were hand-written rather than generated by `apply_tenant_rls` */
/* and inlined `select school_id from profiles` instead of calling the helper. */
/* Left alone they would be the only two tables in the database still keyed to */
/* the account's identity — a fuel log written in one tab, invisible from the  */
/* other. Routed through the helper like everything else.                     */
/* -------------------------------------------------------------------------- */

drop policy if exists "Access transport fuel logs" on public.transport_fuel_logs;
create policy "Access transport fuel logs" on public.transport_fuel_logs
  for all using (school_id = (select public.current_school_id()));

drop policy if exists "Access transport service logs" on public.transport_service_logs;
create policy "Access transport service logs" on public.transport_service_logs
  for all using (school_id = (select public.current_school_id()));

/* -------------------------------------------------------------------------- */
/* 7. Walking through a door writes the SESSION, not just the account         */
/*                                                                            */
/* `p_session` is the `session_id` claim, read by the caller from the token it */
/* has already verified. It carries a default so the two-argument call sites   */
/* keep compiling — and because the parameter list grew, the old signature is  */
/* DROPPED rather than replaced: `create or replace` on a longer list would    */
/* leave both, and a two-argument call would then be ambiguous (42725) rather  */
/* than defaulted.                                                            */
/*                                                                            */
/* The `profiles` update stays. It is what a session with no row falls back to */
/* and what `memberships_for` and the middleware's own read still see, and     */
/* leaving it means this migration cannot make anything worse than it was.     */
/* -------------------------------------------------------------------------- */

drop function if exists public.activate_membership(uuid, uuid);

create or replace function public.activate_membership(
  p_user    uuid,
  p_school  uuid,
  p_session uuid default null
)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_member  public.school_members%rowtype;
  v_role_id uuid;
begin
  select * into v_member
    from public.school_members
   where user_id = p_user and school_id = p_school and is_active;

  if not found then
    return false;
  end if;

  select mr.role_id into v_role_id
    from public.school_member_roles mr
    join public.roles r on r.id = mr.role_id
   where mr.member_id = v_member.id
   order by r.name
   limit 1;

  update public.profiles
     set school_id          = p_school,
         role               = v_member.coarse_role,
         role_id            = v_role_id,
         permission_version = coalesce(permission_version, 0) + 1
   where id = p_user;

  /*
    Only for a session that actually exists. A `p_session` naming a session
    GoTrue has already retired would be refused by the foreign key and take the
    whole sign-in down with it, so it is checked rather than caught.
  */
  if p_session is not null
     and exists (select 1 from auth.sessions s where s.id = p_session and s.user_id = p_user)
  then
    insert into public.session_identity (session_id, user_id, school_id, role, role_id)
    values (p_session, p_user, p_school, v_member.coarse_role, v_role_id)
    on conflict (session_id) do update
      set school_id  = excluded.school_id,
          role       = excluded.role,
          role_id    = excluded.role_id,
          entered_at = now();
  end if;

  return true;
end $$;

revoke all on function public.activate_membership(uuid, uuid, uuid) from public, anon, authenticated;

drop function if exists public.enter_parent_door(uuid, uuid);

create or replace function public.enter_parent_door(
  p_user    uuid,
  p_school  uuid,
  p_session uuid default null
)
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user    uuid := p_user;
  v_guard   uuid;
  v_role_id uuid;
begin
  if v_user is null then
    return false;
  end if;

  select g.id into v_guard
    from public.guardians g
   where g.profile_id = v_user
     and g.school_id  = p_school
     and g.is_active;

  if v_guard is null then
    return false;
  end if;

  v_role_id := public.ensure_parent_role(p_school);

  update public.profiles
     set school_id          = p_school,
         role               = 'parent',
         role_id            = v_role_id,
         permission_version = coalesce(permission_version, 0) + 1
   where id = v_user;

  insert into public.school_members (user_id, school_id, coarse_role)
  values (v_user, p_school, 'parent')
  on conflict (user_id, school_id) do nothing;

  if p_session is not null
     and exists (select 1 from auth.sessions s where s.id = p_session and s.user_id = v_user)
  then
    insert into public.session_identity (session_id, user_id, school_id, role, role_id)
    values (p_session, v_user, p_school, 'parent', v_role_id)
    on conflict (session_id) do update
      set school_id  = excluded.school_id,
          role       = excluded.role,
          role_id    = excluded.role_id,
          entered_at = now();
  end if;

  return true;
end $$;

revoke all on function public.enter_parent_door(uuid, uuid, uuid) from public, anon, authenticated;

comment on function public.enter_parent_door(uuid, uuid, uuid) is
  'Enter a school as a parent, on the evidence of an active guardians row (0224). '
  'The staff door is activate_membership; this is the other one. Since 0343 both '
  'also pin the identity to one session.';

/* -------------------------------------------------------------------------- */
/* 8. What the application asks                                               */
/*                                                                            */
/* `getSession()` and the middleware both need the resolved identity, and both */
/* need to know whether it came from a row or from the fallback — the second   */
/* is what tells them to adopt. Returned together so neither has to ask twice. */
/* -------------------------------------------------------------------------- */

create or replace function public.my_session_context()
returns table (school_id uuid, role text, role_id uuid, is_pinned boolean)
language sql
stable
security definer
set search_path to 'public'
as $$
  select case when si.session_id is not null then si.school_id else p.school_id end,
         case when si.session_id is not null then si.role      else p.role      end,
         case when si.session_id is not null then si.role_id   else p.role_id   end,
         si.session_id is not null
    from (select (select auth.uid()) as uid,
                 (select public.active_session_id()) as sid) k
    left join public.session_identity si on si.session_id = k.sid
    left join public.profiles p on p.id = k.uid
   where k.uid is not null
$$;

grant execute on function public.my_session_context() to authenticated;

/* -------------------------------------------------------------------------- */
/* 9. Adopting a session that predates this migration                         */
/*                                                                            */
/* Every browser signed in before this deployed is holding a live token with a */
/* session_id and no row behind it, so it resolves through the fallback and    */
/* keeps the bug until somebody signs out. This pins it where it already is,   */
/* on the first request it makes.                                             */
/*                                                                            */
/* It takes no arguments, and that is the security property: both the user and */
/* the session come from the verified JWT, so the only thing a caller can do   */
/* with it is freeze their OWN session onto the school their OWN profile is    */
/* already pointing at. It grants nothing that was not already in effect one   */
/* statement earlier.                                                         */
/*                                                                            */
/* `do nothing` on conflict, never `do update`: a session that has been pinned */
/* has an answer already, and re-adopting it from the profile is precisely the */
/* cross-session write this migration exists to stop.                          */
/* -------------------------------------------------------------------------- */

create or replace function public.adopt_session_identity()
returns boolean
language plpgsql
security definer
set search_path to 'public'
as $$
declare
  v_user    uuid := auth.uid();
  v_session uuid := public.active_session_id();
begin
  if v_user is null or v_session is null then
    return false;
  end if;

  if not exists (select 1 from auth.sessions s where s.id = v_session and s.user_id = v_user) then
    return false;
  end if;

  insert into public.session_identity (session_id, user_id, school_id, role, role_id)
  select v_session, v_user, p.school_id, p.role, p.role_id
    from public.profiles p
   where p.id = v_user
  on conflict (session_id) do nothing;

  return true;
end $$;

grant execute on function public.adopt_session_identity() to authenticated;

comment on function public.adopt_session_identity() is
  'Pin an in-flight session to the school its profile currently names (0343). '
  'Reads both the user and the session from the JWT, so it can only ever freeze '
  'the caller where they already are.';
