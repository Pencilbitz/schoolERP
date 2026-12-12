-- =============================================================================
-- 0345 — the error a school actually saw.
--
-- ── The bug ────────────────────────────────────────────────────────────────
-- `src/app/error.tsx` has carried this line since it was written:
--
--     // Wire a reporter (Sentry, Logflare…) here in production.
--     console.error(error);
--
-- Nothing was ever wired. Both error boundaries write to the server console,
-- which on Vercel is a runtime log nobody on this project can read, and the
-- screen shows the user a `digest` — an opaque reference that is only useful to
-- somebody holding the log it indexes. So the support loop is:
--
--     school: "it's broken"
--     us:     "which page? what did it say?"
--     school: "an error"
--
-- and every diagnosis starts from a description rather than from a stack. Four
-- tenants share one deployment, so the questions that matter — is this one
-- school or all of them, one user or everyone, since when — are exactly the
-- ones a per-incident phone call cannot answer.
--
-- ── What this adds ─────────────────────────────────────────────────────────
-- One table, `app_errors`, written through one SECURITY DEFINER function. Every
-- unhandled render error and every server action that chooses to report lands
-- here with the school, the user, the route and the stack already stamped.
--
-- ── Why a definer function and not an insert policy ────────────────────────
-- The caller is, by definition, a browser in the middle of failing. It must be
-- able to write — including a signed-out browser on the login page, which has
-- no school and no user. An insert POLICY permissive enough for that would let
-- anyone holding the anon key write any `school_id` they liked into the table
-- the console trusts. So there is no insert policy at all: the function is the
-- only door, and it takes the message from the caller and the IDENTITY from
-- `auth.uid()` / `active_school_id()`, which the caller cannot forge. Same
-- shape as `log_audit`.
--
-- Note what this function does NOT have: a `p_school` argument. The tenant hole
-- audited on 2026-09-07 is a definer function that accepts the school id from
-- the caller. This one derives it, so there is nothing to assert and nothing to
-- lie to.
--
-- ── Why occurrences, not a counter ─────────────────────────────────────────
-- Grouping happens at read time, on `signature`. Collapsing at write time into
-- one row per signature would answer "how often" and destroy "for whom" — and
-- "which schools" is the question this table exists to answer. The volume
-- defence is narrower instead: a repeat of the same signature by the same user
-- within two minutes bumps `repeat_count` rather than inserting, so a render
-- loop costs one row, not ten thousand.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The table                                                               */
/*                                                                            */
/* `school_id` and `actor_id` are NULLABLE, which is unusual here and is the   */
/* point: the errors that matter most are often the ones on the way IN — a     */
/* login page that throws has no school to attribute the failure to, and if    */
/* this column were `not null` that error would be the one thing the table     */
/* could never record.                                                        */
/* -------------------------------------------------------------------------- */
create table if not exists public.app_errors (
  id            uuid primary key default gen_random_uuid(),

  school_id     uuid references public.schools(id) on delete cascade,
  actor_id      uuid references public.profiles(id) on delete set null,
  actor_name    text,
  actor_role    text,

  -- 'client' = an error boundary caught a render; 'server' = an action or
  -- loader reported one itself. They fail differently and are counted apart.
  source        text not null check (source in ('client', 'server')),

  -- The path with the ids taken out ('/exams/<id>/build'), so two schools
  -- hitting the same broken page group together. `url` keeps the original.
  route         text not null default 'unknown',
  url           text,

  -- Next.js's `error.digest`. This is the thread back to the Vercel runtime
  -- log, and it is what the user is asked to quote on the error screen.
  digest        text,

  message       text not null,
  stack         text,
  context       jsonb not null default '{}'::jsonb,

  user_agent    text,
  ip_address    inet,

  -- route + message with ids and numbers masked. The grouping key.
  signature     text not null,
  repeat_count  integer not null default 1 check (repeat_count > 0),

  created_at    timestamptz not null default now(),
  last_seen_at  timestamptz not null default now()
);

comment on table public.app_errors is
  'Unhandled errors as the user met them. Written only by record_app_error(); read by the platform console.';

-- Newest-first across every school is the console's default view.
create index if not exists idx_app_errors_time
  on public.app_errors (created_at desc);

-- The grouped view, and the two-minute repeat lookup the writer does.
create index if not exists idx_app_errors_signature
  on public.app_errors (signature, last_seen_at desc);

-- "Show me this school's errors" — the support question.
create index if not exists idx_app_errors_school
  on public.app_errors (school_id, created_at desc);

/* -------------------------------------------------------------------------- */
/* 2. The grouping key                                                        */
/*                                                                            */
/* Two schools hitting one broken page must land in one group. They will not   */
/* unless the ids are taken out first: 'student 4f2c… not found' and 'student  */
/* 91ab… not found' are the same defect and would otherwise be two rows in a   */
/* list sorted by frequency, which is the list that decides what gets fixed.   */
/* -------------------------------------------------------------------------- */
create or replace function public.app_error_signature(p_route text, p_message text)
returns text
language sql
immutable
set search_path = public
as $$
  select left(
    coalesce(nullif(btrim(p_route), ''), 'unknown') || ' | ' ||
    regexp_replace(
      regexp_replace(
        regexp_replace(
          lower(coalesce(p_message, '')),
          '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}', '<id>', 'g'),
        '\d{4,}', '<n>', 'g'),
      '\s+', ' ', 'g'),
    300)
$$;

/* -------------------------------------------------------------------------- */
/* 3. The only door                                                           */
/*                                                                            */
/* Fire-and-forget by contract: it returns null rather than raising on an      */
/* empty message or an unknown actor. A reporter that can fail is a reporter   */
/* that turns one error on the user's screen into two.                         */
/* -------------------------------------------------------------------------- */
create or replace function public.record_app_error(
  p_source     text,
  p_message    text,
  p_route      text default null,
  p_url        text default null,
  p_digest     text default null,
  p_stack      text default null,
  p_context    jsonb default '{}'::jsonb,
  p_user_agent text default null,
  p_ip         text default null
)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_actor  uuid;
  v_school uuid;
  v_role   text;
  v_name   text;
  v_route  text;
  v_msg    text;
  v_sig    text;
  v_id     uuid;
  v_ip     inet;
begin
  v_msg := left(btrim(coalesce(p_message, '')), 2000);
  if v_msg = '' then
    return null;                       -- nothing to record, and nothing to fail over
  end if;

  if p_source is null or p_source not in ('client', 'server') then
    return null;
  end if;

  -- Identity comes from the session, never from the arguments.
  v_actor := auth.uid();
  begin
    v_school := public.active_school_id();
    v_role   := public.active_role();
  exception when others then
    v_school := null;                  -- signed out, or a token this row outlived
    v_role   := null;
  end;

  -- `actor_id` is a FK onto profiles. An auth user with no profile row is a
  -- real state here (mid-provisioning, or an operator), and must not turn a
  -- reported error into a constraint violation.
  select p.full_name into v_name from public.profiles p where p.id = v_actor;
  if not found then
    v_actor := null;
  end if;

  begin
    v_ip := nullif(btrim(coalesce(p_ip, '')), '')::inet;
  exception when others then
    v_ip := null;                      -- a proxy chain we could not parse
  end;

  v_route := left(coalesce(nullif(btrim(p_route), ''), 'unknown'), 200);
  v_sig   := public.app_error_signature(v_route, v_msg);

  -- A ceiling, because this function is granted to `anon` and PostgREST
  -- exposes it. The two-minute fold below stops a render LOOP, but it groups on
  -- the signature, so it does not stop somebody varying the message on purpose.
  -- Four schools do not produce 500 distinct faults in a minute; anything that
  -- does is not a school. Dropped silently — a reporter must never answer the
  -- caller with an error, and the console shows the rate it did record.
  if (select count(*) from public.app_errors
       where created_at > now() - interval '1 minute') >= 500 then
    return null;
  end if;

  -- A render loop reports the same failure many times a second. Fold it.
  select e.id into v_id
    from public.app_errors e
   where e.signature = v_sig
     and e.actor_id is not distinct from v_actor
     and e.school_id is not distinct from v_school
     and e.last_seen_at > now() - interval '2 minutes'
   order by e.last_seen_at desc
   limit 1;

  if v_id is not null then
    update public.app_errors
       set repeat_count = repeat_count + 1,
           last_seen_at = now()
     where id = v_id;
    return v_id;
  end if;

  insert into public.app_errors (
    school_id, actor_id, actor_name, actor_role,
    source, route, url, digest, message, stack, context,
    user_agent, ip_address, signature
  ) values (
    v_school, v_actor, v_name, v_role,
    p_source, v_route, left(p_url, 500), left(p_digest, 100),
    v_msg, left(p_stack, 8000), coalesce(p_context, '{}'::jsonb),
    left(p_user_agent, 500), v_ip, v_sig
  )
  returning id into v_id;

  return v_id;
exception when others then
  -- Last resort. The caller is already showing the user an error screen; it
  -- must not also fail on the attempt to say so.
  return null;
end;
$$;

comment on function public.record_app_error is
  'The only writer of app_errors. Takes the failure from the caller and the identity from the session.';

/* -------------------------------------------------------------------------- */
/* 4. Who may write, who may read                                             */
/*                                                                            */
/* Write: anyone, including anon — a browser that cannot sign in is exactly    */
/* the browser whose error we have never been able to see.                     */
/*                                                                            */
/* Read: operators only. Stacks and messages carry row data ("Rahul Sharma is  */
/* not enrolled"), so this table is more sensitive than the screens it         */
/* describes and does not follow the tenant read rules. The console reaches it */
/* through the service role, as it does every other cross-tenant query.        */
/* -------------------------------------------------------------------------- */
alter table public.app_errors enable row level security;

grant execute on function public.record_app_error(
  text, text, text, text, text, text, jsonb, text, text
) to anon, authenticated;

grant execute on function public.app_error_signature(text, text) to anon, authenticated;

drop policy if exists app_errors_read on public.app_errors;
create policy app_errors_read on public.app_errors
  for select to authenticated
  using ((select public.is_super_admin()));

/* -------------------------------------------------------------------------- */
/* 5. Retention                                                               */
/*                                                                            */
/* Append-only tables grow. Nothing schedules this — `npm run sweep` is the    */
/* only scheduler here and it belongs to communication — so it is a function   */
/* an operator runs, and the console says how many rows are older than the     */
/* window rather than pretending they are pruned.                             */
/* -------------------------------------------------------------------------- */
create or replace function public.purge_app_errors(p_days integer default 90)
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_count integer;
begin
  if not public.is_super_admin() then
    raise exception 'Only a platform operator may purge the error log.';
  end if;

  delete from public.app_errors
   where created_at < now() - make_interval(days => greatest(p_days, 1));

  get diagnostics v_count = row_count;
  return v_count;
end;
$$;

revoke all on function public.purge_app_errors(integer) from public, anon;
grant execute on function public.purge_app_errors(integer) to authenticated;
