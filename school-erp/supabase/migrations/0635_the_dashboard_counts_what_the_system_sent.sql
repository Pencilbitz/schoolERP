-- =============================================================================
-- 0635 — the communication dashboard counts what the system sent by itself
--
-- ── What a school saw ────────────────────────────────────────────────────────
-- Demo School 1 had four password OTPs go out on 2026-12-02, every one of them
-- turned `failed` by a Spring Edge delivery report. The Alerts folder listed
-- them. The communication dashboard said Sent 0, Failed 0 — and would have said
-- the same of a hundred.
--
-- Because `communication_dashboard()` (0092, year-scoped in 0509) reads
-- `communications` and nothing else: the messages a PERSON composed. Every
-- message the system sends on its own — sign-in and password OTPs, login
-- details, attendance and birthday alerts, fee and library reminders — is a row
-- in `message_log` with no `communications` row behind it, and the dashboard
-- had no way to see one.
--
-- ── What this adds ───────────────────────────────────────────────────────────
--   * `automatic` — those messages, filed under the year on screen exactly as
--     the Alerts folder files them (`academic_session_id`), counted sent /
--     failed / skipped, with the sent ones split by channel. A composed
--     message's own deliveries are left out: `communication.send` rows are
--     already in `communications.delivered_count` / `failed_count` (0481), and
--     `admission.message` rows are settled onto the admission campaign's own
--     `communications` row. Counting either here would count them twice.
--   * `month` — every message that left the building this calendar month,
--     composed or automatic, sent / failed / skipped. NOT narrowed by year, for
--     the reason the quota never was (0509): a month is a month whichever year
--     its messages were filed under. It is also what still shows a school that
--     has marked next year current while today's messages are filed, by date,
--     under this one — which is exactly how Demo School 1 hid its OTPs.
--
-- ── What this changes ────────────────────────────────────────────────────────
--   * `usage` is counted live from `message_log` instead of read from
--     `tenant_usage`. The table is a nightly rollup of the same log (0620's
--     `sync_tenant_usage`), so the dashboard said "0 SMS used" until the sweep
--     next ran — the day a school most wants the number is the day it sent the
--     messages. Counted the same way the rollup counts (status `sent`; push and
--     WhatsApp together), so tonight's rollup and today's dashboard agree. The
--     subscription screen and the invoice still read the rollup.
--   * `usage.sms` is SMS CREDITS, not messages (0636): a school pays per credit,
--     a 190-character OTP is two, and the number a school watches against its
--     plan has to be the number its invoice charges. A row with no count (sent
--     before 0633) is one credit, as the invoice meter reads it.
--
-- Needs 0633 (`message_log.sms_credits`). Same signature as 0509, so this
-- replaces it rather than adding an overload. Every key 0509 returned is
-- returned unchanged. Safe to run twice.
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
      '0635 needs 0633 first: message_log.sms_credits does not exist yet. '
      'Run 0633_every_message_says_what_it_cost_and_whether_it_arrived.sql, then this file.';
  end if;
end $$;

create or replace function public.communication_dashboard(p_session_id uuid default null)
returns jsonb language sql stable set search_path = public as $$
  with scope as (
    select public.current_school_id() as school_id,
           coalesce((select x.timezone from public.school_settings x
                      where x.school_id = public.current_school_id()),
                    'Asia/Kolkata') as tz
  ),
  msgs as (
    select c.channel, c.status, c.audience, c.delivered_count, c.failed_count,
           to_char((c.created_at at time zone sc.tz), 'YYYY-MM') as ym
    from public.communications c, scope sc
    where c.school_id = sc.school_id
      and (p_session_id is null or c.academic_session_id = p_session_id)
  ),
  months as (
    select to_char(m, 'YYYY-MM') as ym, to_char(m, 'Mon') as label, m as month_start
    from scope sc,
         generate_series(
           date_trunc('month', (now() at time zone sc.tz)) - interval '11 months',
           date_trunc('month', (now() at time zone sc.tz)),
           interval '1 month'
         ) as m
  ),
  -- What the system sent on its own, filed under the year on screen.
  auto_log as (
    select l.channel, l.status
    from public.message_log l, scope sc
    where l.school_id = sc.school_id
      and (p_session_id is null or l.academic_session_id = p_session_id)
      and l.purpose not in ('communication.send', 'admission.message')
  ),
  -- Everything that left the building this calendar month, any year. The bound
  -- is a timestamptz so the monthly partitions (0424) prune.
  month_log as (
    select l.channel, l.status, l.sms_credits
    from public.message_log l, scope sc
    where l.school_id = sc.school_id
      and l.created_at >= (date_trunc('month', (now() at time zone sc.tz)) at time zone sc.tz)
  )
  select jsonb_build_object(
    'total',     (select count(*) from msgs),
    'sent',      (select count(*) from msgs where status = 'sent'),
    'draft',     (select count(*) from msgs where status = 'draft'),
    'failed',    (select count(*) from msgs where status = 'failed'),
    'delivered', (select coalesce(sum(delivered_count), 0) from msgs),
    'failures',  (select coalesce(sum(failed_count), 0) from msgs),

    'by_channel', (
      select coalesce(jsonb_agg(jsonb_build_object('name', channel, 'value', n)
                                order by n desc), '[]'::jsonb)
      from (select channel, count(*) as n from msgs group by channel) q
    ),
    'by_audience', (
      select coalesce(jsonb_agg(jsonb_build_object('name', audience, 'value', n)
                                order by n desc), '[]'::jsonb)
      from (select audience, count(*) as n from msgs group by audience) q
    ),
    'by_month', (
      select coalesce(
        jsonb_agg(jsonb_build_object('label', mo.label, 'value', coalesce(t.n, 0))
                  order by mo.month_start), '[]'::jsonb)
      from months mo
      left join (select ym, count(*) as n from msgs group by ym) t on t.ym = mo.ym
    ),

    'automatic', (
      select jsonb_build_object(
        'sent',    count(*) filter (where status = 'sent'),
        'failed',  count(*) filter (where status = 'failed'),
        'skipped', count(*) filter (where status = 'skipped'),
        'by_channel', (
          select coalesce(jsonb_agg(jsonb_build_object('name', channel, 'value', n)
                                    order by n desc), '[]'::jsonb)
          from (select channel, count(*) as n from auto_log
                 where status = 'sent' group by channel) q
        )
      )
      from auto_log
    ),

    'month', (
      select jsonb_build_object(
        'sent',    count(*) filter (where status = 'sent'),
        'failed',  count(*) filter (where status = 'failed'),
        'skipped', count(*) filter (where status = 'skipped')
      )
      from month_log
    ),

    -- What this month has spent against what the plan allows, counted as
    -- `sync_tenant_usage` counts it, but now rather than last night: SMS in
    -- credits (0636), email and push in messages.
    'usage', (
      select jsonb_build_object(
        'sms',   coalesce(sum(coalesce(sms_credits, 1))
                            filter (where channel = 'sms' and status = 'sent'), 0),
        'email', count(*) filter (where channel = 'email' and status = 'sent'),
        'push',  count(*) filter (where channel in ('push', 'whatsapp') and status = 'sent')
      )
      from month_log
    ),
    'quota', (
      select coalesce(jsonb_build_object('sms', p.sms_quota, 'email', p.email_quota), '{}'::jsonb)
      from public.school_subscriptions s
      join public.subscription_plans p on p.id = s.plan_id
      cross join scope sc
      where s.school_id = sc.school_id
    ),
    'channels_configured', (
      select coalesce(jsonb_agg(i.kind order by i.kind), '[]'::jsonb)
      from public.school_integrations i, scope sc
      where i.school_id = sc.school_id and i.is_enabled and i.is_verified
    )
  )
$$;

grant execute on function public.communication_dashboard(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Self-check: the new keys are there, and the old ones were not lost.
-- Run from the SQL editor there is no school in the session, so every count is
-- nought; what is checked is the shape a page reads.
-- -----------------------------------------------------------------------------
do $$
declare
  v jsonb := public.communication_dashboard(null);
  k text;
begin
  foreach k in array array[
    'total', 'sent', 'draft', 'failed', 'delivered', 'failures',
    'by_channel', 'by_audience', 'by_month', 'usage', 'quota',
    'channels_configured', 'automatic', 'month'
  ] loop
    if not v ? k then
      raise exception '0635 FAILED: communication_dashboard() no longer returns %', k;
    end if;
  end loop;

  if not (v -> 'automatic') ? 'by_channel' or not (v -> 'month') ? 'failed' then
    raise exception '0635 FAILED: automatic / month are missing their counts';
  end if;

  raise notice '0635: communication_dashboard() returns automatic and month beside 0509''s keys';
end $$;

notify pgrst, 'reload schema';
