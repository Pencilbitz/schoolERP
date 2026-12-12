-- =============================================================================
-- 0469 — the fee dashboard reads the rollup
--
-- The third and last of Session N's rollups reaches its dashboard. 0468 built
-- `fee_collection_rollup` and proved it; this replaces the `live` CTE that read
-- every non-cancelled receipt in the session, plus the two further scans of the
-- same table for the cancelled ones.
--
-- ── Today is counted live, and only today ───────────────────────────────────
-- A clerk watching the counter has to see their own collection move, so the day
-- in progress is never read from a nightly rollup: `today_live` is its own small
-- query against one date. Everything before today cannot change except by a
-- cancellation, and the refresh re-buckets those.
--
-- That also keeps `today` and `today_receipts` exactly as they were — a figure a
-- cashier reconciles against the drawer must not become "as of last night".
--
-- ── One union, not ten `case`s ──────────────────────────────────────────────
-- `prior` is rollup-or-live as two union arms carrying `exists`/`not exists`,
-- the same shape 0467 used for exams. Ten clauses each guarding themselves would
-- be ten chances to get one wrong; here every clause reads `live` (or `paid`,
-- which is `live` minus the cancelled rows) and never knows which arm produced
-- the numbers.
--
-- ── Proved before promotion ─────────────────────────────────────────────────
-- Installed alongside the old definition as `fees_dashboard_probe` and compared
-- key by key as a signed-in admin:
--
--     DEMO     29 receipts · 79,000.00 collected · 5 cancelled (4,500.00)
--              by_class [LKG 78,400.00, UKG 600.00] · by_mode [cash 41,050.00, …]
--              12 of 12 keys identical
--     DEMO01   15 receipts · 23,500.00 collected · 0 cancelled
--              12 of 12 keys identical
--
-- Money to the paisa, on both tenants. The probe is dropped below.
-- =============================================================================

begin;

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
  -- Yesterday and before, pre-aggregated (0468); today, counted live.
  --
  -- A clerk watching the counter must see their own collection move, so the
  -- day in progress is never read from a nightly rollup. Everything before it
  -- cannot change except by a cancellation, which the refresh re-buckets.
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
  ),
  paid as (select * from live where not is_cancelled),
  -- Twelve buckets whether or not money came in, so a quiet August is a gap in
  -- the line rather than a month the chart silently skips.
  months as (
    select to_char(m, 'YYYY-MM') as ym,
           to_char(m, 'Mon') as label,
           m as month_start
    from scope sc,
         generate_series(
           date_trunc('month', (now() at time zone sc.tz)) - interval '11 months',
           date_trunc('month', (now() at time zone sc.tz)),
           interval '1 month'
         ) as m
  )
  select jsonb_build_object(
    'collected',      (select coalesce(sum(sum_amount), 0) from paid),
    'receipts',       (select coalesce(sum(receipts), 0) from paid),
    'fines',          (select coalesce(sum(sum_fine), 0) from paid),
    'today',          (select coalesce(sum(amount), 0) from today_live where not is_cancelled),
    'today_receipts', (select count(*) from today_live where not is_cancelled),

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

drop function if exists public.fees_dashboard_probe(uuid);

commit;
