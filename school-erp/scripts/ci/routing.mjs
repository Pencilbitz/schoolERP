/**
 * G10 — the address is the tenant.
 *
 * For most of this project's life the subdomain was decoration: it chose the
 * crest on the sign-in card and narrowed the door list, and from the moment a
 * session existed nothing looked at it again. The tenant a request could read
 * came from `profiles.school_id` alone, so one school's session worked at every
 * other school's address — serving its own rows under somebody else's name.
 *
 * Nothing leaked. RLS was never fooled, and that is exactly why this went
 * unnoticed: every row was correct, and only the banner above them was a lie.
 *
 * The contract that fixes it is small enough to state and easy enough to break
 * by adding one plausible-looking rule in the wrong order, so it is checked
 * here rather than remembered. Two halves:
 *
 *   1. `hostVerdict` is a pure function, so the whole table is asked directly.
 *   2. WHERE the middleware applies it, which the table cannot see and which is
 *      the half that turns into a redirect loop when it is wrong.
 */
import { readFileSync } from 'node:fs';

import { hostVerdict } from '../../src/lib/tenant-scope.ts';

let failed = 0;
const check = (what, ok, why) => {
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !why ? '' : `\n      ${why}`}`);
};

const HOSTS = { app: 'app.example.com', master: 'master.example.com' };

const NEUTRAL = { kind: 'neutral' };
const MASTER = { kind: 'master' };
const GREENWOOD = { kind: 'tenant', subdomain: 'greenwood', schoolId: 'school-g' };

const operator = { role: 'super_admin', school_id: null };
const greenwoodStaff = { role: 'admin', school_id: 'school-g' };
const oakridgeStaff = { role: 'admin', school_id: 'school-o' };
const greenwoodParent = { role: 'parent', school_id: 'school-g' };
const schoolless = { role: 'staff', school_id: null };

const verdict = (scope, profile) => hostVerdict(scope, profile, HOSTS);
const passes = (scope, profile) => verdict(scope, profile).action === 'pass';
const sendsTo = (scope, profile, path, host) => {
  const answer = verdict(scope, profile);
  return answer.action === 'redirect' && answer.path === path && answer.host === host;
};

console.log('G10 — tenant routing\n');

console.log('A neutral address changes nothing');
/*
  This is the whole of development, every preview deploy and the plain app, so
  a regression here is not a subtle routing bug — it is nobody being able to
  work. The rules only ever ADD a constraint when the address carries a school.
*/
for (const [name, profile] of [
  ['an operator', operator],
  ['staff with a school', greenwoodStaff],
  ['a parent', greenwoodParent],
  ['somebody with no school', schoolless],
  ['no profile at all', null],
]) {
  check(`${name} passes through`, passes(NEUTRAL, profile));
}

console.log('\nThe master address serves operators and nobody else');
check('an operator passes through to the role rules', passes(MASTER, operator));
check(
  'school staff are sent to the plain address',
  sendsTo(MASTER, greenwoodStaff, '/', HOSTS.app),
  'The console address has no tenant app behind it. Staff who land there must be sent somewhere that does, not shown the panel.',
);
check('a parent is sent to the plain address', sendsTo(MASTER, greenwoodParent, '/', HOSTS.app));
check('an unresolved profile is sent to the plain address', sendsTo(MASTER, null, '/', HOSTS.app));

console.log('\nA tenant address serves that tenant and nobody else');
check(
  'staff of that school pass through',
  passes(GREENWOOD, greenwoodStaff),
  'The ordinary case. If this fails, every signed-in user at their own school is being redirected.',
);
check('a parent of that school passes through', passes(GREENWOOD, greenwoodParent));
check(
  'staff of ANOTHER school go to the chooser',
  sendsTo(GREENWOOD, oakridgeStaff, '/choose-school', undefined),
  'This is the bug the whole contract exists for: a session scoped to Oakridge rendering Greenwood’s address. It must not pass.',
);
check(
  'an operator is sent to the console address',
  sendsTo(GREENWOOD, operator, '/master', HOSTS.master),
  'Operators live outside every tenant. `/master` must not be served from a school’s address.',
);
check(
  'somebody with no school goes to the chooser, not /setup',
  sendsTo(GREENWOOD, schoolless, '/choose-school', undefined),
  '/setup creates a school. At an address where the school plainly exists, it is the wrong question.',
);
check('an unresolved profile goes to the chooser', sendsTo(GREENWOOD, null, '/choose-school', undefined));

console.log('\nA redirect never points at the address it came from');
/*
  Every cross-host answer is checked for a destination that differs from the
  scope that produced it. A verdict that sends a tenant address to itself is a
  loop the browser gives up on, and it is the single easiest mistake to make
  here — `host` defaults to "wherever we are" when it is left off.
*/
check(
  'the tenant→console answer names the console host',
  verdict(GREENWOOD, operator).host === HOSTS.master,
);
check('the master→app answer names the app host', verdict(MASTER, greenwoodStaff).host === HOSTS.app);
check(
  'the same-host answer (the chooser) names no host',
  verdict(GREENWOOD, oakridgeStaff).host === undefined,
  'The chooser lives on the tenant address it narrows to. Naming a host would send it away from the school it exists to offer.',
);

// ─────────────────────────────────────────────────────────────────────────────
// Where the middleware applies it.
// ─────────────────────────────────────────────────────────────────────────────
const MIDDLEWARE = 'src/lib/supabase/middleware.ts';
const code = readFileSync(MIDDLEWARE, 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const at = (needle) => code.indexOf(needle);

console.log('\nThe middleware applies it in the one order that works');

const publicPrefixes = at('PUBLIC_PREFIXES.some(');
const resolve = at('resolveHostScope(');
const unknown = at("scope.kind === 'unknown'");
const switchRoutes = at('SWITCH_ROUTES.some(');
const applied = at('hostVerdict(');
const roleRules = at("const isSuperAdmin = activeRole === 'super_admin'");

check('the middleware resolves the host', resolve > 0);
check('the middleware applies hostVerdict()', applied > 0);
check(
  'the host is resolved AFTER the public prefixes are let through',
  publicPrefixes > 0 && resolve > publicPrefixes,
  'A payment webhook, an attendance terminal and the cron sweeper arrive with no session and no tenant in the address. Refusing them because a hostname did not resolve is the same failure this file has already learned three times.',
);
check(
  'an unregistered address is refused before anything else',
  unknown > 0 && unknown < switchRoutes,
  'An address naming no school must be refused for everybody, signed in or not — otherwise it serves whichever school the visitor happens to be signed into.',
);
check(
  'the verdict is applied AFTER the chooser is let through',
  switchRoutes > 0 && applied > switchRoutes,
  'The verdict can be /choose-school. Applying it before the chooser is let through redirects that page to itself.',
);
check(
  'the verdict is applied BEFORE the role rules',
  roleRules > 0 && applied < roleRules,
  'The role rules send an operator to /master. On a tenant address that is a correct route to an address that must not serve it.',
);
/*
  Since 0343 the identity these rules turn on is the SESSION's, not the account's.
  One login open on two machines has one `profiles` row and two sessions, so
  routing on the profile sent the dashboard browser wherever the OTHER browser
  last walked — an operator to /master, a parent to /parent, mid-session, with
  nothing on screen to explain it. `activeRole` / `activeSchoolId` resolve
  through `my_session_gate()` — which composes `my_session_context()` — and fall
  back to the profile only when the session has never been pinned.

  Pinned here because it reverts so quietly: `profile.role` is still in scope,
  still non-null, and still right for the single-session case that every manual
  test uses.
*/
check(
  'the role rules turn on the session identity, not the profile',
  roleRules > 0 && !/const isSuperAdmin = profile\?\.role/.test(code),
  'Routing on profile.role hands this browser whichever door the account last opened somewhere else.',
);
check(
  'the host verdict is asked about the session identity',
  /hostVerdict\(\s*scope,\s*\{\s*role: activeRole,\s*school_id: activeSchoolId\s*\}/.test(code),
  'The verdict answers "is this browser standing in the school the address names". Asked about the profile, it answers for a different browser.',
);
/*
  Named for the call the middleware actually makes, not the one underneath it.

  This asserted `my_session_context` and had been failing for as long as anybody
  had looked. Nothing was broken: the middleware fetches the identity through
  `my_session_gate()`, a single round trip that composes `my_session_context()`
  alongside the profile columns and the denied-screen list — the consolidation
  0376/0377 made to stop this file costing five sequential queries. The old
  function is still called, one level down, and the only surviving mention of it
  HERE is in a comment, which this file strips before searching.

  So the guard was reporting its own age. The check that matters is unchanged —
  the identity must be resolved before anything routes on it — and it is now
  asked about the call this file really contains.
*/
const identity = at('my_session_gate');
check(
  'the session identity is resolved before anything routes on it',
  identity > 0 && identity < applied,
  'Routing before the identity is known routes on whatever the profile happened to say.',
);
check(
  'the unregistered address is answered, not redirected',
  /scope\.kind === 'unknown'[\s\S]{0,400}status: 404/.test(code),
  'There is nowhere honest to send them: we do not know which school they meant, and guessing lands them at somebody else’s.',
);

console.log('\nThe chooser is a dead end, not a bounce');
/*
  `/choose-school` is where a mismatched session is sent, so it is the one page
  that must never answer with a landing route it does not hold. It did, before
  the boundary existed — `landingFor(...)` was the no-doors case — and against a
  tenant address that is an unbreakable loop: chooser → /dashboard → chooser.
*/
const chooser = readFileSync('src/app/(chooser)/choose-school/page.tsx', 'utf8')
  .replace(/\/\*[\s\S]*?\*\//g, '')
  .replace(/^\s*\/\/.*$/gm, '');

const landings = chooser.match(/redirect\(landingFor\(/g) ?? [];
check(
  'every landing redirect is guarded by "the address named no school"',
  landings.length > 0 &&
    (chooser.match(/!hostSchool\)\s*redirect\(landingFor\(|hostSchool\b[\s\S]{0,200}?redirect\(landingFor\(/g) ?? [])
      .length >= landings.length,
  `${landings.length} redirect(landingFor(...)) call(s) found; each must be reachable only when hostSchool is absent, or a session with no door at this school bounces between here and its own landing route forever.`,
);
check(
  'the no-door case renders a refusal',
  /NoDoorHere/.test(chooser),
  'A session with no door at the school in the address needs a reason and a way out, not a redirect.',
);

console.log(
  failed === 0
    ? '\nG10: PASS — a session cannot render under a school it does not belong to.'
    : `\nG10: FAIL — ${failed} check(s) failed.`,
);
process.exit(failed === 0 ? 0 : 1);
