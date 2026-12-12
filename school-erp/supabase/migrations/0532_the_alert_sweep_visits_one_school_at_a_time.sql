-- =============================================================================
-- 0532 — the alert sweep visits one school at a time
--
-- ── The cliff this removes ─────────────────────────────────────────────────
-- `sweep-alerts` calls /api/communication/alerts-dispatch with no body, which
-- means "the whole estate", and that path reads every enabled rule in ONE
-- PostgREST query. PostgREST returns at most 1,000 rows. The route says so in
-- its own comment:
--
--   "Thirty rules apiece at five hundred schools is fifteen thousand rows, of
--    which PostgREST returns a thousand — so the whole-estate sweep would
--    silently serve the first ~33 schools and never learn about the rest."
--
-- The limit is not schools, it is schools TIMES rules each:
--
--     2.5 rules per school (today)   ~400 schools
--      10 rules per school            100 schools
--      20 rules per school             50 schools   <- the edge
--      30 rules per school             33 schools
--
-- This estate has 5 enabled rules across 2 schools, so nothing is truncated
-- today. It breaks as schools ADOPT the alerts, which is the direction the
-- product wants — 48 events are live and a school that switches on twenty is
-- behaving normally. A cliff, not a slope.
--
-- ── Why not the per-school worker that already exists ──────────────────────
-- 0433 built exactly the right answer: a runner that posts `{ school_id }` so
-- each call reads one school's rules and the cap is never in sight. It has
-- never run. `school_runs` holds 1,773 pending rows, the newest queued today
-- and the last one FINISHED on 17 September, and the only worker that ever
-- claimed anything was a laptop. The design is sound and the fleet is not
-- deployed.
--
-- So the fan-out moves to the thing that is already running and already
-- signs these calls: pg_cron. Same route, same secret, same signature — one
-- request per school instead of one for the estate. No new infrastructure,
-- and one fewer moving part than a worker fleet that has to be kept alive.
--
-- ── Why only schools with rules ────────────────────────────────────────────
-- A school with nothing switched on has nothing to sweep, and posting to it
-- would be a request, a function invocation and a log line to say so. The
-- loop reads the rules table, which is the same table the cap applies to —
-- but `select distinct school_id` returns one row per SCHOOL, not one per
-- rule, so it is the count of schools that would have to pass 1,000 here.
--
-- ── One timestamp for the batch ────────────────────────────────────────────
-- Every route in this app accepts a signature within 300 seconds. Signing
-- once and reusing it across the loop is deliberate: 500 HMACs is 500 vault
-- reads, and the whole fan-out is posted inside a second.
-- =============================================================================

create or replace function public.sweep_alerts_by_school()
returns integer
language plpgsql
security definer
set search_path = public, extensions, vault, net
as $$
declare
  v_secret text;
  v_base   text;
  v_ts     text := floor(extract(epoch from now()))::bigint::text;
  v_sig    text;
  v_school uuid;
  v_count  integer := 0;
begin
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'ALERTS_DISPATCH_SECRET';
  select decrypted_secret into v_base
    from vault.decrypted_secrets where name = 'DISPATCH_BASE_URL';

  -- Loud, not silent. A fan-out that stopped firing looks exactly like an
  -- estate with no alerts switched on.
  if v_secret is null then
    raise exception 'sweep_alerts_by_school: the vault has no ALERTS_DISPATCH_SECRET';
  end if;
  if v_base is null then
    raise exception 'sweep_alerts_by_school: the vault has no DISPATCH_BASE_URL';
  end if;

  v_sig := encode(extensions.hmac(v_ts, v_secret, 'sha256'), 'hex');

  for v_school in
    select distinct school_id
      from public.communication_alert_rules
     where is_enabled
     order by school_id
  loop
    perform net.http_post(
      url := rtrim(v_base, '/') || '/api/communication/alerts-dispatch',
      /*
       * `run_at` as well as `school_id`. The route reads it for the IST wall
       * clock that decides which rules are due this hour — without it each
       * call would use its own arrival time, and a fan-out that straddles the
       * top of an hour would sweep some schools for one hour and some for the
       * next.
       */
      body := jsonb_build_object('school_id', v_school, 'run_at', now()),
      headers := jsonb_build_object(
        'content-type', 'application/json',
        'x-dispatch-timestamp', v_ts,
        'x-dispatch-signature', v_sig
      ),
      timeout_milliseconds := 120000
    );
    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

comment on function public.sweep_alerts_by_school() is
  'Posts one signed alert sweep per school with rules enabled (0532), instead '
  'of one estate-wide call that PostgREST truncates at 1,000 rules. Replaces '
  'the body of the sweep-alerts cron job.';

revoke all on function public.sweep_alerts_by_school() from public;
revoke all on function public.sweep_alerts_by_school() from anon;
revoke all on function public.sweep_alerts_by_school() from authenticated;

-- The same job name and the same minute; only what it calls changes.
select cron.schedule('sweep-alerts', '17 * * * *',
  $job$select public.sweep_alerts_by_school()$job$);

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
declare
  v_cmd text;
  v_expected integer;
begin
  if to_regprocedure('public.sweep_alerts_by_school()') is null then
    raise exception '0532: the per-school fan-out was not created';
  end if;

  select command into v_cmd from cron.job where jobname = 'sweep-alerts';
  if v_cmd not like '%sweep_alerts_by_school%' then
    raise exception '0532: sweep-alerts still calls the estate-wide path — %', v_cmd;
  end if;

  if has_function_privilege('authenticated', 'public.sweep_alerts_by_school()', 'execute')
     or has_function_privilege('anon', 'public.sweep_alerts_by_school()', 'execute') then
    raise exception '0532: a signed-in user can fire the estate''s alert sweep';
  end if;

  -- It must post exactly one request per school that has rules — the number
  -- this whole migration exists to keep independent of how many rules each of
  -- them switches on.
  select count(distinct school_id) into v_expected
    from public.communication_alert_rules where is_enabled;

  if public.sweep_alerts_by_school() <> v_expected then
    raise exception '0532: the fan-out did not post once per school with rules';
  end if;

  raise notice '0532 ok — % school(s) swept individually; the 1,000-rule cap no longer applies', v_expected;
end $$;
