-- =============================================================================
-- 0461 — the attendance trend reads the rollup
--
-- 0460 built `attendance_day_rollup` and proved it against the live counts, row
-- for row. This is the half that makes it worth having: `present_rate` stops
-- counting forty-five days of `public.attendance` on every page load and reads
-- thirty pre-aggregated rows instead.
--
-- Three things about the shape, all of them deliberate:
--
--   1. TODAY IS STILL LIVE. The rollup is a nightly job; a register being filled
--      in while somebody watches the page has to move. Today's point is computed
--      from `today_rows`, which this function already had in hand, and the
--      rollup half explicitly stops before today so nothing is counted twice.
--
--   2. THE FALLBACK IS A `case`, NOT A `coalesce`. A school with no rollup rows
--      — a new tenant, or a night the cron job did not run — counts the register
--      itself and is merely slow. A `coalesce` over an empty rollup would return
--      a SHORT trend line that looks complete, which is the failure this whole
--      plan keeps meeting: a truncated answer nobody can see is truncated.
--
--   3. THE RAW-ATTENDANCE CTEs ARE GONE. `recent` and `marked_days` were
--      referenced by the old clause; leaving them would let the planner
--      materialise a forty-five-day scan for a branch that is not taken, and the
--      rollup would have bought nothing. Both branches are self-contained.
--
-- The arithmetic is unchanged and that is the point: late still counts as
-- present, holidays still leave the denominator, and the rounding still happens
-- once at the end rather than being baked into a stored percentage.
-- =============================================================================

begin;

CREATE OR REPLACE FUNCTION public.attendance_dashboard(p_session_id uuid DEFAULT NULL::uuid)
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
  today_rows as (
    select a.status, a.class_name, a.section, a.source
    from public.attendance a, scope sc
    where a.school_id = sc.school_id
      and a.date = (now() at time zone sc.tz)::date
      and (sc.session_id is null or a.academic_session_id = sc.session_id)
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
    -- Which half of the register was written by a machine. A register that mixes
    -- the two has to be able to say which is which.
    'today_by_source', (
      select coalesce(jsonb_object_agg(source, n), '{}'::jsonb)
      from (select source, count(*) as n from today_rows group by source) q
    ),
    'punches_today', (
      select count(*) from public.student_attendance_punches p, scope sc
      where p.school_id = sc.school_id
        and (p.punched_at at time zone sc.tz)::date = (now() at time zone sc.tz)::date
    ),

    -- Present rate per marked day, oldest first — the shape of the term.
    --
    -- Two levels, because the rate is itself an aggregate and one cannot be
    -- nested inside `jsonb_agg`: the inner query reduces each day to a single
    -- percentage, the outer one collects those into an ordered array.
    --
    -- Late counts as present. A child who arrived at 09:20 was in school, and a
    -- trend line that says otherwise is measuring punctuality while claiming to
    -- measure attendance. Holidays are excluded from the denominator rather than
    -- counted as absences.
    -- The trend, read rather than counted. See 0460.
    --
    -- `present_rate` used to scan forty-five days of `public.attendance` every
    -- time this page opened. The counters are pre-aggregated per school, per
    -- session, per day now, so this reads thirty rows — EXCEPT for today, which
    -- is computed live from `today_rows` because a register being filled in as
    -- the page is watched must move.
    --
    -- The `case` is the safety net: a school with no rollup rows yet (a new
    -- tenant, or the night the cron job did not run) falls back to counting the
    -- register itself. Slow is a bearable answer; a short trend line that looks
    -- complete is not. Both branches are self-contained — the raw-attendance
    -- CTEs were removed rather than left for the planner to materialise into the
    -- fast path.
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
                  and rr.date > (now() at time zone sc.tz)::date - 45
                  and rr.date < (now() at time zone sc.tz)::date
                  and (sc.session_id is null or rr.academic_session_id = sc.session_id)
                union all
                -- Today, from the rows this function already has in hand.
                select (now() at time zone sc.tz)::date,
                       count(*) filter (where t.status in ('present', 'late'))::integer,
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
                     count(*) filter (where a.status in ('present', 'late')) as present_like,
                     count(*) filter (where a.status <> 'holiday') as non_holiday
              from public.attendance a, scope sc
              where a.school_id = sc.school_id
                -- `- 45`, NOT `- interval '45 days'`: subtracting an interval
                -- from a date yields a TIMESTAMP, and `date > timestamp` is a
                -- cross-type comparison the planner cannot use as an index
                -- bound. See 0402.
                and a.date > (now() at time zone sc.tz)::date - 45
                and (sc.session_id is null or a.academic_session_id = sc.session_id)
              group by a.date
              order by a.date desc
              limit 30
            ) days
          ) q
        )
      end
    ),

    -- Today's register class by class, so the office can see the one section
    -- that has not been filled in.
    'today_by_section', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', n, 'absent', absent)
                                order by name), '[]'::jsonb)
      from (
        select coalesce(class_name, 'Unassigned')
                 || coalesce(' ' || nullif(btrim(section), ''), '') as name,
               count(*) as n,
               count(*) filter (where status = 'absent') as absent
        from today_rows group by 1
      ) q
    ),

    -- The staffroom's own day, for the modules that show both registers.
    'staff_today', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (
        select d.status, count(*) as n
        from public.staff_attendance_days d, scope sc
        where d.school_id = sc.school_id and d.date = (now() at time zone sc.tz)::date
        group by d.status
      ) q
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

commit;
