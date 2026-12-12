-- =============================================================================
-- 0655 — the fee dashboard can be filtered
--
-- ── The ask ─────────────────────────────────────────────────────────────────
-- "add date range and class filters too … mode also and collected by also" —
-- the app's staff Fees screen, which until now could only show a whole year.
--
-- ── Why a second function, not new arguments on `fees_dashboard` ─────────────
-- `fees_dashboard(uuid)` is called by the web's /fees page, the home dashboard
-- and the app, and is typed in `src/types/database.ts`. Adding defaulted
-- arguments would create an overload beside it, and PostgREST refuses a call
-- that two overloads could both answer. So the unfiltered board stays exactly
-- what it is — rollup-backed, fast — and this is a separate function.
--
-- ── Why it reads `fee_receipts`, not `fee_collection_rollup` ────────────────
-- The rollup (0468) is keyed by day, class and mode, but NOT by who took the
-- money, so "collected by" cannot be answered from it. Every filtered call is
-- bounded by the school, the session and (usually) a date range, and the
-- range is written as a sargable `created_at` comparison so
-- `idx_receipts_school (school_id, created_at desc)` seeks it, the way 0642
-- taught `fees_dashboard` to read today.
--
-- ── What the filters mean ───────────────────────────────────────────────────
--   p_from / p_to  the school's LOCAL date the receipt was written on, both
--                  ends inclusive — the same day `fee_collection_rollup`
--                  buckets by, so an unfiltered range over the whole session
--                  agrees with `fees_dashboard`.
--   p_class_id     the receipt's class.
--   p_mode         `payment_mode`, as stored (lower-case).
--   p_collector    `created_by`, the profile that took the money.
--
-- Challans and refunds honour the class and the date range (their own
-- `created_at`). They have no payment mode or collector of their own in the
-- sense a receipt does, so those two filters leave them alone; `applied` in
-- the result says which filters were in force.
--
-- Security: SQL, STABLE, SECURITY INVOKER — the caller's own row security
-- decides which receipts are read, exactly as for `fees_dashboard`. The
-- collector's name comes from `profiles` under the same rules the web's
-- dashboard analytics already read it by (`dashboard-analytics.ts`).
-- =============================================================================

begin;

create or replace function public.fees_dashboard_filtered(
  p_session_id uuid default null,
  p_from       date default null,
  p_to         date default null,
  p_class_id   uuid default null,
  p_mode       text default null,
  p_collector  uuid default null
)
 returns jsonb
 language sql
 stable
 set search_path to 'public'
as $function$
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
  -- The range as two timestamptz bounds, computed once. An open end is
  -- ±infinity rather than an `is null or …` test, which would stop the planner
  -- using the index.
  bounds as (
    select sc.school_id,
           sc.session_id,
           sc.tz,
           (now() at time zone sc.tz)::date as today,
           coalesce(p_from::timestamp at time zone sc.tz, '-infinity'::timestamptz) as from_ts,
           coalesce((p_to + 1)::timestamp at time zone sc.tz, 'infinity'::timestamptz) as to_ts
    from scope sc
  ),
  rx as (
    select (r.created_at at time zone (select b.tz from bounds b))::date as day,
           r.class_id,
           r.payment_mode::text as payment_mode,
           r.created_by,
           r.deleted_at is not null as is_cancelled,
           r.amount,
           coalesce(r.fine_amount, 0) as fine
    from public.fee_receipts r
    where r.school_id = (select b.school_id from bounds b)
      and r.created_at >= (select b.from_ts from bounds b)
      and r.created_at <  (select b.to_ts   from bounds b)
      and ((select b.session_id from bounds b) is null
           or r.academic_session_id = (select b.session_id from bounds b))
      and (p_class_id  is null or r.class_id = p_class_id)
      and (p_mode      is null or r.payment_mode::text = p_mode)
      and (p_collector is null or r.created_by = p_collector)
  ),
  paid as (select * from rx where not is_cancelled),
  -- Today under the class / mode / collector filters, whatever the range: the
  -- hero's "today" is always today, and says so.
  today_rx as (
    select r.amount
    from public.fee_receipts r
    where r.school_id = (select b.school_id from bounds b)
      and r.deleted_at is null
      and r.created_at >= (select b.today::timestamp at time zone b.tz from bounds b)
      and r.created_at <  (select (b.today + 1)::timestamp at time zone b.tz from bounds b)
      and ((select b.session_id from bounds b) is null
           or r.academic_session_id = (select b.session_id from bounds b))
      and (p_class_id  is null or r.class_id = p_class_id)
      and (p_mode      is null or r.payment_mode::text = p_mode)
      and (p_collector is null or r.created_by = p_collector)
  ),
  -- The chart's months: the chosen range when there is one, the session's
  -- otherwise (as `fees_dashboard` draws, 0618), never past this month.
  window_months as (
    select
      date_trunc('month', coalesce(
        p_from::timestamp,
        se.starts_on::timestamp,
        date_trunc('month', (now() at time zone se.tz)) - interval '11 months'
      )) as from_month,
      least(
        date_trunc('month', coalesce(
          p_to::timestamp,
          se.ends_on::timestamp,
          (now() at time zone se.tz)
        )),
        date_trunc('month', (now() at time zone se.tz))
      ) as to_month
    from season se
  ),
  months as (
    select to_char(m, 'YYYY-MM') as ym,
           case when date_part('year', m) = date_part('year', (select from_month from window_months))
                then to_char(m, 'Mon')
                else to_char(m, 'Mon ''YY')
           end as label,
           m as month_start
    from window_months w,
         generate_series(w.from_month, greatest(w.to_month, w.from_month), interval '1 month') as m
  )
  select jsonb_build_object(
    'collected',      (select coalesce(sum(amount), 0) from paid),
    'receipts',       (select count(*) from paid),
    'fines',          (select coalesce(sum(fine), 0) from paid),
    'today',          (select coalesce(sum(amount), 0) from today_rx),
    'today_receipts', (select count(*) from today_rx),
    'cancelled',        (select count(*) from rx where is_cancelled),
    'cancelled_amount', (select coalesce(sum(amount), 0) from rx where is_cancelled),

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

    'applied', jsonb_build_object(
      'from',      p_from,
      'to',        p_to,
      'class_id',  p_class_id,
      'mode',      p_mode,
      'collector', p_collector
    ),

    'by_month', (
      select coalesce(
        jsonb_agg(jsonb_build_object('label', mo.label, 'value', coalesce(t.amount, 0))
                  order by mo.month_start), '[]'::jsonb)
      from months mo
      left join (select to_char(day, 'YYYY-MM') as ym, sum(amount) as amount
                   from paid group by 1) t on t.ym = mo.ym
    ),
    'by_mode', (
      select coalesce(jsonb_agg(jsonb_build_object('name', payment_mode, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (select payment_mode, sum(amount) as total from paid group by payment_mode) q
    ),
    'by_class', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (
        select coalesce(c.name, 'Applicants') as name, sum(p.amount) as total
        from paid p left join public.classes c on c.id = p.class_id
        group by 1
      ) q
    ),
    'by_collector', (
      select coalesce(jsonb_agg(jsonb_build_object('id', id, 'name', name, 'n', n, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (
        select p.created_by as id,
               case when p.created_by is null then 'Not recorded'
                    else coalesce(pr.full_name, 'Removed user') end as name,
               count(*) as n,
               sum(p.amount) as total
        from paid p
        left join public.profiles pr on pr.id = p.created_by
        group by p.created_by, pr.full_name
      ) q
    ),

    'challans', (
      select coalesce(jsonb_object_agg(status, jsonb_build_object('n', n, 'amount', amount)),
                      '{}'::jsonb)
      from (
        select ch.status, count(*) as n, coalesce(sum(ch.amount), 0) as amount
        from public.fee_challans ch, bounds b
        where ch.school_id = b.school_id
          and (b.session_id is null or ch.academic_session_id = b.session_id)
          and ch.created_at >= b.from_ts and ch.created_at < b.to_ts
          and (p_class_id is null or ch.class_id = p_class_id)
        group by ch.status
      ) q
    ),
    'refunds', (
      select coalesce(jsonb_object_agg(status, jsonb_build_object('n', n, 'amount', amount)),
                      '{}'::jsonb)
      from (
        select rf.status, count(*) as n, coalesce(sum(rf.amount), 0) as amount
        from public.fee_refunds rf, bounds b
        where rf.school_id = b.school_id
          and (b.session_id is null or rf.academic_session_id = b.session_id)
          and rf.created_at >= b.from_ts and rf.created_at < b.to_ts
          and (p_class_id is null or rf.class_id = p_class_id)
        group by rf.status
      ) q
    )
  )
$function$;

comment on function public.fees_dashboard_filtered(uuid, date, date, uuid, text, uuid) is
  'The fee dashboard''s figures for one session, narrowed by a local-date range,
   a class, a payment mode and the profile that took the money (0655). Reads
   `fee_receipts` directly because the rollup has no collector. Same keys as
   `fees_dashboard`, plus `by_collector` and `applied`.';

-- What the filter sheet offers: the session's classes, the modes the school
-- has actually taken money by, and the people who took it.
create or replace function public.fees_dashboard_filter_options(p_session_id uuid default null)
 returns jsonb
 language sql
 stable
 set search_path to 'public'
as $function$
  with scope as (
    select public.current_school_id() as school_id,
           coalesce(p_session_id,
                    (select s.id from public.academic_sessions s
                      where s.school_id = public.current_school_id() and s.is_active
                      limit 1)) as session_id
  ),
  rx as (
    select distinct r.payment_mode::text as payment_mode, r.created_by
    from public.fee_receipts r, scope sc
    where r.school_id = sc.school_id
      and (sc.session_id is null or r.academic_session_id = sc.session_id)
  )
  select jsonb_build_object(
    'classes', (
      select coalesce(jsonb_agg(jsonb_build_object('id', c.id, 'name', c.name)
                                order by c.sort_order, c.name), '[]'::jsonb)
      from public.classes c, scope sc
      where c.school_id = sc.school_id
        and (sc.session_id is null or c.academic_session_id = sc.session_id)
    ),
    'modes', (
      select coalesce(jsonb_agg(m order by m), '[]'::jsonb)
      from (select distinct payment_mode as m from rx where payment_mode is not null) q
    ),
    'collectors', (
      select coalesce(jsonb_agg(jsonb_build_object('id', q.id, 'name', q.name)
                                order by q.name), '[]'::jsonb)
      from (
        select distinct r.created_by as id, coalesce(pr.full_name, 'Removed user') as name
        from rx r left join public.profiles pr on pr.id = r.created_by
        where r.created_by is not null
      ) q
    )
  )
$function$;

comment on function public.fees_dashboard_filter_options(uuid) is
  'The choices for `fees_dashboard_filtered`: the session''s classes, the
   payment modes receipts were taken by, and the profiles that took them (0655).';

revoke all on function public.fees_dashboard_filtered(uuid, date, date, uuid, text, uuid) from public, anon;
revoke all on function public.fees_dashboard_filter_options(uuid) from public, anon;
grant execute on function public.fees_dashboard_filtered(uuid, date, date, uuid, text, uuid) to authenticated;
grant execute on function public.fees_dashboard_filter_options(uuid) to authenticated;

commit;

-- ── Self-check ───────────────────────────────────────────────────────────────
do $$
begin
  if to_regprocedure('public.fees_dashboard_filtered(uuid, date, date, uuid, text, uuid)') is null then
    raise exception '0655: fees_dashboard_filtered is missing';
  end if;
  if to_regprocedure('public.fees_dashboard_filter_options(uuid)') is null then
    raise exception '0655: fees_dashboard_filter_options is missing';
  end if;
  -- The unfiltered board is untouched and still unambiguous.
  if (select count(*) from pg_proc p join pg_namespace n on n.oid = p.pronamespace
       where n.nspname = 'public' and p.proname = 'fees_dashboard') <> 1 then
    raise exception '0655: fees_dashboard has gained an overload';
  end if;
end $$;
