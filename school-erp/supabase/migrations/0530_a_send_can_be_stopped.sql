-- =============================================================================
-- 0530 — a send can be stopped
--
-- ── The gap ────────────────────────────────────────────────────────────────
-- Nothing in this product can stop a message once it has been queued. A clerk
-- who addresses a circular to the whole school instead of one class, or a
-- school that schedules an announcement and then closes for a flood, has
-- exactly one option today: watch. `message_outbox` has pending, sending,
-- sent, failed and skipped, and `communications` has draft, sent and failed.
-- None of them means "we changed our mind".
--
-- This is the one capability the notification brief's §12 asks for that this
-- build genuinely lacks. `delivered` and `bounced` already exist under other
-- names — `mail_events` records delivery, bounce and complaint from SES, and
-- `refresh_campaign_delivery` (0481) folds them into the campaign — and
-- `rate_limited` is a retry, which the queue already does. Cancellation is the
-- real one.
--
-- ── What cancelling can and cannot do, stated honestly ─────────────────────
-- It stops what has not gone. It cannot unsend.
--
--   pending    -> cancelled. The drain claims `status = 'pending'` only, so a
--                 cancelled row is stepped over by every worker without any
--                 change to the claim.
--   sending    -> LEFT ALONE. A worker is holding it and may be mid-request to
--                 a gateway; flipping it here would leave the queue saying
--                 cancelled about a message that was delivered.
--   sent       -> left alone, obviously.
--
-- So the count a school is shown is "how many we stopped", never "how many we
-- recalled" — and the two must not be blurred, because a parent who already
-- has the message is not reachable by an apology to the queue.
--
-- ── Why `communications` gains it too ──────────────────────────────────────
-- A scheduled campaign that has not swept yet is `draft` with a
-- `scheduled_for`. Clearing the date would silently turn it back into an
-- ordinary draft and lose the fact that somebody stopped it; deleting it would
-- lose the record entirely. `cancelled` says what happened, keeps the row, and
-- takes it out of the sweeper's query — which reads `status = 'draft'`.
-- =============================================================================

alter table public.message_outbox
  drop constraint if exists message_outbox_status_check;
alter table public.message_outbox
  add constraint message_outbox_status_check
  check (status in ('pending', 'sending', 'sent', 'failed', 'skipped', 'cancelled'));

alter table public.communications
  drop constraint if exists communications_status_check;
alter table public.communications
  add constraint communications_status_check
  check (status in ('draft', 'sent', 'failed', 'cancelled'));

comment on column public.message_outbox.status is
  'pending -> sending -> sent | failed | skipped, plus cancelled (0530). '
  'Cancelled means somebody stopped it before a worker claimed it; a row '
  'already `sending` is never cancelled, because it may be mid-request.';

/**
 * Stop what has not gone out, for one campaign.
 *
 * Returns the two numbers separately and deliberately: `stopped` is what this
 * call prevented, `already_gone` is what it was too late for. A single total
 * would let a screen say "campaign cancelled" to somebody whose four hundred
 * parents have already been texted.
 *
 * `security definer` because the drain's rows are the service role's; the
 * caller's authority over the CAMPAIGN is checked by the action that calls
 * this, and the school is passed in from a session rather than trusted here.
 */
create or replace function public.cancel_queued_messages(
  p_school uuid,
  p_entity_type text,
  p_entity_id uuid
)
returns table (stopped integer, already_gone integer)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_stopped integer;
  v_gone    integer;
begin
  if p_school is null or p_entity_id is null then
    raise exception 'cancel_queued_messages: a school and an entity are required';
  end if;

  update public.message_outbox
     set status = 'cancelled',
         error  = 'Stopped before it was sent.'
   where school_id = p_school
     and entity_type = p_entity_type
     and entity_id = p_entity_id
     -- Only what nobody is holding. See the header.
     and status = 'pending';
  get diagnostics v_stopped = row_count;

  select count(*) into v_gone
    from public.message_outbox
   where school_id = p_school
     and entity_type = p_entity_type
     and entity_id = p_entity_id
     and status in ('sending', 'sent');

  return query select v_stopped, v_gone;
end;
$$;

revoke all on function public.cancel_queued_messages(uuid, text, uuid) from public;
revoke all on function public.cancel_queued_messages(uuid, text, uuid) from anon;
revoke all on function public.cancel_queued_messages(uuid, text, uuid) from authenticated;
grant execute on function public.cancel_queued_messages(uuid, text, uuid) to service_role;

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
declare
  v_school uuid;
  v_entity uuid := gen_random_uuid();
  v_result record;
begin
  select id into v_school from public.schools order by code limit 1;

  insert into public.message_outbox (school_id, channel, recipient, body, purpose, entity_type, entity_id, status)
  values
    (v_school, 'email', 'a@0530.invalid', 'x', 'communication.send', 'zz_0530', v_entity, 'pending'),
    (v_school, 'email', 'b@0530.invalid', 'x', 'communication.send', 'zz_0530', v_entity, 'pending'),
    (v_school, 'email', 'c@0530.invalid', 'x', 'communication.send', 'zz_0530', v_entity, 'sending'),
    (v_school, 'email', 'd@0530.invalid', 'x', 'communication.send', 'zz_0530', v_entity, 'sent');

  select * into v_result from public.cancel_queued_messages(v_school, 'zz_0530', v_entity);

  if v_result.stopped <> 2 then
    raise exception '0530: expected to stop 2 pending rows, stopped %', v_result.stopped;
  end if;
  if v_result.already_gone <> 2 then
    raise exception '0530: expected 2 already gone, counted %', v_result.already_gone;
  end if;

  -- The one a worker is holding must be untouched.
  if (select status from public.message_outbox
       where entity_id = v_entity and recipient = 'c@0530.invalid') <> 'sending' then
    raise exception '0530: a row being sent was cancelled, and may already have been delivered';
  end if;

  delete from public.message_outbox where entity_type = 'zz_0530';

  raise notice '0530 ok — what has not gone can be stopped; what has gone is counted, not claimed';
end $$;
