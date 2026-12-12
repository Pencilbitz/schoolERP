-- =============================================================================
-- 0512 — chat written for a minute is sent in that minute
--
-- The sibling of 0511, and the same broken promise. /chat lets somebody write a
-- message now and name when it should arrive; `chat_scheduled_messages.send_at`
-- is a timestamp. 0479 put `sweep-chat` on `17 * * * *`, so a message written
-- for 09:05 arrived at 09:17 and one written for 09:18 arrived at 10:17.
--
-- ── Why this one needs no code change, and 0511 did ─────────────────────────
-- The campaign sweeper resolves an audience and calls a provider per recipient
-- in Node, so its claim had to be added to a route. All of chat's work is
-- already inside `chat_dispatch_scheduled` — one call, one transaction — and it
-- was written from the start with a `client_token` idempotency key backed by
--
--     idx_messages_client_token  unique (conversation_id, client_token)
--
-- so the same scheduled message CANNOT be posted twice however many sweeps run.
-- That safety is why this file is three lines of SQL and no deploy.
--
-- ── What was still wrong with running it every minute ───────────────────────
-- Two sweeps meeting on the same `pending` row both pass the "already posted?"
-- check and both reach the insert. The unique index refuses the second with
-- 23505, which is the right answer to the wrong question: the exception is not
-- caught, so the losing sweep rolls back its WHOLE transaction — including the
-- messages it had already posted for other conversations, which are then
-- silently un-sent and left `pending` for the next minute to find.
--
-- `for update skip locked` is the same answer 0431 gave the outbox and 0511
-- gave the campaigns: the second sweep steps over what the first is holding.
-- Nothing else about the function changes.
-- =============================================================================

CREATE OR REPLACE FUNCTION public.chat_dispatch_scheduled(p_limit integer DEFAULT 100)
 RETURNS TABLE(scheduled_id uuid, message_id uuid, outcome text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_row       record;
  v_message   uuid;
  v_existing  uuid;
  v_policy    text;
  v_is_admin  boolean;
begin
  for v_row in
    select s.* from public.chat_scheduled_messages s
     where s.status = 'pending' and s.send_at <= now()
     order by s.send_at
     limit greatest(1, least(coalesce(p_limit, 100), 500))
     -- 0512. Unchanged in every other respect. At :17 hourly this sweep could
     -- never meet itself; at every minute it can, and two sweeps reading the
     -- same 'pending' row both fall through to the insert. The unique index on
     -- messages(conversation_id, client_token) means the loser raises 23505
     -- rather than posting the message twice -- so a duplicate was never
     -- possible, but an exception that rolls back the whole sweep, including
     -- the messages it had already posted, very much was. This makes the
     -- second sweep step over the row instead.
     for update skip locked
  loop
    -- Already posted by an earlier sweep that died before it could say so.
    select m.id into v_existing
      from public.messages m
     where m.conversation_id = v_row.conversation_id
       and m.client_token = v_row.client_token::text;

    if v_existing is not null then
      update public.chat_scheduled_messages
         set status = 'sent', sent_message_id = v_existing, sent_at = now(), updated_at = now()
       where id = v_row.id;
      scheduled_id := v_row.id; message_id := v_existing; outcome := 'already-sent';
      return next;
      continue;
    end if;

    if not exists (
      select 1 from public.conversation_participants cp
       where cp.conversation_id = v_row.conversation_id and cp.profile_id = v_row.sender_id
    ) then
      update public.chat_scheduled_messages
         set status = 'failed',
             failure_reason = 'The sender is no longer in this conversation.',
             updated_at = now()
       where id = v_row.id;
      scheduled_id := v_row.id; message_id := null; outcome := 'not-a-member';
      return next;
      continue;
    end if;

    select c.send_policy::text into v_policy
      from public.conversations c where c.id = v_row.conversation_id;

    select coalesce(cp.role = 'admin', false) into v_is_admin
      from public.conversation_participants cp
     where cp.conversation_id = v_row.conversation_id and cp.profile_id = v_row.sender_id;

    if v_policy = 'admins_only' and not v_is_admin then
      update public.chat_scheduled_messages
         set status = 'failed',
             failure_reason = 'Only admins can post in this group now.',
             updated_at = now()
       where id = v_row.id;
      scheduled_id := v_row.id; message_id := null; outcome := 'refused-by-policy';
      return next;
      continue;
    end if;

    insert into public.messages (school_id, conversation_id, sender_id, body, client_token)
    values (v_row.school_id, v_row.conversation_id, v_row.sender_id, v_row.body, v_row.client_token::text)
    returning id into v_message;

    update public.chat_scheduled_messages
       set status = 'sent', sent_message_id = v_message, sent_at = now(), updated_at = now()
     where id = v_row.id;

    scheduled_id := v_row.id; message_id := v_message; outcome := 'sent';
    return next;
  end loop;
end $function$

;

comment on function public.chat_dispatch_scheduled(integer) is
  'Posts the scheduled chat messages that are due, one transaction, claiming '
  'each row with for update skip locked (0512) so the every-minute sweep can '
  'never meet itself. Called by /api/chat/scheduled-dispatch.';

revoke all on function public.chat_dispatch_scheduled(integer) from public;
revoke all on function public.chat_dispatch_scheduled(integer) from anon;
revoke all on function public.chat_dispatch_scheduled(integer) from authenticated;
grant execute on function public.chat_dispatch_scheduled(integer) to service_role;

-- The clock. `cron.schedule` on an existing name re-points that job.
select cron.schedule('sweep-chat', '* * * * *',
  $job$select public.dispatch_sweep_now('/api/chat/scheduled-dispatch', 'CHAT_SCHEDULED_DISPATCH_SECRET')$job$);

-- =============================================================================
-- Verification — this migration proves itself or refuses
-- =============================================================================

do $$
declare
  v_schedule text;
begin
  if pg_get_functiondef('public.chat_dispatch_scheduled(integer)'::regprocedure)
       not like '%skip locked%' then
    raise exception '0512: the dispatcher still claims nothing';
  end if;

  if has_function_privilege('authenticated', 'public.chat_dispatch_scheduled(integer)', 'execute')
     or has_function_privilege('anon', 'public.chat_dispatch_scheduled(integer)', 'execute') then
    raise exception '0512: a signed-in user can fire the chat dispatcher';
  end if;

  select schedule into v_schedule from cron.job where jobname = 'sweep-chat';
  if v_schedule is distinct from '* * * * *' then
    raise exception '0512: sweep-chat is on %, not every minute', coalesce(v_schedule, 'nothing');
  end if;

  -- The three that are genuinely hourly, and must stay that way: every alert
  -- rule carries a send_hour, the library's notices are a daily round, and the
  -- attendance report is monthly. A faster clock cannot make any of them send
  -- sooner; it can only make them ask more often.
  if exists (
    select 1 from cron.job
     where jobname in ('sweep-alerts', 'sweep-library', 'sweep-attendance')
       and schedule is distinct from '17 * * * *'
  ) then
    raise exception '0512: an hourly sweeper was moved off :17';
  end if;

  raise notice '0512 ok — scheduled chat lands in the minute it names, and only once';
end $$;
