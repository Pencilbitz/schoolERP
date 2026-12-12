/**
 * G2 — the module boundary lint.
 *
 * Two rules, both enforcing constraints the React/Next module system has but
 * neither `tsc` nor `eslint` checks:
 *
 *   1. A `'use server'` module may export ONLY async functions. Anything else
 *      — a Zod schema, a constant, a class — is replaced by `undefined` on the
 *      client. `zodResolver(undefined)` then throws "Invalid input: not a Zod
 *      schema" when the form opens. Type-only exports are fine: they are erased
 *      before the boundary exists.
 *
 *   2. A server component must not import a runtime *value* from a
 *      `'use client'` module. It receives a client-reference proxy, not the
 *      value, so `SOME_ARRAY.map(...)` throws "is not a function".
 *
 * Both failures are invisible to `tsc`, `next build` and `eslint`, and both
 * happened in this repo on 2026-08-01 (docs/architecture/iam/00-README.md §0.6).
 * This is the static half of that guard; `smoke-authenticated.mjs` is the
 * runtime half.
 *
 *   node scripts/ci/module-boundaries.mjs
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

// A path, not a URL pathname — see the note in ./alias-hook.mjs.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const SRC = join(ROOT, 'src');

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else if (/\.(ts|tsx)$/.test(entry)) out.push(full);
  }
  return out;
}

const files = walk(SRC);
const problems = [];

/* -------------------------------------------------------------------------- */
/* Rule 1 — 'use server' modules export only async functions                   */
/* -------------------------------------------------------------------------- */

const serverModules = [];

for (const file of files) {
  const src = readFileSync(file, 'utf8');
  if (!/^\s*['"]use server['"]/m.test(src.split('\n').slice(0, 3).join('\n'))) continue;
  serverModules.push(file);

  const lines = src.split('\n');
  lines.forEach((line, i) => {
    /*
     * A type or interface DECLARED here is erased before the boundary exists,
     * and is fine: `export type Foo = …`, `export interface Foo {…}`.
     */
    if (/^export\s+(type|interface)\s+\w/.test(line)) return;

    /*
     * A type RE-EXPORT is not fine, however harmless it reads.
     *
     * `export type { AnswerValue }` sat at the end of
     * `features/parent-forms/portal-actions.ts` and crashed the whole module:
     *
     *   ReferenceError: AnswerValue is not defined
     *       at module evaluation (.next/server/chunks/ssr/…)
     *
     * The name had been brought in with an inline `type` import, so it was
     * already erased from the import statement; the re-export then survived
     * into the compiled chunk as a reference to a binding that no longer
     * existed. Sending a parent form threw before a single line of the action
     * ran, and the family's answers were lost. This rule used to whitelist the
     * form on the reasoning that types are erased — true of `tsc`'s own emit,
     * not of this one, and the file sailed through G2 while the portal was
     * broken in production.
     *
     * Declare the type where it lives and import it from there.
     */
    const reExport = line.match(/^export\s+type\s*\{\s*([^}]*)\}/);
    if (reExport) {
      problems.push({
        rule: 'G2.1',
        file: relative(ROOT, file),
        line: i + 1,
        detail:
          `'use server' module re-exports the type(s) \`${reExport[1].trim()}\` — ` +
          'a type re-export survives into the compiled chunk as an undefined ' +
          'binding and throws on module evaluation. Import it from the module ' +
          'that declares it instead.',
        severity: 'error',
      });
      return;
    }

    const m = line.match(/^export\s+(const|let|var|class|enum|function)\s+(\w+)/);
    if (!m) return;

    const [, kind, name] = m;
    if (kind === 'function' && /^export\s+async\s+function/.test(line)) return;

    // `export const x = async (…) =>` and `export const x = someAsyncFn` are
    // accepted by Next when the value is an async function, but only the
    // arrow form is statically provable. Flag bare re-binds as a warning.
    const isAsyncArrow = /=\s*async\s*(\(|function)/.test(line);
    if (kind === 'const' && isAsyncArrow) return;

    problems.push({
      rule: 'G2.1',
      file: relative(ROOT, file),
      line: i + 1,
      detail: `'use server' module exports \`${kind} ${name}\` — only async functions survive the boundary`,
      severity: kind === 'const' && !/Schema|SCHEMA/.test(name) ? 'warn' : 'error',
    });
  });
}

/* -------------------------------------------------------------------------- */
/* Rule 2 — server components importing values from 'use client' modules      */
/* -------------------------------------------------------------------------- */

const clientModules = new Set();
for (const file of files) {
  const head = readFileSync(file, 'utf8').split('\n').slice(0, 3).join('\n');
  if (/^\s*['"]use client['"]/m.test(head)) clientModules.add(relative(ROOT, file));
}

function resolveImport(fromFile, spec) {
  if (!spec.startsWith('@/')) return null;
  const base = join(SRC, spec.slice(2));
  for (const ext of ['.ts', '.tsx', '/index.ts', '/index.tsx']) {
    const candidate = base + ext;
    try {
      statSync(candidate);
      return relative(ROOT, candidate);
    } catch {
      /* keep looking */
    }
  }
  return null;
}

for (const file of files) {
  const src = readFileSync(file, 'utf8');
  const head = src.split('\n').slice(0, 3).join('\n');
  if (/^\s*['"]use client['"]/m.test(head)) continue; // client → client is fine

  const importRe = /import\s+(?!type\b)([\s\S]*?)\s+from\s+'([^']+)'/g;
  let m;
  while ((m = importRe.exec(src)) !== null) {
    const [full, clause, spec] = m;
    const target = resolveImport(file, spec);
    if (!target || !clientModules.has(target)) continue;

    // `import type { X }` and inline `{ type X }` are erased.
    const named = clause.match(/\{([\s\S]*)\}/);
    const values = named
      ? named[1]
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith('type '))
      : [clause.trim()];

    if (values.length === 0) continue;

    /**
     * A COMPONENT is the legitimate case: a server component may render a
     * client one, and React hands it a reference that works.
     *
     * "Capitalised" was too coarse a test for that. On 2026-08-14 a server page
     * imported `MERGE_ROWS` — an array — from a 'use client' module and this
     * rule waved it through because it starts with a capital. It compiled, and
     * then failed at page-data collection with "e.MERGE_ROWS.map is not a
     * function", which is precisely the runtime-only failure class G2 exists to
     * find before the build does.
     *
     * A component is PascalCase — a capital, and a lowercase letter somewhere.
     * SCREAMING_SNAKE_CASE has no lowercase at all, and is a constant that
     * crosses no boundary safely.
     *
     * "Capital followed immediately by lowercase" was the first attempt and was
     * too strict at the other end: `XCircle` and `GRNWorkspace` are components,
     * but each has two capitals up front, so the rule called them constants and
     * failed the build over an icon import that rule 3 had just prescribed.
     */
    const plainValues = values.filter((v) => {
      const name = v.split(/\s+as\s+/)[0].trim();
      if (!name) return false;
      const isComponent = /^[A-Z]/.test(name) && /[a-z]/.test(name);
      return !isComponent;
    });
    if (plainValues.length === 0) continue;

    problems.push({
      rule: 'G2.2',
      file: relative(ROOT, file),
      line: src.slice(0, m.index).split('\n').length,
      detail:
        `server module imports value(s) \`${plainValues.join(', ')}\` from ` +
        `'use client' module ${spec} — receives a client-reference proxy`,
      severity: 'error',
    });
  }
}

/* -------------------------------------------------------------------------- */
/* Rule 3 — a function handed the other way across the boundary               */
/*                                                                            */
/* Rule 2 catches a server module IMPORTING a value from a client one. This is */
/* the mirror image, and it is the one that actually shipped: a server         */
/* component imports `Ban` straight from the icon set and renders           */
/* `<EmptyState icon={Ban} />`, where EmptyState is 'use client'. React has to  */
/* serialize that prop and a plain function has no wire representation, so it   */
/* fails at render with "Functions cannot be passed directly to Client          */
/* Components".                                                                */
/*                                                                            */
/* Invisible to tsc — the types are perfectly correct — and G1 missed the one   */
/* that shipped because it lived on a [slug] route, which the smoke walk skips. */
/* The fix is always the same: import the icon from '@/components/icons', which */
/* is a 'use client' re-export, so each icon becomes a serializable client      */
/* reference instead of a function.                                            */
/* -------------------------------------------------------------------------- */

/*
 * A module with no 'use client' of its own is still client code if the only
 * things that import it are client modules — the directive marks the ENTRY to
 * a client tree, not every file in it. Checking the directive alone flags every
 * leaf component under a client parent, which is a guard that cries wolf.
 *
 * So: walk out from each 'use client' module and treat everything reachable as
 * client too. A page is never imported by anything, which is why the bug this
 * rule exists for — a raw icon in a route file — still lands.
 */
const clientReachable = new Set(clientModules);
{
  const importsOf = new Map();
  for (const file of files) {
    const src = readFileSync(file, 'utf8');
    const out = [];
    for (const m of src.matchAll(/from\s+'([^']+)'/g)) {
      const target = resolveImport(file, m[1]);
      if (target) out.push(target);
    }
    importsOf.set(relative(ROOT, file), out);
  }

  const queue = [...clientModules];
  while (queue.length > 0) {
    const current = queue.pop();
    for (const next of importsOf.get(current) ?? []) {
      if (!clientReachable.has(next)) {
        clientReachable.add(next);
        queue.push(next);
      }
    }
  }
}

for (const file of files) {
  const src = readFileSync(file, 'utf8');
  // Reachability, not the directive: see above.
  if (clientReachable.has(relative(ROOT, file))) continue;

  /* Icons imported as raw functions, by the name this file calls them. */
  const raw = new Set();
  /*
   * `[^{}]` rather than `[\s\S]`: the pattern is anchored on the icon-set path at
   * the END, so a dot-all body expands from the file's FIRST `import {` all the
   * way down to this one, swallowing every import in between into one blob. The
   * first icon in the list then arrives glued to that blob instead of as its own
   * name — which is why `icon={ClipboardList}` sat unreported next to three
   * identical violations the rule did catch.
   */
  const iconRe = /import\s+(?!type\b)\{([^{}]*)\}\s+from\s+['"]@\/components\/icon-set['"]/g;
  let lm;
  while ((lm = iconRe.exec(src)) !== null) {
    for (const entry of lm[1].split(',')) {
      const name = entry.trim().split(/\s+as\s+/).pop()?.trim();
      if (name && !entry.trim().startsWith('type ')) raw.add(name);
    }
  }
  if (raw.size === 0) continue;

  /* Where every imported name comes from, so a JSX tag can be resolved. */
  const origin = new Map();
  const anyImportRe = /import\s+(?!type\b)([\s\S]*?)\s+from\s+'([^']+)'/g;
  let am;
  while ((am = anyImportRe.exec(src)) !== null) {
    const [, clause, spec] = am;
    const named = clause.match(/\{([\s\S]*)\}/);
    const names = named
      ? named[1].split(',').map((v) => v.trim()).filter((v) => v && !v.startsWith('type '))
      : [clause.trim()];
    for (const entry of names) {
      const local = entry.split(/\s+as\s+/).pop()?.trim();
      if (local) origin.set(local, spec);
    }
  }

  /* Every `prop={Icon}` whose value is one of those raw functions. */
  const propRe = /(\w+)=\{([A-Z][\w]*)\}/g;
  let pm;
  while ((pm = propRe.exec(src)) !== null) {
    const [, prop, value] = pm;
    if (!raw.has(value)) continue;

    /* The tag it sits inside: the nearest `<Component` before it. */
    const before = src.slice(0, pm.index);
    const tags = [...before.matchAll(/<([A-Z][\w.]*)/g)];
    const tag = tags.length ? tags[tags.length - 1][1].split('.')[0] : null;
    if (!tag) continue;

    const spec = origin.get(tag);
    if (!spec) continue; // defined in this file, or not a component at all
    const target = resolveImport(file, spec);
    if (!target || !clientModules.has(target)) continue;

    problems.push({
      rule: 'G2.3',
      file: relative(ROOT, file),
      line: before.split('\n').length,
      detail:
        `passes \`${prop}={${value}}\` — a raw '@/components/icon-set' function — to <${tag}>, ` +
        `which is 'use client'. Import ${value} from '@/components/icons' instead`,
      severity: 'error',
    });
  }
}

/* -------------------------------------------------------------------------- */

/* -------------------------------------------------------------------------- */
/* Rule 3 — 'use client' modules importing values from server-only modules     */
/*                                                                            */
/* The mirror of rule 2, and the one that keeps happening. A module marked     */
/* `import 'server-only'` drags its whole import graph into the client bundle  */
/* when a `'use client'` file imports a VALUE from it.                         */
/*                                                                            */
/* Neither `tsc` nor `next build` catches it: `tsc` sees a perfectly good      */
/* type, and the build only fails if the poisoned graph happens to reach an    */
/* API the browser bundle rejects. When it does fail it fails as the whole     */
/* dashboard layout refusing to compile, with an import trace naming five      */
/* files and no obvious culprit. On 2026-08-13 that happened twice in one      */
/* afternoon — collection-rules.ts and certificate-print.ts — and both were    */
/* fixed the same way: split the shape and the constants out of the reader.    */
/*                                                                            */
/* Type-only imports are fine; they are erased before the boundary exists.     */
/* -------------------------------------------------------------------------- */

const serverOnlyModules = new Set();
for (const file of files) {
  if (/^\s*import\s+['"]server-only['"]/m.test(readFileSync(file, 'utf8'))) {
    serverOnlyModules.add(relative(ROOT, file));
  }
}

for (const file of files) {
  const src = readFileSync(file, 'utf8');
  const head = src.split('\n').slice(0, 3).join('\n');
  if (!/^\s*['"]use client['"]/m.test(head)) continue;

  const importRe = /import\s+(?!type\b)([\s\S]*?)\s+from\s+'([^']+)'/g;
  let hit;
  while ((hit = importRe.exec(src)) !== null) {
    const [, clause, spec] = hit;
    const target = resolveImport(file, spec);
    if (!target || !serverOnlyModules.has(target)) continue;

    const named = clause.match(/\{([\s\S]*)\}/);
    const values = named
      ? named[1]
          .split(',')
          .map((s) => s.trim())
          .filter((s) => s && !s.startsWith('type '))
      : [clause.trim()];

    if (values.length === 0) continue;

    problems.push({
      rule: 'G2.3',
      file: relative(ROOT, file),
      line: src.slice(0, hit.index).split('\n').length,
      detail:
        `'use client' module imports \`${values.join(', ')}\` from server-only \`${spec}\`` +
        ' — split the shared shape and constants into a module with no server imports',
      severity: 'error',
    });
  }
}

const errors = problems.filter((p) => p.severity === 'error');
const warns = problems.filter((p) => p.severity === 'warn');

console.log(
  `G2 — module boundaries · ${files.length} files · ` +
    `${serverModules.length} 'use server' · ${clientModules.size} 'use client'\n`,
);

const byFile = new Map();
for (const p of [...errors, ...warns]) {
  if (!byFile.has(p.file)) byFile.set(p.file, []);
  byFile.get(p.file).push(p);
}

for (const [file, list] of [...byFile].sort()) {
  console.log(`${file}`);
  for (const p of list) {
    console.log(`  ${p.severity === 'error' ? '✗' : '!'} ${p.rule} :${p.line}  ${p.detail}`);
  }
}

console.log(
  problems.length === 0
    ? '\nG2: PASS — no boundary violations.\n'
    : `\nG2: ${errors.length ? 'FAIL' : 'PASS with warnings'} — ` +
        `${errors.length} error(s), ${warns.length} warning(s).\n`,
);

process.exit(errors.length === 0 ? 0 : 1);
