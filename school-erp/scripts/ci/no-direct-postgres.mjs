/**
 * Nothing in this application opens a Postgres socket, and nothing may start.
 *
 * ── Why a guard rather than a note ─────────────────────────────────────────
 * `max_connections` on this database is 60. PostgREST holds ten of them and
 * hands them out request by request; the other fifty belong to realtime, the
 * cron scheduler, the exporter and whoever is holding a psql prompt. Because
 * every query in this codebase travels as HTTPS to PostgREST, no number of
 * concurrent page loads can consume a connection directly — measured on
 * 2026-09-17 at 200 concurrent reads: zero connection errors.
 *
 * That property is worth exactly as much as it is hard to lose, and it is very
 * easy to lose. One `import pg from 'pg'` in one server action, deployed to a
 * platform that runs each request in its own short-lived container, and every
 * container opens its own socket. At 500 schools the sixtieth one wins and the
 * rest get "sorry, too many clients already" — which surfaces to a parent as a
 * page that will not load, and to whoever is debugging it as a database that
 * looks perfectly healthy.
 *
 * If a direct connection is ever genuinely needed, it must go through the
 * Supavisor TRANSACTION-mode pooler (port 6543), never port 5432, and this
 * guard should be amended deliberately rather than deleted in passing.
 *
 * Shell scripts and psql invocations are NOT scanned — a migration applied by
 * hand at a prompt is not the app, and holding one connection for a minute at
 * a terminal is not the failure this prevents.
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');

/** Every well-known way to open a Postgres connection from Node. */
const DRIVERS = [
  'pg', 'pg-native', 'pg-pool', 'pg-promise', 'postgres', 'slonik',
  'knex', 'drizzle-orm', 'prisma', '@prisma/client', 'typeorm', 'sequelize',
];

const fail = [];

const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'));
for (const field of ['dependencies', 'devDependencies']) {
  for (const name of Object.keys(pkg[field] ?? {})) {
    if (DRIVERS.includes(name)) {
      fail.push(`package.json ${field} declares "${name}" — a direct Postgres driver.`);
    }
  }
}

const walk = (dir) => {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(ts|tsx|mjs|cjs|js)$/.test(entry)) out.push(path);
  }
  return out;
};

const IMPORT = /(?:from|import|require\s*\()\s*['"]([^'"]+)['"]/g;
const CONNECTION_STRING = /\bpostgres(?:ql)?:\/\/[^\s'"`]+/;

for (const file of walk(join(ROOT, 'src'))) {
  const source = readFileSync(file, 'utf8');
  const where = file.slice(ROOT.length + 1);

  for (const [, specifier] of source.matchAll(IMPORT)) {
    if (DRIVERS.includes(specifier)) {
      fail.push(`${where} imports "${specifier}" — this app speaks to Postgres through PostgREST only.`);
    }
  }

  // A literal connection string in shipped code is a credential and a socket.
  const match = source.match(CONNECTION_STRING);
  if (match) fail.push(`${where} contains a Postgres connection string: ${match[0].slice(0, 40)}…`);
}

if (fail.length > 0) {
  console.error('✗ direct database connections\n');
  for (const line of fail) console.error(`  ${line}`);
  console.error('\n  See the header of this file for why this matters at 500 schools.');
  process.exit(1);
}

console.log('✓ no direct Postgres connections — every query goes through PostgREST');
