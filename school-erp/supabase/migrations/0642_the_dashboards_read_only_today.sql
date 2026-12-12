-- =============================================================================
-- 0642 — the dashboards read only today when they count today
--
-- ── What a school saw ────────────────────────────────────────────────────────
-- The home dashboard took seconds to fill on 2026-12-04. In production its
-- module summaries averaged 0.3–0.9 s a call and peaked at 3.3 s
-- (`attendance_dashboard`), because `/dashboard` fires eight of them at once on
-- a two-core database. Measured one at a time as Demo Public School's admin
-- (145,502 register rows), `attendance_dashboard` alone was 115–240 ms. Nearly
-- all of that was reading rows it then threw away.
--
-- ── Why: "today" was written as a join, not a value ──────────────────────────
-- `attendance`, `staff_attendance_days` and `student_attendance_punches` are
-- partitioned by month, and each has an index that starts with the school and
-- the date. Today's register should be one partition and one index range.
--
-- But each query said `a.date = (now() at time zone sc.tz)::date` with `sc`
-- joined in from the one-row `scope` CTE. To the planner that is a JOIN
-- condition between two relations, not a value it knows before scanning, so it
-- can neither prune a partition nor seek the index: it read every register row
-- the school had ever written (145,502), hashed the one scope row, and kept the
-- matches. The same happened to the staffroom (20,331 rows, twice: once here and
-- once in `staff_dashboard`) and to the biometric punches (25,676 rows), where
-- `(p.punched_at at time zone sc.tz)::date = today` also hid the column inside
-- an expression no index has.
--
-- Now each one compares the column to a scalar subquery: `a.date = (select
-- sc.today from scope sc)`. That is an InitPlan, evaluated once before the
-- scan; Postgres prunes the partitions it cannot match at run time, and the
-- `(school_id, date)` index answers the rest. Punches are bounded by the start
-- and end of the school's day as timestamptz, which is exactly the set whose
-- local date is today, and which the `punched_at` partitions prune on.
--
-- The 45-day fallback trend (used only before a school has rollup rows) gets the
-- same treatment, for the same reason.
--
-- ── And the notice board's check ran first for everybody ─────────────────────
-- `communications_select` let a row through if (a) `notice_visible_to_me(...)`
-- — the parents' and students' notice-board test, a correlated subquery run
-- PER ROW, about half a millisecond each — OR (b) the reader may see the
-- Communication module at all, a value computed once per query. An `OR` is
-- evaluated left to right and stops at the first true, and (a) was on the left,
-- so an administrator paid for the notice-board test on every message before
-- the module grant let it through: 40 ms of Demo Public School's 62 ms
-- `communication_dashboard`, growing with every message a school ever sends.
-- The same three branches now run cheapest first. The set of rows each reader
-- can see is unchanged; only the order of the test is.
--
-- ── What does not change ─────────────────────────────────────────────────────
-- Every function keeps its name, arguments, `security invoker`, and the exact
-- JSON it returns; the Flutter app calls `attendance_dashboard` directly. A dry
-- run on 2026-12-04 compared the old and new answers for admins of four
-- schools, every Demo Public School staff login and two parents, inside one
-- transaction that was rolled back.
-- =============================================================================

begin;

set local lock_timeout = '5s';

-- ── attendance_dashboard ─────────────────────────────────────────────────────
create or replace function public.attendance_dashboard(p_session_id uuid default null::uuid)
 returns jsonb
 language sql
 stable
 set search_path to 'public'
as $function$
  with scope as (
    select s0.school_id, s0.session_id, s0.tz,
           (now() at time zone s0.tz)::date as today
    from (
      select public.current_school_id() as school_id,
             coalesce(p_session_id,
                      (select s.id from public.academic_sessions s
                        where s.school_id = public.current_school_id() and s.is_active
                        limit 1)) as session_id,
             coalesce((select x.timezone from public.school_settings x
                        where x.school_id = public.current_school_id()),
                      'Asia/Kolkata') as tz
    ) s0
  ),
  -- Every "today" below compares a column to a scalar subquery of `scope`, never
  -- to a joined `scope` row: see 0642. The subquery is a value the executor has
  -- before it scans, so the monthly partitions prune and the index seeks.
  today_rows as (
    select a.status, a.day_value, a.class_name, a.section, a.source
    from public.attendance a
    where a.school_id = (select sc.school_id from scope sc)
      and a.date = (select sc.today from scope sc)
      and ((select sc.session_id from scope sc) is null
           or a.academic_session_id = (select sc.session_id from scope sc))
  ),
  staff_today_rows as (
    select d.status, d.day_value
    from public.staff_attendance_days d
    where d.school_id = (select sc.school_id from scope sc)
      and d.date = (select sc.today from scope sc)
  )
  select jsonb_build_object(
    'roll', (
      select count(*) from public.students st, scope sc
      where st.school_id = sc.school_id and st.status = 'active' and not st.promoted
        and (sc.session_id is null or st.academic_session_id = sc.session_id)
    ),
    'marked_today', (select count(*) from today_rows),
    'today', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (select status, count(*) as n from today_rows group by status) q
    ),
    -- Today's present days, a half day counting half (0630). The numerator of
    -- today's attendance percentage; `today` above is what it divides into.
    'today_credit', (
      select coalesce(sum(public.attendance_credit(t.status, t.day_value)), 0) from today_rows t
    ),
    -- Which half of the register was written by a machine. A register that mixes
    -- the two has to be able to say which is which.
    'today_by_source', (
      select coalesce(jsonb_object_agg(source, n), '{}'::jsonb)
      from (select source, count(*) as n from today_rows group by source) q
    ),
    -- The school's own day as a timestamptz range: exactly the punches whose
    -- local date is today, in a form the `punched_at` partitions prune on.
    'punches_today', (
      select count(*) from public.student_attendance_punches p
      where p.school_id = (select sc.school_id from scope sc)
        and p.punched_at >= (select sc.today::timestamp at time zone sc.tz from scope sc)
        and p.punched_at <  (select (sc.today + 1)::timestamp at time zone sc.tz from scope sc)
    ),

    -- The trend, read rather than counted. See 0460 and 0461. Late counts as
    -- present, holidays leave the denominator, a half day counts half (0630).
    'present_rate', (
      case
        when exists (
          select 1 from public.attendance_day_rollup rr, scope sc
          where rr.school_id = sc.school_id
        )
        then (
          select coalesce(jsonb_agg(jsonb_build_object('label', to_char(day, 'DD Mon'), 'value', rate)
                                    order by day), '[]'::jsonb)
          from (
            select day, round(100.0 * present_like / greatest(non_holiday, 1), 1) as rate
            from (
              select day, sum(present_like) as present_like, sum(non_holiday) as non_holiday
              from (
                select rr.date as day, rr.present_like, rr.non_holiday
                from public.attendance_day_rollup rr, scope sc
                where rr.school_id = sc.school_id
                  and rr.date > sc.today - 45
                  and rr.date < sc.today
                  and (sc.session_id is null or rr.academic_session_id = sc.session_id)
                union all
                -- Today, from the rows this function already has in hand.
                select sc.today,
                       coalesce(sum(public.attendance_credit(t.status, t.day_value)), 0)::numeric(12,1),
                       count(*) filter (where t.status <> 'holiday')::integer
                from today_rows t, scope sc
                group by 1
                having count(*) > 0
              ) parts
              group by day
              order by day desc
              limit 30
            ) days
          ) q
        )
        else (
          select coalesce(jsonb_agg(jsonb_build_object('label', to_char(day, 'DD Mon'), 'value', rate)
                                    order by day), '[]'::jsonb)
          from (
            select day, round(100.0 * present_like / greatest(non_holiday, 1), 1) as rate
            from (
              select a.date as day,
                     sum(public.attendance_credit(a.status, a.day_value)) as present_like,
                     count(*) filter (where a.status <> 'holiday') as non_holiday
              from public.attendance a
              where a.school_id = (select sc.school_id from scope sc)
                -- `- 45`, NOT `- interval '45 days'`: subtracting an interval
                -- from a date yields a TIMESTAMP, and `date > timestamp` is a
                -- cross-type comparison the planner cannot use as an index
                -- bound. See 0402.
                and a.date > (select sc.today from scope sc) - 45
                and ((select sc.session_id from scope sc) is null
                     or a.academic_session_id = (select sc.session_id from scope sc))
              group by a.date
              order by a.date desc
              limit 30
            ) days
          ) q
        )
      end
    ),

    -- Today's register class by class, so the office can see the one section
    -- that has not been filled in. `present_days` and `counted` (0630) are the
    -- section's own numerator and denominator, the same arithmetic as the
    -- school's rate it is ranked against — a half day counting half.
    'today_by_section', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', n, 'absent', absent,
                                                   'present_days', present_days, 'counted', counted)
                                order by name), '[]'::jsonb)
      from (
        select coalesce(class_name, 'Unassigned')
                 || coalesce(' ' || nullif(btrim(section), ''), '') as name,
               count(*) as n,
               count(*) filter (where status = 'absent') as absent,
               coalesce(sum(public.attendance_credit(status, day_value)), 0) as present_days,
               count(*) filter (where status <> 'holiday') as counted
        from today_rows group by 1
      ) q
    ),

    -- The staffroom's own day, for the modules that show both registers.
    'staff_today', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (select status, count(*) as n from staff_today_rows group by status) q
    ),
    'staff_today_credit', (
      select coalesce(sum(public.attendance_credit(s.status, s.day_value)), 0) from staff_today_rows s
    ),
    'devices', (
      select coalesce(jsonb_build_object(
        'total', count(*),
        'online', count(*) filter (where dv.last_seen_at > now() - interval '10 minutes'),
        'enabled', count(*) filter (where dv.is_active)
      ), '{}'::jsonb)
      from public.biometric_devices dv, scope sc
      where dv.school_id = sc.school_id
    )
  )
$function$;

-- ── staff_dashboard ──────────────────────────────────────────────────────────
create or replace function public.staff_dashboard()
 returns jsonb
 language sql
 stable
 set search_path to 'public'
as $function$
  with scope as (
    select s0.school_id, s0.tz, (now() at time zone s0.tz)::date as today
    from (
      select public.current_school_id() as school_id,
             coalesce((select x.timezone from public.school_settings x
                        where x.school_id = public.current_school_id()),
                      'Asia/Kolkata') as tz
    ) s0
  ),
  people as (
    select sf.id, sf.status, sf.login_enabled, sf.department_id, sf.designation_id,
           sf.department, sf.designation, sf.gender, sf.date_of_joining
    from public.staff sf, scope sc
    where sf.school_id = sc.school_id
  ),
  months as (
    select to_char(m, 'YYYY-MM') as ym, to_char(m, 'Mon') as label, m as month_start
    from scope sc,
         generate_series(
           date_trunc('month', (now() at time zone sc.tz)) - interval '11 months',
           date_trunc('month', (now() at time zone sc.tz)),
           interval '1 month'
         ) as m
  )
  select jsonb_build_object(
    'total',      (select count(*) from people),
    'active',     (select count(*) from people where status = 'active'),
    'inactive',   (select count(*) from people where status = 'inactive'),
    'with_login', (select count(*) from people where login_enabled),
    'no_department', (select count(*) from people where status = 'active' and department_id is null),

    'by_department', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', n)
                                order by n desc), '[]'::jsonb)
      from (
        select coalesce(d.name, p.department, 'Unassigned') as name, count(*) as n
        from people p left join public.departments d on d.id = p.department_id
        where p.status = 'active'
        group by 1
      ) q
    ),
    'by_designation', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', n)
                                order by n desc), '[]'::jsonb)
      from (
        select coalesce(dg.name, p.designation, 'Unassigned') as name, count(*) as n
        from people p left join public.designations dg on dg.id = p.designation_id
        where p.status = 'active'
        group by 1
        order by 2 desc
        limit 8
      ) q
    ),
    'joined_by_month', (
      select coalesce(
        jsonb_agg(jsonb_build_object('label', mo.label, 'value', coalesce(t.n, 0))
                  order by mo.month_start), '[]'::jsonb)
      from months mo
      left join (
        select to_char(date_of_joining, 'YYYY-MM') as ym, count(*) as n
        from people where date_of_joining is not null group by 1
      ) t on t.ym = mo.ym
    ),

    -- Today's staffroom, from the same table the biometric terminals write to.
    -- A scalar subquery for the day, not a joined `scope` row: see 0642.
    'today', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (
        select d.status, count(*) as n
        from public.staff_attendance_days d
        where d.school_id = (select sc.school_id from scope sc)
          and d.date = (select sc.today from scope sc)
        group by d.status
      ) q
    ),
    'exits', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (
        select ex.status, count(*) as n
        from public.staff_exits ex, scope sc
        where ex.school_id = sc.school_id
        group by ex.status
      ) q
    )
  )
$function$;

-- ── fees_dashboard: today's collection reads today's receipts ──────────────
-- Everything else in the function is byte-for-byte what production ran before.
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
  --
  -- The school's day as a timestamptz range, from scalar subqueries of
  -- `scope` (0642): exactly the receipts whose local date is today, in a form
  -- `idx_receipts_school (school_id, created_at)` seeks, instead of every
  -- receipt the school ever issued run through RLS and then dropped.
  today_live as (
    select r.amount, r.fine_amount, r.payment_mode, r.class_id,
           r.deleted_at is not null as is_cancelled
    from public.fee_receipts r
    where r.school_id = (select sc.school_id from scope sc)
      and r.created_at >= (select (now() at time zone sc.tz)::date::timestamp at time zone sc.tz from scope sc)
      and r.created_at <  (select ((now() at time zone sc.tz)::date + 1)::timestamp at time zone sc.tz from scope sc)
      and ((select sc.session_id from scope sc) is null
           or r.academic_session_id = (select sc.session_id from scope sc))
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

-- ── communication_dashboard: this month reads this month's partition ─────────
-- Everything else in the function is byte-for-byte what production ran before.
CREATE OR REPLACE FUNCTION public.communication_dashboard(p_session_id uuid DEFAULT NULL::uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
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
  --
  -- 0642: the bound is a scalar subquery of `scope`, not a joined `scope`
  -- row. Joined, it was a join condition the partitions could not prune on,
  -- and every message the school ever sent was read to keep this month's.
  month_log as (
    select l.channel, l.status, l.sms_credits
    from public.message_log l
    where l.school_id = (select sc.school_id from scope sc)
      and l.created_at >= (select date_trunc('month', (now() at time zone sc.tz)) at time zone sc.tz
                             from scope sc)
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
$function$;

-- ── communications_select: the per-row notice-board test goes last ──────────
-- Same three branches as before, cheapest first. See the header.
alter policy communications_select on public.communications using (
  school_id = (select public.current_school_id())
  and (
    ((not (select iam.rls_enabled())) and (select public.can_access('communication', false)))
    or ((select iam.rls_enabled())
        and (select iam.can('communication.notices', 'view'))
        and (select iam.scope_of('communication.notices', 'view')) = any (array['all', 'trust', 'school']))
    or (select public.notice_visible_to_me(communications.channel, communications.status,
                                           communications.audience, communications.class_id,
                                           communications.section_id))
  )
);

commit;

-- ── Self-check ───────────────────────────────────────────────────────────────
do $$
begin
  if pg_get_functiondef('public.attendance_dashboard(uuid)'::regprocedure) not like '%a.date = (select sc.today from scope sc)%' then
    raise exception '0642: attendance_dashboard still joins scope for today';
  end if;
  if pg_get_functiondef('public.staff_dashboard()'::regprocedure) not like '%d.date = (select sc.today from scope sc)%' then
    raise exception '0642: staff_dashboard still joins scope for today';
  end if;
  if pg_get_functiondef('public.fees_dashboard(uuid)'::regprocedure) like '%(r.created_at at time zone sc.tz)::date = (now() at time zone sc.tz)::date%' then
    raise exception '0642: fees_dashboard still casts every receipt to a date for today';
  end if;
  if pg_get_functiondef('public.communication_dashboard(uuid)'::regprocedure) not like '%where l.school_id = (select sc.school_id from scope sc)%' then
    raise exception '0642: communication_dashboard still joins scope for this month';
  end if;
  if (select position('notice_visible_to_me' in qual) < position('can_access' in qual)
        from pg_policies where schemaname = 'public' and tablename = 'communications'
         and policyname = 'communications_select') then
    raise exception '0642: communications_select still tests the notice board first';
  end if;
end $$;
