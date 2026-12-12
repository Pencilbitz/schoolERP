/**
 * G15 — screen-level permissions refuse exactly what was ticked.
 *
 * Migration 0380 put a new gate in front of every route in the application, and
 * the half that decides whether a request is refused is a string comparison in
 * `src/lib/auth/screen-access.ts`. Two ways that goes wrong, both silent:
 *
 *   A denial on a section index swallows the module. `/fees` is a prefix of
 *   every fee screen there is, so a subtree rule on it takes the counter, the
 *   reports and the receipt designer — from an administrator who unticked one
 *   row in a list of eighteen and was told it was one screen.
 *
 *   A denial on an ordinary screen fails to cover its detail view. Withhold
 *   `/fees/structures` and leave `/fees/structures/<class>` open, and the
 *   restriction is one hand-typed URL deep, which is worse than no restriction
 *   because it reads as one on the screen that set it.
 *
 * Plus the manifest itself: the editor offers the hrefs in
 * `screens.generated.ts` and the middleware matches against the same file, so a
 * stale one is an administrator ticking a screen nothing will ever refuse.
 *
 *   npm run ci:screens
 */
import { readFileSync } from 'node:fs';

import { MANIFEST_PATH, renderManifest, scanScreens } from '../generate-screen-manifest.ts';
import {
  ALL_SCREENS,
  denialCovers,
  deniedScreenFor,
  isDeniable,
  screenKey,
} from '@/lib/auth/screen-access';
import { ALL_PAGE_KEYS } from '@/lib/auth/permissions';
import { ALL_PARENT_PAGE_KEYS } from '@/lib/auth/parent-permissions';

let failed = 0;
const check = (what: string, ok: boolean, why?: string) => {
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !why ? '' : `\n      ${why}`}`);
};

console.log('G15 — screen permissions\n');

/* -------------------------------------------------------------------------- */

console.log('The manifest matches the application');

const { rows, ungoverned } = scanScreens();
check(
  `src/lib/screens.generated.ts is current (${rows.length} screens)`,
  readFileSync(MANIFEST_PATH, 'utf8') === renderManifest(rows),
  'A page was added, moved or renamed, or the menu changed. Run `npm run screens:manifest`.',
);

/*
 * A page that answers to no grant cannot be withheld from anybody, so the
 * count is held down rather than left to drift. Two are expected and both are
 * harmless: `/transactions` is a bare `redirect()` with no screen behind it,
 * and `/academics/subject-teacher-mapping` is an index whose three tabs each
 * carry their own guard and each get their own row. A THIRD means somebody
 * added a page whose `requirePage()` this scanner cannot see — usually a guard
 * that moved two levels deep into a loader — and it is silently ungovernable
 * until the page names its key or an ancestor does.
 */
check(
  `at most 2 pages answer to no grant (${ungoverned.length})`,
  ungoverned.length <= 2,
  `${ungoverned.join(', ')} — give the page a requirePage() the scanner can see, or a governed ancestor.`,
);

/*
 * Two grants have no page-wise control, on purpose.
 *
 * `dashboard` is the one screen a refusal SENDS people to, so it is excluded
 * from the manifest entirely — withholding it is a redirect loop, and the
 * module grant already decides who gets a dashboard.
 *
 * `integrations` gates the operator console's tenant tabs under `(super)`, and
 * the console is not a tenant's to configure: its routes answer to a platform
 * operator, not to a role in a school. If a tenant-facing integrations screen
 * is ever added, delete it from this list rather than widening the check.
 *
 * Anything else appearing here is a module whose screens went invisible —
 * usually a guard that moved somewhere the scanner cannot read — and its rows
 * silently stopped being controllable.
 */
const NO_SCREENS_BY_DESIGN = new Set(['dashboard', 'integrations']);

const barren = ALL_PAGE_KEYS.filter(
  (key) => !NO_SCREENS_BY_DESIGN.has(key) && !ALL_SCREENS.some((screen) => screen.page === key),
);
check(
  'every module offers at least one page to control',
  barren.length === 0,
  `${barren.join(', ')} — a grant with no screen under it offers nothing to withhold.`,
);

const vocabulary = new Set<string>([...ALL_PAGE_KEYS, ...ALL_PARENT_PAGE_KEYS]);
const orphans = ALL_SCREENS.filter((screen) => !vocabulary.has(screen.page));
check(
  'every screen is gated by a page key that exists',
  orphans.length === 0,
  `${orphans.map((s) => `${s.href} → ${s.page}`).join(', ')} — a screen whose module grant is not in either catalogue can never be withheld, because the denial is only read for a page the role holds.`,
);

const duplicates = ALL_SCREENS.length - new Set(ALL_SCREENS.map((s) => s.href)).size;
check(
  'no href appears twice',
  duplicates === 0,
  'Two rows for one door means two ticks that disagree about whether it is open.',
);

/* -------------------------------------------------------------------------- */

console.log('\nAn address is normalised the same way on both sides');

check("a query string is not part of the address", screenKey('/bulk-upload?entity=student') === '/bulk-upload');
check('a trailing slash is not part of the address', screenKey('/fees/collect/') === '/fees/collect');
check('the root survives normalisation', screenKey('/') === '/');

/* -------------------------------------------------------------------------- */

console.log('\nHow far a denial reaches');

const index = ALL_SCREENS.find((screen) => screen.exact);
const nested = ALL_SCREENS.find((screen) => !screen.exact && screen.href.split('/').length > 2);

check(
  'the manifest actually contains both kinds',
  Boolean(index && nested),
  'Without an exact row and a nested row there is nothing here to test.',
);

if (index) {
  check(
    `a section index denies only itself (${index.href})`,
    denialCovers(index.href, index.href) && !denialCovers(index.href, `${index.href}/anything`),
    `${index.href} is the prefix of every screen in its module; a subtree rule there takes the whole module, which is the module grant's job.`,
  );
}

if (nested) {
  check(
    `an ordinary screen denies its subtree (${nested.href})`,
    denialCovers(nested.href, nested.href) &&
      denialCovers(nested.href, `${nested.href}/abc`) &&
      denialCovers(nested.href, `${nested.href}/abc/def`),
    'A screen and its detail view are one destination to the person being refused.',
  );
  check(
    'a denial does not reach a sibling',
    !denialCovers(nested.href, `${nested.href}-other`),
    'Prefix matching without the separator refuses /fees/types-archive because /fees/types was withheld.',
  );
}

check(
  'a denial naming a screen the menu no longer has is read as exact',
  denialCovers('/gone/away', '/gone/away') && !denialCovers('/gone/away', '/gone/away/x'),
  'A row left behind by a screen that moved must not refuse something the administrator never pointed at.',
);

/* -------------------------------------------------------------------------- */

console.log('\nWhat the deny-list may not refuse');

check(
  'the dashboard is never deniable',
  !isDeniable('/dashboard'),
  'A refusal redirects TO /dashboard. Denying it is a redirect loop, not a restriction.',
);
check('API routes are never deniable', !isDeniable('/api/reports/fees'));
check('auth routes are never deniable', !isDeniable('/auth/callback'));
check('an ordinary screen is deniable', isDeniable('/fees/structures'));

/* -------------------------------------------------------------------------- */

console.log('\nThe answer names the rule');

check(
  'an empty deny-list refuses nothing',
  deniedScreenFor('/fees/structures', []) === null &&
    deniedScreenFor('/fees/structures', null) === null,
  'Every tenant is in this state until somebody unticks a screen — it must be a no-op.',
);
if (nested) {
  check(
    'a match returns the withheld screen, not a boolean',
    deniedScreenFor(`${nested.href}/7`, [nested.href]) === nested.href,
    'The refusal says which screen was withheld, the same way requirePage names the module.',
  );
  check(
    'an unrelated rule does not match',
    deniedScreenFor('/nowhere-at-all', [nested.href]) === null,
  );
}

check(
  'a fragment never survives into an address',
  screenKey('/fees/cancel#cancellation-queue') === '/fees/cancel' &&
    !ALL_SCREENS.some((screen) => screen.href.includes('#')),
  'The server is never sent a fragment, so a rule naming one is a tick that can refuse nothing.',
);

/* -------------------------------------------------------------------------- */

console.log(`\n${failed === 0 ? '✓ screen permissions hold' : `✗ ${failed} problem(s)`}`);
if (failed > 0) process.exit(1);
