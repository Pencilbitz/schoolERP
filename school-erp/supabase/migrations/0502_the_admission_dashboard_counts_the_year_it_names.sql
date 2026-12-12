-- =============================================================================
-- 0502 — The admission dashboard counts the year it names
--
-- Every panel on `/admission/dashboard` is scoped to one academic session. The
-- header says so, the hero says so ("Enquiries taken for 2026-2027"), and the
-- funnel, the sources, the classes and the outcomes all obey it.
--
-- One panel did not: `by_month`, which the page draws as **"Enquiries through
-- the year — when the season actually happened"**. It was the last twelve
-- CALENDAR months, ending this month, and that is not a year the school has.
--
-- Greenwood makes the size of it plain. Its session runs 2026-04-01 to
-- 2027-03-31 and every one of its 26 enquiries was taken in August 2026. The
-- chart drew October 2025 to September 2026 — so:
--
--   • six columns (Oct 2025 – Mar 2026) sat BEFORE the session began and could
--     never hold anything, because the rows are filtered to the session;
--   • six months OF the session (Oct 2026 – Mar 2027) were not drawn at all;
--   • and the panel titled "through the year" was showing half of one year and
--     half of another.
--
-- A school reading it would conclude its admission season had a six-month dead
-- stretch at the start. It did not. The window was wrong.
--
-- ── What it does now ───────────────────────────────────────────────────────
-- The months run from the session's own `start_date` to its `end_date`, capped
-- at the current month so a year in progress does not trail a row of zeros
-- into a future nobody has lived yet. A session with no dates on it — which is
-- allowed — keeps the rolling twelve months, because twelve months of
-- something is a better answer than one month of nothing.
--
-- ── `season` is returned alongside, so the page can say what it counted ────
-- The RPC does not receive the session the page chose; it receives a nullable
-- id and COALESCES to the active session. So the page and the function could
-- disagree about which year is on screen, and the page would state its own
-- answer over the function's figures. It now gets told: `season` carries the
-- id, the name and the window actually counted, and the dashboard prints that
-- rather than what it guessed.
--
-- ── Sources are spelled the way the rest of the product spells them ───────
-- `initcap(source)` turned `social-media` into "Social-Media" and `walk-in`
-- into "Walk-In". The admission desk has drawn the same column as "Social
-- Media" and "Walk In" since `sourceLabel()` was written, and the reports were
-- moved onto that function precisely so one office would stop seeing two
-- spellings of one source. The dashboard was the third reader, and it was
-- disagreeing with both. Hyphens and underscores become spaces here too.
-- =============================================================================

create or replace function public.admission_dashboard(p_session_id uuid default null)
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
    select sc.school_id, sc.session_id, sc.tz,
           s.name       as session_name,
           s.start_date as starts_on,
           s.end_date   as ends_on
    from scope sc
    left join public.academic_sessions s
      on s.id = sc.session_id and s.school_id = sc.school_id
  ),
  enquiries as (
    select e.id, e.status, e.outcome, e.source, e.class_applied, e.class_id,
           e.submitted_online, e.student_id,
           to_char((e.created_at at time zone se.tz), 'YYYY-MM') as ym
    from public.admission_enquiries e, season se
    where e.school_id = se.school_id
      and (se.session_id is null or e.academic_session_id = se.session_id)
  ),
  /*
   * The window the chart covers.
   *
   * The session's own year, ending no later than the month we are standing in
   * — a school in September does not want six empty columns for a spring it
   * has not reached. A session with no dates falls back to the rolling twelve
   * months this function always drew.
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
  ),
  -- The latest planned follow-up per enquiry. An enquiry with three calls booked
  -- is one thing to chase, not three.
  followups as (
    select f.enquiry_id, max(f.next_followup_date) as due
    from public.admission_enquiry_followups f, season se
    where f.school_id = se.school_id and f.next_followup_date is not null
    group by f.enquiry_id
  )
  select jsonb_build_object(
    'total',     (select count(*) from enquiries),
    'online',    (select count(*) from enquiries where submitted_online),
    'converted', (select count(*) from enquiries where student_id is not null),

    /*
     * What was actually counted, so the page states the function's answer
     * rather than its own guess at it.
     */
    'season', (
      select jsonb_build_object(
        'session_id', se.session_id,
        'name',       se.session_name,
        'starts_on',  se.starts_on,
        'ends_on',    se.ends_on,
        'from_month', to_char((select from_month from window_months), 'YYYY-MM'),
        'to_month',   to_char((select to_month   from window_months), 'YYYY-MM'))
      from season se
    ),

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
                    -- The spelling `sourceLabel()` uses on the desk and in the
                    -- reports: separators become spaces before the words are
                    -- capitalised, so `social-media` reads "Social Media" and
                    -- not "Social-Media".
                    else initcap(replace(replace(btrim(source), '-', ' '), '_', ' '))
               end as name,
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
      select count(*) from followups f, season se
      where f.due = (now() at time zone se.tz)::date
        and f.enquiry_id in (select id from enquiries)
    ),
    'followups_overdue', (
      select count(*) from followups f, season se
      where f.due < (now() at time zone se.tz)::date
        and f.enquiry_id in (select id from enquiries)
    ),

    -- Capacity, where a school has published it. `admission_seat_matrix` is a
    -- set-returning function rather than a table, and it does its own session
    -- scoping — hence the LATERAL, which is what lets it take the session id
    -- resolved above. One row per class-section, or one per class where no
    -- section is named, so summing capacity does not double count.
    --
    -- Untouched by this migration, and named here because it very nearly was:
    -- a hand-rolled `sum(classes.total_capacity)` looks like the same figure
    -- and is not. It double counts a class with sections, it does not clamp an
    -- over-subscribed one, and on Greenwood it answered 520 where the matrix
    -- answers 920.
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
      from season se, lateral public.admission_seat_matrix(se.session_id) sm
    )
  )
$function$;

comment on function public.admission_dashboard(uuid) is
  'Season figures for /admission/dashboard. by_month follows the session''s own '
  'year rather than the last twelve calendar months, and `season` says which '
  'window was counted — see 0502.';
