-- =============================================================================
-- 0618 — The fee dashboard counts the year it names, and sees this morning's
--        cancellation
--
-- Two defects in `fees_dashboard`, both of which make a number on the screen
-- read as a measurement when it is an artefact of how the figure was built.
-- One function, so one replacement.
--
-- ── 1. "Collection through the year" was not the year ───────────────────────
-- Every receipt the function counts is filtered to one `academic_session_id`
-- (the `today_live`, `rolled` and `prior` CTEs all carry the filter), but the
-- twelve buckets `by_month` fills were twelve ROLLING CALENDAR months —
-- `date_trunc('month', now()) - interval '11 months'` through this month. The
-- two windows are not the same window, and the panel presents the second as
-- the first: title "Collection through the year", description "Money in, month
-- by month. The current month is still filling up"
-- (src/app/(dashboard)/fees/page.tsx:498-499).
--
-- For an April-to-March session read in November:
--
--   • Dec–Mar belong to the PREVIOUS session, so the rows that would fill
--     those four buckets are filtered out and four columns draw as zero;
--   • Dec–Mar of the session being looked at are not drawn at all;
--   • and the buckets are labelled `to_char(m,'Mon')` with no year, so the
--     reader cannot tell the two Decembers apart.
--
-- Worse than a wrong chart: `/fees` computes "Last full month" and its delta
-- off the same array (page.tsx:147-150, `closed.at(-1)`), so in the opening
-- months of a session the tile reported a structural ₹0.00 for a school that
-- was collecting normally.
--
-- This is 0502's defect, found again in the next dashboard along. The answer is
-- 0502's answer, deliberately copied clause for clause rather than reinvented:
-- the months run from the session's own `start_date` to its `end_date`, capped
-- at the current month so a year in progress does not trail zeros into a future
-- nobody has lived yet; a session with no dates on it keeps the rolling twelve,
-- because twelve months of something beats one month of nothing; and the label
-- carries the year from the second January onward, because an April-to-March
-- session otherwise prints two "Mar"s.
--
-- `season` is returned alongside for the same reason 0502 returns it: the
-- function receives a NULLABLE session id and coalesces to the active session,
-- so the page and the function can disagree about which year is on screen and
-- the page — stating its own answer over the function's figures — is the one
-- that would be wrong. It is told instead. Purely additive: every existing key
-- keeps its name, its type and its meaning.
--
-- ── 2. A cancellation made today, to a receipt taken before today ───────────
-- 0468's rollup carries `is_cancelled` IN ITS KEY, so cancelling a receipt does
-- not change a bucket — it moves the receipt between two buckets, and the only
-- code that performs that move is `refresh_fee_rollup`'s delete-and-reinsert
-- pass, which pg_cron runs once a day at 19:40 UTC (0468:139-152, :176).
-- `fees_dashboard` reads everything before today from the rollup and only today
-- live (`today_live` is bounded by `(created_at at tz)::date = today`). So a
-- receipt keyed yesterday and cancelled this morning is in NEITHER arm's idea
-- of a cancellation: `collected` still contains its money and `cancelled` /
-- `cancelled_amount` still exclude it, for up to a day — on the one panel whose
-- own caption promises that cancelled receipts are "excluded and kept for the
-- audit trail". Both surfaces read this RPC, so the phone's hero figure
-- (mobile/lib/staff_screens3.dart:651) is stale in exactly the same way, with
-- no day book on the phone to cross-check it against.
--
-- ── Why a drift DELTA and not a timestamp ───────────────────────────────────
-- The obvious patch is "re-count anything cancelled since `refreshed_at`". It
-- is wrong, and not subtly: `refresh_fee_rollups` loops over every school in
-- ONE transaction and stamps `refreshed_at = now()`, which is the transaction's
-- start — minutes before the last school's own INSERT takes its snapshot. A
-- cancellation committed inside that gap is seen by the refresh AND has
-- `deleted_at > refreshed_at`, so it would be subtracted twice and the
-- dashboard would understate collection for a day.
--
-- So nothing here reads a clock. `cancel_drift` is the per-bucket DIFFERENCE
-- between the cancelled receipts that live in `fee_receipts` right now and the
-- cancelled receipts the rollup has booked for the same bucket. Once the
-- refresh has run the two agree and the difference is zero rows — the
-- correction switches itself off, and applying it twice is impossible. It is
-- also symmetric for free: a receipt RESTORED after the rollup booked it as
-- cancelled yields a negative delta, which hands the money back to `paid`.
--
-- Two guards keep it honest:
--
--   • `exists (select 1 from rolled)` — the same test the fallback arm uses. A
--     school with no rollup rows counts its receipts live, cancellations and
--     all, and must not then be corrected against an empty rollup.
--   • a rollup row must exist for that very DAY. A day the rollup has never
--     covered (older than the refresh's 400-day window, or a day whose
--     receipts were keyed after the last run because the cron has been failing)
--     was never counted, so there is nothing there to subtract.
--
-- The deltas are carried as two more union arms into `live` — negative rows out
-- of the bucket the receipt left, positive rows into the cancelled one —
-- because `live` is the single place every clause reads and 0469's rule is "one
-- union, not ten `case`s". Every clause downstream is a SUM or a COUNT over
-- those rows, so each of collected, receipts, fines, by_month, by_mode,
-- by_class, cancelled and cancelled_amount is corrected without being touched.
-- `today` and `today_receipts` read `today_live` directly and are already live.
--
-- One visible side effect, accepted: a class or a mode whose entire collection
-- for a day was struck out can appear in `by_class` / `by_mode` with a total of
-- 0 until the next refresh drops the bucket. `order by total desc` puts it last.
-- A zero against a name is a smaller lie than money the school does not hold.
-- =============================================================================

begin;

-- `cancelled_live` below asks "which receipts in this session are cancelled",
-- and 0469 exists precisely so that this function stops scanning the largest
-- money table in the product. 0006 already indexes the live rows
-- (`idx_receipts_live … where deleted_at is null`); this is its mirror, and it
-- is the smaller of the two by orders of magnitude — a school cancels a handful
-- of receipts a year.
create index if not exists idx_fee_receipts_cancelled
  on public.fee_receipts (school_id, academic_session_id, created_at)
  where deleted_at is not null;

CREATE OR REPLACE FUNCTION public.fees_dashboard(p_session_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
  with scope as (
    select public.current_school_id() as school_id,
           coalesce(p_session_id,
                    (select s.id from public.academic_sessions s
                      where s.school_id = public.current_school_id() and s.is_active
                      limit 1)) as session_id,
           coalesce((select x.timezone from public.school_settings x
                      where x.school_id = public.current_school_id()),
                    'Asia/Kolkata') as tz
  ),
  -- The year actually being counted, by name and by dates — see `season` in the
  -- result, and `window_months` below which is built from it.
  season as (
    select sc.session_id,
           s.name       as session_name,
           s.start_date as starts_on,
           s.end_date   as ends_on,
           sc.tz
    from scope sc
    left join public.academic_sessions s
      on s.id = sc.session_id and s.school_id = sc.school_id
  ),
  -- Yesterday and before, pre-aggregated (0468); today, counted live.
  --
  -- A clerk watching the counter must see their own collection move, so the
  -- day in progress is never read from a nightly rollup. Everything before it
  -- cannot change except by a cancellation, which the refresh re-buckets —
  -- and, until it does, `cancel_drift` below.
  today_live as (
    select r.amount, r.fine_amount, r.payment_mode, r.class_id,
           r.deleted_at is not null as is_cancelled
    from public.fee_receipts r, scope sc
    where r.school_id = sc.school_id
      and (r.created_at at time zone sc.tz)::date = (now() at time zone sc.tz)::date
      and (sc.session_id is null or r.academic_session_id = sc.session_id)
  ),
  rolled as (
    select rr.receipt_date, rr.class_id, rr.payment_mode, rr.is_cancelled,
           rr.receipts, rr.sum_amount, rr.sum_fine
    from public.fee_collection_rollup rr, scope sc
    where rr.school_id = sc.school_id
      and rr.receipt_date < (now() at time zone sc.tz)::date
      and (sc.session_id is null or rr.academic_session_id = sc.session_id)
  ),
  -- The fallback, as a union arm rather than a `case` per clause: a school with
  -- no rollup rows counts its own receipts and is merely slow. Only one arm
  -- ever yields rows.
  prior as (
    select * from rolled
    union all
    select (r.created_at at time zone sc.tz)::date, r.class_id, r.payment_mode,
           r.deleted_at is not null,
           count(*), coalesce(sum(r.amount), 0), coalesce(sum(r.fine_amount), 0)
    from public.fee_receipts r, scope sc
    where r.school_id = sc.school_id
      and (r.created_at at time zone sc.tz)::date < (now() at time zone sc.tz)::date
      and (sc.session_id is null or r.academic_session_id = sc.session_id)
      and not exists (select 1 from rolled)
    group by 1, 2, 3, 4
  ),
  -- ── The cancellations the nightly refresh has not moved yet ───────────────
  -- `is_cancelled` is part of the rollup's key, so a cancellation is a MOVE
  -- between two buckets that only `refresh_fee_rollup` performs. Between a
  -- cancellation and the next run, the rollup still books the receipt as money
  -- the school holds. The correction is the difference between the two
  -- answers — never a timestamp, which would double-subtract anything
  -- cancelled while the refresh transaction was open.
  cancelled_rolled as (
    select rr.receipt_date, rr.class_id, rr.payment_mode,
           rr.receipts, rr.sum_amount, rr.sum_fine
    from rolled rr
    where rr.is_cancelled
  ),
  cancelled_live as (
    select (r.created_at at time zone sc.tz)::date as receipt_date,
           r.class_id, r.payment_mode,
           count(*) as receipts,
           coalesce(sum(r.amount), 0) as sum_amount,
           coalesce(sum(r.fine_amount), 0) as sum_fine
    from public.fee_receipts r, scope sc
    where r.school_id = sc.school_id
      and r.deleted_at is not null
      and (r.created_at at time zone sc.tz)::date < (now() at time zone sc.tz)::date
      and (sc.session_id is null or r.academic_session_id = sc.session_id)
      -- Only against a rollup that is actually being read, and only for a day
      -- it has covered. Subtracting from a day the rollup never counted would
      -- take money off a figure that never had it.
      and exists (select 1 from rolled)
      and exists (
        select 1 from rolled rr
        where rr.receipt_date = (r.created_at at time zone sc.tz)::date
      )
    group by 1, 2, 3
  ),
  -- Every bucket either side knows about, as two LEFT JOINs off a UNION of the
  -- keys rather than one FULL JOIN: `class_id` and `payment_mode` are both
  -- nullable, so the join has to be `is not distinct from`, and Postgres will
  -- not plan a FULL JOIN whose condition is neither merge- nor hash-joinable.
  -- UNION treats two nulls as the same key, which is what `nulls not distinct`
  -- on the rollup's own unique index already decided (0468:64-67).
  cancel_keys as (
    select receipt_date, class_id, payment_mode from cancelled_live
    union
    select receipt_date, class_id, payment_mode from cancelled_rolled
  ),
  cancel_drift as (
    select k.receipt_date, k.class_id, k.payment_mode,
           coalesce(l.receipts, 0)   - coalesce(x.receipts, 0)   as receipts,
           coalesce(l.sum_amount, 0) - coalesce(x.sum_amount, 0) as sum_amount,
           coalesce(l.sum_fine, 0)   - coalesce(x.sum_fine, 0)   as sum_fine
    from cancel_keys k
    left join cancelled_live l
      on  l.receipt_date  = k.receipt_date
      and l.class_id      is not distinct from k.class_id
      and l.payment_mode  is not distinct from k.payment_mode
    left join cancelled_rolled x
      on  x.receipt_date  = k.receipt_date
      and x.class_id      is not distinct from k.class_id
      and x.payment_mode  is not distinct from k.payment_mode
    -- Zero drift is the normal state, minutes after the refresh. All three
    -- figures are compared, not just the count: one receipt cancelled and
    -- another restored in the same bucket between two runs leaves the counts
    -- equal and the money wrong.
    where coalesce(l.receipts, 0)   <> coalesce(x.receipts, 0)
       or coalesce(l.sum_amount, 0) <> coalesce(x.sum_amount, 0)
       or coalesce(l.sum_fine, 0)   <> coalesce(x.sum_fine, 0)
  ),
  -- Every receipt the dashboard counts, one row per bucket, today included.
  live as (
    select receipt_date, class_id, payment_mode, is_cancelled, receipts, sum_amount, sum_fine
    from prior
    union all
    select (select (now() at time zone sc.tz)::date from scope sc),
           class_id, payment_mode, is_cancelled,
           count(*), coalesce(sum(amount), 0), coalesce(sum(fine_amount), 0)
    from today_live
    group by class_id, payment_mode, is_cancelled
    union all
    -- The bucket the cancellation left gives the money back …
    select receipt_date, class_id, payment_mode, false,
           -receipts, -sum_amount, -sum_fine
    from cancel_drift
    union all
    -- … and the cancelled bucket takes it. A restored receipt runs both arms
    -- the other way, because its drift is negative.
    select receipt_date, class_id, payment_mode, true,
           receipts, sum_amount, sum_fine
    from cancel_drift
  ),
  paid as (select * from live where not is_cancelled),
  /*
   * The window the chart covers (0618, following 0502).
   *
   * The session's own year, ending no later than the month we are standing in
   * — a school in November does not want four empty columns for a spring it
   * has not reached, and the rows are filtered to the session so the months
   * before it began could never hold anything. A session with no dates falls
   * back to the rolling twelve months this function used to draw.
   */
  window_months as (
    select
      case when se.starts_on is not null
           then date_trunc('month', se.starts_on::timestamp)
           else date_trunc('month', (now() at time zone se.tz)) - interval '11 months'
      end as from_month,
      least(
        case when se.ends_on is not null
             then date_trunc('month', se.ends_on::timestamp)
             else date_trunc('month', (now() at time zone se.tz))
        end,
        date_trunc('month', (now() at time zone se.tz))
      ) as to_month
    from season se
  ),
  -- A bucket per month whether or not money came in, so a quiet August is a gap
  -- in the line rather than a month the chart silently skips.
  months as (
    select to_char(m, 'YYYY-MM') as ym,
           -- The year is in the label from the second January onward: an
           -- April-to-March session shows two "Mar"s otherwise, and a reader
           -- cannot tell which one they are looking at.
           case when date_part('year', m) = date_part('year', (select from_month from window_months))
                then to_char(m, 'Mon')
                else to_char(m, 'Mon ''YY')
           end as label,
           m as month_start
    from window_months w,
         generate_series(w.from_month, greatest(w.to_month, w.from_month), interval '1 month') as m
  )
  select jsonb_build_object(
    'collected',      (select coalesce(sum(sum_amount), 0) from paid),
    'receipts',       (select coalesce(sum(receipts), 0) from paid),
    'fines',          (select coalesce(sum(sum_fine), 0) from paid),
    'today',          (select coalesce(sum(amount), 0) from today_live where not is_cancelled),
    'today_receipts', (select count(*) from today_live where not is_cancelled),

    -- Which year these figures actually cover, and the window `by_month` was
    -- built over. The function coalesces a null `p_session_id` to the active
    -- session, so a page that states its own answer over these figures can be
    -- wrong about the year; this is the function's answer. Null dates mean the
    -- school's session carries none and `by_month` fell back to the rolling
    -- twelve.
    'season', (
      select jsonb_build_object(
        'session_id', se.session_id,
        'name',       se.session_name,
        'starts_on',  se.starts_on,
        'ends_on',    se.ends_on,
        'from_month', to_char((select from_month from window_months), 'YYYY-MM'),
        'to_month',   to_char((select to_month   from window_months), 'YYYY-MM')
      )
      from season se
    ),

    -- Cancelled receipts are kept for the audit trail, so they are counted
    -- separately rather than being absent from the total and nowhere else.
    'cancelled', (
      select coalesce(sum(receipts), 0) from live where is_cancelled
    ),
    'cancelled_amount', (
      select coalesce(sum(sum_amount), 0) from live where is_cancelled
    ),

    'by_month', (
      select coalesce(
        jsonb_agg(jsonb_build_object('label', mo.label, 'value', coalesce(t.amount, 0))
                  order by mo.month_start), '[]'::jsonb)
      from months mo
      left join (select to_char(receipt_date, 'YYYY-MM') as ym, sum(sum_amount) as amount
                   from paid group by 1) t on t.ym = mo.ym
    ),
    'by_mode', (
      select coalesce(jsonb_agg(jsonb_build_object('name', payment_mode, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (select payment_mode, sum(sum_amount) as total from paid group by payment_mode) q
    ),
    'by_class', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (
        select coalesce(c.name, 'Applicants') as name, sum(l.sum_amount) as total
        from paid l left join public.classes c on c.id = l.class_id
        group by 1
        order by 2 desc
        limit 8
      ) q
    ),

    -- The demand side. Dues per child are the fee engine's job; a challan is the
    -- school's own written demand, so counting them is the one honest measure of
    -- "asked for versus received" this function can make on its own.
    'challans', (
      select coalesce(jsonb_object_agg(status, jsonb_build_object('n', n, 'amount', amount)),
                      '{}'::jsonb)
      from (
        select ch.status, count(*) as n, coalesce(sum(ch.amount), 0) as amount
        from public.fee_challans ch, scope sc
        where ch.school_id = sc.school_id
          and (sc.session_id is null or ch.academic_session_id = sc.session_id)
        group by ch.status
      ) q
    ),
    'refunds', (
      select coalesce(jsonb_object_agg(status, jsonb_build_object('n', n, 'amount', amount)),
                      '{}'::jsonb)
      from (
        select rf.status, count(*) as n, coalesce(sum(rf.amount), 0) as amount
        from public.fee_refunds rf, scope sc
        where rf.school_id = sc.school_id
          and (sc.session_id is null or rf.academic_session_id = sc.session_id)
        group by rf.status
      ) q
    )
  )
$function$;

comment on function public.fees_dashboard(uuid) is
  'The fee dashboard''s figures for ONE academic session, read from
   `fee_collection_rollup` for everything before today and live for today
   (0468/0469), with cancellations the nightly refresh has not moved yet
   corrected per bucket as a drift delta (0618).

   `by_month` is the SESSION''S months — `start_date` to `end_date`, capped at
   the current month — not the rolling twelve calendar months it was until
   0618, and `season` says which window was used. A session with no dates on it
   falls back to the rolling twelve, and `season.from_month`/`to_month` say so.';

commit;
