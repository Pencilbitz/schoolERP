-- =============================================================================
-- 0092 — MODULE DASHBOARD AGGREGATES.
--
-- One read-only function per module, each answering the whole of that module's
-- overview screen in a single round trip.
--
-- ── Why these are in SQL at all ──────────────────────────────────────────────
-- PostgREST caps a response at `max_rows = 1000` (supabase/config.toml). A page
-- that fetches `select amount from fee_receipts` and adds it up in JavaScript is
-- therefore right until the school raises its 1001st receipt and quietly wrong
-- from then on, with no error to notice — the exact trap the fees landing page
-- was rescued from by moving its total into `dashboard_stats`. Every figure on
-- the nine dashboards is a sum or a count over a table that grows without limit
-- (receipts, attendance, marks, enquiries), so every one of them is computed
-- here.
--
-- ── SECURITY INVOKER, deliberately ──────────────────────────────────────────
-- `dashboard_stats` is SECURITY DEFINER and so counts every student in the
-- school regardless of who is asking. These are not. They run as the caller, so
-- row-level security narrows them exactly as it narrows the module's own list
-- screens — a class teacher's attendance dashboard covers their sections and no
-- others, for the same reason and by the same mechanism as their register. The
-- explicit `school_id = current_school_id()` filters are belt and braces, and
-- they let the planner use the tenant indexes rather than filtering after RLS.
--
-- ── The school's own day ────────────────────────────────────────────────────
-- Every date bucket is resolved in the school's timezone, not the server's. A
-- receipt raised at 03:00 in Kolkata is UTC's yesterday, and a "collected today"
-- figure that disagrees with the cash in the drawer is worse than no figure. The
-- timezone comes from `school_settings.timezone` and falls back to Asia/Kolkata,
-- which is that column's own default.
--
-- Every function returns a single `jsonb` object, and every list inside one is a
-- `jsonb` array of `{name/label, value}` so the dashboard components can take
-- them without a per-module adapter.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- Fees — what has come in, how, from which class, and what is still on demand.
-- -----------------------------------------------------------------------------
create or replace function public.fees_dashboard(p_session_id uuid default null)
returns jsonb language sql stable set search_path = public as $$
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
  live as (
    select r.amount,
           r.fine_amount,
           r.payment_mode,
           r.class_id,
           to_char((r.created_at at time zone sc.tz), 'YYYY-MM') as ym,
           ((r.created_at at time zone sc.tz)::date
              = (now() at time zone sc.tz)::date) as is_today
    from public.fee_receipts r, scope sc
    where r.school_id = sc.school_id
      and r.deleted_at is null
      and (sc.session_id is null or r.academic_session_id = sc.session_id)
  ),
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
    'collected',      (select coalesce(sum(amount), 0) from live),
    'receipts',       (select count(*) from live),
    'fines',          (select coalesce(sum(fine_amount), 0) from live),
    'today',          (select coalesce(sum(amount), 0) from live where is_today),
    'today_receipts', (select count(*) from live where is_today),

    -- Cancelled receipts are kept for the audit trail, so they are counted
    -- separately rather than being absent from the total and nowhere else.
    'cancelled', (
      select count(*) from public.fee_receipts r, scope sc
      where r.school_id = sc.school_id and r.deleted_at is not null
        and (sc.session_id is null or r.academic_session_id = sc.session_id)
    ),
    'cancelled_amount', (
      select coalesce(sum(r.amount), 0) from public.fee_receipts r, scope sc
      where r.school_id = sc.school_id and r.deleted_at is not null
        and (sc.session_id is null or r.academic_session_id = sc.session_id)
    ),

    'by_month', (
      select coalesce(
        jsonb_agg(jsonb_build_object('label', mo.label, 'value', coalesce(t.amount, 0))
                  order by mo.month_start), '[]'::jsonb)
      from months mo
      left join (select ym, sum(amount) as amount from live group by ym) t on t.ym = mo.ym
    ),
    'by_mode', (
      select coalesce(jsonb_agg(jsonb_build_object('name', payment_mode, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (select payment_mode, sum(amount) as total from live group by payment_mode) q
    ),
    'by_class', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (
        select coalesce(c.name, 'Applicants') as name, sum(l.amount) as total
        from live l left join public.classes c on c.id = l.class_id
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
$$;

grant execute on function public.fees_dashboard(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Students — the roll, how it is distributed, and who is leaving.
-- -----------------------------------------------------------------------------
create or replace function public.students_dashboard(p_session_id uuid default null)
returns jsonb language sql stable set search_path = public as $$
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
  roll as (
    select st.id, st.gender, st.class_name, st.section, st.class_id, st.login_enabled,
           st.roll_no, st.fee_category_id, st.date_of_admission
    from public.students st, scope sc
    where st.school_id = sc.school_id
      and st.status = 'active'
      and not st.promoted
      and (sc.session_id is null or st.academic_session_id = sc.session_id)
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
    'total',      (select count(*) from roll),
    'with_login', (select count(*) from roll where login_enabled),
    'no_class',   (select count(*) from roll where class_id is null),
    'no_roll_no', (select count(*) from roll where roll_no is null),
    'unallocated_fee_category', (select count(*) from roll where fee_category_id is null),
    'inactive', (
      select count(*) from public.students st, scope sc
      where st.school_id = sc.school_id and st.status = 'inactive'
        and (sc.session_id is null or st.academic_session_id = sc.session_id)
    ),

    -- Gender is free text on the student record, so it is normalised here rather
    -- than trusting six spellings of "Female" to collapse on their own.
    'by_gender', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', n)
                                order by n desc), '[]'::jsonb)
      from (
        select case
                 when lower(coalesce(gender, '')) in ('m', 'male') then 'Male'
                 when lower(coalesce(gender, '')) in ('f', 'female') then 'Female'
                 when coalesce(btrim(gender), '') = '' then 'Not recorded'
                 else initcap(gender)
               end as name,
               count(*) as n
        from roll group by 1
      ) q
    ),
    -- Carries the class id, not just its name. The roll screen filters on
    -- `class_id`, so a link built from the name would put a class name where
    -- PostgREST expects a uuid — which is an error, not an empty list.
    'by_class', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'id', id, 'value', n)
                                order by sort_order, name), '[]'::jsonb)
      from (
        select coalesce(c.name, r.class_name, 'Unassigned') as name,
               max(c.id::text) as id,
               min(coalesce(c.sort_order, 9999)) as sort_order,
               count(*) as n
        from roll r left join public.classes c on c.id = r.class_id
        group by 1
      ) q
    ),
    -- Where the roll actually sits, section by section. This is the figure a
    -- registrar uses to move a child, so it keeps the class order rather than
    -- ranking by size.
    'by_section', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', n)
                                order by sort_order, name), '[]'::jsonb)
      from (
        select coalesce(c.name, r.class_name, 'Unassigned')
                 || coalesce(' ' || nullif(btrim(r.section), ''), '') as name,
               min(coalesce(c.sort_order, 9999)) as sort_order,
               count(*) as n
        from roll r left join public.classes c on c.id = r.class_id
        group by 1
      ) q
    ),
    'admissions_by_month', (
      select coalesce(
        jsonb_agg(jsonb_build_object('label', mo.label, 'value', coalesce(t.n, 0))
                  order by mo.month_start), '[]'::jsonb)
      from months mo
      left join (
        select to_char(date_of_admission, 'YYYY-MM') as ym, count(*) as n
        from roll where date_of_admission is not null group by 1
      ) t on t.ym = mo.ym
    ),
    'exits', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (
        select ex.status, count(*) as n
        from public.student_exits ex, scope sc
        where ex.school_id = sc.school_id
          and (sc.session_id is null or ex.academic_session_id = sc.session_id)
        group by ex.status
      ) q
    ),
    'siblings', (
      select count(distinct sb.student_id) from public.student_siblings sb, scope sc
      where sb.school_id = sc.school_id
    )
  )
$$;

grant execute on function public.students_dashboard(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Staff — the establishment, its logins, and who is in today.
--
-- Not session-scoped: a school's staff do not belong to an academic year.
-- -----------------------------------------------------------------------------
create or replace function public.staff_dashboard()
returns jsonb language sql stable set search_path = public as $$
  with scope as (
    select public.current_school_id() as school_id,
           coalesce((select x.timezone from public.school_settings x
                      where x.school_id = public.current_school_id()),
                    'Asia/Kolkata') as tz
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
    'today', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (
        select d.status, count(*) as n
        from public.staff_attendance_days d, scope sc
        where d.school_id = sc.school_id
          and d.date = (now() at time zone sc.tz)::date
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
$$;

grant execute on function public.staff_dashboard() to authenticated;

-- -----------------------------------------------------------------------------
-- Attendance — today, the month behind it, and which registers are still blank.
-- -----------------------------------------------------------------------------
create or replace function public.attendance_dashboard(p_session_id uuid default null)
returns jsonb language sql stable set search_path = public as $$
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
      and a.date > (now() at time zone sc.tz)::date - interval '45 days'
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
$$;

grant execute on function public.attendance_dashboard(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Admission — the pipeline, where enquiries come from, and what is overdue.
-- -----------------------------------------------------------------------------
create or replace function public.admission_dashboard(p_session_id uuid default null)
returns jsonb language sql stable set search_path = public as $$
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
  enquiries as (
    select e.id, e.status, e.outcome, e.source, e.class_applied, e.class_id,
           e.submitted_online, e.student_id,
           to_char((e.created_at at time zone sc.tz), 'YYYY-MM') as ym
    from public.admission_enquiries e, scope sc
    where e.school_id = sc.school_id
      and (sc.session_id is null or e.academic_session_id = sc.session_id)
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
  -- The latest planned follow-up per enquiry. An enquiry with three calls booked
  -- is one thing to chase, not three.
  followups as (
    select f.enquiry_id, max(f.next_followup_date) as due
    from public.admission_enquiry_followups f, scope sc
    where f.school_id = sc.school_id and f.next_followup_date is not null
    group by f.enquiry_id
  )
  select jsonb_build_object(
    'total',     (select count(*) from enquiries),
    'online',    (select count(*) from enquiries where submitted_online),
    'converted', (select count(*) from enquiries where student_id is not null),

    'by_stage', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (select status, count(*) as n from enquiries group by status) q
    ),
    'by_outcome', (
      select coalesce(jsonb_object_agg(outcome, n), '{}'::jsonb)
      from (select outcome, count(*) as n from enquiries where outcome is not null group by outcome) q
    ),
    'by_source', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', n)
                                order by n desc), '[]'::jsonb)
      from (
        select case when coalesce(btrim(source), '') = '' then 'Not recorded'
                    else initcap(source) end as name,
               count(*) as n
        from enquiries group by 1 order by 2 desc limit 8
      ) q
    ),
    'by_class', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', n)
                                order by sort_order, name), '[]'::jsonb)
      from (
        select coalesce(c.name, e.class_applied, 'Not stated') as name,
               min(coalesce(c.sort_order, 9999)) as sort_order,
               count(*) as n
        from enquiries e left join public.classes c on c.id = e.class_id
        group by 1
      ) q
    ),
    'by_month', (
      select coalesce(
        jsonb_agg(jsonb_build_object('label', mo.label, 'value', coalesce(t.n, 0))
                  order by mo.month_start), '[]'::jsonb)
      from months mo
      left join (select ym, count(*) as n from enquiries group by ym) t on t.ym = mo.ym
    ),

    -- Split, because they are two different conversations. One is today's list;
    -- the other is an apology.
    'followups_due', (
      select count(*) from followups f, scope sc
      where f.due = (now() at time zone sc.tz)::date
        and f.enquiry_id in (select id from enquiries)
    ),
    'followups_overdue', (
      select count(*) from followups f, scope sc
      where f.due < (now() at time zone sc.tz)::date
        and f.enquiry_id in (select id from enquiries)
    ),

    -- Capacity, where a school has published it. `admission_seat_matrix` is a
    -- set-returning function rather than a table, and it does its own session
    -- scoping — hence the LATERAL, which is what lets it take the session id
    -- resolved above. One row per class-section, or one per class where no
    -- section is named, so summing capacity does not double count.
    'seats', (
      select jsonb_build_object(
        'capacity', coalesce(sum(sm.capacity), 0),
        'enrolled', coalesce(sum(sm.enrolled), 0),
        'in_pipeline', coalesce(sum(sm.in_pipeline), 0),
        -- Clamped, because an over-subscribed section reports a negative and
        -- "places left" across the school must not be reduced by one class
        -- having taken four children too many.
        'available', coalesce(sum(greatest(sm.available, 0)), 0)
      )
      from scope sc, lateral public.admission_seat_matrix(sc.session_id) sm
    )
  )
$$;

grant execute on function public.admission_dashboard(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Examinations — how far mark entry has got, and how the school scored.
-- -----------------------------------------------------------------------------
create or replace function public.exams_dashboard(p_session_id uuid default null)
returns jsonb language sql stable set search_path = public as $$
  with scope as (
    select public.current_school_id() as school_id,
           coalesce(p_session_id,
                    (select s.id from public.academic_sessions s
                      where s.school_id = public.current_school_id() and s.is_active
                      limit 1)) as session_id
  ),
  exams as (
    select x.id, x.name, x.status, x.starts_on, x.published_on
    from public.exams x, scope sc
    where x.school_id = sc.school_id
      and (sc.session_id is null or x.academic_session_id = sc.session_id)
  ),
  marks as (
    select m.exam_id, m.class_subject_id, m.student_id, m.class_id,
           m.marks_obtained, m.max_marks, m.pass_marks, m.is_absent
    from public.exam_marks m, scope sc
    where m.school_id = sc.school_id
      and m.exam_id in (select id from exams)
  )
  select jsonb_build_object(
    'exams',     (select count(*) from exams),
    'marks',     (select count(*) from marks),
    'subjects',  (select count(distinct class_subject_id) from marks),
    'students',  (select count(distinct student_id) from marks),
    'absent',    (select count(*) from marks where is_absent),

    'by_status', (
      select coalesce(jsonb_object_agg(status, n), '{}'::jsonb)
      from (select status, count(*) as n from exams group by status) q
    ),

    -- Percentage rather than raw marks: `max_marks` is copied onto each row at
    -- entry precisely because it varies between subjects and between years, so
    -- the mean of the marks column would be the mean of unlike things.
    'average_percent', (
      select round(avg(100.0 * marks_obtained / nullif(max_marks, 0))::numeric, 1)
      from marks where not is_absent and marks_obtained is not null
    ),
    'pass_rate', (
      select round(
        100.0 * count(*) filter (
          where pass_marks is not null and marks_obtained >= pass_marks
        ) / greatest(count(*) filter (where pass_marks is not null), 1), 1)
      from marks where not is_absent and marks_obtained is not null
    ),

    'average_by_exam', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', avg_pc)
                                order by starts_on nulls last, name), '[]'::jsonb)
      from (
        select x.name,
               min(x.starts_on) as starts_on,
               round(avg(100.0 * m.marks_obtained / nullif(m.max_marks, 0))::numeric, 1) as avg_pc
        from exams x join marks m on m.exam_id = x.id
        where not m.is_absent and m.marks_obtained is not null
        group by x.name
        limit 8
      ) q
    ),
    'average_by_class', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', avg_pc)
                                order by sort_order, name), '[]'::jsonb)
      from (
        select coalesce(c.name, 'Unassigned') as name,
               min(coalesce(c.sort_order, 9999)) as sort_order,
               round(avg(100.0 * m.marks_obtained / nullif(m.max_marks, 0))::numeric, 1) as avg_pc
        from marks m left join public.classes c on c.id = m.class_id
        where not m.is_absent and m.marks_obtained is not null
        group by 1
      ) q
    ),

    -- Entry progress per exam, which is the figure somebody about to lock an
    -- exam actually needs.
    'entry_progress', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'name', x.name, 'status', x.status,
               'subjects', coalesce(t.subjects, 0), 'marks', coalesce(t.marks, 0))
               order by x.starts_on nulls last, x.name), '[]'::jsonb)
      from exams x
      left join (
        select exam_id, count(distinct class_subject_id) as subjects, count(*) as marks
        from marks group by exam_id
      ) t on t.exam_id = x.id
    ),
    'grade_bands', (
      select count(*) from public.grade_bands g, scope sc
      where g.school_id = sc.school_id
    )
  )
$$;

grant execute on function public.exams_dashboard(uuid) to authenticated;

-- -----------------------------------------------------------------------------
-- Inventory — what is on the shelves and what is worth chasing.
--
-- "Stock" is opening stock as last set: there is no movement ledger until
-- Procurement and Transactions land. Nothing about the shape of this function
-- changes when they do — the same columns start reflecting real activity.
-- -----------------------------------------------------------------------------
create or replace function public.inventory_dashboard()
returns jsonb language sql stable set search_path = public as $$
  with scope as (
    select public.current_school_id() as school_id
  ),
  mapped as (
    select ist.opening_qty as qty,
           ist.opening_value as value,
           coalesce(ist.reorder_level, it.reorder_level) as level,
           it.id as item_id, it.name as item_name, it.code as item_code,
           it.category_id, st.name as store_name
    -- `cross join scope`, not a comma before the joins: a comma-separated item
    -- followed by JOIN binds the JOIN to that item alone, so `it.id = ist.item_id`
    -- would be resolving `ist` from outside its own join tree.
    from public.inventory_item_stores ist
    join public.inventory_items it on it.id = ist.item_id
    join public.inventory_stores st on st.id = ist.store_id
    cross join scope sc
    where ist.school_id = sc.school_id
      and ist.is_active and it.is_active and st.is_active
  )
  select jsonb_build_object(
    'items', (
      select count(*) from public.inventory_items i, scope sc
      where i.school_id = sc.school_id and i.is_active
    ),
    'stores', (
      select count(*) from public.inventory_stores s, scope sc
      where s.school_id = sc.school_id and s.is_active
    ),
    'categories', (
      select count(*) from public.inventory_categories c, scope sc
      where c.school_id = sc.school_id and c.is_active
    ),
    'kits', (
      select count(*) from public.inventory_kits k, scope sc
      where k.school_id = sc.school_id and k.is_active
    ),
    'recipes', (
      select count(*) from public.inventory_recipes r, scope sc
      where r.school_id = sc.school_id and r.is_active
    ),
    'mapped', (select count(*) from mapped),
    'stock_value', (select coalesce(sum(value), 0) from mapped),
    -- A reorder level of zero is not a level; it is the column's default left
    -- alone, and treating it as one would report the whole catalogue as low.
    'low_stock', (select count(*) from mapped where level is not null and level > 0 and qty <= level),
    'out_of_stock', (select count(*) from mapped where qty <= 0),
    'no_reorder_level', (select count(*) from mapped where level is null or level <= 0),

    'value_by_category', (
      select coalesce(jsonb_agg(jsonb_build_object('name', name, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (
        select coalesce(c.name, 'Uncategorised') as name, sum(m.value) as total
        from mapped m left join public.inventory_categories c on c.id = m.category_id
        group by 1
      ) q
    ),
    'value_by_store', (
      select coalesce(jsonb_agg(jsonb_build_object('name', store_name, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (
        select store_name, sum(value) as total from mapped group by 1 order by 2 desc limit 8
      ) q
    ),
    'top_items', (
      select coalesce(jsonb_agg(jsonb_build_object('name', item_name, 'hint', item_code, 'value', total)
                                order by total desc), '[]'::jsonb)
      from (
        select item_name, item_code, sum(value) as total
        from mapped group by 1, 2 order by 3 desc limit 8
      ) q
    ),
    -- Most critical first: how far BELOW its level a line is, not how small the
    -- number is. Two units short of five is worse than ten short of a hundred.
    'low_stock_rows', (
      select coalesce(jsonb_agg(jsonb_build_object(
               'name', item_name, 'hint', item_code || ' · ' || store_name,
               'value', qty, 'level', level) order by qty - level), '[]'::jsonb)
      from (
        select item_name, item_code, store_name, qty, level
        from mapped
        where level is not null and level > 0 and qty <= level
        order by qty - level
        limit 8
      ) q
    )
  )
$$;

grant execute on function public.inventory_dashboard() to authenticated;

-- -----------------------------------------------------------------------------
-- Communication — what went out, on which channel, and what it cost the quota.
-- -----------------------------------------------------------------------------
create or replace function public.communication_dashboard()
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

    -- What this month has spent against what the plan allows. A school that has
    -- burnt its SMS quota needs to know before the next notice is sent, not
    -- after it silently fails.
    'usage', (
      select coalesce(jsonb_build_object(
        'sms', u.sms_count, 'email', u.email_count, 'push', u.push_count
      ), '{}'::jsonb)
      from public.tenant_usage u, scope sc
      where u.school_id = sc.school_id
        and u.period = date_trunc('month', (now() at time zone sc.tz))::date
    ),
    'quota', (
      select coalesce(jsonb_build_object('sms', p.sms_quota, 'email', p.email_quota), '{}'::jsonb)
      from public.school_subscriptions s
      join public.subscription_plans p on p.id = s.plan_id
      cross join scope sc
      where s.school_id = sc.school_id
    ),
    -- Which channels can actually deliver. A dashboard that shows a school its
    -- SMS count while no SMS provider is configured is describing a queue that
    -- will never move.
    'channels_configured', (
      select coalesce(jsonb_agg(i.kind order by i.kind), '[]'::jsonb)
      from public.school_integrations i, scope sc
      where i.school_id = sc.school_id and i.is_enabled and i.is_verified
    )
  )
$$;

grant execute on function public.communication_dashboard() to authenticated;

-- -----------------------------------------------------------------------------
-- Verification.
--
-- A do-block that only checks `pg_proc` proves the functions parse, which the
-- migration already proved by running. What it cannot prove is that they RETURN
-- something — a wrong column name inside a scalar subquery is a runtime error,
-- and the round trip is the only thing that finds it. So each one is called.
--
-- Called with no tenant context, `current_school_id()` is null, every filter
-- matches nothing and the result is a well-formed object of zeroes. That is the
-- point: it exercises every subquery without needing a school to exist.
-- -----------------------------------------------------------------------------
do $$
declare
  v jsonb;
  fn text;
begin
  foreach fn in array array[
    'fees_dashboard', 'students_dashboard', 'admission_dashboard',
    'attendance_dashboard', 'exams_dashboard'
  ] loop
    execute format('select public.%I(null::uuid)', fn) into v;
    if v is null or jsonb_typeof(v) <> 'object' then
      raise exception '0092: %(uuid) did not return a json object', fn;
    end if;
  end loop;

  foreach fn in array array['staff_dashboard', 'inventory_dashboard', 'communication_dashboard'] loop
    execute format('select public.%I()', fn) into v;
    if v is null or jsonb_typeof(v) <> 'object' then
      raise exception '0092: %() did not return a json object', fn;
    end if;
  end loop;

  raise notice '0092: all eight dashboard functions returned a json object';
end $$;
