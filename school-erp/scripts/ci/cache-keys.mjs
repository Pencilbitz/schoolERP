/**
 * G30 — a cached read may not be a cached RLS read, and must say whose it is.
 *
 * ── The rule ────────────────────────────────────────────────────────────────
 * SCALE-PLAN, SESSION Q: "CACHE KEY MUST INCLUDE school_id AND academic year. A
 * child is one row per year in this app; a wrong key shows a parent the wrong
 * year, or another family's data. This is the worst possible bug here — write a
 * test for it."
 *
 * This is that test, and it is deliberately written while the count of cached
 * functions in this repository is ZERO. There is no `use cache`, no
 * `unstable_cache`, no `cacheTag` and no `revalidate` anywhere in `src/` today —
 * every page is fully dynamic and every read goes to Postgres. So this guard
 * passes vacuously the day it lands, and starts working the moment somebody
 * writes the first cached function. That ordering is the whole point: a cache
 * key cannot be retrofitted after a family has seen another family's fee
 * statement.
 *
 * ── The failure it exists to prevent, stated exactly ───────────────────────
 * Every parent page in this product reads through `createClient()` — the
 * request-scoped Supabase client carrying THAT parent's JWT — and the rows come
 * back filtered by RLS. `(parent)/parent/notices/page.tsx` says it plainly:
 * "0117 put it in the SELECT policy, so this query returns what this family may
 * read and nothing else."
 *
 * Wrap a function like that in `'use cache'` and the result is catastrophic and
 * silent. The first parent to load the page fills the cache with THEIR
 * RLS-filtered rows; every other parent within the TTL is served that entry,
 * because nothing in the cache key says who asked. It does not error, it does
 * not warn, and it looks exactly like a working cache.
 *
 * Next's own guidance is the same and is worth quoting, from
 * `node_modules/next/dist/docs/01-app/02-guides/authentication-with-cache-components.md`:
 *
 *   "A plain `use cache` scope can't read `cookies()`, so the exported function
 *    resolves the user and passes just the id to the cached function. … Keep
 *    `getNotesByUserId` unexported so a caller can't request another user's
 *    notes by passing a different id."
 *
 * So the safe shape is: resolve identity OUTSIDE the cache, pass the ids IN as
 * arguments (they become the cache key), and read with the admin client doing
 * its own explicit scoping — never with the cookie client.
 *
 * ── Both spellings, because the codebase uses the older one ────────────────
 * `'use cache'` needs `cacheComponents` enabled, and it is not — so the
 * directive does nothing today and the first real cached function in this
 * product (`features/calendar/portal-cache.ts`) is written with
 * `unstable_cache` instead. A guard that only understood the directive would
 * have watched that file land and said "no cached functions yet", which is the
 * most dangerous thing a guard can say. Both are detected.
 *
 * ── The three things checked ───────────────────────────────────────────────
 *   1. A cached function must not use the cookie/RLS client. That is the leak.
 *   2. A cached function must tag itself, or nothing can invalidate it when a
 *      result is published or a payment is recorded — SESSION Q's "explicit
 *      invalidation on write".
 *   3. A cached function under the parent or student portal must carry a school
 *      scope AND a year scope in its key or its tags. A child is a different
 *      `students` row each year (0320); a key without the year shows last
 *      year's marks on results day.
 *
 * ── What this cannot check ─────────────────────────────────────────────────
 * That the id passed in is the CALLER'S id. No static check can. That is what
 * "keep the cached function unexported" is for, and rule 1 is what makes it
 * matter: with the admin client the function must scope explicitly, so the
 * scoping is visible in the file rather than implied by a JWT.
 *
 *   node scripts/ci/cache-keys.mjs
 */
import { readFileSync, readdirSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { join, relative } from 'node:path';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

/**
 * `src`, unless a directory is named on the command line.
 *
 * The argument exists so the guard can be pointed at fixtures and PROVED to
 * fail — `scripts/ci/cache-keys.fixtures/` holds one file per rule. A guard
 * that has never been seen to fail is a guard nobody should trust, and this one
 * passes vacuously today because the codebase has no cached functions at all.
 */
/*
 * `--self-test` is that proof as one portable command: it scans the fixtures and
 * succeeds only if the guard FAILS on them. (It used to be `! node …` in the npm
 * script, which cmd.exe cannot run, so the guard went red on Windows.)
 */
const SELF_TEST = process.argv.includes('--self-test');
const ARG = process.argv.slice(2).find((arg) => !arg.startsWith('--'));
const TARGET = SELF_TEST
  ? join(ROOT, 'scripts/ci/cache-keys.fixtures/src')
  : ARG ? join(ROOT, ARG) : join(ROOT, 'src');
const SRC = TARGET;

/* -------------------------------------------------------------------------- */

/** The directives that make a function's result outlive its request. */
const CACHE_DIRECTIVES = [
  "'use cache'",
  '"use cache"',
  "'use cache: remote'",
  '"use cache: remote"',
];

/**
 * `'use cache: private'` is deliberately NOT in that list.
 *
 * It never reaches a server cache — Next's reference says it "does not store it
 * in a server cache across requests"; the result lives in the browser for the
 * configured stale time and nowhere else. So it cannot serve one family's rows
 * to another, which is the failure this guard is about, and it is the correct
 * tool for genuinely per-viewer data.
 *
 * It is also, for the same reason, no help at all with the problem SESSION Q
 * exists to solve: it removes no load from Postgres across requests. Anybody
 * reaching for it to make the portal scale should read that sentence twice.
 */
const PRIVATE_DIRECTIVE = 'use cache: private';

/** The request-scoped client. Its reads are whatever the caller's JWT allowed. */
const RLS_CLIENT = /\bcreateClient\s*\(/;

/**
 * Something that can be invalidated later.
 *
 * `cacheTag(...)` for the directive form, `tags: [...]` for `unstable_cache`'s
 * options bag. Cache keys and tags are stored in plain text either way —
 * Next's reference says so — so neither may carry a secret.
 */
const TAG_CALL = /\bcacheTag\s*\(|\btags\s*:/;

/** A tag or an argument that names the tenant. */
const SCHOOL_SCOPE = /school[_A-Za-z]*[Ii]d|schoolId|school_id|\bschool\b/;

/** A tag or an argument that names the academic year. */
const YEAR_SCOPE = /academic[_A-Za-z]*[Yy]ear|academicYear|academic_year|sessionId|session_id|\byear\b/;

/**
 * Where a wrong key is a family seeing another family's data.
 *
 * Matched as a path SEGMENT rather than as a prefix, so the rule follows the
 * route group wherever it sits — and so the fixtures under
 * `cache-keys.fixtures/` exercise the same branch the real tree does. A prefix
 * match silently skipped them, which is precisely the way a guard passes
 * without having checked anything.
 */
const PORTAL = ['app/(parent)', 'app/(student)', 'features/parent', 'portal-'];

/**
 * …and the files that FEED those pages from somewhere else.
 *
 * The first two cached readers written in this codebase both live outside the
 * portal tree — `features/calendar/portal-cache.ts` and
 * `features/communication/portal-notices-cache.ts` — because the data belongs
 * to the feature, not to the route group. Neither matched the list above, so
 * the two rules that exist specifically to stop a family seeing another
 * family's data were silently not applied to the only two functions in the
 * repository they were written for.
 *
 * Caught by adding the second one and noticing the number of checks had not
 * moved. The convention is therefore also the guard: a cached reader for the
 * portal has `portal` in its filename, and anything with `portal` in its path
 * is held to the portal's rules. Naming a file that way and then not scoping
 * its key fails the build; naming it something else and putting it under
 * `(parent)` or `(student)` fails too.
 */
const PORTAL_BY_NAME = /(^|[/-])portal([/.-]|$)/i;

/* -------------------------------------------------------------------------- */

function walk(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.tsx?$/.test(full)) out.push(full);
  }
  return out;
}

/**
 * The body of each cached function, roughly.
 *
 * Roughly is enough and precision would be a parser. A directive sits at the
 * top of a function body, so everything from the directive to the next
 * directive — or to the end of the file — is the scope it governs plus, at
 * worst, some code after it. Over-reading makes the guard STRICTER, never
 * looser: an extra `createClient(` swept in produces a failure somebody reads,
 * and the alternative error is the one nobody sees.
 */
function cachedScopes(source) {
  const scopes = [];
  const lines = source.split('\n');

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];
    if (line.includes(PRIVATE_DIRECTIVE)) continue;
    if (!CACHE_DIRECTIVES.some((d) => line.includes(d))) continue;

    // Not a directive if it is inside a comment describing one — this file's
    // own prose would otherwise fail every guard it defines.
    const trimmed = line.trim();
    if (trimmed.startsWith('*') || trimmed.startsWith('//')) continue;

    let end = lines.length;
    for (let j = i + 1; j < lines.length; j += 1) {
      if (
        CACHE_DIRECTIVES.some((d) => lines[j].includes(d)) &&
        !lines[j].trim().startsWith('*')
      ) {
        end = j;
        break;
      }
    }

    scopes.push({ line: i + 1, body: lines.slice(i, end).join('\n') });
  }

  return scopes;
}

/**
 * Each `unstable_cache(...)` call, bounded by its own parentheses.
 *
 * Bounded properly rather than by line ranges, and the difference matters in
 * the one direction a guard must never be wrong in. Over-reading a directive
 * scope only makes the RLS check stricter. Over-reading an `unstable_cache`
 * call would sweep in a LATER call's `tags:` and let an untagged one pass on
 * its neighbour's evidence — looser, silently, exactly where it counts.
 *
 * The paren walk does not understand parentheses inside strings or comments.
 * When it is wrong it runs to the end of the file, which is the stricter
 * direction for the RLS rule; a tag rule that passes on that basis would need a
 * `tags:` later in the same file, which is a cached function of its own and is
 * checked on its own terms.
 */
function unstableScopes(source) {
  const scopes = [];
  const pattern = /\bunstable_cache\s*\(/g;
  let match;

  while ((match = pattern.exec(source)) !== null) {
    const open = source.indexOf('(', match.index);
    let depth = 0;
    let end = source.length;

    for (let i = open; i < source.length; i += 1) {
      if (source[i] === '(') depth += 1;
      else if (source[i] === ')') {
        depth -= 1;
        if (depth === 0) {
          end = i;
          break;
        }
      }
    }

    scopes.push({
      line: source.slice(0, match.index).split('\n').length,
      body: source.slice(match.index, end + 1),
    });
  }

  return scopes;
}

/* -------------------------------------------------------------------------- */

const failures = [];
let cachedCount = 0;

for (const file of walk(SRC)) {
  const rel = relative(ROOT, file).split('\\').join('/');
  const source = readFileSync(file, 'utf8');

  const hasDirective = CACHE_DIRECTIVES.some((d) => source.includes(d));
  const hasUnstable = /\bunstable_cache\s*\(/.test(source);
  if (!hasDirective && !hasUnstable) continue;

  const inPortal =
    PORTAL.some((segment) => rel.includes(segment)) || PORTAL_BY_NAME.test(rel);

  for (const scope of [...cachedScopes(source), ...unstableScopes(source)]) {
    cachedCount += 1;
    const at = `${rel}:${scope.line}`;

    if (RLS_CLIENT.test(scope.body)) {
      failures.push(
        `${at}  a cached function reads with createClient() — the cookie client.\n` +
          '        Its rows are whatever the FIRST caller\'s JWT allowed, and every\n' +
          '        other viewer inside the TTL is served that same entry. Resolve the\n' +
          '        identity outside the cache, pass the ids in, and read with\n' +
          '        createAdminClient() scoping explicitly.',
      );
    }

    if (!TAG_CALL.test(scope.body)) {
      failures.push(
        `${at}  a cached function with no cacheTag().\n` +
          '        Nothing can invalidate it. Publishing a result or recording a\n' +
          '        payment must be able to reach this entry — SCALE-PLAN SESSION Q,\n' +
          '        "explicit invalidation on write".',
      );
    }

    if (inPortal) {
      if (!SCHOOL_SCOPE.test(scope.body)) {
        failures.push(
          `${at}  a cached portal read with no school in its key or tags.\n` +
            '        One tenant\'s entry would be served to another.',
        );
      }
      if (!YEAR_SCOPE.test(scope.body)) {
        failures.push(
          `${at}  a cached portal read with no academic year in its key or tags.\n` +
            '        A child is a different students row each year (0320), so this\n' +
            '        shows last year\'s data on results day.',
        );
      }
    }
  }
}

/* -------------------------------------------------------------------------- */

console.log('\nG30 — cache keys carry the tenant and the year\n');

if (SELF_TEST) {
  const caught = failures.length > 0;
  console.log(
    caught
      ? `  self-test: ✓ the guard still fails on its fixtures (${failures.length} problem(s) found).\n`
      : '  self-test: ✗ the guard PASSED its fixtures — it has stopped catching what it exists to catch.\n',
  );
  process.exit(caught ? 0 : 1);
}

if (failures.length > 0) {
  for (const failure of failures) console.log(`  ✗ ${failure}\n`);
  console.log(`  ${failures.length} problem(s) across ${cachedCount} cached function(s).\n`);
  process.exit(1);
}

console.log(
  cachedCount === 0
    ? '  no cached functions yet — the guard is in place before the first one.\n'
    : `  ✓ ${cachedCount} cached function(s), each scoped and taggable.\n`,
);
