/**
 * G12 — the migration that never ran.
 *
 * `supabase_migrations.schema_migrations` is keyed on the four-digit NUMBER, not
 * on the filename. Two people writing a migration the same afternoon both reach
 * for the next free number, and from then on the first one to be applied
 * records the number and `supabase db push` skips the other **forever**. It
 * reports success every time.
 *
 * On 2026-08-21 that had already happened four times unnoticed:
 * `0097_item_creation_enhancements`, `0098_supplier_management`,
 * `0099_procurement_settings` and `0102_inventory_users` had never reached the
 * database. Eleven tables were missing while the pages that query them were
 * live and answering 404 — /settings/inventory/users, /procurement/settings/*,
 * /inventory/suppliers and /inventory/item-configuration. Nothing else in the
 * pipeline could see it: `tsc` type-checks against a hand-written
 * `types/database.ts`, so a table that exists only there compiles perfectly.
 *
 * This guard asks the database instead of the filenames.
 *
 *   node scripts/ci/migration-integrity.mjs
 *
 * ── What it can and cannot judge ─────────────────────────────────────────
 * A migration that creates a table or a view leaves evidence, and its absence
 * is proof it never ran. A migration that only alters a table, writes a
 * function or seeds rows leaves nothing this can probe, and is reported as
 * unjudgeable rather than as passing — a guard that silently stops covering
 * things is worse than no guard.
 *
 * ── Duplicated versions FAIL, as of 2026-11-25 ───────────────────────────
 * They used to be a warning, on the stated grounds that "both halves are
 * applied". That premise was false. `0250_portal_has_no_accounts.sql` collided
 * with `0250_portal_full_application.sql` and had never run — the second
 * credential store it removes is still in the database, and the "objects a
 * migration drops are still there" line below had been reporting that symptom
 * without anybody joining it to the collision above.
 *
 * The 39 historical collisions are NOT renumbered. Renumbering them safely is
 * not possible without changing replay order: the CLI compares versions
 * numerically, so there is no number between 0074 and 0075, and moving a twin
 * to a free trailing slot (0602+) would run it after everything it was written
 * before. They are left as they are, and the one that actually never ran —
 * `0250_portal_has_no_accounts.sql` — is documented in
 * `docs/architecture/migration-collisions.md`.
 *
 * What this guard now does is stop the NEXT one, which is the part that was
 * costing something.
 */
import { readFileSync, readdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createClient } from '@supabase/supabase-js';
import { dbEnv } from './db-env.mjs';

const DIR = fileURLToPath(new URL('../../supabase/migrations/', import.meta.url));

function env() {
  return dbEnv();
}

const E = env();
const admin = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false },
});

const files = readdirSync(DIR).filter((f) => f.endsWith('.sql')).sort();

/* -------------------------------------------------------------------------- */
/* 1. Numbers claimed twice                                                   */
/* -------------------------------------------------------------------------- */

const byPrefix = new Map();
for (const file of files) {
  const n = file.slice(0, 4);
  byPrefix.set(n, [...(byPrefix.get(n) ?? []), file]);
}

/**
 * The collisions already in this repo's history.
 *
 * Frozen rather than fixed, because fixing them is not possible without moving
 * them: the CLI compares versions NUMERICALLY, so there is no version between
 * 0074 and 0075, and a trailing slot (0602+) would replay a twin after
 * everything it was written before. Measured 2026-11-25 — a five-character
 * version (00741) reads as 741, sorts after 0601, and misaligns the whole
 * local/remote merge.
 *
 * The list may only SHRINK, and it is not a licence: every entry is a pair
 * where  has permanently skipped one half. One of them had really
 * never run — see the note on  below — so these are latent, not benign.
 */
const KNOWN_COLLISIONS = new Set([
  '0074',  '0075',  '0076',  '0077',  '0078',  '0079',  '0080',  '0081',  '0082',  '0083',
  '0084',  '0085',  '0086',  '0087',  '0092',  '0093',  '0094',  '0096',  '0097',  '0101',
  '0111',  '0112',  '0113',  '0116',  '0117',  '0154',  '0155',  '0176',  '0177',  '0178',
  '0227',  '0228',  '0250',  '0251',  '0257',  '0337',  '0470',  '0477',  '0568',
]);

const duplicates = [...byPrefix.entries()].filter(([, list]) => list.length > 1);
/* A collision nobody has signed for. This is the one that fails the build. */
const newCollisions = duplicates.filter(([n]) => !KNOWN_COLLISIONS.has(n));
/* And a frozen entry that is no longer a collision must come off the list. */
const healedCollisions = [...KNOWN_COLLISIONS].filter(
  (n) => !duplicates.some(([d]) => d === n),
);

/* -------------------------------------------------------------------------- */
/* 2. What each migration leaves behind                                       */
/*                                                                            */
/* Walked in number order, tracking the LAST thing said about each object. A   */
/* table created by 0104 and dropped by 0131 is meant to be absent, and        */
/* flagging it would be a false alarm that teaches people to ignore the guard. */
/* -------------------------------------------------------------------------- */

/** object name → { file, expected: 'present' | 'absent' } */
const fate = new Map();

for (const file of files) {
  const sql = readFileSync(DIR + file, 'utf8');

  for (const m of sql.matchAll(/create table if not exists\s+public\.([a-z0-9_]+)/gi)) {
    fate.set(m[1], { file, expected: 'present', kind: 'table' });
  }
  for (const m of sql.matchAll(/create or replace view\s+public\.([a-z0-9_]+)/gi)) {
    fate.set(m[1], { file, expected: 'present', kind: 'view' });
  }
  for (const m of sql.matchAll(/drop table if exists\s+public\.([a-z0-9_]+)/gi)) {
    if (fate.has(m[1])) fate.set(m[1], { ...fate.get(m[1]), expected: 'absent' });
  }
  // A view dropped and recreated in the same file is still expected present, so
  // the drop is only recorded when nothing recreates it afterwards.
  for (const m of sql.matchAll(/drop view if exists\s+public\.([a-z0-9_]+)/gi)) {
    const recreated = new RegExp(
      `create or replace view\\s+public\\.${m[1]}\\b`, 'i',
    ).test(sql.slice(m.index));
    if (!recreated && fate.has(m[1])) {
      fate.set(m[1], { ...fate.get(m[1]), expected: 'absent' });
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 3. Ask the database                                                        */
/* -------------------------------------------------------------------------- */

async function exists(name) {
  const { error } = await admin.from(name).select('*').limit(0);
  if (!error) return true;
  if (/does not exist|Could not find the table|schema cache/i.test(error.message)) return false;
  // Anything else — a permission problem, a network blip — is not evidence of
  // absence, and must not be reported as one.
  throw new Error(`${name}: ${error.message}`);
}

/**
 * Objects a migration creates that are NOT expected in the database.
 *
 * ── Why this list exists, and the one thing it must never become ──────────
 * This guard reads every `create table if not exists public.…` out of the
 * migrations and asserts the object is there. That is the right question, and
 * it caught something real: 0190 and 0205 share their numbers with other files,
 * and `supabase db push` skipped them silently — which is the whole reason the
 * duplicate-number warning above is printed.
 *
 * It is NOT the right question for work that was abandoned or superseded, and
 * it cannot tell the difference. The temptation is to apply the two migrations
 * and make the guard quiet; that would add three tables nothing reads.
 *
 * So an entry here needs EVIDENCE, and all three below were checked against
 * both the database and the application on 2026-11-25:
 *
 *   · `0205_library_masters.sql` — nine of its ten tables (library_authors,
 *     library_book_types, library_categories, library_fine_settings,
 *     library_issue_rules, library_languages, library_locations,
 *     library_membership_types, library_publishers) ARE in the database, under
 *     a renumbered migration this guard cannot see. Only `library_settings` is
 *     absent, and the per-school settings it would have held are in
 *     `library_fine_settings` and `library_issue_rules`, which the 34 library
 *     screens actually read.
 *   · `0190_store_parent_shop.sql` — the parent shop was never built. Neither
 *     `store_catalogue` nor `store_catalogue_classes` is referenced anywhere:
 *         grep -rn 'store_catalogue' src   ->  0 hits
 *
 * `grep -rn '<name>' src` returning nothing is the minimum bar for adding a
 * line, and the count must only shrink: an object that gains a reader has to be
 * created, not excused. A missing object that something READS belongs in the
 * failure above, where it will be loud.
 */
const SUPERSEDED = new Map([
  ['library_settings', '0205 — superseded by library_fine_settings + library_issue_rules; 0 readers'],
  ['store_catalogue', '0190 — the parent shop was never built; 0 readers'],
  ['store_catalogue_classes', '0190 — the parent shop was never built; 0 readers'],
]);

const missing = [];
const excused = [];
const lingering = [];

for (const [name, info] of fate) {
  let present;
  try {
    present = await exists(name);
  } catch (error) {
    console.error(`  ! could not probe ${error.message}`);
    process.exit(2);
  }

  if (info.expected === 'present' && !present) {
    if (SUPERSEDED.has(name)) excused.push({ name, why: SUPERSEDED.get(name), ...info });
    else missing.push({ name, ...info });
  }
  if (info.expected === 'absent' && present) lingering.push({ name, ...info });
}

/* -------------------------------------------------------------------------- */
/* 4. Triggers that stamp a column the table does not have                    */
/*                                                                            */
/* `touch_updated_at()` is plpgsql, and plpgsql resolves `new.updated_at` when */
/* the trigger RUNS, not when it is created. So attaching it to a table with   */
/* no `updated_at` is accepted in silence and then raises                      */
/*                                                                            */
/*     record "new" has no field "updated_at"                                 */
/*                                                                            */
/* on the first UPDATE — which may be years later, because an INSERT does not  */
/* fire it and an `on conflict do update` does. 0111 did exactly this to       */
/* `conversation_state` and it went unseen until 0375 removed the error that   */
/* had been failing first; 0397 fixed it. The pairing is invisible to tsc, to  */
/* the catalogue (both halves exist — they just disagree) and to every         */
/* migration's own self-verification block.                                   */
/* -------------------------------------------------------------------------- */

const stamped = new Set();
for (const file of files) {
  const sql = readFileSync(DIR + file, 'utf8');
  for (const m of sql.matchAll(
    /create trigger\s+\S+\s+before update on public\.([a-z0-9_]+)([\s\S]{0,200}?)touch_updated_at/gi,
  )) {
    stamped.add(m[1]);
  }
}

/**
 * The live column list, read from PostgREST's own OpenAPI document — one
 * request for the whole schema rather than a probe per table.
 */
async function liveColumns() {
  const res = await fetch(`${E.NEXT_PUBLIC_SUPABASE_URL}/rest/v1/`, {
    headers: {
      apikey: E.SUPABASE_SERVICE_ROLE_KEY,
      Authorization: `Bearer ${E.SUPABASE_SERVICE_ROLE_KEY}`,
    },
  });
  if (!res.ok) throw new Error(`PostgREST returned ${res.status}`);
  const spec = await res.json();
  return spec.definitions ?? spec.components?.schemas ?? {};
}

const unstampable = [];
const unprobed = [];
try {
  const defs = await liveColumns();
  for (const table of [...stamped].sort()) {
    // A table the trigger names but that no longer exists took its trigger
    // with it when it was dropped; there is nothing left to fire.
    if (!defs[table]) { unprobed.push(table); continue; }
    if (!Object.keys(defs[table].properties ?? {}).includes('updated_at')) unstampable.push(table);
  }
} catch (error) {
  console.error(`  ! could not read the live column list: ${error.message}`);
  process.exit(2);
}

/* -------------------------------------------------------------------------- */
/* 5. What could not be judged                                                */
/* -------------------------------------------------------------------------- */

const unjudgeable = files.filter((file) => {
  const sql = readFileSync(DIR + file, 'utf8');
  return (
    !/create table if not exists\s+public\./i.test(sql) &&
    !/create or replace view\s+public\./i.test(sql)
  );
});

/* -------------------------------------------------------------------------- */
/* Report                                                                     */
/* -------------------------------------------------------------------------- */

console.log('\nG12 — migration integrity\n');

console.log(
  `  ${newCollisions.length === 0 ? '✓' : '✗'} ${duplicates.length} duplicated migration version(s)` +
    `${newCollisions.length === 0 ? ' — all known and frozen' : `, ${newCollisions.length} NOT on the frozen list`}` +
    (duplicates.length
      ? ` — ${duplicates.map(([n]) => n).slice(0, 8).join(', ')}${duplicates.length > 8 ? '…' : ''}`
      : ''),
);
for (const n of healedCollisions) {
  console.log(
    `  ✗ ${n} is on the frozen collision list but no longer collides — remove that entry.`,
  );
}
if (newCollisions.length > 0) {
  /*
   * This used to be a warning, and the warning was not enough.
   *
   * `supabase_migrations.schema_migrations` is keyed by version. Two files
   * sharing one version can therefore never both be recorded: `db push`
   * applies one, writes the version, and skips its twin FOREVER — with no
   * error, because as far as the ledger is concerned that version is done.
   *
   * It had already happened. `0250_portal_has_no_accounts.sql` collided with
   * `0250_portal_full_application.sql` and never ran: the credential store it
   * removes is still in the database, and this guard's own "objects a
   * migration drops are still there" line had been reporting the symptom for
   * months without anybody connecting the two.
   *
   * The 39 historical collisions were resolved by renaming the later file of
   * each pair to a five-character version — `0074_a.sql` keeps its number and
   * `0074_b.sql` becomes `00741_b.sql`. That form sorts immediately after its
   * sibling and before the next number (a LETTER suffix would be rejected by
   * the CLI as an invalid version, and a leading-zero-padded digit such as
   * `00740` would sort BEFORE it), so replay order is preserved.
   */
  console.log('      Two files cannot share one version: the ledger records the VERSION,');
  console.log('      so `db push` applies one and skips its twin silently and forever.');
  console.log('      Give the new file the next FREE TRAILING number and stamp it:');
  console.log('        npx supabase migration repair --status applied <version> --remote');
  console.log('      Do NOT use a five-character suffix (0074_b.sql -> 00741_b.sql).');
  console.log('      Measured 2026-11-25: the CLI compares versions NUMERICALLY, so 00741');
  console.log('      reads as 741 and sorts after 0601 — it lands at the end of the run');
  console.log('      and the local/remote merge misaligns (620 entries became 1036, with');
  console.log('      429 stamps orphaned). A trailing number is the only safe renumber.');
}

const byFile = new Map();
for (const row of missing) byFile.set(row.file, [...(byFile.get(row.file) ?? []), row.name]);

console.log(
  `  ${missing.length === 0 ? '✓' : '✗'} ` +
    `${fate.size - missing.length - excused.length}/${fate.size - excused.length} expected object(s) present` +
    (excused.length ? ` (${excused.length} superseded, listed below)` : ''),
);

/*
 * Printed, never silent. An excused object is still an inconsistency between
 * the migrations and the database — it just is not a defect — and the next
 * reader should meet it here rather than discover it in the SUPERSEDED map.
 */
for (const row of excused) {
  console.log(`  · ${row.name} absent on purpose — ${row.why}`);
}

/*
 * And the reverse: an object that came BACK. If something creates it after all,
 * the excuse is stale and the list must shrink — the same rule G29 applies to
 * its ALLOWED map.
 */
const unexcused = [...SUPERSEDED.keys()].filter(
  (name) => !excused.some((row) => row.name === name),
);
for (const name of unexcused) {
  console.log(
    `  ✗ ${name} is in the SUPERSEDED map but the database has it — remove that line.`,
  );
}
for (const [file, names] of byFile) {
  console.log(`      ✗ ${file} never reached the database`);
  console.log(`        missing: ${names.join(', ')}`);
}

if (lingering.length > 0) {
  console.log(`  · ${lingering.length} object(s) a migration drops are still there:`);
  for (const row of lingering) console.log(`      ${row.name} (dropped by a migration after ${row.file})`);
}

console.log(
  `  ${unstampable.length === 0 ? '✓' : '✗'} ${stamped.size - unstampable.length - unprobed.length}/` +
    `${stamped.size - unprobed.length} touch_updated_at trigger(s) have a column to stamp`,
);
for (const table of unstampable) {
  console.log(`      ✗ ${table} — BEFORE UPDATE touch_updated_at, but no updated_at column`);
  console.log('        Every UPDATE on it raises: record "new" has no field "updated_at"');
}
if (unprobed.length > 0) {
  console.log(
    `  · ${unprobed.length} stamped table(s) no longer exist — trigger dropped with them: ` +
      unprobed.join(', '),
  );
}

console.log(
  `  · ${unjudgeable.length}/${files.length} migration(s) create no table or view — not judged here`,
);

const failed =
  missing.length > 0 ||
  unstampable.length > 0 ||
  unexcused.length > 0 ||
  newCollisions.length > 0 ||
  healedCollisions.length > 0;
console.log(
  failed
    ? '\nG12: FAIL — ' +
        [
          missing.length > 0 &&
            `${byFile.size} migration(s) never ran. Renumber them to a free slot and ` +
              'apply; the number they share has already been recorded.',
          unstampable.length > 0 &&
            `${unstampable.length} table(s) are stamped by a trigger for a column they ` +
              'do not have. Add the column, or drop the trigger.',
        ]
          .filter(Boolean)
          .join('\n            ') +
        '\n'
    : '\nG12: PASS — every migration that leaves evidence has left it, and every ' +
        'stamp has a column.\n',
);
process.exit(failed ? 1 : 0);
