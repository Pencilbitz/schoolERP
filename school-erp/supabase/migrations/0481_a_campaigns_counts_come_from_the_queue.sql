-- =============================================================================
-- 0481 — a campaign's counts come from the queue
--
-- ── What this is for ────────────────────────────────────────────────────────
-- `deliver.ts` is the last big inline sender: a clerk pressing Send to twelve
-- hundred families makes twelve hundred sequential gateway calls inside one
-- request, and the function can be reclaimed at any point in the middle. It is
-- being converted to write the messages down instead (OI-10).
--
-- The conversion has one honest problem. `communications.delivered_count` was
-- filled in at send time from what the providers had just accepted. A queued
-- campaign has nothing accepted yet, so that number has to arrive later, from
-- the only place that knows: the queue.
--
-- ── What `delivered_count` actually means, before and after ─────────────────
-- It never meant "the parent read it". It meant "the gateway accepted it",
-- counted in the request that sent it. It still means exactly that — counted
-- when the gateway answers, which is now a minute later in a drain rather than
-- immediately in the request. The number stops being a guess about the future
-- and starts being a record of what happened.
--
-- ── Why `unreachable_count` is a new column and not folded into failed ──────
-- Two different facts were sharing `failed_count`:
--
--   * nobody could be addressed — no number, no address, no device. Known at
--     send time, never attempted, and nothing about it will change.
--   * the gateway refused it. Known only after a send, and a retry may fix it.
--
-- Recomputing `failed_count` from the queue would erase the first kind, because
-- a person who was never queued has no row to count. So the send-time fact gets
-- its own column, and the rollup adds the two together. A campaign that reached
-- nobody now says WHICH of the two happened, which is the difference between "fix
-- the parents' phone numbers" and "fix the gateway".
-- =============================================================================

alter table public.communications
  add column if not exists unreachable_count integer not null default 0;

comment on column public.communications.unreachable_count is
  'People this campaign could not address at all — no dialable number, no email, '
  'no device. Set once when it is queued and never recomputed; the queue''s own '
  'refusals are the other half of failed_count. See 0481.';

-- =============================================================================
-- The rollup
-- =============================================================================

/**
 * Recompute what a campaign has delivered, from its queued messages.
 *
 * Called by the drain after it finishes a batch, with the campaigns that batch
 * touched — one statement for all of them, never one per message. A campaign of
 * twelve hundred is drained in several batches, so this runs several times for
 * the same row and must be idempotent: it counts, it does not increment.
 */
create or replace function public.refresh_campaign_delivery(p_ids uuid[])
returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_touched integer;
begin
  if p_ids is null or array_length(p_ids, 1) is null then
    return 0;
  end if;

  with counted as (
    select
      o.entity_id,
      count(*) filter (where o.status = 'sent')    as sent,
      count(*) filter (where o.status = 'failed')  as failed,
      count(*) filter (where o.status = 'skipped') as skipped
      from public.message_outbox o
     where o.entity_type = 'communications'
       and o.entity_id = any(p_ids)
     group by o.entity_id
  )
  update public.communications c
     set delivered_count = counted.sent,
         -- The two halves: what was never addressable, plus what the gateway
         -- refused. `skipped` belongs with the refusals — a school with the
         -- channel switched off did not reach the parent either.
         failed_count = c.unreachable_count + counted.failed + counted.skipped
    from counted
   where c.id = counted.entity_id
     -- A campaign is not re-counted once every message it queued is terminal
     -- and the numbers already agree, so a late batch costs nothing.
     and (c.delivered_count <> counted.sent
          or c.failed_count <> c.unreachable_count + counted.failed + counted.skipped);

  get diagnostics v_touched = row_count;
  return v_touched;
end;
$$;

comment on function public.refresh_campaign_delivery(uuid[]) is
  'Recomputes communications.delivered_count/failed_count from message_outbox '
  'for the given campaigns. Idempotent — it counts rather than increments. '
  'Called by the drain, never by a screen. See 0481.';

-- The drain calls this with the service role. Nothing signed in has any reason
-- to, and a definer function that takes ids is exactly OI-34's lesson.
revoke all on function public.refresh_campaign_delivery(uuid[]) from public;
revoke all on function public.refresh_campaign_delivery(uuid[]) from anon;
revoke all on function public.refresh_campaign_delivery(uuid[]) from authenticated;

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
declare
  v_school uuid;
  v_campaign uuid;
  v_delivered integer;
  v_failed integer;
  v_touched integer;
begin
  if has_function_privilege('authenticated', 'public.refresh_campaign_delivery(uuid[])', 'execute')
     or has_function_privilege('anon', 'public.refresh_campaign_delivery(uuid[])', 'execute') then
    raise exception '0481: a signed-in user can still call the rollup';
  end if;

  if public.refresh_campaign_delivery(null) <> 0
     or public.refresh_campaign_delivery(array[]::uuid[]) <> 0 then
    raise exception '0481: the rollup did something with no ids';
  end if;

  select id into v_school from public.schools order by created_at limit 1;
  if v_school is null then
    raise notice '0481 ok — column and rollup in place (no school to probe with)';
    return;
  end if;

  -- A campaign nobody will ever see: three queued messages, one of each
  -- terminal kind, plus two people who were never addressable at all.
  insert into public.communications
    (school_id, title, body, channel, audience, status, unreachable_count)
  values (v_school, '0481 probe', 'probe', 'sms', 'all', 'sent', 2)
  returning id into v_campaign;

  insert into public.message_outbox
    (school_id, channel, recipient, body, purpose, entity_type, entity_id, status)
  values
    (v_school, 'sms', '+910000000001', 'probe', 'communication.send', 'communications', v_campaign, 'sent'),
    (v_school, 'sms', '+910000000002', 'probe', 'communication.send', 'communications', v_campaign, 'failed'),
    (v_school, 'sms', '+910000000003', 'probe', 'communication.send', 'communications', v_campaign, 'skipped'),
    (v_school, 'sms', '+910000000004', 'probe', 'communication.send', 'communications', v_campaign, 'pending');

  v_touched := public.refresh_campaign_delivery(array[v_campaign]);
  if v_touched <> 1 then
    raise exception '0481: the rollup touched % campaigns, expected 1', v_touched;
  end if;

  select delivered_count, failed_count into v_delivered, v_failed
    from public.communications where id = v_campaign;

  if v_delivered <> 1 then
    raise exception '0481: delivered_count is %, expected 1 (the pending row must not count)', v_delivered;
  end if;
  -- 2 unreachable + 1 failed + 1 skipped
  if v_failed <> 4 then
    raise exception '0481: failed_count is %, expected 4', v_failed;
  end if;

  -- Idempotent: the same call again must find nothing left to change.
  if public.refresh_campaign_delivery(array[v_campaign]) <> 0 then
    raise exception '0481: the rollup is not idempotent';
  end if;

  delete from public.message_outbox where entity_id = v_campaign;
  delete from public.communications where id = v_campaign;

  raise notice '0481 ok — a campaign''s counts come from its queue, and saying it twice changes nothing';
end $$;
