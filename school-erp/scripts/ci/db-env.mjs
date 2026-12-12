/**
 * Which database the database guards talk to — decided in one place.
 *
 * Twelve guards used to read `.env.local` each with its own copy of a parser,
 * and two things followed from that:
 *
 *   1. `.env.local` IS production. It points at the same Supabase project that
 *      `apphosting.yaml` deploys against, so `npm run ci` created probe schools,
 *      users and guardians in the live database. G12 left two probe schools
 *      there that can never be removed (`guard_receipt_delete`).
 *   2. None of the copies stripped quotes, and `.env.local` quotes its URL, so
 *      on this machine every one of them died on "Invalid supabaseUrl" before
 *      checking anything.
 *
 * Now:
 *
 *   CI_ENV_FILE=.env.staging npm run ci:parent    point a guard at staging
 *
 * `dbEnv()` is for guards that only sign in and read. `dbEnvForFixtures()` is
 * for guards that WRITE fixtures: it refuses the deployed app's project unless
 * `CI_ALLOW_PRODUCTION_FIXTURES=1` says that is really what you mean.
 */
import { readFileSync } from 'node:fs';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/** `KEY=value` lines; `#` comments skipped; one layer of matching quotes removed. */
export function parseEnvFile(text) {
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((line) => line.includes('=') && !line.trimStart().startsWith('#'))
      .map((line) => {
        const at = line.indexOf('=');
        let value = line.slice(at + 1).trim();
        const quote = value[0];
        if (value.length >= 2 && (quote === '"' || quote === "'") && value.at(-1) === quote) {
          value = value.slice(1, -1);
        }
        return [line.slice(0, at).trim(), value];
      }),
  );
}

/** The env file named by `CI_ENV_FILE` (default `.env.local`), parsed. */
export function dbEnv() {
  const file = process.env.CI_ENV_FILE || '.env.local';
  const path = isAbsolute(file) ? file : join(ROOT, file);
  const env = parseEnvFile(readFileSync(path, 'utf8'));
  env.__file = file;
  return env;
}

/** The Supabase host the deployed app uses, read from `apphosting.yaml`. */
export function productionHost() {
  try {
    const yaml = readFileSync(join(ROOT, 'apphosting.yaml'), 'utf8');
    const match = /variable:\s*NEXT_PUBLIC_SUPABASE_URL\s*\n\s*value:\s*(\S+)/.exec(yaml);
    return match ? new URL(match[1].replace(/^["']|["']$/g, '')).host : null;
  } catch {
    return null;
  }
}

function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return null;
  }
}

/**
 * For a guard that creates schools, users or rows: the same env, but never the
 * production project by accident. Exits 2 with the reason rather than throwing,
 * so `run-all-guards` prints it.
 */
export function dbEnvForFixtures(guard) {
  const env = dbEnv();
  const target = hostOf(env.NEXT_PUBLIC_SUPABASE_URL);
  const production = productionHost();
  if (target && production && target === production && process.env.CI_ALLOW_PRODUCTION_FIXTURES !== '1') {
    console.log(`\n${guard}: ✗ refused — ${env.__file} points at the production database.`);
    console.log('  This guard writes probe schools, users and rows. Point it at a staging');
    console.log('  project instead:  CI_ENV_FILE=.env.staging npm run <guard>');
    console.log('  (CI_ALLOW_PRODUCTION_FIXTURES=1 overrides, if you really mean production.)\n');
    process.exit(2);
  }
  return env;
}
