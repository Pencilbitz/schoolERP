-- =============================================================================
-- 0433 — every school's hourly work becomes its own row, and 500 of them run
--        at the same time.
--
-- ── What was wrong ─────────────────────────────────────────────────────────
-- `/api/communication/alerts-dispatch` read every enabled rule in the estate
-- and worked through them one at a time, inside one HTTP request. Thirty
-- finders times five hundred schools is a number of sequential round trips
-- that cannot finish inside any request timeout, and the route had no cursor:
-- killed at sixty seconds, it began again from the top an hour later and
-- re-asked the same questions of the same schools at the front of the list
-- while the ones at the back were never asked at all.
--
-- The schools at the back were not slow. They were queued behind the schools
-- at the front, which is the one thing this estate is not allowed to do.
--
-- ── The shape ──────────────────────────────────────────────────────────────
--   one pg_cron job, hourly  ->  one INSERT ... SELECT  ->  one row per school
--   N workers                ->  SELECT ... FOR UPDATE SKIP LOCKED
--
-- Five hundred rows, not five hundred cron jobs. Adding a school adds a row;
-- it does not add a schedule anyone has to remember to create, and it cannot
-- add one that is forgotten when the school is closed.
--
-- ── Why a table and not "just fire and forget" ─────────────────────────────
-- Without a row per school there is no answer to "did school #312 run?" —
-- and that question is the whole point. A failure that leaves no trace is
-- indistinguishable from a school that had nothing to do, and a sweeper whose
-- silence means both is the state this product was already in: six of six
-- active schools not visited in twenty-four hours, discovered only by someone
-- building a screen to look.
--
-- This is bookkeeping, not a queue product. Postgres does the locking. No
-- Redis, no BullMQ, nothing to run, nothing else to be down.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The table                                                               */
/* -------------------------------------------------------------------------- */

/**
 * Partitioned from day one (repo rule 7). Five hundred schools times one job
 * an hour is 4.4 million rows a year — small beside the registers, but it is a
 * time series with a natural expiry, and a monthly partition is what lets last
 * year's bookkeeping be dropped in one statement rather than deleted in a
 * million.
 *
 * `run_at` is the partition key AND the idempotency key, which is not a
 * coincidence — it is the reason the design works. A unique index on a
 * partitioned table must contain every partition-key column, so a surrogate
 * "which hour was this" column could never have been unique on its own. Making
 * the hour itself the key gives both: the cron may fire twice, or be caught up
 * by hand after an outage, and the second insert collides with the first
 * instead of sending every parent a second copy.
 */
create table if not exists public.school_runs (
  id           uuid        not null default gen_random_uuid(),
  school_id    uuid        not null references public.schools(id) on delete cascade,

  -- What kind of work. Free text rather than an enum: sessions after this one
  -- add campaigns, library notifications and the attendance report to the same
  -- runner, and a migration to add an enum value is a migration nobody will
  -- write at the moment they need it.
  job_type     text        not null,

  -- The top of the hour, in IST, that this run is FOR — not when the row was
  -- made. See above.
  run_at       timestamptz not null,

  status       text        not null default 'pending'
                 check (status in ('pending', 'running', 'done', 'failed')),

  attempts     smallint    not null default 0,
  max_attempts smallint    not null default 3 check (max_attempts between 1 and 10),

  -- Which worker holds it. Only ever read by a human asking "who was doing
  -- this when it stopped"; the claim itself is enforced by the row lock.
  worker       text,

  retry_at     timestamptz,
  started_at   timestamptz,
  finished_at  timestamptz,
  error        text,
  result       jsonb,

  created_at   timestamptz not null default now(),

  primary key (id, run_at)
) partition by range (run_at);

comment on table public.school_runs is
  'One row per school per job per hour. The bookkeeping behind the per-school '
  'job runner: which schools ran, which are running, which failed and may be '
  'retried. Claimed with FOR UPDATE SKIP LOCKED — there is no queue service.';

comment on column public.school_runs.run_at is
  'The IST hour this run is for, and the partition key. Unique per '
  '(school, job_type), so re-running the enqueue cannot double-send.';

comment on column public.school_runs.result is
  'What the job body reported — counts fired, alerts skipped and why. The '
  'difference between "ran" and "ran and did something".';

/* -------------------------------------------------------------------------- */
/* 2. Partitions                                                              */
/* -------------------------------------------------------------------------- */

insert into part.partitioned_tables (table_name, key_column, key_type, months_ahead)
values ('school_runs', 'run_at', 'timestamptz', 2)
on conflict (table_name) do nothing;

select part.ensure_month_partitions(
  'school_runs',
  (now() at time zone 'Asia/Kolkata')::date,
  ((now() at time zone 'Asia/Kolkata')::date + interval '6 months')::date
);

/* -------------------------------------------------------------------------- */
/* 3. Indexes                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * Idempotency. Unique across the partition key, which `run_at` is, so this is
 * a real constraint and not a per-partition suggestion.
 */
create unique index if not exists school_runs_once
  on public.school_runs (school_id, job_type, run_at);

/**
 * What a worker's claim reads, and the only index that is allowed to matter to
 * it: twenty workers hitting this every second must land on a handful of rows,
 * not on a scan of the month. Partial on `pending`, because a claim never
 * looks at anything else and a finished row must not make the index bigger.
 */
create index if not exists school_runs_claimable
  on public.school_runs (job_type, retry_at nulls first, run_at)
  where status = 'pending';

/**
 * What the reaper reads. A worker that is killed mid-run leaves its row in
 * `running` for ever; without this the five-minutely sweep for abandoned rows
 * would scan the month to find nothing, which is how a cheap safety net turns
 * into a load problem.
 */
create index if not exists school_runs_stale
  on public.school_runs (started_at)
  where status = 'running';

/** Repo rule 5: every table with school_id is indexed on it. */
create index if not exists school_runs_by_school
  on public.school_runs (school_id, run_at desc);

/* -------------------------------------------------------------------------- */
/* 4. Who may touch it                                                        */
/* -------------------------------------------------------------------------- */

/**
 * RLS on, and deliberately no policies.
 *
 * This is not a tenant table — it is the estate's operational ledger, and
 * there is no signed-in person in this product who has a reason to read
 * another school's job history or, worse, to mark one done. PostgREST exposes
 * `public`, so "no grants and no policies" is the statement that the only
 * caller is the service role, which is the worker and the console.
 *
 * Nothing here is SECURITY DEFINER. The 2026-09-07 audit's finding was definer
 * functions that take a school id from their caller and trust it; the way not
 * to have that hole is not to open the door at all. These functions run as
 * whoever calls them, and only the service role may.
 */
alter table public.school_runs enable row level security;

revoke all on public.school_runs from public, anon, authenticated;
grant select, insert, update, delete on public.school_runs to service_role;

/* -------------------------------------------------------------------------- */
/* 5. Enqueue — one statement, five hundred rows                              */
/* -------------------------------------------------------------------------- */

/**
 * Every active school gets a row for the named hour.
 *
 * One INSERT ... SELECT. Not a loop, not a call per school: at five hundred
 * schools the difference between this and a loop is the difference between one
 * round trip and five hundred, and the loop is the habit this whole plan
 * exists to break.
 *
 * `p_run_at` defaults to the top of the current IST hour. It is a parameter so
 * that an hour missed during an outage can be enqueued by hand afterwards, and
 * so that the acceptance test can enqueue a specific hour twice and prove the
 * second one inserts nothing.
 */
create or replace function public.enqueue_school_runs(
  p_job_type text,
  p_run_at   timestamptz default null
) returns integer
language plpgsql
set search_path to ''
as $$
declare
  v_run_at timestamptz;
  v_made   integer;
begin
  -- Truncated in IST in BOTH cases, and that is the whole of it.
  --
  -- `date_trunc('hour', <timestamptz>)` rounds in the SESSION's timezone. An
  -- operator catching up a missed hour from a UTC psql session would therefore
  -- get 04:00 UTC — which is 09:30 IST, not the top of any IST hour, so it
  -- would NOT collide with the cron's own row for that hour and every parent
  -- would be told twice. Converting first makes the unique key mean the same
  -- thing no matter who is calling or from where.
  v_run_at := pg_catalog.date_trunc(
                'hour',
                pg_catalog.timezone('Asia/Kolkata', coalesce(p_run_at, pg_catalog.now()))
              ) at time zone 'Asia/Kolkata';

  insert into public.school_runs (school_id, job_type, run_at)
  select s.id, p_job_type, v_run_at
    from public.schools s
   where s.is_active
  on conflict (school_id, job_type, run_at) do nothing;

  get diagnostics v_made = row_count;
  return v_made;
end
$$;

comment on function public.enqueue_school_runs is
  'Queues one run per active school for an hour. Idempotent: calling it twice '
  'for the same hour inserts nothing the second time.';

/* -------------------------------------------------------------------------- */
/* 6. Claim                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * Hand a worker some work that nobody else is holding.
 *
 * `FOR UPDATE SKIP LOCKED` is the entire queue. Twenty workers calling this at
 * the same instant each walk the index, take the first rows they can lock, and
 * step over the ones their neighbours already hold — no coordination, no
 * broker, no lost row if one of them dies holding a lock, because an aborted
 * transaction releases it.
 *
 * The lock is taken in the subquery and the UPDATE runs against those exact
 * rows, so the window between choosing and claiming is inside one statement
 * and cannot be raced.
 */
create or replace function public.claim_school_runs(
  p_worker    text,
  p_job_types text[],
  p_limit     integer default 1
) returns setof public.school_runs
language sql
set search_path to ''
as $$
  update public.school_runs r
     set status     = 'running',
         started_at = pg_catalog.now(),
         attempts   = r.attempts + 1,
         worker     = p_worker,
         error      = null
   where (r.id, r.run_at) in (
     select c.id, c.run_at
       from public.school_runs c
      where c.status = 'pending'
        and c.job_type = any(p_job_types)
        and (c.retry_at is null or c.retry_at <= pg_catalog.now())
      order by c.retry_at nulls first, c.run_at
      for update skip locked
      limit greatest(p_limit, 1)
   )
  returning r.*;
$$;

comment on function public.claim_school_runs is
  'Atomically claims up to p_limit pending runs for this worker. Rows another '
  'worker holds are skipped, not waited for.';

/* -------------------------------------------------------------------------- */
/* 7. Finish, and fail                                                        */
/* -------------------------------------------------------------------------- */

create or replace function public.finish_school_run(
  p_id     uuid,
  p_run_at timestamptz,
  p_result jsonb default null
) returns void
language sql
set search_path to ''
as $$
  update public.school_runs
     set status      = 'done',
         finished_at = pg_catalog.now(),
         error       = null,
         result      = coalesce(p_result, result)
   where id = p_id and run_at = p_run_at;
$$;

/**
 * A failure is a retry until it has been one three times.
 *
 * The backoff is quadratic and small — thirty seconds, then two minutes, then
 * it is over. This is hourly work; a run that cannot be made to succeed inside
 * a few minutes has a real defect behind it, and the useful thing to do is to
 * stop and leave the error on the row where the console can show it, not to
 * keep the school in a retry loop until the next hour queues another one
 * behind it.
 *
 * Returns the status it settled on, so the worker can log "retrying" and
 * "giving up" as the different events they are.
 */
create or replace function public.fail_school_run(
  p_id     uuid,
  p_run_at timestamptz,
  p_error  text
) returns text
language plpgsql
set search_path to ''
as $$
declare
  v_status text;
begin
  update public.school_runs r
     set status      = case when r.attempts >= r.max_attempts then 'failed' else 'pending' end,
         retry_at    = case when r.attempts >= r.max_attempts
                            then null
                            else pg_catalog.now()
                                 + make_interval(secs => 30 * r.attempts * r.attempts)
                       end,
         finished_at = case when r.attempts >= r.max_attempts then pg_catalog.now() end,
         -- Kept whole but bounded: a driver that returns a page of HTML must
         -- not put a page of HTML in every one of five hundred rows.
         error       = pg_catalog.left(coalesce(p_error, 'unknown error'), 2000)
   where r.id = p_id and r.run_at = p_run_at
  returning r.status into v_status;

  return v_status;
end
$$;

/* -------------------------------------------------------------------------- */
/* 8. The reaper                                                              */
/* -------------------------------------------------------------------------- */

/**
 * Rows whose worker never came back.
 *
 * A container is restarted, an instance is drained, a process is OOM-killed.
 * Its transaction aborts and its lock is released — but the row was already
 * updated to `running` in a committed transaction before the work began, so
 * nothing else will ever pick it up. That is the one way this design can lose
 * a school, and this is the answer to it.
 *
 * `p_stale` must be comfortably longer than the longest honest run. Five
 * minutes against a job body sized at two seconds is not a close call.
 */
create or replace function public.reap_stale_school_runs(
  p_stale interval default '5 minutes'
) returns integer
language plpgsql
set search_path to ''
as $$
declare
  v_reaped integer;
begin
  update public.school_runs r
     set status   = case when r.attempts >= r.max_attempts then 'failed' else 'pending' end,
         retry_at = null,
         error    = 'worker did not report back within ' || p_stale::text
   where r.status = 'running'
     and r.started_at < pg_catalog.now() - p_stale;

  get diagnostics v_reaped = row_count;
  return v_reaped;
end
$$;

comment on function public.reap_stale_school_runs is
  'Returns runs abandoned by a dead worker to pending. The only recovery path '
  'for a process killed between claiming a row and finishing it.';

/* -------------------------------------------------------------------------- */
/* 9. Grants                                                                  */
/* -------------------------------------------------------------------------- */

revoke all on function public.enqueue_school_runs(text, timestamptz)      from public;
revoke all on function public.claim_school_runs(text, text[], integer)    from public;
revoke all on function public.finish_school_run(uuid, timestamptz, jsonb) from public;
revoke all on function public.fail_school_run(uuid, timestamptz, text)    from public;
revoke all on function public.reap_stale_school_runs(interval)            from public;

grant execute on function public.enqueue_school_runs(text, timestamptz)      to service_role;
grant execute on function public.claim_school_runs(text, text[], integer)    to service_role;
grant execute on function public.finish_school_run(uuid, timestamptz, jsonb) to service_role;
grant execute on function public.fail_school_run(uuid, timestamptz, text)    to service_role;
grant execute on function public.reap_stale_school_runs(interval)            to service_role;
