-- =============================================================================
-- 0413 — the four questions the console could not ask.
--
-- ── Why functions and not queries ──────────────────────────────────────────
-- Everything in this application reaches the database through PostgREST, and
-- PostgREST cannot GROUP BY. Every count on a console screen today is therefore
-- a fold in TypeScript over rows fetched whole — which is correct at 296
-- students and catastrophic at the volumes this is being built for. "Messages
-- sent in the last 24 hours" is up to a million rows to count to a number.
--
-- So the grouping happens in SQL, behind a function, and the page fetches the
-- answer rather than the evidence. 0406's guard forbids opening a Postgres
-- socket from application code, which leaves exactly this door.
--
-- ── Why `is_super_admin()` is not the only gate ────────────────────────────
-- These read every tenant at once, which is the console's reason to exist and
-- the thing no tenant policy will ever permit. The console reads with the
-- service role, as it does for `app_errors` and the audit log, and the route
-- has already run `requireModule` before a query is issued. So the check below
-- admits an operator session OR the service role, and refuses anything else —
-- a signed-in teacher calling this over PostgREST gets an exception, not a
-- cross-tenant answer.
--
-- The 2026-09-07 audit's finding was definer functions that take a school id
-- from the caller and trust it. None of these take one. There is nothing to
-- assert because there is nothing to lie to.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 0. The gate                                                                */
/*                                                                            */
/* One function rather than the same three lines in four places, so that a     */
/* fifth report added later cannot accidentally be the one without it.         */
/* -------------------------------------------------------------------------- */
create or replace function public.ops_may_read()
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  -- `current_user` is deliberately NOT consulted. Inside a SECURITY DEFINER
  -- function it is the OWNER, not the caller, so `current_user = 'service_role'`
  -- is false for the service role and true for nobody — a gate that refuses
  -- everyone, which reads at the call site exactly like a broken query.
  -- `auth.role()` reads the JWT claim, which is session state and therefore
  -- survives the definer boundary intact.
  select coalesce(public.is_super_admin(), false)
      or coalesce(auth.role(), '') = 'service_role'
$$;

comment on function public.ops_may_read is
  'True for a platform operator or the service role. The gate on every cross-tenant ops report.';

grant execute on function public.ops_may_read() to authenticated, service_role;

/* -------------------------------------------------------------------------- */
/* 1. Delivery                                                                */
/*                                                                            */
/* Per school, per channel, per outcome, over a window the caller names.       */
/*                                                                            */
/* `skipped` is reported beside `sent` and `failed` rather than folded into    */
/* either, because it is the most useful of the three and the least alarming-  */
/* looking. A skip is a SETUP gap — no gateway, no address on file, a channel  */
/* switched off — and a school with four hundred skips believes it told four   */
/* hundred parents something. That is a worse state than a failure, which at   */
/* least announces itself.                                                    */
/* -------------------------------------------------------------------------- */
create or replace function public.ops_delivery(p_hours integer default 24)
returns table (
  school_id uuid,
  channel   text,
  status    text,
  messages  bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.ops_may_read() then
    raise exception 'Only a platform operator may read delivery across schools.';
  end if;

  return query
    select m.school_id,
           m.channel,
           m.status,
           count(*)::bigint
      from public.message_log m
     where m.created_at >= now() - make_interval(hours => greatest(coalesce(p_hours, 24), 1))
     group by m.school_id, m.channel, m.status;
end;
$$;

comment on function public.ops_delivery is
  'Message outcomes per school and channel over the last N hours. Operators only.';

revoke all on function public.ops_delivery(integer) from public, anon;
grant execute on function public.ops_delivery(integer) to authenticated, service_role;

/* -------------------------------------------------------------------------- */
/* 2. Why messages failed                                                     */
/*                                                                            */
/* The counts above say how many; this says what to do about it. Grouped on    */
/* the first sixty characters of the provider's own sentence, because a mail   */
/* server appends the recipient to its refusal and ungrouped that is one row   */
/* per parent.                                                                 */
/* -------------------------------------------------------------------------- */
create or replace function public.ops_delivery_failures(
  p_hours integer default 24,
  p_limit integer default 12
)
returns table (
  channel  text,
  provider text,
  reason   text,
  messages bigint,
  schools  bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.ops_may_read() then
    raise exception 'Only a platform operator may read delivery across schools.';
  end if;

  return query
    select m.channel,
           coalesce(m.provider, '—'),
           left(coalesce(m.error, 'No reason recorded'), 60),
           count(*)::bigint,
           count(distinct m.school_id)::bigint
      from public.message_log m
     where m.created_at >= now() - make_interval(hours => greatest(coalesce(p_hours, 24), 1))
       and m.status in ('failed', 'skipped')
     group by 1, 2, 3
     order by 4 desc
     limit greatest(coalesce(p_limit, 12), 1);
end;
$$;

revoke all on function public.ops_delivery_failures(integer, integer) from public, anon;
grant execute on function public.ops_delivery_failures(integer, integer) to authenticated, service_role;

/* -------------------------------------------------------------------------- */
/* 3. Background jobs                                                         */
/*                                                                            */
/* ── What counts as a job here, and what does not ─────────────────────────── */
/* `communication_alert_log` is the only per-school record of scheduled work   */
/* this system keeps: one row each time the alert sweep considered one school, */
/* carrying what it sent and what it could not. That makes it the honest       */
/* answer to "is the background work succeeding, per school" — for the alert   */
/* sweep. The campaign, library and attendance sweeps write no such row, so    */
/* they are absent from this report rather than counted as healthy, and the    */
/* screen says so. A monitoring page that silently omits three of four         */
/* schedulers is worse than one that admits it covers one.                     */
/*                                                                            */
/* `nothing_sent` is a SUCCESS. The sweep ran, found no birthdays, and did     */
/* nothing — which is what it is supposed to do on most days for most schools. */
/* Counting it as a failure would make the success rate track the calendar.    */
/* -------------------------------------------------------------------------- */
create or replace function public.ops_job_runs(p_hours integer default 24)
returns table (
  school_id  uuid,
  runs       bigint,
  succeeded  bigint,
  errored    bigint,
  unsendable bigint,
  recipients bigint,
  sent       bigint,
  failed     bigint,
  last_run   timestamptz
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.ops_may_read() then
    raise exception 'Only a platform operator may read job runs across schools.';
  end if;

  return query
    select a.school_id,
           count(*)::bigint,
           count(*) filter (where a.status in ('sent', 'nothing_sent', 'off'))::bigint,
           count(*) filter (where a.status = 'error')::bigint,
           -- Ran, had something to say, and had no way to say it: no channel
           -- configured, or nobody with an address. A setup gap, not a fault.
           count(*) filter (where a.status in ('no_channel', 'no_recipients'))::bigint,
           coalesce(sum(a.recipients), 0)::bigint,
           coalesce(sum(a.sent), 0)::bigint,
           coalesce(sum(a.failed), 0)::bigint,
           max(a.fired_at)
      from public.communication_alert_log a
     where a.fired_at >= now() - make_interval(hours => greatest(coalesce(p_hours, 24), 1))
     group by a.school_id;
end;
$$;

revoke all on function public.ops_job_runs(integer) from public, anon;
grant execute on function public.ops_job_runs(integer) to authenticated, service_role;

/* -------------------------------------------------------------------------- */
/* 4. The slowest queries                                                     */
/*                                                                            */
/* ── Why mean and not total ───────────────────────────────────────────────── */
/* Both, and sorted on mean. Total time finds the query the database spends    */
/* its life on, which is usually a cheap one called constantly and is a real   */
/* finding. Mean time finds the query a person waited for, which is the thing  */
/* this plan calls the first priority. Sorting on mean and showing total lets  */
/* one list answer both, and `calls` is what separates "slow once" from        */
/* "slow for everybody".                                                      */
/*                                                                            */
/* ── Why the text is truncated ────────────────────────────────────────────── */
/* pg_stat_statements normalises parameters out, so a statement here cannot    */
/* carry a student's name — but it can carry a 40KB generated SELECT from      */
/* PostgREST, and forty of those is a page nobody reads. Enough to identify    */
/* the statement is enough.                                                    */
/* -------------------------------------------------------------------------- */
create or replace function public.ops_slow_queries(p_limit integer default 20)
returns table (
  statement    text,
  calls        bigint,
  mean_ms      double precision,
  total_ms     double precision,
  max_ms       double precision,
  rows_touched bigint
)
language plpgsql
stable
security definer
set search_path = public, extensions
as $$
begin
  if not public.ops_may_read() then
    raise exception 'Only a platform operator may read query statistics.';
  end if;

  return query
    select left(s.query, 400),
           s.calls,
           s.mean_exec_time,
           s.total_exec_time,
           s.max_exec_time,
           s.rows
      from extensions.pg_stat_statements s
      -- The extension's own bookkeeping and the console's own reports are not
      -- findings; leaving them in means the top of the list is always this
      -- page looking at itself.
     where s.query not ilike '%pg_stat_statements%'
       and s.calls > 1
     order by s.mean_exec_time desc
     limit greatest(coalesce(p_limit, 20), 1);
end;
$$;

comment on function public.ops_slow_queries is
  'The slowest statements by mean execution time. Operators only.';

revoke all on function public.ops_slow_queries(integer) from public, anon;
grant execute on function public.ops_slow_queries(integer) to authenticated, service_role;

/* -------------------------------------------------------------------------- */
/* 5. Self-verification                                                       */
/* -------------------------------------------------------------------------- */
do $$
declare
  v_missing text;
begin
  select string_agg(name, ', ')
    into v_missing
    from unnest(array[
           'ops_may_read', 'ops_delivery', 'ops_delivery_failures',
           'ops_job_runs', 'ops_slow_queries'
         ]) as name
   where to_regprocedure('public.' || name || case
           when name = 'ops_may_read' then '()'
           when name = 'ops_delivery_failures' then '(integer, integer)'
           else '(integer)' end) is null;

  if v_missing is not null then
    raise exception '0413: these functions were not created: %', v_missing;
  end if;

  -- The extension must be reachable from the definer's search_path or the
  -- slow-query report raises at call time rather than at migration time, which
  -- is the worse of the two moments to find out.
  if not exists (select 1 from pg_extension where extname = 'pg_stat_statements') then
    raise exception '0413: pg_stat_statements is not installed';
  end if;

  raise notice '0413 ok — five ops reports created';
end;
$$;
