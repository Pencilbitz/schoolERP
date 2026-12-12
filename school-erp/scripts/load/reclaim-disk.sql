-- Give the filesystem back what the volume fixture borrowed.
--
--   export PATH="/usr/local/opt/libpq/bin:$PATH"
--   psql "$PGURL" -f scripts/load/reclaim-disk.sql
--
-- DELETE does not shrink a table. It marks rows dead; plain VACUUM then marks
-- that space reusable *by that table*, and the file on disk stays exactly as big
-- as it ever got. After scripts/load/teardown-volume-school.sql has removed the
-- fixture the database still reads 748 MB against 86 MB of live data, and on a
-- small instance that is the difference between working and read-only.
--
-- VACUUM FULL rewrites each table into a new file and drops the old one, which
-- is the only thing that returns the space. The costs are real and worth knowing
-- before running it:
--
--   * It takes an ACCESS EXCLUSIVE lock. Anything reading that table waits.
--   * It needs room for a second copy of the table while it works.
--
-- Both are fine on a development database after a load test. Neither is fine on
-- a live one in the middle of a school day.
--
-- Run it AFTER the teardown, not instead of it: on a table still full of live
-- rows this rewrites all of them and frees nothing.

\set ON_ERROR_STOP on

-- VACUUM FULL on a 75 MB partition does not fit in the 2-minute default, and
-- this has to be a file rather than a series of -c flags precisely so this SET
-- survives into the statements below. Each -c is its own session; this is one.
set statement_timeout = 0;

\timing on

\echo ''
\echo '── before'
select pg_size_pretty(pg_database_size(current_database())) as db_size;

select n.nspname || '.' || c.relname as rel,
       pg_size_pretty(pg_total_relation_size(c.oid)) as total,
       c.reltuples::bigint as live_rows
  from pg_class c join pg_namespace n on n.oid = c.relnamespace
 where c.relkind = 'r' and n.nspname in ('public', 'part', 'auth')
 order by pg_total_relation_size(c.oid) desc
 limit 10;

\echo ''
\echo '── rewriting the tables the fixture inflated'

-- The partitions are named one by one rather than as `vacuum full attendance`,
-- because VACUUM FULL on the partitioned parent locks every partition at once —
-- including the months this fixture never touched.
vacuum full part.attendance_2026_04;
vacuum full part.attendance_2026_05;
vacuum full part.attendance_2026_06;
vacuum full part.attendance_2026_07;
vacuum full part.attendance_2026_08;
vacuum full part.attendance_2026_09;

-- Not attendance, but inflated by the same run: every student insert fired
-- trg_sync_section_chat_group_on_student, and every profile carried four more
-- triggers of its own.
vacuum full public.conversation_participants;
vacuum full public.students;
vacuum full public.guardians;
vacuum full public.guardian_students;
vacuum full public.exam_marks;
vacuum full public.profiles;
vacuum full auth.users;
vacuum full auth.identities;

analyze public.attendance;
analyze public.profiles;
analyze public.students;

\echo ''
\echo '── after'
select pg_size_pretty(pg_database_size(current_database())) as db_size;
