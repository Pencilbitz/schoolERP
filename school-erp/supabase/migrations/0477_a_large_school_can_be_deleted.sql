-- =============================================================================
-- 0477 — a school of eight thousand families can be deleted again
--
-- ── The failure, as Session D met it ────────────────────────────────────────
-- `iam.compile_user()` takes one `pg_advisory_xact_lock` per profile. Deleting a
-- school sets `profiles.school_id = NULL` through `ON DELETE SET NULL`, which
-- fires `trg_profiles_sync_assignment` once per row, which compiles once per
-- row, which takes one advisory lock per row. Past a few thousand:
--
--     ERROR:  out of shared memory
--     HINT:   You might need to increase "max_locks_per_transaction"
--     CONTEXT: SELECT pg_advisory_xact_lock(...) in iam.compile_user(uuid)
--
-- So `purge_school()` cannot delete a large tenant at all (OI-5).
--
-- ── Why the obvious fixes do not work ──────────────────────────────────────
-- **Batching inside `purge_school` does not help.** An advisory *xact* lock is
-- held until COMMIT, so a thousand batches in one transaction hold the same
-- eight thousand locks as one statement did. Session D's teardown worked only
-- because psql committed between its batches.
--
-- **Removing the lock is not a scale fix, it is a permissions change.** It
-- serialises concurrent compiles of one profile, and two interleaved compiles
-- can leave a user with a merged permission set. That is not a trade to make in
-- a migration about deleting schools.
--
-- **Disabling triggers for the transaction** (`session_replication_role`) would
-- also silence the membership sync and the privilege guard on a table every
-- tenant shares, to delete one of them.
--
-- ── What this does instead ──────────────────────────────────────────────────
-- A PROCEDURE, because a procedure may COMMIT and a function may not. It
-- detaches the profiles a batch at a time, committing between batches so the
-- advisory locks are released, and then calls the existing `purge_school()` for
-- everything else.
--
-- `purge_school()` is untouched: every one of its fifty-eight migration callers
-- and both CI guards keep working, and a small tenant needs nothing new.
--
-- ── How to call it ──────────────────────────────────────────────────────────
--     call public.purge_school_batched('<school uuid>');
--
-- **From psql, not from the application.** A procedure that commits cannot run
-- inside somebody else's transaction, and PostgREST always opens one — so an RPC
-- call would fail with "cannot commit while a subtransaction is active". That is
-- the right shape anyway: 0465 took `purge_school` away from every role except
-- the service role and the owner, because nothing in the product should be able
-- to delete a school.
-- =============================================================================

create or replace procedure public.purge_school_batched(
  p_school uuid,
  p_batch  integer default 2000
)
language plpgsql
security definer
set search_path to ''
as $$
declare
  v_moved integer;
  v_total integer := 0;
begin
  if p_school is null then
    raise exception 'purge_school_batched needs a school id';
  end if;

  loop
    -- The `in (select … limit)` shape rather than a plain `limit` on the update,
    -- because UPDATE takes no LIMIT of its own.
    update public.profiles
       set school_id = null
     where id in (
       select id from public.profiles where school_id = p_school limit p_batch
     );

    get diagnostics v_moved = row_count;
    exit when v_moved = 0;

    v_total := v_total + v_moved;

    -- The whole point. Every advisory lock the row triggers took is released
    -- here; without this the loop holds exactly what one statement would have.
    commit;
  end loop;

  raise notice 'purge_school_batched: detached % profile(s), now purging', v_total;

  perform public.purge_school(p_school);
end $$;

comment on procedure public.purge_school_batched(uuid, integer) is
  'Delete a school whose profile count would exhaust max_locks_per_transaction.
   Detaches profiles in committed batches — releasing the advisory locks
   iam.compile_user takes per row — then calls purge_school(). CALL from psql;
   it cannot run inside PostgREST''s transaction. See 0477 and OI-5.';

revoke all on procedure public.purge_school_batched(uuid, integer) from public, anon, authenticated;
