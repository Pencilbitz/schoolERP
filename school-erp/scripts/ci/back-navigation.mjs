/**
 * The back arrow lands on a page that exists — on every address in the app.
 *
 * Two answers are checked here, because the arrow now has two. Where somebody
 * CAME FROM is the first, and the trail that records it (`lib/nav-trail.ts`) is
 * walked below over the journeys that used to get the old answer wrong. The
 * hierarchy is the second, and the fallback whenever there is no trail — which
 * is still every pasted link, every new tab and every first page after sign-in,
 * so it is checked over every route in the app exactly as before.
 *
 * The arrow is rendered once, in the shell, for 449 routes nobody will click
 * through by hand. What makes it trustworthy is that its target is computed from
 * a manifest of the real file tree, and that this walks every route in that tree
 * and checks the answer: a real page, not the page you are already on, and never
 * a dead end.
 *
 * It also fails when the manifest has drifted from the tree, because a stale
 * manifest is exactly how a correct-looking resolver starts pointing at 404s.
 */
import { readFileSync } from 'node:fs';

import { EMPTY_TRAIL, previousPage, visit } from '../../src/lib/nav-trail.ts';
import { resolveBack, trailFor } from '../../src/lib/page-trail.ts';
import { backTarget, routeExists } from '../../src/lib/route-parent.ts';
import { MANIFEST_PATH, readRoutes, renderManifest } from '../generate-route-manifest.mjs';

let failed = 0;
const check = (what, ok, why) => {
  if (!ok) failed += 1;
  console.log(`  ${ok ? '✓' : '✗'} ${what}${ok || !why ? '' : `\n      ${why}`}`);
};

console.log('Back navigation\n');

console.log('The route manifest matches the app tree');
const routes = readRoutes();
check(
  `src/lib/routes.generated.ts is current (${routes.length} routes)`,
  readFileSync(MANIFEST_PATH, 'utf8') === renderManifest(routes),
  'A page was added, moved or deleted. Run `npm run routes:manifest`.',
);

/** Dynamic segments are addresses at runtime; give them plausible values. */
const concrete = (route) =>
  route
    .replace(/\[\[\.{3}[^\]]+\]\]/g, 'x')
    .replace(/\[\.{3}[^\]]+\]/g, 'x/y')
    .replace(/\[[^\]]+\]/g, 'x');

/** Which shell serves a route, and therefore which index is its floor. */
const HOMES = [
  ['/parent', '/parent'],
  ['/my', '/my'],
  ['/master', '/master'],
  ['/console', '/master'],
];
const homeFor = (route) =>
  HOMES.find(([prefix]) => route === prefix || route.startsWith(`${prefix}/`))?.[1] ?? '/dashboard';

console.log('\nEvery page can be left, and lands somewhere that exists');
const broken = [];
const selfReferential = [];
for (const route of routes) {
  if (route === '/') continue;
  const path = concrete(route);
  const home = homeFor(route);
  const target = backTarget(path, home);
  if (!target) continue; // Only the shell's own index, which has nowhere above it.
  if (!routeExists(target.href)) broken.push(`${path} → ${target.href}`);
  if (target.href === path) selfReferential.push(path);
}
check(
  'every back target is a route the app serves',
  broken.length === 0,
  broken.slice(0, 10).join('\n      '),
);
check(
  'no page points its back arrow at itself',
  selfReferential.length === 0,
  selfReferential.slice(0, 10).join('\n      '),
);

console.log('\nThe arrow is hidden exactly where there is nothing above it');
for (const home of ['/dashboard', '/parent', '/my', '/master']) {
  check(`${home} shows no arrow`, backTarget(home, home) === null);
}

console.log('\nThe target is the nearest REAL ancestor, not the nearest-looking one');
/*
  Each of these has a gap in the middle: there is no page at /transport/routes,
  none at /inventory/suppliers/[id], none at /academics. Dropping one segment
  would 404; the walk keeps going until it finds a page.
*/
const walks = [
  ['/transport/routes/abc', '/transport'],
  ['/inventory/suppliers/abc/edit', '/inventory/suppliers'],
  ['/library/books/abc/copies/def', '/library/books/abc'],
  ['/academics/subject-teacher-mapping', '/dashboard'],
  ['/students/abc/edit', '/students/abc'],
  ['/students/abc', '/students'],
  ['/settings/fee-numbering', '/settings'],
];
for (const [from, expected] of walks) {
  const target = backTarget(from);
  check(`${from} → ${expected}`, target?.href === expected, `got ${target?.href ?? 'null'}`);
}

console.log('\nThe arrow says where it goes');
const named = [
  ['/students/abc', 'Back to Student Hub'],
  ['/fees/collect/abc', 'Back to Collect Fees'],
  ['/students/abc/edit', 'Back'],
];
for (const [from, label] of named) {
  const target = backTarget(from);
  check(`${from} reads “${label}”`, target?.label === label, `got “${target?.label ?? '—'}”`);
}

console.log('\nThe trail returns you to the page you actually came from');

/** Walk a journey of addresses and hand back the trail it produces. */
function journey(urls) {
  let trail = EMPTY_TRAIL;
  const stamps = [];
  for (const url of urls) {
    const { trail: next, stamp } = visit(trail, url, null);
    trail = next;
    stamps.push(stamp);
  }
  return { trail, stamps };
}

{
  // The case the hierarchy gets wrong: a record reached from somewhere that is
  // not its list. The old answer was "/students"; the right one is the counter.
  const { trail } = journey(['/dashboard', '/fees/collect?class=3A', '/students/abc']);
  const previous = previousPage(trail, '/students/abc');
  check(
    'a student opened from the fee counter goes back to the counter',
    previous?.href === '/fees/collect?class=3A',
    `got ${previous?.href ?? 'null'}`,
  );
  check('and the browser can pop to it', previous?.immediate === true);
}

{
  // Filters, pagers and tab strips push. Stepping back one entry at a time
  // would walk the roll's own filter history and look like a dead arrow.
  const { trail } = journey([
    '/students',
    '/students?q=aarav',
    '/students?q=aarav&page=2',
    '/students/abc',
  ]);
  const previous = previousPage(trail, '/students/abc');
  check(
    'the filtered roll comes back filtered, at the filter last used',
    previous?.href === '/students?q=aarav&page=2',
    `got ${previous?.href ?? 'null'}`,
  );
}

{
  const { trail } = journey(['/fees/collect', '/fees/collect?class=3A', '/fees/collect?class=3A&page=2']);
  check(
    'a page that only ever filtered ITSELF has no previous page',
    previousPage(trail, '/fees/collect') === null,
  );
}

{
  check(
    'a pasted link has no trail at all, and falls back to the hierarchy',
    previousPage(EMPTY_TRAIL, '/students/abc') === null,
  );
}

{
  // Stepping back re-enters a stamped entry: the cursor moves and nothing is
  // appended, so the trail cannot grow by walking back and forth.
  const { trail, stamps } = journey(['/dashboard', '/students', '/students/abc']);
  const popped = visit(trail, '/students', stamps[1]).trail;
  check('a step back appends nothing', Object.keys(popped.entries).length === 3);
  check(
    'and the page before it is still the dashboard',
    previousPage(popped, '/students')?.href === '/dashboard',
  );
  check(
    'a popped entry cannot be popped from — the browser is already there',
    previousPage(popped, '/students')?.immediate === false,
  );
}

{
  // Same page, different record: the arrow must not return to a sibling record
  // by way of the list it was never on.
  const { trail } = journey(['/students', '/students/abc', '/students/def']);
  check(
    'a record opened from a record goes back to that record',
    previousPage(trail, '/students/def')?.href === '/students/abc',
  );
}

{
  // The shape of nearly every save here: the form pushes at its own list, which
  // is the page it was opened FROM. Recording that as a step deeper made the
  // list's arrow point back down into the record just saved.
  const { trail } = journey([
    '/settings/fees',
    '/fees/categories',
    '/fees/categories/abc',
    '/fees/categories',
  ]);
  const previous = previousPage(trail, '/fees/categories');
  check(
    'saving a record and landing back on its list goes back to the hub above it',
    previous?.href === '/settings/fees',
    `got ${previous?.href ?? 'null'}`,
  );
  check(
    'and never forward into the record that was just saved',
    previous?.href !== '/fees/categories/abc',
  );
  check('the return is walked, not popped', previous?.immediate === false);
}

{
  // The same journey once more: pressing back must keep climbing, not swap
  // between the two screens it has already seen.
  let trail = EMPTY_TRAIL;
  for (const url of ['/dashboard', '/students', '/students/abc', '/students']) {
    trail = visit(trail, url, null).trail;
  }
  const first = previousPage(trail, '/students');
  trail = visit(trail, first.href, null).trail;
  check(
    'a second press climbs past the list rather than returning to it',
    previousPage(trail, '/dashboard') === null,
    `got ${previousPage(trail, '/dashboard')?.href ?? 'null'}`,
  );
}

{
  // A list revisited under a different filter is the same page, and the address
  // the arrow later restores is the one last seen.
  const { trail } = journey([
    '/dashboard',
    '/students?q=aarav',
    '/students/abc',
    '/students?q=meera',
  ]);
  check(
    'returning to a list under a new filter records the new filter',
    previousPage(trail, '/students')?.href === '/dashboard',
    `got ${previousPage(trail, '/students')?.href ?? 'null'}`,
  );
  check(
    'and the trail did not grow a second entry for it',
    Object.keys(trail.entries).length === 3,
    `got ${Object.keys(trail.entries).length}`,
  );
}

console.log('\nThe arrow climbs the path beside it, and never jumps a module');
{
  // The case that prompted the rule: a screen opened from the dashboard's rail
  // went back to the dashboard, out of the module the clerk was working in.
  const step = (path, from, carried = null) =>
    resolveBack(path, '/dashboard', from ? { href: from, immediate: true } : null, carried);

  const fromDashboard = step('/fees/collection', '/dashboard');
  check(
    'Fee Receipts opened from the dashboard goes back to the Fee Counter',
    fromDashboard?.href === '/fees' && fromDashboard.label === 'Back to Fee Counter',
    `got ${fromDashboard?.href ?? 'null'} “${fromDashboard?.label ?? '—'}”`,
  );
  check(
    'and so does one opened from another module',
    step('/fees/collection', '/students')?.href === '/fees',
  );

  const filtered = step('/fees/collection', '/fees?term=1');
  check(
    'where the trail names the same page, its filters come back with it',
    filtered?.href === '/fees?term=1' && filtered.immediate === true,
    `got ${filtered?.href ?? 'null'}`,
  );

  const moduleHome = step('/fees', '/dashboard');
  check(
    'only the module’s own home goes back to the dashboard',
    moduleHome?.href === '/dashboard' && moduleHome.immediate === true,
  );

  check(
    'a record still returns to the page it was opened from',
    step('/students/abc', '/fees/collect?class=3A')?.href === '/fees/collect?class=3A',
  );
  check(
    'but a record opened from the dashboard climbs its own path instead',
    step('/students/abc', '/dashboard')?.href === '/students',
  );
  check(
    'with no trail, ?back= still restores the parent list’s query',
    step('/fees/collect/abc', null, 'class=3A')?.href === '/fees/collect?class=3A',
  );
  check('the shell’s index has no arrow', step('/dashboard', '/fees') === null);
}

console.log('\nEvery page has a path, and every link in it is a real page');
{
  const bad = [];
  for (const route of routes) {
    if (route === '/') continue;
    const path = concrete(route);
    const home = homeFor(route);
    const crumbs = trailFor(path, home);
    if (crumbs[0]?.href !== home) bad.push(`${path}: does not start at ${home}`);
    if (!crumbs[crumbs.length - 1]?.current) bad.push(`${path}: does not end on the page`);
    for (const crumb of crumbs) {
      if (crumb.linked && !routeExists(crumb.href)) bad.push(`${path}: links ${crumb.href}`);
      if (crumb.linked && crumb.href === path) bad.push(`${path}: links itself`);
    }
  }
  check('every path starts at its shell, ends on its page, and links only to real pages', bad.length === 0, bad.slice(0, 10).join('\n      '));

  const words = (path, home) => trailFor(path, home).map((crumb) => crumb.label ?? '‹record›').join(' › ');
  const paths = [
    ['/fees/collection', 'Dashboard › Fee Counter › Fee Receipts'],
    ['/fees/collect/abc', 'Dashboard › Fee Counter › Collect Fees › ‹record›'],
    ['/purchases/orders/new', 'Dashboard › Inventory Store › Purchase Desk › Purchase Orders › New'],
    ['/parent/fees/bills', 'Overview › Fees › Bills', '/parent'],
  ];
  for (const [path, expected, home] of paths) {
    const got = words(path, home);
    check(`${path} reads “${expected}”`, got === expected, `got “${got}”`);
  }
}

console.log(failed === 0 ? '\n✓ back navigation holds' : `\n✗ ${failed} failed`);
process.exit(failed === 0 ? 0 : 1);
