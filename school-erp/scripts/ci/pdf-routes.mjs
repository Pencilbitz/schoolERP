/**
 * G-pdf — the browser reaches every route that launches it.
 *
 * ── The failure this exists to stop ────────────────────────────────────────
 * `@sparticuz/chromium` is not a library. It is a browser shipped as four
 * brotli archives in `bin/` — chromium, the fonts, swiftshader, the Amazon
 * Linux 2023 libraries — which nothing `require`s. They are opened by path at
 * runtime, so Next's output file tracing has no way to know they exist and the
 * deployed function ships the loader without the thing it loads.
 *
 * `next.config.ts` names the routes that need them in
 * `outputFileTracingIncludes`. That list is a hand-maintained copy of a fact
 * the import graph already knows, and the two drift silently: a new Download
 * button, a new server action that calls `renderPdf`, and the build is green,
 * the deploy is green, `npm run dev` is green — because development borrows a
 * local Chrome and never touches the archives at all.
 *
 * What the school sees, months later, is a sentence blaming their own design:
 *
 *   The cards could not be laid out. This is usually a report card design with
 *   markup the printer cannot render … (The input directory
 *   "/var/task/node_modules/@sparticuz/chromium/bin" does not exist.)
 *
 * ── What is checked ────────────────────────────────────────────────────────
 * The reverse import graph, from `src/lib/documents/pdf.ts` outwards, to every
 * `page.tsx` / `route.ts` that can reach it. A server action counts: an action
 * has no address of its own, it is POSTed to the route whose bundle it sits in,
 * so the route that imports the component that imports the action is the
 * function that must carry a browser.
 *
 * Every such route must appear as a key in `outputFileTracingIncludes`, and the
 * archives it names must actually be on disk.
 *
 *   node scripts/ci/pdf-routes.mjs
 *
 * Static only — no database, no network, nothing to clean up.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// `fileURLToPath`, never `new URL(...).pathname` — this repository lives under
// a directory with a space in its name, which `pathname` hands back as `%20`.
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../..');
const SRC = join(ROOT, 'src');
const APP = join(SRC, 'app');

/** The module that launches the browser. Everything below hangs off this. */
const ENTRY = join(SRC, 'lib/documents/pdf.ts');

/** Where the archives are read from at runtime, relative to the trace root. */
const BIN = 'node_modules/@sparticuz/chromium/bin';
const ARCHIVES = ['chromium.br', 'fonts.tar.br', 'swiftshader.tar.br', 'al2023.tar.br'];

const fail = [];
const note = (message) => fail.push(message);

/* ── The import graph ─────────────────────────────────────────────────────── */

function walk(dir) {
  const out = [];
  for (const entry of readdirSync(dir)) {
    if (entry === 'node_modules' || entry.startsWith('.')) continue;
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) out.push(...walk(path));
    else if (/\.(ts|tsx)$/.test(path)) out.push(path);
  }
  return out;
}

const FILES = walk(SRC);

/**
 * Resolve a specifier the way the bundler does: `@/` is `src/`, a relative path
 * is relative, and an extensionless target may be a file or a folder's index.
 */
function resolveImport(from, specifier) {
  let base;
  if (specifier.startsWith('@/')) base = join(SRC, specifier.slice(2));
  else if (specifier.startsWith('.')) base = resolve(dirname(from), specifier);
  else return null; // A package. Not our graph.

  for (const candidate of [
    base,
    `${base}.ts`,
    `${base}.tsx`,
    join(base, 'index.ts'),
    join(base, 'index.tsx'),
  ]) {
    if (existsSync(candidate) && statSync(candidate).isFile()) return candidate;
  }
  return null;
}

const IMPORT = /(?:from|import)\s*['"]([^'"]+)['"]/g;

/** file → the files it imports. */
const imports = new Map();
for (const file of FILES) {
  const source = readFileSync(file, 'utf8');
  const targets = new Set();
  for (const [, specifier] of source.matchAll(IMPORT)) {
    const resolved = resolveImport(file, specifier);
    if (resolved) targets.add(resolved);
  }
  imports.set(file, targets);
}

/** file → the files that import it. */
const importedBy = new Map();
for (const [file, targets] of imports) {
  for (const target of targets) {
    if (!importedBy.has(target)) importedBy.set(target, new Set());
    importedBy.get(target).add(file);
  }
}

/** Everything that can reach the renderer, however many hops away. */
const reaches = new Set([ENTRY]);
const queue = [ENTRY];
while (queue.length) {
  for (const importer of importedBy.get(queue.pop()) ?? []) {
    if (reaches.has(importer)) continue;
    reaches.add(importer);
    queue.push(importer);
  }
}

/* ── Which of those are routes ────────────────────────────────────────────── */

/**
 * The address Next serves a file at. Route groups — `(dashboard)` — are
 * organisation, not URL, so they come out; `page.tsx` and `route.ts` are the
 * file names, not segments.
 */
function routePath(file) {
  const segments = relative(APP, file).split(/[/\\]/);
  const name = segments.pop().replace(/\.(ts|tsx)$/, '');
  if (name !== 'page' && name !== 'route') return null;

  const path = segments.filter((segment) => !/^\(.*\)$/.test(segment)).join('/');
  return `/${path}`;
}

const required = new Set();
for (const file of reaches) {
  if (!file.startsWith(APP)) continue;
  const path = routePath(file);
  if (path) required.add(path);
}

/* ── What the config declares ─────────────────────────────────────────────── */

const config = readFileSync(join(ROOT, 'next.config.ts'), 'utf8');
const block = config.match(/outputFileTracingIncludes:\s*\{([\s\S]*?)\n\s*\},/)?.[1] ?? '';

const declared = new Map();
for (const [, key, globs] of block.matchAll(/'([^']+)':\s*\[([^\]]*)\]/g)) {
  declared.set(
    key,
    [...globs.matchAll(/'([^']+)'/g)].map(([, glob]) => glob),
  );
}

console.log('G-pdf — every route that launches Chromium carries it\n');

if (declared.size === 0) {
  note('next.config.ts declares no `outputFileTracingIncludes` at all — no deployed route can render a PDF.');
}

for (const path of [...required].sort()) {
  const globs = declared.get(path);
  const carries = globs?.some((glob) => glob.includes('@sparticuz/chromium'));
  console.log(`  ${carries ? '✓' : '✗'} ${path}`);
  if (!carries) {
    note(
      `\`${path}\` reaches renderPdf but does not include the browser.\n` +
        `      Add to outputFileTracingIncludes in next.config.ts:\n` +
        `        '${path}': ['./${BIN}/**'],`,
    );
  }
}

// The mirror: a key nobody needs is 66 MB copied into a function for nothing.
for (const [path, globs] of declared) {
  if (!globs.some((glob) => glob.includes('@sparticuz/chromium'))) continue;
  if (required.has(path)) continue;
  console.log(`  ✗ ${path} (declared, but nothing there reaches renderPdf)`);
  note(`\`${path}\` carries a 66 MB browser into a function that never launches one. Drop the key.`);
}

/* ── And the archives are really there ────────────────────────────────────── */

for (const archive of ARCHIVES) {
  const path = join(ROOT, BIN, archive);
  const present = existsSync(path);
  console.log(`  ${present ? '✓' : '✗'} ${BIN}/${archive}`);
  if (!present) {
    note(
      `${BIN}/${archive} is missing. The include glob would copy nothing, ` +
        'and the deployed renderer fails exactly as if there were no include at all.',
    );
  }
}

if (fail.length === 0) {
  console.log('\nG-pdf PASS');
  process.exit(0);
}

console.log('\nG-pdf FAIL\n');
for (const message of fail) console.log(`  • ${message}`);
process.exit(1);
