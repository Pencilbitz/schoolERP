import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';

/**
 * Remove a tenant, and say honestly whether it went.
 *
 * ── This file used to be much longer ───────────────────────────────────────
 * Before 0486, `purge_school()` could not remove any school that had been
 * used, and this module carried a workaround for each reason: null
 * `profiles.role_id` (the cascade failed on it outright), re-open every
 * published exam (the marks guard refused), and detach confirmed admissions —
 * which was impossible, because that row is immutable and its delete guard
 * refused the postgres superuser. The only route left was suppressing triggers
 * for the whole transaction, which removes the school row and fires NONE of its
 * cascades: 8,556 orphaned rows, on the run that found this.
 *
 * 0486 fixed the product instead. `purge_school` nulls the role pointer itself,
 * the seven delete guards that fire on a cascade now stand down while
 * `app.purge_tenant` is set, and the function carries a 120-second timeout of
 * its own so PostgREST's eight cannot cut it off half way. So the workarounds
 * are gone and what is left is the call and an honest answer.
 *
 * The psql fallback stays, unused in the normal case, because a teardown that
 * silently leaves a tenant behind is how probe schools accumulate — 56 of them
 * over eighteen days, in this repository's own history.
 */
function psqlPurge(schoolId) {
  const url = process.env.ACCEPTANCE_PG_URL;
  if (!url) return { ran: false, reason: 'ACCEPTANCE_PG_URL is not set' };

  const psql = ['/usr/local/opt/libpq/bin/psql', '/opt/homebrew/opt/libpq/bin/psql', 'psql']
    .find((candidate) => candidate === 'psql' || existsSync(candidate));

  try {
    execFileSync(psql, [url, '-v', 'ON_ERROR_STOP=1', '-c',
      `select public.purge_school('${schoolId}');`], {
      stdio: 'pipe', env: { ...process.env, PGCONNECT_TIMEOUT: '20' },
    });
    return { ran: true };
  } catch (error) {
    return { ran: true, error: String(error.stderr ?? error.message).trim().split('\n').slice(-1)[0] };
  }
}

export async function unlockAndPurge(admin, schoolId) {
  const started = Date.now();
  const { error } = await admin.rpc('purge_school', { p_school: schoolId });
  const { data: left } = await admin.from('schools').select('id').eq('id', schoolId);

  let survived = (left ?? []).length > 0;
  let viaPsql = null;

  /* Only if the supported route failed. It should not. */
  if (survived) {
    viaPsql = psqlPurge(schoolId);
    if (viaPsql.ran && !viaPsql.error) {
      const { data: stillThere } = await admin.from('schools').select('id').eq('id', schoolId);
      survived = (stillThere ?? []).length > 0;
    }
  }

  return {
    steps: [],
    ms: Date.now() - started,
    error: error?.message ?? null,
    survived,
    viaPsql,
    escapeHatch: survived
      ? `psql "$DB" -c "select public.purge_school('${schoolId}');"`
      : null,
  };
}
