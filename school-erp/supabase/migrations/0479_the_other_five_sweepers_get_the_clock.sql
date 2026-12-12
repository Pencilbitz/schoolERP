-- =============================================================================
-- 0479 — the other five sweepers get the clock too
--
-- ── What 0477 left half-done ────────────────────────────────────────────────
-- 0477 moved the outbox drain off GitHub Actions and onto pg_cron, because
-- GitHub's scheduler had fired it once in two and a half hours. The same
-- scheduler runs the other five sweepers, and it was dropping those too:
--
--     dispatch sweep   hourly   2 runs in 13 hours   (measured 2026-09-17)
--
-- Those five are not a queue nobody sees. They are the birthday and absence
-- alerts, the scheduled campaigns, the library's due and overdue notices, the
-- monthly attendance report and chat written now to be sent later. An hourly
-- promise kept twice in thirteen hours is a school's messages not going out,
-- with nothing on any screen to say so.
--
-- So all five move to the same clock the drain now runs on, at the same minute
-- past the hour the workflow used. Nothing about WHAT they do changes.
--
-- ── Why hourly is still right ───────────────────────────────────────────────
-- `scripts/dispatch-sweep.mjs` explains it and it still holds: the alert sweep
-- reads each rule's `send_hour` and does nothing in any other hour, so calling
-- it more often cannot send anything sooner. Every other route is guarded
-- against repeats by its own log table rather than by the interval. Hourly is
-- the cheapest schedule that keeps the "at 09:00" promise the alerts screen
-- makes. The drain is the one that wanted 30 seconds, and it has them.
--
-- ── One signing function, not six ───────────────────────────────────────────
-- 0477 wrote the signing inline in `drain_outbox_now()`. Six copies of an HMAC
-- construction is six places for one of them to drift, so the general function
-- lands here and `drain_outbox_now()` becomes a wrapper over it — the cron job
-- 0477 scheduled keeps calling the same name and does not need re-pointing.
--
-- ── The secrets were already right, and that was worth checking ─────────────
-- 0477 lost an hour to three copies of one secret disagreeing. So before
-- scheduling anything, each of these five was signed with `.env.local`'s copy
-- and posted at the deployed route, 2026-09-18:
--
--     campaigns   200  {"swept":0,"results":[],"examResults":[]}
--     alerts      200  {"hour":9,"rules":1,"fired":{}}
--     library     200  {"date":"2026-09-18","sent":{…all zero}}
--     attendance  200  {"month":"2026-08","swept":0}
--     chat        200  {"dispatched":0}
--
-- All five matched, so these are copied into the vault rather than rotated.
-- **This also retires OI-6**: the chat secret it says is missing on Vercel
-- answers 200 — it was fixed at some point and the register was not told.
--
-- Insert the five by hand before applying (a migration in git carries no
-- secret; the file refuses to apply without them):
--
--     select vault.create_secret('<value from .env.local>', 'ALERTS_DISPATCH_SECRET');
--     … and the same for COMMUNICATION_DISPATCH_SECRET,
--       LIBRARY_NOTIFICATIONS_DISPATCH_SECRET,
--       ATTENDANCE_REPORT_DISPATCH_SECRET,
--       CHAT_SCHEDULED_DISPATCH_SECRET
-- =============================================================================

-- =============================================================================
-- One signed call, any route
-- =============================================================================

create or replace function public.dispatch_sweep_now(p_path text, p_secret_name text)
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
  if p_path is null or p_path not like '/api/%' then
    raise exception 'dispatch_sweep_now: % is not one of this app''s sweep routes', p_path;
  end if;

  select decrypted_secret into v_secret
    from vault.decrypted_secrets where name = p_secret_name;
  select decrypted_secret into v_base
    from vault.decrypted_secrets where name = 'DISPATCH_BASE_URL';

  -- Loud, not silent. A sweeper that stopped running looks exactly like a
  -- sweeper with nothing to do, which is the whole failure 0477 was about.
  if v_secret is null then
    raise exception 'dispatch_sweep_now: the vault has no secret named %', p_secret_name;
  end if;
  if v_base is null then
    raise exception 'dispatch_sweep_now: the vault has no DISPATCH_BASE_URL';
  end if;

  -- Every one of the six routes verifies the same thing: hex hmac-sha256 of a
  -- unix-seconds timestamp, tolerance 300 s. Same construction as
  -- scripts/dispatch-sweep.mjs, in SQL.
  v_sig := encode(extensions.hmac(v_ts, v_secret, 'sha256'), 'hex');

  select net.http_post(
           url := rtrim(v_base, '/') || p_path,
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

comment on function public.dispatch_sweep_now(text, text) is
  'Signs and posts one call to a dispatch route, reading its secret from the '
  'vault by name. Called by the pg_cron jobs named sweep-* and outbox-drain. '
  'Not for callers — see 0479.';

revoke all on function public.dispatch_sweep_now(text, text) from public;
revoke all on function public.dispatch_sweep_now(text, text) from anon;
revoke all on function public.dispatch_sweep_now(text, text) from authenticated;

-- 0477's function keeps its name and its cron job, and stops carrying a second
-- copy of the signing.
create or replace function public.drain_outbox_now()
returns bigint
language sql
security definer
set search_path = public
as $$
  select public.dispatch_sweep_now('/api/communication/outbox-drain', 'OUTBOX_DRAIN_SECRET');
$$;

revoke all on function public.drain_outbox_now() from public;
revoke all on function public.drain_outbox_now() from anon;
revoke all on function public.drain_outbox_now() from authenticated;

-- =============================================================================
-- The five jobs, at :17 past the hour — the minute the workflow used
-- =============================================================================

select cron.schedule('sweep-campaigns',  '17 * * * *',
  $job$select public.dispatch_sweep_now('/api/communication/dispatch', 'COMMUNICATION_DISPATCH_SECRET')$job$);

select cron.schedule('sweep-alerts',     '17 * * * *',
  $job$select public.dispatch_sweep_now('/api/communication/alerts-dispatch', 'ALERTS_DISPATCH_SECRET')$job$);

select cron.schedule('sweep-library',    '17 * * * *',
  $job$select public.dispatch_sweep_now('/api/library/notifications-dispatch', 'LIBRARY_NOTIFICATIONS_DISPATCH_SECRET')$job$);

select cron.schedule('sweep-attendance', '17 * * * *',
  $job$select public.dispatch_sweep_now('/api/attendance/report-dispatch', 'ATTENDANCE_REPORT_DISPATCH_SECRET')$job$);

select cron.schedule('sweep-chat',       '17 * * * *',
  $job$select public.dispatch_sweep_now('/api/chat/scheduled-dispatch', 'CHAT_SCHEDULED_DISPATCH_SECRET')$job$);

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
declare
  v_missing text;
  v_inactive text;
begin
  -- Every secret these jobs will ask for, before the first firing rather than
  -- in a cron log at 09:17.
  select string_agg(want, ', ' order by want) into v_missing
    from (values
      ('DISPATCH_BASE_URL'),
      ('OUTBOX_DRAIN_SECRET'),
      ('COMMUNICATION_DISPATCH_SECRET'),
      ('ALERTS_DISPATCH_SECRET'),
      ('LIBRARY_NOTIFICATIONS_DISPATCH_SECRET'),
      ('ATTENDANCE_REPORT_DISPATCH_SECRET'),
      ('CHAT_SCHEDULED_DISPATCH_SECRET')
    ) as t(want)
   where not exists (select 1 from vault.decrypted_secrets s where s.name = t.want);

  if v_missing is not null then
    raise exception '0479: the vault is missing %', v_missing;
  end if;

  select string_agg(want, ', ' order by want) into v_inactive
    from (values
      ('outbox-drain'), ('sweep-campaigns'), ('sweep-alerts'),
      ('sweep-library'), ('sweep-attendance'), ('sweep-chat')
    ) as t(want)
   where not exists (
     select 1 from cron.job j where j.jobname = t.want and j.active
   );

  if v_inactive is not null then
    raise exception '0479: these jobs are missing or inactive: %', v_inactive;
  end if;

  if has_function_privilege('authenticated', 'public.dispatch_sweep_now(text,text)', 'execute')
     or has_function_privilege('anon', 'public.dispatch_sweep_now(text,text)', 'execute')
     or has_function_privilege('authenticated', 'public.drain_outbox_now()', 'execute')
     or has_function_privilege('anon', 'public.drain_outbox_now()', 'execute') then
    raise exception '0479: a signed-in user can still fire a sweeper';
  end if;

  raise notice '0479 ok — six sweepers on the database clock, and only their owner may fire them';
end $$;
