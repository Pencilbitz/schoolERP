-- =============================================================================
-- Undo scripts/seed-attendance-demo.sql on DEMO01.
--
-- Order matters: punches reference `staff_attendance_days` by `day_id`, so the
-- punch rows go first. Student attendance and the terminals have nothing
-- pointing at them.
--
-- Run with: supabase db query --remote -f scripts/seed-attendance-demo-teardown.sql
-- =============================================================================

delete from public.biometric_enrolments be
 using public.schools s
 where s.id = be.school_id and s.code = 'DEMO01'
   and be.student_id is not null;

delete from public.biometric_devices bd
 using public.schools s
 where s.id = bd.school_id and s.code = 'DEMO01'
   and bd.serial_no in ('GWD-MAINGATE-01', 'GWD-SENIOR-02', 'GWD-BACKGATE-03');

delete from public.staff_attendance_punches p
 using public.schools s
 where s.id = p.school_id and s.code = 'DEMO01'
   and p.punched_at < timestamptz '2026-08-01 00:00+05:30';

delete from public.staff_attendance_days d
 using public.schools s
 where s.id = d.school_id and s.code = 'DEMO01'
   and d.date between '2026-04-01' and '2026-07-31';

delete from public.attendance a
 using public.schools s
 where s.id = a.school_id and s.code = 'DEMO01'
   and a.date between '2026-04-01' and '2026-08-31';
