-- =============================================================================
-- Demo attendance for DEMO01 (Greenwood International School)
--
-- Fills the attendance module with a coherent five-month story so every report
-- under /attendance/reports has something real to show. Re-runnable: the
-- student range is deleted and rebuilt, and the device/enrolment rows are
-- upserted.
--
-- ── What it deliberately builds in ────────────────────────────────────────
-- Reports are only judgeable when the data can FAIL. Uniform 95% attendance
-- proves nothing about a shortage report. So this fixture plants, on purpose:
--
--   * a dozen chronic absentees under 75%          -> Shortage report
--   * runs of four consecutive absences in August  -> Irregular report
--   * a handful of children who never missed a day -> Full Attendance
--   * two class-sections with missing register days-> Register Not Marked
--   * terminals arriving on 1 July, seniors only   -> Manual vs Biometric
--   * arrival times spread across a cut-off        -> Late Comers
--   * one silent terminal and one never seen       -> Terminal Activity
--   * PINs for seniors only                        -> Biometric Enrolment Gap
--
-- ── Two things that will bite whoever edits this ──────────────────────────
-- 1. `generate_series('2026-04-01'::date, …)` yields TIMESTAMPTZ, not date.
--    Left uncast, `day + time '07:50' AT TIME ZONE 'Asia/Kolkata'` converts a
--    value that is already absolute and every punch lands 5h30m late. Hence
--    the `::date` on the series.
-- 2. The window is inside the academic session (2026-04-01 .. 2027-03-31).
--    March 2026 is left empty on purpose — the six-month trend then shows one
--    blank column, which is what a month nobody marked is supposed to look
--    like.
--
-- Run with:  supabase db query --remote -f scripts/seed-attendance-demo.sql
-- Tear down: see scripts/seed-attendance-demo-teardown.sql
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. Students — five months of register, 1 Apr to 31 Aug 2026
-- -----------------------------------------------------------------------------

delete from public.attendance a
 using public.schools s
 where s.id = a.school_id
   and s.code = 'DEMO01'
   and a.date between '2026-04-01' and '2026-08-31';

with school as (
  select id from public.schools where code = 'DEMO01'
),
sess as (
  select a.id from public.academic_sessions a, school s
   where a.school_id = s.id and a.name = '2026-2027'
),
roster as (
  select st.id, st.class_name, st.section,
         row_number() over (order by st.class_name, st.section, st.first_name, st.id) as n
    from public.students st, school s
   where st.school_id = s.id and st.status = 'active' and st.promoted = false
),
cal as (
  select d::date                                      as day,
         extract(isodow from d)::int                  as dow,
         ((extract(day from d)::int - 1) / 7)::int + 1 as week_of_month
    from generate_series('2026-04-01'::date, '2026-08-31'::date, '1 day') d
),
-- Sunday is a holiday; so are the 2nd and 4th Saturdays. Every other Saturday
-- is simply not marked, which is what gives the register genuinely blank
-- columns rather than a wall of ticks.
day_kind as (
  select day, dow,
         case
           when dow = 7 then 'holiday'
           when dow = 6 and week_of_month in (2, 4) then 'holiday'
           when dow = 6 then 'skip'
           else 'teaching'
         end as kind
    from cal
),
-- Two class-sections that forgot to mark the register on some August days.
gaps as (
  select * from (values
    ('Grade 7',  'A', '2026-08-10'::date),
    ('Grade 7',  'A', '2026-08-11'::date),
    ('Grade 7',  'A', '2026-08-12'::date),
    ('Nursery',  'B', '2026-08-04'::date),
    ('Nursery',  'B', '2026-08-05'::date),
    ('Nursery',  'B', '2026-08-06'::date),
    ('Nursery',  'B', '2026-08-18'::date),
    ('Nursery',  'B', '2026-08-19'::date)
  ) as g(class_name, section, day)
),
grid as (
  select r.id as student_id, r.class_name, r.section, r.n,
         k.day, k.kind,
         -- Stable across runs, so re-seeding does not reshuffle who is a
         -- defaulter and invalidate a screenshot taken an hour ago.
         abs(hashtext(r.id::text || k.day::text)) % 100 as roll
    from roster r
    cross join day_kind k
   where k.kind <> 'skip'
     and not exists (
       select 1 from gaps g
        where g.class_name = r.class_name and g.section = r.section and g.day = k.day
     )
),
marked as (
  select g.*,
         case
           when g.kind = 'holiday' then 'holiday'
           -- A forced run of four consecutive absences, for the Irregular report.
           when g.n % 23 = 5 and g.day between '2026-08-17' and '2026-08-20' then 'absent'
           -- Never missed a day.
           when g.n % 17 = 3 then 'present'
           -- Chronic absentees: lands them around 62%, well under any threshold.
           when g.n % 12 = 0 then
             case when g.roll < 32 then 'absent'
                  when g.roll < 38 then 'leave'
                  when g.roll < 44 then 'late'
                  else 'present' end
           -- Everybody else: about 93%.
           else
             case when g.roll < 5  then 'absent'
                  when g.roll < 7  then 'leave'
                  when g.roll < 12 then 'late'
                  else 'present' end
         end as status,
         -- The terminals went in on 1 July, and only on the senior block.
         case
           when g.day >= '2026-07-01'
            and g.class_name in ('Grade 6','Grade 7','Grade 8','Grade 9','Grade 10')
           then 'device' else 'manual'
         end as source
    from grid g
)
insert into public.attendance
  (school_id, academic_session_id, student_id, class_name, section,
   date, status, source, first_in, last_out, punches)
select (select id from school),
       (select id from sess),
       m.student_id, m.class_name, m.section, m.day, m.status, m.source,
       /*
        * first_in / last_out are written directly here, which the column
        * comment rightly says never happens in the running app — a trigger
        * maintains them from `student_attendance_punches`. This fixture has no
        * punches behind them; they exist so the Late Comers report has arrival
        * times to show. Do not copy this into application code.
        */
       case when m.source = 'device' and m.status in ('present','late')
            then ((m.day + case when m.status = 'late' then time '09:05' else time '07:50' end)
                    at time zone 'Asia/Kolkata')
                 + (interval '1 minute' * (m.roll % case when m.status = 'late' then 35 else 40 end))
       end,
       case when m.source = 'device' and m.status in ('present','late')
            then ((m.day + time '15:30') at time zone 'Asia/Kolkata')
                 + (interval '1 minute' * (m.roll % 25))
       end,
       case when m.source = 'device' and m.status in ('present','late') then 2 else 0 end
  from marked m;

-- -----------------------------------------------------------------------------
-- 2. Staff — extend the existing August month back to April
--
-- Additive rather than a rebuild: `staff_attendance_punches` references these
-- rows by `day_id`, and August already carries the hand-made punch timeline
-- for Anita Joshi on the 28th. Deleting August to reseed it would take that
-- timeline with it.
-- -----------------------------------------------------------------------------

with school as (
  select id from public.schools where code = 'DEMO01'
),
-- The same ten the August fixture used: Suresh Patil and Vikram Rao are left
-- out on purpose, so "Never recorded" has something to find.
roster as (
  select sf.id, row_number() over (order by sf.first_name, sf.id) as n
    from public.staff sf, school s
   where sf.school_id = s.id and sf.status = 'active'
     and sf.first_name not in ('Suresh', 'Vikram')
   order by sf.first_name, sf.id
   limit 10
),
cal as (
  select d::date as day, extract(isodow from d)::int as dow
    from generate_series('2026-04-01'::date, '2026-07-31'::date, '1 day') d
),
grid as (
  select r.id as staff_id, r.n, c.day, c.dow,
         abs(hashtext(r.id::text || c.day::text)) % 100 as roll
    from roster r cross join cal c
)
insert into public.staff_attendance_days
  (school_id, staff_id, date, status, first_in, last_out, punches)
select (select id from school), g.staff_id, g.day,
       case when g.dow = 7 then 'holiday'
            when g.roll < 6  then 'absent'
            when g.roll < 11 then 'leave'
            else 'present' end,
       case when g.dow <> 7 and g.roll >= 11
            then ((g.day + time '08:35') at time zone 'Asia/Kolkata')
                 + (interval '1 minute' * (g.roll % 30))
       end,
       case when g.dow <> 7 and g.roll >= 11
            then ((g.day + time '16:20') at time zone 'Asia/Kolkata')
                 + (interval '1 minute' * (g.roll % 35))
       end,
       case when g.dow <> 7 and g.roll >= 11 then 2 else 0 end
  from grid g
on conflict do nothing;

-- -----------------------------------------------------------------------------
-- 3. Three terminals on the wall, in three different states of health
-- -----------------------------------------------------------------------------

insert into public.biometric_devices
  (school_id, serial_no, label, secret, is_active, last_seen_at, last_punch_at,
   punch_count, device_name, firmware, user_count, fingerprint_count, face_count,
   realtime, poll_seconds)
select (select id from public.schools where code = 'DEMO01'),
       d.serial, d.label, 'demo-secret', d.active,
       d.seen, d.punch, d.count, d.model, d.firmware, d.users, d.fingers, d.faces,
       d.realtime, d.poll
  from (values
    -- Healthy: spoke this morning.
    ('GWD-MAINGATE-01', 'Main Gate',  true,
     now() - interval '2 hours', now() - interval '3 hours', 18432,
     'iClock680', 'Ver 6.60 Aug 12 2024', 156, 289, 74, true, 10),
    -- Alive but ignored: nothing since mid-August. This is the row the
    -- Terminal Activity report exists to surface.
    ('GWD-SENIOR-02',  'Senior Block', true,
     timestamptz '2026-08-14 09:12+05:30', timestamptz '2026-08-14 09:11+05:30', 4187,
     'iClock680', 'Ver 6.60 Aug 12 2024', 64, 121, 0, false, 30),
    -- Registered but never plugged in: nulls, not zeroes.
    ('GWD-BACKGATE-03', 'Back Gate', false,
     null, null, 0, null, null, null, null, null, false, 60)
  ) as d(serial, label, active, seen, punch, count, model, firmware,
         users, fingers, faces, realtime, poll)
on conflict (serial_no) do nothing;

-- -----------------------------------------------------------------------------
-- 4. Device PINs for the senior block only
--
-- Deliberately partial. A school that has enrolled everybody has no enrolment
-- gap to report, and the gap is the whole point of that screen. Staff PINs are
-- 1-12, so students start at 1000.
-- -----------------------------------------------------------------------------

insert into public.biometric_enrolments (school_id, student_id, device_pin)
select st.school_id, st.id,
       (999 + row_number() over (order by st.class_name, st.section, st.first_name, st.id))::text
  from public.students st
  join public.schools s on s.id = st.school_id
 where s.code = 'DEMO01'
   and st.status = 'active' and st.promoted = false
   and st.class_name in ('Grade 6','Grade 7','Grade 8','Grade 9','Grade 10')
on conflict (school_id, device_pin) do nothing;
