-- 0431 — claiming, finishing, and getting back what a dead worker was holding.
--
-- Four functions, and between them they are the whole reason the outbox is
-- durable rather than merely tidy.
--
-- ── Why claiming is `for update skip locked` and not a flag ─────────────────
-- Two workers running at once is the normal case, not the exceptional one: the
-- drain fans out per school, and a slow school must not hold up a fast one. A
-- plain `update ... where status = 'pending' limit 100` would have both workers
-- block on the same hundred rows and then one of them would find them all
-- taken. `skip locked` makes the second worker step over the rows the first is
-- holding and take the next hundred instead, without waiting and without a
-- retry loop.
--
-- ── Why `attempts` goes up at CLAIM time ───────────────────────────────────
-- Because the interesting failure is not a gateway saying no — that path
-- returns and can count itself. It is the worker that never returns at all:
-- killed, timed out, out of memory. If attempts were incremented on failure,
-- a message that reliably kills whatever picks it up would be requeued for
-- ever by `requeue_stale_outbox_claims` below, and it would take the queue
-- with it. Counting the claim means such a message dies after six goes and
-- says so in `error`.
--
-- ── What "exactly once" does and does not mean here ────────────────────────
-- A claim is committed before a single provider is called, so a worker that
-- dies mid-batch cannot cause the same row to be sent by two workers at the
-- same moment — the second cannot see it until its lease expires.
--
-- What no outbox anywhere can promise is the window between "the gateway
-- accepted it" and "we committed that it did". A worker killed inside that
-- window leaves a message that was delivered and is recorded as unfinished,
-- and the retry sends a second copy. It is a real window and it is small; the
-- honest mitigations are an idempotency key at the provider (Kaleyra and SES
-- both take one) and the lease being long enough that it is never mistaken for
-- a slow send. `p_lease` defaults to five minutes for that reason, against a
-- per-message timeout measured in seconds.

begin;

-- ---------------------------------------------------------------------------
-- 1. Claim
-- ---------------------------------------------------------------------------

create or replace function public.claim_outbox_batch(
  p_limit  integer default 100,
  p_worker text    default 'unnamed',
  -- Named, this claims for ONE school. That is how the drain keeps rule 3 —
  -- no school waits behind another — without a queue per tenant: the route
  -- calls this once per school with anything waiting, in parallel.
  p_school uuid    default null
) returns setof public.message_outbox
language plpgsql
security definer
set search_path to ''
as $$
begin
  return query
  update public.message_outbox o
     set status     = 'sending',
         attempts   = o.attempts + 1,
         claimed_at = pg_catalog.now(),
         claimed_by = pg_catalog.left(p_worker, 120),
         retry_at   = null
    from (
      select c.id, c.created_at
        from public.message_outbox c
       where c.status = 'pending'
         and (c.retry_at is null or c.retry_at <= pg_catalog.now())
         and (p_school is null or c.school_id = p_school)
       -- The ladder. `idx_message_outbox_claim` is exactly this order, so a
       -- backlog of half a million birthday greetings costs an emergency
       -- message one index descent, not a sort.
       order by c.priority, c.retry_at nulls first, c.created_at
       -- Bounded here as well as by the caller: this function is reachable by
       -- the service role, and an unbounded claim is a worker holding the
       -- whole queue under a five-minute lease.
       limit least(greatest(coalesce(p_limit, 100), 1), 1000)
      for update skip locked
    ) picked
   where o.id = picked.id
     and o.created_at = picked.created_at
  returning o.*;
end
$$;

comment on function public.claim_outbox_batch(integer, text, uuid) is
  'Takes up to p_limit pending messages, marks them sending under a lease, and '
  'returns them. Committed before anything is sent.';

-- ---------------------------------------------------------------------------
-- 2. Finish
-- ---------------------------------------------------------------------------

-- One statement for a whole batch. A worker that closed its rows one at a time
-- would spend more round trips on bookkeeping than on sending — at a million
-- messages a day that is a million extra statements, which is the exact shape
-- this plan exists to remove.
create or replace function public.finish_outbox_batch(
  p_results      jsonb,
  p_max_attempts smallint default 6
) returns table (sent integer, retried integer, failed integer, skipped integer)
language plpgsql
security definer
set search_path to ''
as $$
begin
  return query
  with given as (
    select r.id, r.created_at, r.status, r.provider, r.provider_ref, r.error
      from pg_catalog.jsonb_to_recordset(coalesce(p_results, '[]'::jsonb))
        as r(id uuid, created_at timestamptz, status text, provider text,
             provider_ref text, error text)
  ),
  done as (
    update public.message_outbox o
       set status = case
                      when g.status = 'sent'    then 'sent'
                      -- A skip is a SETUP GAP, not a bad afternoon: no gateway
                      -- switched on, no number on file. Retrying it sixteen
                      -- times over an hour changes nothing and buries the
                      -- failures that a retry would have fixed.
                      when g.status = 'skipped' then 'skipped'
                      when o.attempts >= p_max_attempts then 'failed'
                      else 'pending'
                    end,
           sent_at = case when g.status = 'sent' then pg_catalog.now() else o.sent_at end,
           provider     = coalesce(g.provider, o.provider),
           provider_ref = coalesce(g.provider_ref, o.provider_ref),
           error        = case when g.status = 'sent' then null else g.error end,
           -- Exponential, capped at an hour, with up to fifteen seconds of
           -- jitter. The jitter is not politeness: ten thousand messages that
           -- failed together because a gateway blinked would otherwise come
           -- back together, at the same second, for ever.
           retry_at = case
                        when g.status in ('sent', 'skipped') then null
                        when o.attempts >= p_max_attempts then null
                        else pg_catalog.now()
                             + least(
                                 interval '1 hour',
                                 interval '30 seconds'
                                   * pg_catalog.power(2, greatest(o.attempts - 1, 0)))
                             + (interval '1 second' * (pg_catalog.random() * 15))
                      end,
           claimed_at = null,
           claimed_by = null
      from given g
     where o.id = g.id
       and o.created_at = g.created_at
       -- Only a row this worker is actually holding. A late answer about a
       -- message whose lease already expired and which somebody else has since
       -- sent must not reopen it.
       and o.status = 'sending'
    returning o.status as new_status
  )
  select count(*) filter (where d.new_status = 'sent')::integer,
         count(*) filter (where d.new_status = 'pending')::integer,
         count(*) filter (where d.new_status = 'failed')::integer,
         count(*) filter (where d.new_status = 'skipped')::integer
    from done d;
end
$$;

comment on function public.finish_outbox_batch(jsonb, smallint) is
  'Closes a claimed batch in one statement. Anything not sent and not skipped '
  'goes back to pending with a backoff until p_max_attempts is spent.';

-- ---------------------------------------------------------------------------
-- 3. What the dead worker was holding
-- ---------------------------------------------------------------------------

-- The function that makes a kill survivable. Rows left in `sending` by a
-- process that never came back are invisible to every claim until this runs.
--
-- It is loud on purpose (rule 6: any cap or recovery says what it moved).
-- Requeuing is normal after a deploy and alarming if it happens every run, and
-- the only way to tell those apart is a number in the log.
create or replace function public.requeue_stale_outbox_claims(
  p_lease interval default interval '5 minutes'
) returns integer
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_moved integer;
begin
  with revived as (
    update public.message_outbox o
       set status     = 'pending',
           claimed_at = null,
           claimed_by = null,
           retry_at   = pg_catalog.now(),
           error      = pg_catalog.format(
                          'Claimed by %s at %s and never finished — requeued.',
                          coalesce(o.claimed_by, 'a worker'),
                          pg_catalog.to_char(o.claimed_at, 'YYYY-MM-DD HH24:MI:SS'))
     where o.status = 'sending'
       and o.claimed_at < pg_catalog.now() - coalesce(p_lease, interval '5 minutes')
       -- A message that has already spent its attempts is not revived; it is
       -- left where it is for `finish_outbox_batch` to have called failed, or
       -- for a person to look at. Requeuing it would be an infinite loop with
       -- a five-minute period.
       and o.attempts < 6
    returning 1
  )
  select count(*)::integer into v_moved from revived;

  if v_moved > 0 then
    raise log 'requeue_stale_outbox_claims: % message(s) came back from a worker that stopped', v_moved;
  end if;

  return v_moved;
end
$$;

-- ---------------------------------------------------------------------------
-- 4. Who is waiting
-- ---------------------------------------------------------------------------

-- Fairness, in one read. The drain asks this first and then claims per school,
-- so a tenant with forty thousand queued messages gets its share of each run
-- instead of the whole of it.
create or replace function public.outbox_pending_schools(
  p_limit integer default 200
) returns table (
  school_id     uuid,
  pending       bigint,
  top_priority  smallint,
  oldest        timestamptz
)
language sql
stable
security definer
set search_path to ''
as $$
  select o.school_id,
         count(*)::bigint,
         min(o.priority)::smallint,
         min(o.created_at)
    from public.message_outbox o
   where o.status = 'pending'
     and (o.retry_at is null or o.retry_at <= pg_catalog.now())
   group by o.school_id
   -- The school with the most urgent message first, then the one that has been
   -- waiting longest. Not "the school with the most queued" — that is how one
   -- large tenant starves four hundred small ones.
   order by min(o.priority), min(o.created_at)
   limit least(greatest(coalesce(p_limit, 200), 1), 1000);
$$;

-- ---------------------------------------------------------------------------
-- Who may run them
-- ---------------------------------------------------------------------------
--
-- The service role and nobody else. These are SECURITY DEFINER and take no
-- school from the caller except as a filter, so an `authenticated` grant would
-- hand any signed-in parent every school's queued messages — the hole 0287
-- closed on the fee RPCs and that every module since has had to be checked for.

revoke all on function public.claim_outbox_batch(integer, text, uuid) from public, anon, authenticated;
revoke all on function public.finish_outbox_batch(jsonb, smallint) from public, anon, authenticated;
revoke all on function public.requeue_stale_outbox_claims(interval) from public, anon, authenticated;
revoke all on function public.outbox_pending_schools(integer) from public, anon, authenticated;

grant execute on function public.claim_outbox_batch(integer, text, uuid) to service_role;
grant execute on function public.finish_outbox_batch(jsonb, smallint) to service_role;
grant execute on function public.requeue_stale_outbox_claims(interval) to service_role;
grant execute on function public.outbox_pending_schools(integer) to service_role;

commit;
