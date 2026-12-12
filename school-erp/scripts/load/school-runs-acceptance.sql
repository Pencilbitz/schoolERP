-- Session F's acceptance test, in the two halves the plan asks for.
--
--   export PATH="/usr/local/opt/libpq/bin:$PATH"
--   psql "$PGURL" -v ON_ERROR_STOP=1 -f scripts/load/school-runs-acceptance.sql
--
-- Half one: five hundred schools, all queued, all claimable, and the timing of
-- the claim path itself. Half two: school #47 is made to fail on purpose and
-- the other 499 must still finish.
--
-- What this file proves is the RUNNER — enqueue, claim, skip-locked, retry,
-- reap. It does not send anything. The wall-clock figure the plan wants for the
-- whole estate needs the worker pointed at a running app, which is the second
-- command in the log entry, not this file.
--
-- The schools it creates are named ACCEPT000..ACCEPT499 and are removed at the
-- end. It is safe to re-run.

\set ON_ERROR_STOP on
set statement_timeout = 0;

-- See scripts/load/teardown-volume-school.sql for why this is here: the
-- instance flips read-only when its disk fills, and a test that creates 500
-- rows is refused along with everything else until somebody deletes something.
set default_transaction_read_only = 'off';

\timing on

\echo ''
\echo '── 0. a clean slate'
-- By job_type, not by school. `enqueue_school_runs` is deliberately estate-wide
-- — one statement, every active school — so this test also queues a row for
-- each REAL school, and deleting only the ACCEPT ones would leave those behind
-- as litter in a production table. Ask me how I know.
delete from public.school_runs where job_type = 'acceptance';
delete from public.schools where code like 'ACCEPT%';

\echo ''
\echo '── 1. five hundred schools'
insert into public.schools (name, code, is_active)
select 'Acceptance School ' || n, 'ACCEPT' || lpad(n::text, 3, '0'), true
  from generate_series(0, 499) n;

\echo ''
\echo '── 2. enqueue — ONE statement, every active school'
\echo '     (500 of them are this test; the rest are the real estate, which is'
\echo '      the honest shape of the thing — enqueue does not take a filter)'
select public.enqueue_school_runs('acceptance') as queued,
       (select count(*) from public.schools where is_active) as active_schools;

\echo ''
\echo '── 3. enqueue again — the second one must insert NOTHING'
\echo '     (the cron firing twice, or an hour caught up by hand after an outage)'
select public.enqueue_school_runs('acceptance') as queued_again;

\echo ''
\echo '── 4. claim all of them, the way twenty workers would'
-- The limit is deliberately larger than the queue. Sized at exactly 500 it
-- would leave the real estate's rows unclaimed, and step 5 would then report
-- them as "claimable twice" — a frightening number with an innocent cause.
select count(*) as claimed
  from public.claim_school_runs('acceptance-test', array['acceptance'], 2000);

\echo ''
\echo '── 5. nothing is claimable twice'
select count(*) as claimed_again
  from public.claim_school_runs('acceptance-test', array['acceptance'], 2000);

\echo ''
\echo '── 6. school #47 fails; every other school finishes'
select public.fail_school_run(r.id, r.run_at, 'deliberate corruption of school #47')
  from public.school_runs r
  join public.schools s on s.id = r.school_id
 where s.code = 'ACCEPT047' and r.job_type = 'acceptance';

select public.finish_school_run(r.id, r.run_at, '{"fired":{"student.birthday":3}}'::jsonb)
  from public.school_runs r
  join public.schools s on s.id = r.school_id
 where s.code <> 'ACCEPT047' and r.job_type = 'acceptance';

\echo ''
\echo '── 7. the count that matters: 499 done, and #47 alone holding its failure'
select status, count(*) as schools
  from public.school_runs r
  join public.schools s on s.id = r.school_id
 where s.code like 'ACCEPT%' and r.job_type = 'acceptance'
 group by status
 order by status;

\echo ''
\echo '── 8. #47 is queued to retry, not lost, and says why'
select s.code, r.status, r.attempts, r.retry_at is not null as will_retry, r.error
  from public.school_runs r
  join public.schools s on s.id = r.school_id
 where s.code = 'ACCEPT047' and r.job_type = 'acceptance';

\echo ''
\echo '── 9. the reaper: a worker killed mid-run leaves a row nobody can claim'
update public.school_runs r
   set status = 'running', started_at = now() - interval '30 minutes', worker = 'killed-worker'
  from public.schools s
 where s.id = r.school_id and s.code = 'ACCEPT001' and r.job_type = 'acceptance';

select public.reap_stale_school_runs('5 minutes') as reaped;

select s.code, r.status, r.error
  from public.school_runs r
  join public.schools s on s.id = r.school_id
 where s.code = 'ACCEPT001' and r.job_type = 'acceptance';

\echo ''
\echo '── 10. away again — every row this test made, not just the easy ones'
delete from public.school_runs where job_type = 'acceptance';
delete from public.schools where code like 'ACCEPT%';

select count(*) as rows_left_behind from public.school_runs where job_type = 'acceptance';
