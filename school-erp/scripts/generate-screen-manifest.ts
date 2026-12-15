/**
 * Every page in the application, with the grant that gates it — as plain data.
 *
 * ── Why this is generated and not imported ────────────────────────────────
 * The middleware matches a request against this list, and the middleware is the
 * one place in the application that must not touch a `'use client'` module. The
 * menu (`PRIMARY_NAV`, `MODULE_SECTIONS`, `PARENT_NAV`, `SETTINGS_GROUPS`)
 * carries icons, so every
 * entry in it is a client reference: importing it into `middleware.ts` puts the
 * icon set in the edge bundle at best, and hands the runtime a proxy where it
 * expected a value at worst (G2 rule 2). Flattened here, at author time, into
 * `src/lib/screens.generated.ts` — four strings and a boolean per row.
 *
 * ── Why the ROUTE TREE and not the menu ───────────────────────────────────
 * This read the menu first, and the menu is not the application. It declares
 * 157 destinations; the dashboard and the portal serve 465. Settings alone has
 * 131 pages and names five of them in a submenu — so a school asking to
 * withhold the fee-challan designer, the letter templates or the promotion
 * screen found no row to untick, because those pages have never been menu rows.
 * They are reached from the Settings hub's tiles, which is a grid this file
 * could not see.
 *
 * So the list starts from the real file tree, and the menu is consulted only
 * for a better LABEL. A page that exists is a page that can be withheld.
 *
 * ── Which grant gates a page, decided in this order ───────────────────────
 *   1. The `requirePage('x')` in the page file. Not a guess: it is the call
 *      that actually refuses people, and a denial is only honoured for a role
 *      holding that same key (0380's reduction joins on it). Any other answer
 *      here would write rules the database ignores.
 *   2. The same call in a module the page imports, one level deep — half the
 *      fee and exam screens keep their guard in a loader.
 *   3. The menu's declaration for that href.
 *   4. The nearest ancestor route that resolved one of the above.
 *
 * A page none of those reach is dropped and counted, and `npm run ci:screens`
 * prints the number so it cannot quietly grow.
 *
 *   npm run screens:manifest
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path, { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { PARENT_NAV } from '@/app/(parent)/parent-nav';
import { MODULE_SECTIONS, PRIMARY_NAV, SETTINGS_GROUPS } from '@/lib/navigation';

export interface ScreenRow {
  href: string;
  label: string;
  page: string;
  /**
   * True when this page has pages of its own beneath it.
   *
   * It decides how far a denial reaches. A leaf covers its subtree, because a
   * screen and its detail view are one destination to the person being refused:
   * withholding `/fees/structures` has to refuse `/fees/structures/<class>`, or
   * the restriction is one hand-typed URL deep.
   *
   * A page with children cannot work that way. `/fees` is the prefix of every
   * fee screen there is and `/settings` of a hundred and thirty — a subtree rule
   * on either would take a whole module from somebody who unticked one row in a
   * list. So a parent denies itself and nothing else, and each of its children
   * carries its own tick. That is what makes this page-wise control rather than
   * a blunter second copy of the module grant.
   */
  exact: boolean;
}

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const APP = path.join(ROOT, 'src/app');

export const MANIFEST_PATH = new URL('../src/lib/screens.generated.ts', import.meta.url);

/**
 * A screen is addressed by its PATH, and by nothing else.
 *
 * `?entity=student` is a preset on one door, not a second door, and
 * `#cancellation-queue` is a place to scroll to on arrival — the server never
 * receives a fragment at all, so a rule naming one could never match a request.
 * Both are cut here so the menu's two spellings of `/fees/cancel` are one row
 * with one switch.
 */
export function screenKey(href: string): string {
  const p = href.split(/[?#]/)[0];
  return p.length > 1 && p.endsWith('/') ? p.slice(0, -1) : p;
}

/* -------------------------------------------------------------------------- */
/* The file tree                                                               */
/* -------------------------------------------------------------------------- */

const isGroup = (name: string) => name.startsWith('(') && name.endsWith(')');
const isNotRouted = (name: string) => name.startsWith('_') || name.startsWith('@');

/** Only the two shells a tenant's grants govern. The operator console is not one. */
const GOVERNED_GROUPS = ['(dashboard)', '(parent)'];

function walk(dir: string, segments: string[], out: { route: string; file: string }[]) {
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) {
      if (isNotRouted(entry) || entry === 'api') continue;
      walk(full, isGroup(entry) ? segments : [...segments, entry], out);
    } else if (entry === 'page.tsx') {
      out.push({ route: segments.length > 0 ? `/${segments.join('/')}` : '/', file: full });
    }
  }
}

const GUARD = /require(?:Writable|Parent)?Page\(\s*'([a-z_]+)'/;

/** The grant a page declares, following its own imports one level deep. */
function declaredKey(file: string): string | null {
  const src = readFileSync(file, 'utf8');
  const direct = src.match(GUARD);
  if (direct) return direct[1];

  for (const match of src.matchAll(/from '(@\/[^']+)'/g)) {
    const base = path.join(ROOT, 'src', match[1].slice(2));
    for (const candidate of [`${base}.ts`, `${base}.tsx`, path.join(base, 'index.ts')]) {
      if (!existsSync(candidate)) continue;
      const nested = readFileSync(candidate, 'utf8').match(GUARD);
      if (nested) return nested[1];
    }
  }
  return null;
}

const humanise = (segment: string) => {
  const words = segment.replace(/-/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/**
 * A name for a page the menu never names.
 *
 * The last segment alone is not enough once the list is the whole route tree:
 * Fees has three pages ending in `new` and two in `assign`, and a column of
 * rows all reading "New" is a column where somebody unticks the one above the
 * one they meant. Anything three segments deep carries its parent — "Categories
 * · New" — which is how the sentence reads out loud anyway.
 */
function derivedLabel(route: string): string {
  const parts = route.split('/').filter(Boolean);
  const last = parts.at(-1) ?? route;
  if (parts.length < 3) return humanise(last);
  return `${humanise(parts.at(-2) ?? '')} · ${humanise(last)}`;
}

/**
 * Names for pages that were taken out of the menu but are still opened from
 * buttons elsewhere. With no menu row to borrow a name from, `derivedLabel`
 * would call `/exams/new` just "New" in the access list, a row nobody could
 * place.
 */
const UNLISTED_LABELS: Record<string, string> = {
  '/exams/new': 'New assessment',
};

/* -------------------------------------------------------------------------- */

export interface ScreenScan {
  rows: ScreenRow[];
  /** Pages no grant could be resolved for. Reported rather than hidden. */
  ungoverned: string[];
}

export function scanScreens(): ScreenScan {
  const menuLabel = new Map<string, string>();
  const menuPage = new Map<string, string>();
  const menuExact = new Set<string>();

  const remember = (href: string, label: string, page: string, exact: boolean) => {
    const key = screenKey(href);
    if (!menuLabel.has(key)) {
      menuLabel.set(key, label);
      menuPage.set(key, page);
    }
    if (exact) menuExact.add(key);
  };

  for (const item of PRIMARY_NAV) remember(item.href, item.label, item.page, item.exact === true);
  for (const sections of Object.values(MODULE_SECTIONS)) {
    for (const section of sections) {
      for (const link of section.links) {
        remember(link.href, link.label, link.page, link.exact === true);
      }
    }
  }
  for (const item of PARENT_NAV) remember(item.href, item.label, item.key, item.exact === true);

  /*
   * The settings hub names eighty-odd tiles the sidebar never mentions, and
   * this file could not see one of them: `/settings/report-card` came out as
   * "Report card" and `/exams/masters` as "Masters" — `derivedLabel`'s guess,
   * printed in the one list an administrator reads when deciding which pages to
   * withhold. The hub is a menu too; it is just drawn as a grid.
   *
   * LABEL ONLY, deliberately. A hub entry carries a `page` as well, but which
   * grant gates a route is settled by the `requirePage` in the file and the
   * ancestor rules above it — letting a tile vote on that would move real
   * grants about as a side effect of renaming a menu. So this sets `menuLabel`
   * and not `menuPage`, which is also why it does not go through `remember`.
   *
   * Last of the four, so a page named in both the sidebar and the hub keeps the
   * sidebar's name: that is the one a reader has seen.
   */
  for (const group of SETTINGS_GROUPS) {
    for (const entry of group.entries) {
      const key = screenKey(entry.href);
      if (!menuLabel.has(key)) menuLabel.set(key, entry.title);
    }
  }

  const found: { route: string; file: string }[] = [];
  for (const group of GOVERNED_GROUPS) {
    const dir = path.join(APP, group);
    if (existsSync(dir)) walk(dir, [], found);
  }

  /*
   * A dynamic segment is not a door somebody is given or refused — it is one
   * door serving a thousand records. `/students/[id]` gets no tick of its own
   * and is covered by its parent's subtree rule instead, which is both what an
   * administrator means and the only thing that could be written down.
   */
  const staticRoutes = found
    .filter(({ route }) => !route.includes('['))
    // `/dashboard` is where a refusal SENDS people; see `isDeniable`.
    .filter(({ route }) => route !== '/dashboard')
    .sort((a, b) => a.route.localeCompare(b.route));

  const keyByRoute = new Map<string, string>();
  for (const { route, file } of staticRoutes) {
    const key = declaredKey(file) ?? menuPage.get(route);
    if (key) keyByRoute.set(route, key);
  }

  /** The nearest ancestor that knows which grant it answers to. */
  function inherited(route: string): string | null {
    const parts = route.split('/').filter(Boolean);
    for (let i = parts.length - 1; i > 0; i -= 1) {
      const key = keyByRoute.get(`/${parts.slice(0, i).join('/')}`);
      if (key) return key;
    }
    return null;
  }

  const allRoutes = new Set(staticRoutes.map(({ route }) => route));
  const hasChildren = (route: string) =>
    [...allRoutes].some((other) => other !== route && other.startsWith(`${route}/`));

  const rows: ScreenRow[] = [];
  const ungoverned: string[] = [];

  for (const { route } of staticRoutes) {
    const page = keyByRoute.get(route) ?? inherited(route);
    if (!page) {
      ungoverned.push(route);
      continue;
    }
    rows.push({
      href: route,
      label: menuLabel.get(route) ?? UNLISTED_LABELS[route] ?? derivedLabel(route),
      page,
      exact: hasChildren(route) || menuExact.has(route),
    });
  }

  return { rows, ungoverned };
}

export function renderManifest(rows: ScreenRow[]): string {
  const body = rows
    .map(
      (row) =>
        `  { href: ${JSON.stringify(row.href)}, label: ${JSON.stringify(row.label)}, page: ${JSON.stringify(row.page)}, exact: ${row.exact} },`,
    )
    .join('\n');

  return `// Generated by scripts/generate-screen-manifest.ts — do not edit.
// Run \`npm run screens:manifest\` after adding a page or changing the menu.

export interface ScreenRow {
  href: string;
  label: string;
  page: string;
  /** A page with children denies only itself; a leaf denies its subtree. */
  exact: boolean;
}

export const SCREENS: readonly ScreenRow[] = [
${body}
];
`;
}

const invokedDirectly =
  process.argv[1] !== undefined && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const { rows, ungoverned } = scanScreens();
  writeFileSync(MANIFEST_PATH, renderManifest(rows));
  console.log(`✓ wrote ${rows.length} screens to src/lib/screens.generated.ts`);
  if (ungoverned.length > 0) {
    console.log(`  ${ungoverned.length} page(s) answer to no grant: ${ungoverned.join(', ')}`);
  }
}
