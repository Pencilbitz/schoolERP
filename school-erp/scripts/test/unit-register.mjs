/**
 * What the unit suite needs to import application modules under plain Node.
 *
 * `scripts/ci/alias-register.mjs` answers `@/…` and the `server-only` marker,
 * and for most of the suite that is enough. It is not enough for a module that
 * imports `next/headers` at the top of the file — `@/lib/academic-year` does,
 * for the year cookie — because that specifier resolves only inside Next's own
 * bundler. The import alone was enough to make the module untestable.
 *
 * `scripts/load/next-stub-hook.mjs` already answers it, with functions that
 * THROW rather than with a fake cookie jar. That is the right stub here: a unit
 * test has no request, and a module that quietly ran against an empty session
 * would fail three layers away instead of at the line that asked.
 *
 * ── Why `test:unit` passes `--test-isolation=process` ──────────────────────
 * Node runs test FILES concurrently in one process by default, and this suite
 * has files that swap globals: `ses-identity.test.ts` replaces
 * `globalThis.fetch` to stub an AWS response, and `pdf-ssrf.test.ts` and
 * `sns-signature.test.ts` both use fetch for their own reasons. Whichever runs
 * in the window where the stub is installed sees somebody else's fetch.
 *
 * Measured 2026-09-18: roughly one run in ten failed, and the suite was clean
 * eight times out of eight with `ses-identity.test.ts` removed. A suite that
 * fails one run in ten is worse than one that fails every time — it teaches
 * people to re-run rather than to look. Process isolation removes the sharing
 * rather than asking each test to remember to restore what it borrowed.
 */
import { register } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

register('../ci/alias-hook.mjs', import.meta.url);
register('../load/next-stub-hook.mjs', import.meta.url);

/**
 * Enough environment for `@/lib/env` to load, and no more.
 *
 * That module validates at IMPORT time and throws on a missing
 * `NEXT_PUBLIC_SUPABASE_URL` — deliberately, so a misconfigured deployment
 * fails at boot rather than on a user's first click. The side effect is that
 * anything importing it transitively, which includes `@/lib/supabase/server`
 * and therefore `@/lib/academic-year`, cannot be imported by a test at all
 * without values present.
 *
 * `.env.local` is used when it is there, because a developer running the suite
 * has one. When it is not — CI, a fresh clone — placeholders stand in. They are
 * SHAPED like the real thing and point nowhere: no unit test in this suite
 * makes a request, and one that started to would fail against
 * `unit-tests.invalid` rather than quietly reaching a real project.
 */
const ENV_FILE = fileURLToPath(new URL('../../.env.local', import.meta.url));

if (existsSync(ENV_FILE)) {
  for (const line of readFileSync(ENV_FILE, 'utf8').split('\n')) {
    if (!line.includes('=') || line.trimStart().startsWith('#')) continue;
    const i = line.indexOf('=');
    const key = line.slice(0, i).trim();
    let value = line.slice(i + 1).trim();
    // `KEY="value"` is how most of .env.local is written, and Next strips the
    // quotes. Kept, they made the Supabase URL invalid and `@/lib/env` threw
    // before any test in a file that imports it could run.
    if (value.length >= 2 && (value[0] === '"' || value[0] === "'") && value.at(-1) === value[0]) {
      value = value.slice(1, -1);
    }
    process.env[key] ??= value;
  }
}

process.env.NEXT_PUBLIC_SUPABASE_URL ??= 'https://unit-tests.invalid';
process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY ??= 'unit-tests-anon-key';
process.env.SUPABASE_SERVICE_ROLE_KEY ??= 'unit-tests-service-key';
