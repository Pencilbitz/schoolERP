-- 0441 — a message whose channel refuses it changes channel instead of dying.
--
-- 0440 gave `message_outbox` a second address. This teaches the worker's finish
-- step to use it, and adds the verdict that makes it worth having.
--
-- ── The verdict that was missing ──────────────────────────────────────────
-- Before this there were three answers a delivery could give: sent, failed
-- (try again later), skipped (there is no way to send this at all). None of
-- them describes what Meta says when a number has no WhatsApp account.
--
-- It is not `failed`: retrying sixteen times over an hour will not give that
-- parent WhatsApp, and the fallback would be an hour late. It is not `skipped`
-- either, because there IS a way to reach them — the school has their mobile
-- number, and SMS has always worked.
--
-- So: `unreachable`. This channel cannot carry this message to this person, do
-- not wait, use the other address. With no fallback set it lands as `skipped`,
-- which is what it means when there is no other address.
--
-- ── Why the attempt budget resets ─────────────────────────────────────────
-- The fallback is a different channel through a different gateway. A WhatsApp
-- send that exhausted six attempts says nothing about whether an SMS will go,
-- and carrying the count over would give the fallback one try before dying.

begin;

-- The return type gains a column, and Postgres will not let `create or replace`
-- change the row type an OUT-parameter function returns. Dropped inside the
-- transaction, so there is no moment at which a worker could find it missing.
drop function if exists public.finish_outbox_batch(jsonb, smallint);

create or replace function public.finish_outbox_batch(
  p_results      jsonb,
  p_max_attempts smallint default 6
) returns table (sent integer, retried integer, failed integer, skipped integer, fellback integer)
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
  decided as (
    select g.*,
           o.attempts,
           o.fallback_channel,
           -- The three shapes this batch can end in, worked out once so the
           -- eleven assignments below cannot disagree with each other.
           (g.status = 'sent')                                      as is_sent,
           (g.status = 'skipped')                                   as is_skip,
           (o.fallback_channel is not null
            and (g.status = 'unreachable'
                 or (g.status = 'failed' and o.attempts >= p_max_attempts))) as is_fallback
      from given g
      join public.message_outbox o
        on o.id = g.id and o.created_at = g.created_at
     where o.status = 'sending'
  ),
  done as (
    update public.message_outbox o
       set status = case
                      when d.is_sent     then 'sent'
                      when d.is_skip     then 'skipped'
                      when d.is_fallback then 'pending'
                      -- Unreachable with nowhere to go. There was no way to
                      -- deliver this and waiting will not make one.
                      when d.status = 'unreachable' then 'skipped'
                      when o.attempts >= p_max_attempts then 'failed'
                      else 'pending'
                    end,

           -- ── The swap ────────────────────────────────────────────────────
           channel     = case when d.is_fallback then o.fallback_channel else o.channel end,
           body        = case when d.is_fallback then o.fallback_body else o.body end,
           dlt_id      = case when d.is_fallback then o.fallback_dlt_id else o.dlt_id end,
           template_id = case when d.is_fallback then o.fallback_template_id else o.template_id end,
           fallback_channel     = case when d.is_fallback then null else o.fallback_channel end,
           fallback_body        = case when d.is_fallback then null else o.fallback_body end,
           fallback_dlt_id      = case when d.is_fallback then null else o.fallback_dlt_id end,
           fallback_template_id = case when d.is_fallback then null else o.fallback_template_id end,

           -- A different gateway deserves its own budget. See the header.
           attempts = case when d.is_fallback then 0 else o.attempts end,

           sent_at = case when d.is_sent then pg_catalog.now() else o.sent_at end,

           -- Cleared on a fallback: the WhatsApp gateway's reference says
           -- nothing about the SMS that is about to be sent, and leaving it
           -- would make the row claim a delivery it never had.
           provider     = case when d.is_fallback then null else coalesce(d.provider, o.provider) end,
           provider_ref = case when d.is_fallback then null else coalesce(d.provider_ref, o.provider_ref) end,

           -- Why it moved is kept, not cleared. A school asking "why did this
           -- go by SMS when we pay for WhatsApp" is asking about this sentence.
           error = case when d.is_sent then null else d.error end,

           retry_at = case
                        when d.is_sent or d.is_skip then null
                        -- Immediately. The point of a fallback is that the
                        -- parent is not made to wait out a backoff for a
                        -- channel that was never going to work.
                        when d.is_fallback then pg_catalog.now()
                        when d.status = 'unreachable' then null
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
      from decided d
     where o.id = d.id
       and o.created_at = d.created_at
       and o.status = 'sending'
    returning o.status as new_status, d.is_fallback
  )
  select count(*) filter (where d.new_status = 'sent')::integer,
         -- A fallback is pending too, but it is not a retry: nothing is being
         -- tried again. Counting it as one would make a healthy channel switch
         -- look like a gateway having a bad afternoon.
         count(*) filter (where d.new_status = 'pending' and not d.is_fallback)::integer,
         count(*) filter (where d.new_status = 'failed')::integer,
         count(*) filter (where d.new_status = 'skipped')::integer,
         count(*) filter (where d.is_fallback)::integer
    from done d;
end
$$;

comment on function public.finish_outbox_batch(jsonb, smallint) is
  'Closes a claimed batch in one statement. Anything neither sent nor skipped '
  'goes back to pending with a backoff; a channel that refuses the recipient '
  'outright swaps the row onto its fallback address instead (0441).';

revoke all on function public.finish_outbox_batch(jsonb, smallint) from public, anon, authenticated;
grant execute on function public.finish_outbox_batch(jsonb, smallint) to service_role;

commit;
