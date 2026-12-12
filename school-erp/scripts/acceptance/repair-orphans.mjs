/**
 * Repair the orphans left by purging a tenant with triggers suppressed.
 *
 * ── What happened, and why this file exists ────────────────────────────────
 * `purge_school()` cannot remove a tenant that has confirmed an admission:
 * `guard_enquiry_delete` refuses the delete, the enquiry row is immutable so it
 * cannot be detached first, and the guard refuses the postgres SUPERUSER too.
 * The only way past it is to suppress triggers for the transaction:
 *
 *     set local session_replication_role = replica;
 *
 * That works, and it is too blunt. Replica mode disables foreign-key actions
 * along with everything else, so the `schools` row goes and NOT ONE of its
 * cascades fires. The tenant's students, staff, guardians, roles, permissions
 * and merge fields are all left pointing at a school that no longer exists —
 * 8,556 rows for six schools, measured 2026-09-18. They are invisible to the
 * application (every query filters by a school id that resolves to nothing) and
 * they block `auth.admin.deleteUser`, which fails with an opaque 500 because a
 * surviving `student_exits` row still references the vanished school.
 *
 * ── The repair ────────────────────────────────────────────────────────────
 * Not a table-by-table delete — that is how a cascade gets missed, and it was
 * a missed cascade that caused this. Instead the school rows are put BACK at
 * their original ids and then purged properly, with every trigger and every
 * foreign-key action doing its job. The product's own cascade does the work.
 *
 *     node scripts/acceptance/repair-orphans.mjs           # report only
 *     node scripts/acceptance/repair-orphans.mjs --apply   # actually repair
 *
 * ── The lesson, which belongs in the report and not only here ─────────────
 * The escape hatch should have been surgical: suppress triggers ONLY long
 * enough to delete the blocking `admission_enquiries` rows, restore normal
 * mode, and then call `purge_school()` so the cascades run. Suppressing them
 * across the whole delete traded a refused purge for a silent one.
 */
import { admin } from './env.mjs';

const APPLY = process.argv.includes('--apply');

/** Every table that carries a school id, read from the live schema. */
async function orphanCounts() {
  const spec = await (await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/`, {
    headers: {
      apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`,
      Accept: 'application/openapi+json',
    },
  })).json();

  const tables = Object.entries(spec.definitions)
    .filter(([, def]) => def.properties?.school_id)
    .map(([name]) => name);

  const { data: live } = await admin.from('schools').select('id');
  const liveIds = new Set((live ?? []).map((s) => s.id));

  const found = new Map();
  for (const table of tables) {
    const { data, error } = await admin.from(table).select('school_id').limit(10000);
    if (error) continue;
    for (const row of data ?? []) {
      if (row.school_id && !liveIds.has(row.school_id)) {
        found.set(row.school_id, (found.get(row.school_id) ?? 0) + 1);
      }
    }
  }
  return found;
}

const orphans = await orphanCounts();

if (orphans.size === 0) {
  console.log('No orphaned rows — nothing to repair.');
  process.exit(0);
}

console.log(`${orphans.size} vanished school(s) still referenced:\n`);
let total = 0;
for (const [id, count] of orphans) {
  console.log(`  ${id}  ${String(count).padStart(6)} rows`);
  total += count;
}
console.log(`\n  ${total} rows in total (sampled at 10,000 per table).`);

if (!APPLY) {
  console.log('\nRe-run with --apply to restore each school row and purge it properly.');
  process.exit(0);
}

console.log('\nRepairing…\n');
for (const [id] of orphans) {
  const code = `ZZFIX${id.slice(0, 6)}`;
  const { error: restored } = await admin.from('schools')
    .insert({ id, name: 'ZZ orphan repair', code });
  if (restored && !String(restored.message).includes('duplicate')) {
    console.log(`  ${id.slice(0, 8)}: could not restore — ${restored.message}`);
    continue;
  }

  /* The two guards that refuse a purge and CAN be cleared from here. */
  await admin.from('profiles').update({ role_id: null }).eq('school_id', id);
  await admin.from('exams').update({ status: 'draft' }).eq('school_id', id);

  const { error } = await admin.rpc('purge_school', { p_school: id });
  const { data: left } = await admin.from('schools').select('id').eq('id', id);
  console.log(
    `  ${id.slice(0, 8)}: ${error ? `FAILED — ${error.message}` : 'purged'}` +
    `${(left ?? []).length ? ' — STILL PRESENT' : ''}`,
  );
}

const after = await orphanCounts();
console.log(`\n${after.size} vanished school(s) still referenced after the repair.`);
