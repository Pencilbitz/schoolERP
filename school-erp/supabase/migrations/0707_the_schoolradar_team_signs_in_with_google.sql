-- =============================================================================
-- 0707 — the SchoolRadar team signs in with Google, and a school decides
--        what each employee may do.
--
-- ── Who ────────────────────────────────────────────────────────────────────
-- Internal employees, on a Google account at eduorbiqtech.com or
-- schoolradar.in, AND named on `internal_staff`. The list is kept from the CRM
-- (SchoolRadar → Internal staff), which reaches this database with the service
-- role. The domain alone admits nobody: a Google account is an identity, not
-- an invitation.
--
-- ── What they may do ───────────────────────────────────────────────────────
-- Decided for each employee in the CRM, never by a school. An employee always
-- may READ a school they open, and may WRITE while
--
--   internal_staff.access_level = 'write', and
--   internal_staff.write_until is null (always) or still in the future.
--
-- Otherwise the session is read-only.
--
-- ── How read-only is enforced ──────────────────────────────────────────────
-- Not policy by policy: most tenant tables have one `for all` policy that asks
-- only "is this your school", so "may view but not change" exists nowhere in
-- RLS. Instead PostgREST's pre-request hook marks the whole TRANSACTION read
-- only. That catches every write path through the API, security-definer
-- functions included: Postgres answers 25006 "cannot execute INSERT in a
-- read-only transaction" whatever the function's owner.
--
-- Two ways a request is marked:
--   * its JWT's session is an internal-staff session in read mode (the
--     browser, and the server's user-scoped client), and
--   * it carries `x-sr-read-only: 1`, which the web app's server adds to its
--     SERVICE-ROLE requests while serving a read-only staff session. A
--     service-role request has no session to look up, so the header is the
--     only way to say it. Anyone may send the header; it can only take write
--     access away from the request that carries it, never grant it.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The list of employees (kept from the CRM)                              */
/* -------------------------------------------------------------------------- */

create table if not exists public.internal_staff (
  email           text primary key,
  full_name       text,
  can_sign_in     boolean not null default true,
  access_level    text not null default 'read',
  -- With access_level 'write': null = always, a time = write access ends then.
  write_until     timestamptz,
  last_sign_in_at timestamptz,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now(),
  updated_by      text,
  constraint internal_staff_email_shape check (
    email = lower(btrim(email))
    and email ~ '^[^@[:space:]]+@(eduorbiqtech\.com|schoolradar\.in)$'
  ),
  constraint internal_staff_access_level check (access_level in ('read', 'write'))
);

comment on table public.internal_staff is
  'SchoolRadar employees allowed to sign in with Google (0707). Kept from the '
  'CRM with the service role. access_level ''write'' lets them change school data '
  'until write_until (null = always).';

alter table public.internal_staff enable row level security;
revoke all on public.internal_staff from anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 2. Who from the team opened the school, and how                           */
/* -------------------------------------------------------------------------- */

create table if not exists public.internal_staff_visits (
  id         bigint generated always as identity primary key,
  school_id  uuid not null references public.schools(id) on delete cascade,
  user_id    uuid references auth.users(id) on delete set null,
  email      text not null,
  full_name  text,
  mode       text not null check (mode in ('read', 'write')),
  entered_at timestamptz not null default now()
);

create index if not exists internal_staff_visits_school_idx
  on public.internal_staff_visits (school_id, entered_at desc);

alter table public.internal_staff_visits enable row level security;
revoke all on public.internal_staff_visits from anon, authenticated;

/* -------------------------------------------------------------------------- */
/* 3. A session can be an internal-staff session                             */
/* -------------------------------------------------------------------------- */

alter table public.session_identity
  add column if not exists internal_staff boolean not null default false;

/* -------------------------------------------------------------------------- */
/* 4. The answers                                                            */
/* -------------------------------------------------------------------------- */

-- Is this account a SchoolRadar employee allowed in right now?
--
-- Four things, each of which a school could not arrange on its own:
--   * the profile is an `internal_staff` account,
--   * the account signed in through Google (an `auth.identities` row — a school
--     can create a password login with any address and can change a profile's
--     role inside its own school, but cannot mint a Google identity),
--   * the address is verified, and
--   * the address is on the CRM's list with sign-in allowed.
create or replace function public.internal_staff_allowed(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path to ''
as $$
  select exists (
    select 1
      from auth.users u
      join public.profiles p on p.id = u.id and p.role = 'internal_staff'
      join public.internal_staff s on s.email = lower(u.email) and s.can_sign_in
     where u.id = p_user
       and u.email_confirmed_at is not null
       and exists (
         select 1 from auth.identities i where i.user_id = u.id and i.provider = 'google'
       )
  )
$$;

-- What may this user do in this school as an employee: 'write', 'read', or
-- null when they are not an employee allowed in at all.
create or replace function public.internal_staff_mode(p_user uuid, p_school uuid)
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select case
           when s.access_level = 'write' and (s.write_until is null or s.write_until > now()) then 'write'
           else 'read'
         end
    from auth.users u
    join public.internal_staff s on s.email = lower(u.email)
   where u.id = p_user
     and public.internal_staff_allowed(p_user)
$$;

-- This request's session: null for everyone but the team. A team session whose
-- employee has since been blocked answers 'read', not null — the middleware
-- signs it out, and until then it must not be able to write.
create or replace function public.session_staff_mode()
returns text
language sql
stable
security definer
set search_path to ''
as $$
  select case
           when si.internal_staff then coalesce(public.internal_staff_mode(si.user_id, si.school_id), 'read')
         end
    from public.session_identity si
   where si.session_id = (select public.active_session_id())
$$;

revoke all on function public.internal_staff_allowed(uuid) from public;
revoke all on function public.internal_staff_mode(uuid, uuid) from public;
revoke all on function public.session_staff_mode() from public;
grant execute on function public.internal_staff_allowed(uuid) to service_role;
grant execute on function public.internal_staff_mode(uuid, uuid) to service_role;
grant execute on function public.session_staff_mode() to anon, authenticated, service_role;

/* -------------------------------------------------------------------------- */
/* 5. The pre-request hook: a read-only session gets a read-only transaction */
/*                                                                            */
/* No SET clause on purpose: a function with one opens its own GUC level, and  */
/* the setting must outlive the function and hold for the request's main       */
/* query. Every name is schema-qualified instead.                             */
/*                                                                            */
/* No EXCEPTION block, on purpose: one opens a subtransaction, and Postgres   */
/* restores the read-only flag when a subtransaction ends — the setting would  */
/* be undone before the request's query ran. Measured on 0707's first apply.   */
/* Nothing in the body can fail in practice: PostgREST always sets             */
/* request.headers to valid JSON, and the rest is a primary-key lookup.        */
/* -------------------------------------------------------------------------- */

create or replace function public.sr_pre_request()
returns void
language plpgsql
as $$
begin
  if coalesce(current_setting('request.headers', true)::json ->> 'x-sr-read-only', '') = '1'
     or public.session_staff_mode() = 'read' then
    perform pg_catalog.set_config('transaction_read_only', 'on', true);
  end if;
end
$$;

grant execute on function public.sr_pre_request() to anon, authenticated, service_role;

alter role authenticator set pgrst.db_pre_request to 'public.sr_pre_request';
notify pgrst, 'reload config';

/* -------------------------------------------------------------------------- */
/* 6. Opening a school as an employee                                        */
/*                                                                            */
/* Service role only, called by the web app after it has read the session id   */
/* out of the token it verified. The session's role is 'admin' — what may be   */
/* SEEN is the whole school — and what may be CHANGED is decided per request   */
/* by session_staff_mode(), never stored, so write access that ends at 17:00   */
/* stops writes at 17:00 without anybody signing out.                         */
/* -------------------------------------------------------------------------- */

create or replace function public.enter_school_as_internal_staff(
  p_user    uuid,
  p_school  uuid,
  p_session uuid
)
returns text
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_mode  text;
  v_email text;
  v_name  text;
begin
  if p_session is null then
    return null;
  end if;

  -- An internal-staff ACCOUNT, not merely an address on the list: a school can
  -- create a password login with any email it likes, and that login must not
  -- become a key to every other school because the address matches.
  if not public.internal_staff_allowed(p_user) then
    return null;
  end if;

  -- The session must be this user's own.
  if not exists (
    select 1 from auth.sessions s where s.id = p_session and s.user_id = p_user
  ) then
    return null;
  end if;

  if not exists (
    select 1 from public.schools sc where sc.id = p_school and coalesce(sc.is_active, true)
  ) then
    return null;
  end if;

  v_mode := public.internal_staff_mode(p_user, p_school);
  if v_mode is null then
    return null;
  end if;

  select s.email, s.full_name into v_email, v_name
    from auth.users u
    join public.internal_staff s on s.email = lower(u.email)
   where u.id = p_user;

  insert into public.session_identity (session_id, user_id, school_id, role, role_id, internal_staff, entered_at)
  values (p_session, p_user, p_school, 'admin', null, true, now())
  on conflict (session_id) do update
     set user_id        = excluded.user_id,
         school_id      = excluded.school_id,
         role           = excluded.role,
         role_id        = excluded.role_id,
         internal_staff = true,
         entered_at     = excluded.entered_at;

  insert into public.internal_staff_visits (school_id, user_id, email, full_name, mode)
  values (p_school, p_user, v_email, v_name, v_mode);

  return v_mode;
end
$$;

revoke all on function public.enter_school_as_internal_staff(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.enter_school_as_internal_staff(uuid, uuid, uuid) to service_role;

/* -------------------------------------------------------------------------- */
/* 7. The middleware gate learns about the team                              */
/*                                                                            */
/* 0380's body unchanged, plus one key. `staff` is null for everybody who is   */
/* not an internal-staff account, so nothing changes for anyone else.         */
/* -------------------------------------------------------------------------- */

create or replace function public.my_session_gate()
returns jsonb
language sql
stable
security definer
set search_path to 'public'
as $function$
  select jsonb_build_object(
    'profile', (
      select jsonb_build_object('role', p.role, 'school_id', p.school_id, 'is_active', p.is_active)
        from public.profiles p
       where p.id = (select auth.uid())
    ),
    'context', (select to_jsonb(c) from public.my_session_context() c),
    'denied_screens', case when (select public.is_school_admin()) then '[]'::jsonb else coalesce(
      (
        select jsonb_agg(distinct d.href)
          from public.role_screen_denials d
         where d.school_id = (select public.current_school_id())
           and not exists (
             select 1
               from public.my_active_roles() r
               join public.role_permissions rp
                 on rp.role_id = r.role_id
                and rp.page_key = d.page_key
                and rp.can_view
              where not exists (
                select 1
                  from public.role_screen_denials x
                 where x.role_id = r.role_id
                   and x.href = d.href
              )
           )
      ),
      '[]'::jsonb
    ) end,
    -- 0707. Only for an internal-staff account: may they still sign in, which
    -- school this session has open as an employee, and read or write there.
    'staff', (
      select jsonb_build_object(
        'allowed', public.internal_staff_allowed(p.id),
        'school_id', (
          select si.school_id
            from public.session_identity si
           where si.session_id = (select public.active_session_id())
             and si.internal_staff
        ),
        'mode', (select public.session_staff_mode())
      )
        from public.profiles p
       where p.id = (select auth.uid())
         and p.role = 'internal_staff'
    )
  )
  where (select auth.uid()) is not null
$function$;

comment on function public.my_session_gate() is
  'The middleware gate in one call: the profile columns it routes on, session identity, the screens this caller may not open, and (0707) the internal-staff verdict. See 0377, 0380.';

revoke all on function public.my_session_gate() from public;
grant execute on function public.my_session_gate() to authenticated;

/* -------------------------------------------------------------------------- */
/* 8. A new Google account is never a school admin                           */
/*                                                                            */
/* 0001's trigger gives every new auth user an `admin` profile with no school, */
/* which the app sends to /setup to create one. Right for a school's first     */
/* administrator, made by the provisioning code; wrong for whoever presses     */
/* "Sign in with Google". From here a Google sign-up becomes either an         */
/* internal-staff account (listed, allowed, verified email on the two          */
/* domains) or `google_unlinked`, which the middleware signs out on sight —    */
/* whether or not the browser ever passed through /auth/callback.             */
/*                                                                            */
/* Every other sign-up is handled exactly as 0001 handled it.                 */
/* -------------------------------------------------------------------------- */

create or replace function public.handle_new_user()
returns trigger language plpgsql security definer set search_path = public as $$
declare
  v_role text;
begin
  if coalesce(new.raw_app_meta_data ->> 'provider', '') = 'google' then
    v_role := case
      when new.email_confirmed_at is not null
       and exists (
         select 1 from public.internal_staff s
          where s.email = lower(new.email) and s.can_sign_in
       )
      then 'internal_staff'
      else 'google_unlinked'
    end;

    insert into public.profiles (id, email, full_name, role, school_id)
    values (
      new.id,
      new.email,
      coalesce(new.raw_user_meta_data ->> 'full_name', new.raw_user_meta_data ->> 'name', new.email),
      v_role,
      null
    )
    on conflict (id) do nothing;
    return new;
  end if;

  insert into public.profiles (id, email, full_name, role)
  values (
    new.id,
    new.email,
    coalesce(new.raw_user_meta_data ->> 'full_name', new.email),
    coalesce(new.raw_user_meta_data ->> 'role', 'admin')
  )
  on conflict (id) do nothing;
  return new;
end $$;
