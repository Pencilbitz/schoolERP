-- =============================================================================
-- 0633 — every message says what it cost, and whether it arrived
--
-- ── What the platform could not answer ───────────────────────────────────────
-- `message_log` has a row for every message this platform tries to send — the
-- OTPs, the login details, the fee reminders, the alerts — and the console
-- could still not answer the three questions an operator is actually asked:
--
--   1. "Did my OTP go, and why not?"  — the console had totals per school
--      (0413) and no way to look at one message.
--   2. "How many SMS did this school send?"  — counted per MESSAGE, while the
--      gateway charges per 160-character PART. The platform's own OTP is about
--      190 characters, so every OTP costs two credits and was counted as one.
--      Nothing recorded the difference, and afterwards nothing could: the log
--      keeps a preview, not the body.
--   3. "Did it arrive?"  — a Spring Edge delivery report turns a row `failed`
--      (2026-12-02), but a report that it DID arrive changed nothing, so a
--      `sent` row could not say whether anyone had confirmed it.
--
-- ── What this adds ───────────────────────────────────────────────────────────
--   * `sms_credits` — the parts an SMS used, computed at send time by
--     `smsCredits()` in `src/lib/messaging/preview.ts`. Null on email, push and
--     WhatsApp, and on every row written before this migration: a reader
--     treats a null on an SMS row as one credit, which is what was assumed
--     before.
--   * `delivered_at` — stamped by the delivery-report route when the operator
--     confirms delivery. `status` stays `sent`: that word has meant "the
--     provider accepted it" since 0051, and every count in the product reads
--     it that way.
--   * an index for "the newest messages, across every school", which is the
--     console log's first question and which `(school_id, created_at)` cannot
--     answer without a sort.
--   * `ops_message_counts` — sent, failed and skipped per school, channel and
--     purpose, with SMS credits beside the message count, over a date range.
--
-- ── What this does NOT change ────────────────────────────────────────────────
-- Billing. `platform_service_usage` (0620) still charges a school per accepted
-- MESSAGE at its SMS rate. Whether a school should instead pay per CREDIT is a
-- pricing decision, not a schema one; this migration only makes the number
-- available so the decision can be made with it in view.
--
-- Safe to run twice.
-- =============================================================================

/* -------------------------------------------------------------------------- */
/* 1. The two facts a row could not hold                                      */
/* -------------------------------------------------------------------------- */

-- Added on the partitioned parent, which adds them to every month's partition.
alter table public.message_log
  add column if not exists sms_credits smallint,
  add column if not exists delivered_at timestamptz;

do $$
begin
  if not exists (
    select 1 from pg_constraint
     where conrelid = 'public.message_log'::regclass
       and conname = 'message_log_sms_credits_check'
  ) then
    alter table public.message_log
      add constraint message_log_sms_credits_check
      check (sms_credits is null or sms_credits >= 0);
  end if;
end $$;

comment on column public.message_log.sms_credits is
  'SMS parts this message used (160 GSM / 70 Unicode characters to one part; '
  '153 / 67 once split). What the gateway charges. Null on other channels and '
  'on rows written before 0633, which readers count as 1.';

comment on column public.message_log.delivered_at is
  'When the operator confirmed delivery (a DELIVRD report). Null means no '
  'confirmation yet, not failure — a failure turns the status to failed. 0633.';

/* -------------------------------------------------------------------------- */
/* 2. Newest first, across every school                                       */
/* -------------------------------------------------------------------------- */

create index if not exists idx_message_log_time
  on public.message_log (created_at desc);

/* -------------------------------------------------------------------------- */
/* 3. The counts, per school                                                  */
/*                                                                            */
/* Grouped by purpose as well as channel and status, so one call answers both  */
/* "how many SMS did this school send" and "how many of them were OTPs". The   */
/* window is a date range read exactly as `platform_service_usage` reads it,   */
/* so the console's count for a month and the invoice's count for the same     */
/* month are the same number.                                                 */
/*                                                                            */
/* Gated like every ops report (0413): an operator session or the service      */
/* role, and nobody else. It takes no school id, so there is nothing for a     */
/* caller to lie about.                                                       */
/* -------------------------------------------------------------------------- */

create or replace function public.ops_message_counts(p_from date, p_to date)
returns table (
  school_id    uuid,
  channel      text,
  status       text,
  purpose      text,
  messages     bigint,
  sms_credits  bigint,
  delivered    bigint
)
language plpgsql
stable
security definer
set search_path = public
as $$
begin
  if not public.ops_may_read() then
    raise exception 'Only a platform operator may read messages across schools.';
  end if;

  return query
    select m.school_id,
           m.channel::text,
           m.status::text,
           m.purpose,
           count(*)::bigint,
           coalesce(sum(case when m.channel = 'sms'
                             then coalesce(m.sms_credits, 1) else 0 end), 0)::bigint,
           count(m.delivered_at)::bigint
      from public.message_log m
     where m.created_at >= p_from::timestamptz
       and m.created_at <  (p_to + 1)::timestamptz
     group by m.school_id, m.channel, m.status, m.purpose;
end;
$$;

comment on function public.ops_message_counts(date, date) is
  'Messages per school, channel, status and purpose between two dates, with the '
  'SMS credits they used. Same window as platform_service_usage. Operators only.';

revoke all on function public.ops_message_counts(date, date) from public, anon;
grant execute on function public.ops_message_counts(date, date) to authenticated, service_role;
