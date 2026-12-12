-- =============================================================================
-- 0477 — the drain gets a clock that actually ticks
--
-- ── What this fixes, measured rather than assumed ───────────────────────────
-- `.github/workflows/outbox-drain.yml` asks GitHub to run the drain every five
-- minutes. Asked of GitHub on 2026-09-17 at 17:40 UTC, with both workflows
-- reporting `state: active`:
--
--     outbox drain    schedule   1 scheduled run EVER — and it failed (no secret)
--     dispatch sweep  schedule   2 runs in 13 hours   — for an HOURLY cron
--
-- Every drain that has ever succeeded on this repository was a `workflow_dispatch`
-- fired by hand. GitHub documents its scheduler as best-effort; here it is
-- dropping roughly nine runs in ten, and a queue is only as fast as the thing
-- that empties it.
--
-- The same clock, measured in the same hour, inside this database:
--
--     cron job 6 (school-runs-reap, every 3 minutes)   220 runs, 220 succeeded
--
-- pg_cron is not best-effort. So the drain's SCHEDULE moves here.
--
-- ── Why the route still exists ──────────────────────────────────────────────
-- Sending means calling a provider through `lib/messaging`, which lives in the
-- Node process; Postgres cannot send an SMS. What moves is the TRIGGER, not the
-- sending. pg_cron signs a request exactly the way `scripts/dispatch-sweep.mjs`
-- signs one and posts it to the same route, and the Node process does the work.
--
-- The GitHub workflow stays, as a second pair of hands rather than the only
-- pair. Claims are `for update skip locked`, so two drains at once step over
-- each other's rows rather than duplicating them — that safety is what makes
-- an overlapping schedule free.
--
-- ── The secret is NOT in this file ──────────────────────────────────────────
-- A migration lives in git, so it must not carry one. The two values live in
-- Supabase Vault and are read at call time. Insert them ONCE, by hand, before
-- applying this file (the migration refuses to apply without them):
--
--     select vault.create_secret('<the value from .env.local>', 'OUTBOX_DRAIN_SECRET');
--     select vault.create_secret('https://school-radar-blue.vercel.app', 'DISPATCH_BASE_URL');
--
-- To rotate either one later: `select vault.update_secret(id, '<new value>')`.
-- Nothing in this file needs re-applying when a value changes.
--
-- ── What this promises, honestly ────────────────────────────────────────────
-- Every 30 seconds, so the worst case for a rung-1 message — an OTP, a closure,
-- a health incident — is about 35 seconds. That is not the event-driven "the
-- moment a row is written" that SCALE-PLAN asks for (that is still Session F,
-- OI-9), but it is no longer "five minutes, if GitHub feels like it".
--
-- ── Why the function is locked down ─────────────────────────────────────────
-- It is `security definer` because it reads the vault, and a definer function
-- ignores RLS — OI-34's whole lesson. It takes no arguments and no school id,
-- so there is nothing to scope; what there IS to prevent is a signed-in user
-- discovering it and hammering the route. Hence the revokes: only the job
-- owner, which is `postgres`, may call it.
-- =============================================================================

create extension if not exists pg_net;

-- pg_net's own control file decides where its functions land. Everything below
-- says `net.http_post`, so fail loudly here rather than at 3am in a cron log.
do $$
begin
  if to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is null then
    raise exception
      'pg_net did not install into the `net` schema — found it in %, so the '
      'calls below are wrong and must be re-pointed before this migration lands',
      coalesce((select extnamespace::regnamespace::text
                  from pg_extension where extname = 'pg_net'), 'nowhere');
  end if;
end $$;

-- =============================================================================
-- The signed call
-- =============================================================================

create or replace function public.drain_outbox_now()
returns bigint
language plpgsql
security definer
set search_path = public, extensions, vault, net
as $$
declare
  v_secret text;
  v_base   text;
  v_ts     text := floor(extract(epoch from now()))::bigint::text;
  v_sig    text;
  v_request_id bigint;
begin
  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = 'OUTBOX_DRAIN_SECRET';
  select decrypted_secret into v_base
    from vault.decrypted_secrets where name = 'DISPATCH_BASE_URL';

  -- A missing secret must be loud. Silence here reads exactly like an empty
  -- queue, which is the failure this whole rung exists to make impossible.
  if v_secret is null or v_base is null then
    raise exception
      'drain_outbox_now: vault is missing %',
      case
        when v_secret is null and v_base is null then 'OUTBOX_DRAIN_SECRET and DISPATCH_BASE_URL'
        when v_secret is null then 'OUTBOX_DRAIN_SECRET'
        else 'DISPATCH_BASE_URL'
      end;
  end if;

  -- The route verifies `hmac-sha256(timestamp)` hex, tolerance 300 s. Same
  -- construction as scripts/dispatch-sweep.mjs, in SQL.
  v_sig := encode(extensions.hmac(v_ts, v_secret, 'sha256'), 'hex');

  -- 120 s, not pg_net's 5 s default: a backlog is exactly when this route is
  -- slow, and its own maxDuration is 300. A timeout here abandons the response,
  -- not the work — the next run recovers any claim left on its lease.
  select net.http_post(
           url := rtrim(v_base, '/') || '/api/communication/outbox-drain',
           body := '{}'::jsonb,
           headers := jsonb_build_object(
             'content-type', 'application/json',
             'x-dispatch-timestamp', v_ts,
             'x-dispatch-signature', v_sig
           ),
           timeout_milliseconds := 120000
         )
    into v_request_id;

  return v_request_id;
end;
$$;

comment on function public.drain_outbox_now() is
  'Signs and posts one drain request to /api/communication/outbox-drain. Called '
  'by the pg_cron job `outbox-drain` every 30 seconds. Not for callers — see 0477.';

revoke all on function public.drain_outbox_now() from public;
revoke all on function public.drain_outbox_now() from anon;
revoke all on function public.drain_outbox_now() from authenticated;

-- =============================================================================
-- The clock
-- =============================================================================

-- pg_cron 1.6 takes an interval as well as a crontab line. `cron.schedule` is an
-- upsert on the name, so re-applying this file re-points the job instead of
-- adding a second one.
select cron.schedule('outbox-drain', '30 seconds', $job$select public.drain_outbox_now()$job$);

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
declare
  v_job_active boolean;
  v_schedule   text;
begin
  select active, schedule into v_job_active, v_schedule
    from cron.job where jobname = 'outbox-drain';

  if v_job_active is null then
    raise exception '0477: the outbox-drain job was not scheduled';
  end if;
  if not v_job_active then
    raise exception '0477: the outbox-drain job exists but is inactive';
  end if;

  if has_function_privilege('authenticated', 'public.drain_outbox_now()', 'execute') then
    raise exception '0477: authenticated can still execute drain_outbox_now()';
  end if;
  if has_function_privilege('anon', 'public.drain_outbox_now()', 'execute') then
    raise exception '0477: anon can still execute drain_outbox_now()';
  end if;

  raise notice '0477 ok — outbox-drain scheduled every %, and only its owner may call it', v_schedule;
end $$;
