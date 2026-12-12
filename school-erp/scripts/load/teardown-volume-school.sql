-- Removes the Session D volume school and every login it minted.
--
--   export PATH="/usr/local/opt/libpq/bin:$PATH"
--   psql "$PGURL" -v ON_ERROR_STOP=1 -f scripts/load/teardown-volume-school.sql
--   psql "$PGURL" -v ON_ERROR_STOP=1 -v code=LOADTEST -f scripts/load/teardown-volume-school.sql
--
-- Safe to run when there is nothing to remove. This is the same block that opens
-- seed-volume-school.sql — kept here as well so the fixture can be taken away
-- without re-reading the seeder, which is what you want at 2am when the load test
-- is over and the database needs to be small again.

\set ON_ERROR_STOP on

\if :{?code}
\else
  \set code LOAD25
\endif

set statement_timeout = 0;

-- The one setting that makes this script able to run when you most need it.
--
-- Supabase flips `default_transaction_read_only` on when the instance fills its
-- disk, and a fixture like this one is exactly what fills it: 8,000 students
-- with a year of attendance took the database from 86 MB to 690 MB and tripped
-- it. In that state every write in the project is refused —
--
--   ERROR: cannot execute INSERT in a read-only transaction
--
-- — including the ones GoTrue makes, so sign-in fails project-wide with
-- "Database error granting user" and it looks like the auth stack is broken
-- rather than like the disk is full. Turning it off for this session is the
-- documented way back: the whole point is to let you delete your way under the
-- limit again. It is a session-local override and changes nothing permanently.
set default_transaction_read_only = 'off';

\timing on

\echo ''
\echo '── what is about to go'
select
  (select count(*) from public.students   st join public.schools s on s.id=st.school_id where s.code=:'code') as students,
  (select count(*) from public.attendance a  join public.schools s on s.id=a.school_id  where s.code=:'code') as attendance,
  (select count(*) from auth.users where email like '%@load25.test')                                          as logins,
  pg_size_pretty(pg_database_size(current_database()))                                                        as db_size_before;

-- ── The order here is the whole script ──────────────────────────────────────
--
-- The tenant's data goes first and the logins go last. Doing it the other way
-- round — which reads more naturally, and is what this script did at first —
-- takes over half an hour and has to be killed:
--
--   auth.users delete → cascades public.profiles
--                     → SET NULL on students.profile_id and guardians.profile_id
--                     → fires trg_sync_section_chat_group_on_student and the
--                       three profile triggers, 24,000 times
--
-- Purging the school first means students and guardians are already gone, so
-- deleting the logins cascades into profiles and stops there.
--
-- profiles.role_id still has to be cleared before the school goes, though.
-- It is ON DELETE SET NULL, but iam.recompile_from_assignments() updates those
-- same profiles inside the very same statement and the FK is re-checked while
-- role_id still points at a role the cascade has already taken:
--
--   ERROR: insert or update on table "profiles" violates foreign key constraint
--          "profiles_role_id_fkey"
--   CONTEXT: PL/pgSQL function public.purge_school(uuid)
--
-- And it has to be done a few thousand rows at a time, because of the ceiling
-- that governs every bulk write to `profiles` in this database:
--
--   iam.compile_user() takes pg_advisory_xact_lock() once per profile, and an
--   advisory *transaction* lock is held to the end of the transaction. So the
--   number of locks a statement needs grows with the number of profiles it
--   touches, and somewhere past a few thousand it runs the server out of them:
--
--     ERROR: out of shared memory
--     HINT:  You might need to increase "max_locks_per_transaction"
--     CONTEXT: SELECT pg_advisory_xact_lock(...) in iam.compile_user(uuid)
--
-- This is not a property of the fixture. Any statement that touches every
-- profile of a large school meets it.
-- The profile is detached from the school entirely, not just from its role, and
-- for the same reason. purge_school() is ON DELETE SET NULL into
-- profiles.school_id, which means ONE statement touching every profile of the
-- school — and it dies on the same ceiling, from inside purge_school() where
-- there is nothing to be done about it:
--
--   ERROR: out of shared memory
--   CONTEXT: SELECT pg_advisory_xact_lock(...) in iam.compile_user(uuid)
--            ... in public.purge_school(uuid)
--
-- Detaching them here, a few thousand at a time, leaves purge_school() with
-- nothing left to set null. The logins are still found afterwards by email, not
-- by school, which is the other reason the @load25.test domain exists.
create or replace function pg_temp.detach_profiles_batch(p_code text, p_limit integer)
returns bigint
language plpgsql
as $fn$
declare
  v_rows bigint;
begin
  update public.profiles
     set role_id = null, school_id = null
   where id in (
     select pr.id from public.profiles pr
      join public.schools s on s.id = pr.school_id and s.code = p_code
     limit p_limit);
  get diagnostics v_rows = row_count;
  return v_rows;
end
$fn$;

select format('select pg_temp.detach_profiles_batch(%L, 2000) as detached_%s', :'code', b)
  from generate_series(1, greatest(1, ceil((
         select count(*) from public.profiles pr
          join public.schools s on s.id = pr.school_id and s.code = :'code'
       ) / 2000.0)::int)) as b
\gexec

-- And the exams are re-opened, because guard_exam_marks_locked() refuses *any*
-- write to the marks of an exam whose status is 'locked' or 'published' —
-- including the DELETE that the school cascade issues:
--
--   ERROR: Marks for this exam are published and cannot be changed.
--   CONTEXT: SQL statement "DELETE FROM ONLY public.exam_marks WHERE ..."
--            PL/pgSQL function public.purge_school(uuid)
--
-- This is not specific to the fixture. Any real tenant that has ever published
-- an exam cannot be purged until its exams are re-opened, and purge_school()
-- does not do it. Worth fixing there; worked around here.
update public.exams e
   set status = 'draft'
  from public.schools s
 where s.id = e.school_id and s.code = :'code'
   and e.status in ('locked', 'published');

-- The attendance rows go on their own, before the school. They are the bulk of
-- the fixture — 1.17 million of them — and `attendance` carries no delete
-- trigger, so removing them here is a straight index-driven delete per partition
-- rather than another million rows inside purge_school()'s single statement.
delete from public.attendance a
 using public.schools s
 where s.id = a.school_id and s.code = :'code';

-- purge_school() sets the transaction-local guard that the tenant delete rules
-- look for. A plain DELETE on `schools` is refused without it.
select public.purge_school(id) as purged
  from public.schools where code = :'code';

-- And now the logins, with the tenant already gone so nothing cascades beyond
-- `profiles`. Batched anyway: 24,150 rows in one statement is one very long
-- transaction, and a delete that has to be killed half way through has done
-- nothing at all.
create or replace function pg_temp.drop_logins_batch(p_limit integer)
returns bigint
language plpgsql
as $fn$
declare
  v_rows bigint;
begin
  delete from auth.users
   where id in (select id from auth.users where email like '%@load25.test' limit p_limit);
  get diagnostics v_rows = row_count;
  return v_rows;
end
$fn$;

select format('select pg_temp.drop_logins_batch(2000) as logins_dropped_%s', b)
  from generate_series(1, ceil((select count(*) from auth.users where email like '%@load25.test') / 2000.0)::int) as b
\gexec

-- auth.identities is ON DELETE CASCADE from auth.users, so the batches above
-- took them. This catches any left by a run that was interrupted.
delete from auth.identities where email like '%@load25.test';

\echo ''
\echo '── what is left'
select
  (select count(*) from public.schools where code = :'code')          as schools_remaining,
  (select count(*) from auth.users where email like '%@load25.test')  as logins_remaining,
  pg_size_pretty(pg_database_size(current_database()))                as db_size_after;

-- The space a million dead rows leave behind is not returned to the filesystem
-- by DELETE alone, and the partitions this fixture filled are the biggest
-- relations in the database. VACUUM cannot run inside a transaction block, so it
-- is left as the one thing to run by hand afterwards:
--
--   vacuum (analyze) public.attendance;
\echo ''
\echo 'Now run:  vacuum (analyze) public.attendance;'
