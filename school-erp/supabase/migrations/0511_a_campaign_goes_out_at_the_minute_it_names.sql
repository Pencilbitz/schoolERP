-- =============================================================================
-- 0511 — a campaign goes out at the minute it names
--
-- ── The complaint, and it is a fair one ─────────────────────────────────────
-- The composer asks "When does it go out?" and takes a date AND a time. A
-- campaign was written on 2026-09-24 at 07:40 UTC to go out at 07:41. At 07:44
-- it had not gone out, its `error` was still null, and nothing anywhere said
-- why. Nothing was broken. 0479 put the campaign sweeper on
--
--     sweep-campaigns   17 * * * *
--
-- so the earliest that row could be LOOKED at was 08:17 — thirty-six minutes
-- after the minute the school chose, and up to fifty-nine minutes late in the
-- general case. A field that accepts a minute and honours an hour is a broken
-- promise, whatever the cron log says.
--
-- ── Why hourly was right for the alerts and wrong for this ──────────────────
-- `scripts/dispatch-sweep.mjs` argues hourly, and for the ALERT sweep it is
-- still correct: each rule carries a `send_hour` and the sweep does nothing in
-- any other hour, so calling it more often cannot send anything sooner. That
-- reasoning was applied to all five sweepers at once. It does not transfer.
-- `communications.scheduled_for` is a TIMESTAMP, not an hour, and its whole
-- purpose is to name a moment.
--
-- So this one job moves to every minute. The other four keep :17.
--
-- ── What every minute costs, and the thing it breaks ────────────────────────
-- `dispatch_sweep_now` posts through `net.http_post`, which returns as soon as
-- the request is handed over — pg_cron's "don't start a job while the last one
-- is still running" therefore does NOT apply here: the job finished in
-- milliseconds while the sweep it started runs for up to five minutes
-- (`maxDuration = 300`). At :17 hourly that was harmless. At every minute it is
-- a real double-send: sweep N+1 reads `status = 'draft'` and finds the very
-- campaign sweep N is halfway through delivering, because the status is not
-- written until the audience is finished. Two of them, to the whole school.
--
-- A faster clock is therefore not a one-line change to the schedule. The row
-- has to be CLAIMED before it is sent, the way the outbox has claimed its
-- messages since 0431 — `for update skip locked`, so the second sweep steps
-- over what the first is holding instead of duplicating it.
--
-- ── Why a claim column and not a 'sending' status ───────────────────────────
-- `communications_status_check` allows draft, sent and failed, and a dozen
-- screens count and filter on those three. Adding a fourth would have every one
-- of them quietly drop a campaign out of its list for the minute it is in
-- flight. The claim is invisible to all of them.
--
-- ── The lease, and the one row it must not touch ────────────────────────────
-- A sweep that dies mid-audience leaves a claim nobody will ever release, and
-- the campaign would sit `draft` for ever. So a claim older than ten minutes is
-- taken again — EXCEPT where the row carries an `error`, which is how the route
-- records a campaign it has decided it cannot send on a schedule at all (a
-- push-only campaign; a hand-written WhatsApp one). Those keep their claim and
-- stop being picked up, instead of having the same sentence rewritten onto them
-- sixty times an hour.
--
-- Re-claiming after a crash can re-send to people already reached. That is not
-- new — today's hourly sweep does exactly the same thing an hour later, because
-- the row is still `draft`. The lease bounds the window; it does not open one.
-- =============================================================================

-- =============================================================================
-- 1. The claim
-- =============================================================================

alter table public.communications
  add column if not exists dispatch_claimed_at timestamptz;

comment on column public.communications.dispatch_claimed_at is
  'When a scheduled sweep took this campaign to send (0511). Not a status: it '
  'is what stops two overlapping sweeps delivering the same campaign twice. '
  'Released by nothing — a ten-minute lease in claim_due_campaigns() covers a '
  'sweep that died, and a row that already carries an error keeps its claim.';

-- The sweeper's exact question, once a minute, forever. Partial, so it indexes
-- the handful of rows that are actually waiting rather than every campaign the
-- school has ever sent.
create index if not exists idx_communications_due_sweep
  on public.communications (scheduled_for)
  where status = 'draft'
    and scheduled_for is not null
    and dispatch_claimed_at is null;

-- =============================================================================
-- 2. Claiming, the way the outbox claims (0431)
-- =============================================================================

create or replace function public.claim_due_campaigns(p_limit integer default 25)
returns setof public.communications
language plpgsql
security definer
set search_path to ''
as $$
begin
  return query
  update public.communications c
     set dispatch_claimed_at = pg_catalog.now()
    from (
      select d.id
        from public.communications d
       where d.status = 'draft'
         and d.scheduled_for is not null
         and d.scheduled_for <= pg_catalog.now()
         and (
           d.dispatch_claimed_at is null
           -- The lease. `error is null` keeps the rows the route has already
           -- ruled out — see the header.
           or (d.error is null
               and d.dispatch_claimed_at < pg_catalog.now() - interval '10 minutes')
         )
       -- Oldest promise first: a campaign due at 09:00 goes before one due at
       -- 09:05, even when a backlog means the sweep meets them together.
       order by d.scheduled_for
       -- Bounded here as well as by the caller. This is reachable by the
       -- service role, and an unbounded claim is one sweep holding every
       -- scheduled campaign in the estate under a ten-minute lease.
       -- NOT pg_catalog-qualified: `least`, `greatest` and `coalesce` are parser
       -- constructs rather than catalog functions, so a schema prefix makes
       -- them "function pg_catalog.greatest(integer, integer) does not exist"
       -- and every sweep 500s. They need no prefix under `search_path = ''`
       -- for the same reason.
       limit least(greatest(coalesce(p_limit, 25), 1), 100)
       for update skip locked
    ) as due
   where c.id = due.id
  returning c.*;
end;
$$;

comment on function public.claim_due_campaigns(integer) is
  'Takes the scheduled campaigns that are due and marks them as being sent, in '
  'one statement (0511). Called by /api/communication/dispatch. Definer, so it '
  'reads across schools — the sweep has no session and every row names its own '
  'school; not for callers.';

-- Definer, so it sees every school's campaigns. Nobody signed in may ask it.
revoke all on function public.claim_due_campaigns(integer) from public;
revoke all on function public.claim_due_campaigns(integer) from anon;
revoke all on function public.claim_due_campaigns(integer) from authenticated;
grant execute on function public.claim_due_campaigns(integer) to service_role;

-- =============================================================================
-- 3. The clock
-- =============================================================================

-- `cron.schedule` on an existing name re-points that job rather than adding a
-- second one, so the job id 0479 created survives and there is nothing to
-- unschedule. The other four sweepers are deliberately not touched.
select cron.schedule('sweep-campaigns', '* * * * *',
  $job$select public.dispatch_sweep_now('/api/communication/dispatch', 'COMMUNICATION_DISPATCH_SECRET')$job$);

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
declare
  v_schedule text;
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public' and table_name = 'communications'
       and column_name = 'dispatch_claimed_at'
  ) then
    raise exception '0511: communications.dispatch_claimed_at is missing';
  end if;

  if not exists (
    select 1 from pg_class where relname = 'idx_communications_due_sweep'
  ) then
    raise exception '0511: the partial index the sweeper reads is missing';
  end if;

  if to_regprocedure('public.claim_due_campaigns(integer)') is null then
    raise exception '0511: claim_due_campaigns() was not created';
  end if;

  if has_function_privilege('authenticated', 'public.claim_due_campaigns(integer)', 'execute')
     or has_function_privilege('anon', 'public.claim_due_campaigns(integer)', 'execute') then
    raise exception '0511: a signed-in user can claim campaigns';
  end if;

  select schedule into v_schedule from cron.job where jobname = 'sweep-campaigns';
  if v_schedule is distinct from '* * * * *' then
    raise exception '0511: sweep-campaigns is on %, not every minute', coalesce(v_schedule, 'nothing');
  end if;

  -- Deliberately NOT called here. `p_limit` clamps to at least one, so a test
  -- call would claim a campaign that is genuinely due and then leave it
  -- claimed with nobody sending it — this file would break the very thing it
  -- exists to fix. Its shape is proven above; its behaviour is proven by the
  -- next sweep.

  raise notice '0511 ok — a scheduled campaign is looked at within the minute, and only once';
end $$;
