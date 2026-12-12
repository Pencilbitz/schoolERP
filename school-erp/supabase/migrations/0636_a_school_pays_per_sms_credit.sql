-- =============================================================================
-- 0636 — a school pays per SMS credit, not per message
--
-- ── The decision ─────────────────────────────────────────────────────────────
-- 0633 began recording how many SMS credits each message used, and left
-- billing alone because which number to charge by was a pricing decision. The
-- decision (2026-12-03): a school pays per CREDIT, the way the gateway charges
-- the platform.
--
-- One credit is one 160-character part (70 when the message has any character
-- outside the GSM alphabet: an Indian script, a curly quote, the rupee sign).
-- A longer message is split, and every part gives up room to the header that
-- joins them: 153 and 67. The platform's own OTP is about 190 characters, so it
-- is two credits. Until now it was billed as one, and the platform paid the
-- second.
--
-- ── What changes ─────────────────────────────────────────────────────────────
--   * `platform_service_usage` — the invoice meter — counts SMS as the sum of
--     `sms_credits` over accepted messages. Every invoice raised from now on,
--     and the order screen's usage preview, read this one function.
--   * `sync_tenant_usage` — the nightly rollup behind the school's subscription
--     screen and the console's quota meters — counts SMS in credits too, so a
--     school's "used" and its invoice agree. The plan's SMS quota is now read
--     as credits, which is how every SMS pack is sold.
--   * The rate card's SMS service is renamed and its unit becomes "SMS credit",
--     so an invoice line reads "1,132 SMS credits × 0.2000" and the order
--     screen asks for a "Rate per SMS credit". Only if an operator has not
--     already changed the unit themselves.
--
-- ── What does NOT change ─────────────────────────────────────────────────────
--   * The rate. ₹0.20 per message becomes ₹0.20 per credit. A school whose
--     messages are mostly one part pays almost exactly what it paid before; a
--     school that sends long or Hindi/Tamil messages pays for what they cost.
--     Change the rate on the order if that is not what was agreed.
--   * Invoices already raised. Their lines are stored, not recomputed.
--   * Messages sent before 0633 was applied have no credit count. Each is
--     billed as ONE credit, what it was billed as before. Nothing is charged
--     retrospectively on a guess.
--   * Failed and skipped messages are still not charged at all (0620 §5).
--
-- Needs 0633. Safe to run twice.
-- =============================================================================

do $$
begin
  if not exists (
    select 1 from information_schema.columns
     where table_schema = 'public'
       and table_name   = 'message_log'
       and column_name  = 'sms_credits'
  ) then
    raise exception
      '0636 needs 0633 first: message_log.sms_credits does not exist yet. '
      'Run 0633_every_message_says_what_it_cost_and_whether_it_arrived.sql, then this file.';
  end if;
end $$;

/* -------------------------------------------------------------------------- */
/* 1. The invoice meter                                                       */
/* -------------------------------------------------------------------------- */
-- Same signature, same window, same statuses as 0620; only the SMS quantity
-- changes. Still SECURITY INVOKER, for the reason 0620 gives at length: the
-- privilege comes from the caller (the invoice generator, the service role),
-- and anybody else is scoped to their own school by RLS on `message_log`.
--
-- `coalesce(sms_credits, 1)`: a row from before 0633, or one written by a send
-- path that had no body to measure, counts as one credit — never zero, and
-- never more than was billed before.
create or replace function public.platform_service_usage(
  p_school uuid,
  p_from   date,
  p_to     date)
returns table (metric text, quantity numeric)
language sql stable set search_path = public as $$
  select m.channel::text as metric,
         sum(case when m.channel = 'sms'
                  then coalesce(m.sms_credits, 1)
                  else 1 end)::numeric as quantity
    from public.message_log m
   where m.school_id = p_school
     and m.status = 'sent'
     and m.created_at >= p_from::timestamptz
     and m.created_at <  (p_to + 1)::timestamptz
     and m.channel in ('sms','whatsapp','email','push')
   group by m.channel

  union all

  select 'storage_gb',
         round(coalesce(ss.storage_used_mb, 0) / 1024.0, 3)
    from public.school_settings ss
   where ss.school_id = p_school
$$;

comment on function public.platform_service_usage(uuid, date, date) is
  'What one school sent in a window, from message_log, counting only messages a '
  'provider accepted. SMS is counted in credits (0636): one per 160-character '
  'part, or 70 for a message with non-GSM characters; a row with no count is '
  'one credit. Storage is the occupancy now, there being no history of it.';

/* -------------------------------------------------------------------------- */
/* 2. The nightly rollup                                                      */
/* -------------------------------------------------------------------------- */
-- `tenant_usage.sms_count` keeps its name: the subscription screen, the
-- console's tenant pages and the usage report all read it. What it holds is now
-- credits, so the meter a school watches against its quota is the number its
-- invoice charges.
create or replace function public.sync_tenant_usage(p_period date default null)
returns integer language plpgsql security definer set search_path = public as $$
declare
  v_period date := date_trunc('month', coalesce(p_period, current_date))::date;
  v_end    date := (v_period + interval '1 month' - interval '1 day')::date;
  v_rows   integer := 0;
begin
  with counted as (
    select m.school_id,
           coalesce(sum(coalesce(m.sms_credits, 1)) filter (where m.channel = 'sms'), 0) as sms,
           count(*) filter (where m.channel = 'email') as email,
           count(*) filter (where m.channel in ('push','whatsapp')) as push
      from public.message_log m
     where m.status = 'sent'
       and m.created_at >= v_period::timestamptz
       and m.created_at <  (v_end + 1)::timestamptz
     group by m.school_id
  ),
  merged as (
    insert into public.tenant_usage
        (school_id, period, sms_count, email_count, push_count, storage_mb)
    select c.school_id, v_period, c.sms, c.email, c.push,
           coalesce((select ss.storage_used_mb from public.school_settings ss
                      where ss.school_id = c.school_id), 0)
      from counted c
    on conflict (school_id, period) do update set
      -- Assigned, not incremented (0620): the log's count IS the answer.
      sms_count   = excluded.sms_count,
      email_count = excluded.email_count,
      push_count  = excluded.push_count,
      storage_mb  = excluded.storage_mb,
      updated_at  = now()
    returning 1
  )
  select count(*) into v_rows from merged;

  return v_rows;
end $$;

comment on function public.sync_tenant_usage(date) is
  'Rolls message_log into tenant_usage for a month: SMS in credits (0636), '
  'email and push in messages. Assigns rather than increments, so running it '
  'nightly converges instead of compounding.';

comment on column public.tenant_usage.sms_count is
  'SMS credits used in the month, from message_log (0636). Not messages: a '
  'two-part SMS counts two.';

-- Re-stated rather than trusted: `create or replace` keeps a function's grants,
-- but 0620 explains why these two must never be callable by a signed-in user,
-- and a migration that does not say so is one a later edit can quietly undo.
revoke all on function public.platform_service_usage(uuid, date, date) from public, authenticated;
revoke all on function public.sync_tenant_usage(date) from public, authenticated;
grant execute on function public.platform_service_usage(uuid, date, date) to service_role;
grant execute on function public.sync_tenant_usage(date) to service_role;

/* -------------------------------------------------------------------------- */
/* 3. The rate card says what it charges for                                 */
/* -------------------------------------------------------------------------- */
-- Only while the unit is still the one 0620 seeded. An operator who has
-- already renamed it has said what they want, and this does not overwrite it.
-- The name follows only if it too is untouched.
update public.platform_service_rates
   set unit_label  = 'SMS credit',
       name        = case when name = 'SMS messages' then 'SMS credits' else name end,
       description = 'Transactional SMS sent by the school, charged per SMS credit: '
                     'one credit is 160 characters, or 70 when the message has any '
                     'non-English character, and a longer message uses one credit per '
                     'part. Counted from the delivery log, billed in arrears, and only '
                     'for messages a provider accepted.',
       updated_at  = now()
 where code = 'sms'
   and unit_label = 'message';

/* -------------------------------------------------------------------------- */
/* 4. Self-check                                                              */
/* -------------------------------------------------------------------------- */
-- From the SQL editor there is no school in the session, and the meter is
-- invoker-rights, so it is checked on its definition rather than on data.
do $$
declare
  v_def text := pg_get_functiondef('public.platform_service_usage(uuid, date, date)'::regprocedure);
  v_sync text := pg_get_functiondef('public.sync_tenant_usage(date)'::regprocedure);
begin
  if v_def not like '%sms_credits%' then
    raise exception '0636: platform_service_usage does not count SMS credits';
  end if;
  if v_sync not like '%sms_credits%' then
    raise exception '0636: sync_tenant_usage does not count SMS credits';
  end if;
  if has_function_privilege('authenticated', 'public.sync_tenant_usage(date)', 'execute') then
    raise exception '0636: sync_tenant_usage is callable by a signed-in user';
  end if;

  raise notice '0636: SMS is billed per credit. Rate card unit: %',
    coalesce((select unit_label from public.platform_service_rates where code = 'sms'), '(no SMS service)');
end $$;
