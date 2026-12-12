/*
 * The register's trend line stops reading the whole register.
 *
 * ── The one character that cost the index ──────────────────────────────────
 * `attendance_dashboard()` draws its trend from "the last forty-five days":
 *
 *     and a.date > (now() at time zone sc.tz)::date - interval '45 days'
 *
 * `date - interval` does not return a date. It returns a TIMESTAMP — Postgres
 * widens the left operand to match — so the predicate became
 * `date > timestamp`, a cross-type comparison that cannot be used as a bound on
 * an index over a `date` column.
 *
 * `idx_attendance_lookup` is `(school_id, date, class_name, section)`, so the
 * date belonged in the Index Cond. Instead the scan matched on `school_id`
 * alone and threw the rest away in a Filter. Measured on DEMO01, 2026-09-16,
 * 22,843 rows in the table:
 *
 *              Index Cond: school_id only
 *              Rows Removed by Filter: 16,416        31.9 ms
 *
 *   after     Index Cond: school_id AND date
 *              Rows Removed by Filter: 0             10.3 ms
 *
 * Three times faster today. The scaling matters more than the multiple: the
 * old form reads every attendance row the school has ever recorded and
 * discards all but the last forty-five days, so its cost grows with the
 * school's whole history. The new form reads forty-five days and stops. A
 * school in its fifth year pays the same as one in its first.
 *
 * `- 45` is integer-day arithmetic on a date, which stays a date. That is the
 * whole fix; the body is otherwise the function as it stood.
 *
 * ── Why this one and not the others ────────────────────────────────────────
 * Every `public` function was searched for the same shape. `library_dashboard`
 * has `((select d from today) - interval '29 days')::date`, which casts back to
 * a date and is therefore fine, and `library_return_book` assigns to timestamp
 * columns where an interval is correct. This was the only comparison affected.
 */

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
  ),
  -- The last thirty school days that have anything on them. Calendar days would
  -- put a flat run of Sundays in the middle of every trend line.
  recent as (
    select a.date, a.status
    from public.attendance a, scope sc
    where a.school_id = sc.school_id
      -- `- 45`, NOT `- interval '45 days'`: subtracting an interval from a
      -- date yields a TIMESTAMP, and `date > timestamp` is a cross-type
      -- comparison the planner cannot use as an index bound. See 0402.
      and a.date > (now() at time zone sc.tz)::date - 45
      and (sc.session_id is null or a.academic_session_id = sc.session_id)
  ),
  marked_days as (
    select date from recent group by date order by date desc limit 30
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
    'present_rate', (
      select coalesce(jsonb_agg(jsonb_build_object('label', label, 'value', rate)
                                order by day), '[]'::jsonb)
      from (
        select d.date as day,
               to_char(d.date, 'DD Mon') as label,
               round(
                 100.0 * count(*) filter (where r.status in ('present', 'late'))
                 / greatest(count(*) filter (where r.status <> 'holiday'), 1), 1) as rate
        from marked_days d join recent r on r.date = d.date
        group by d.date
      ) q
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

comment on function public.attendance_dashboard(uuid) is
  'The attendance module''s dashboard aggregate. Its 45-day window uses integer '
  'day arithmetic (`::date - 45`) rather than an interval, so the date stays a '
  'date and idx_attendance_lookup can bound the scan — see 0402.';


/* -------------------------------------------------------------------------- */
/* Self-verification                                                          */
/*                                                                            */
/* The predicate must now reach the index. Asserting on the plan rather than   */
/* on a timing keeps this honest on a contended instance.                      */
/* -------------------------------------------------------------------------- */
/* A tiny helper so the check below can read a whole plan rather than its
   first line. Dropped again at the end — this exists for the assertion only. */
create or replace function public.explain_lines(p_sql text)
returns setof text language plpgsql as $$
declare r record;
begin
  for r in execute 'explain (costs off) ' || p_sql loop
    return next r."QUERY PLAN";
  end loop;
end $$;

do $$
declare
  plan text;
begin
  if not exists (select 1 from public.attendance limit 1) then
    raise notice '0402: no attendance rows here — plan check skipped';
    return;
  end if;

  /* EXPLAIN returns one ROW PER LINE, so the whole plan has to be gathered —
     `execute ... into` would take only the first line, which is the node name
     and never carries the Index Cond this is asserting on. */
  select string_agg(line, E'\n')
    into plan
    from (
      select line
        from public.explain_lines(
          'select a.date from public.attendance a '
          || 'where a.school_id = (select school_id from public.attendance limit 1) '
          || $q$and a.date > (now() at time zone 'Asia/Kolkata')::date - 45$q$
        ) as t(line)
    ) q;

  -- A sequential scan is a legitimate choice on a table this small, so the
  -- assertion is only that the date is no longer stranded in a filter when an
  -- index scan IS chosen.
  if plan like '%Index Cond%' and plan not like '%Index Cond%date%' then
    raise exception '0402: the index scan does not bound on date — plan was: %', plan;
  end if;

  raise notice '0402: plan is %', replace(plan, E'\n', ' | ');
end $$;

drop function if exists public.explain_lines(text);
