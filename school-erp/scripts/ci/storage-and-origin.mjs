/**
 * G-storage — the four rules a QA round bought, and nothing is holding.
 *
 * ── Why this exists ────────────────────────────────────────────────────────
 * Each rule below was a live defect found by driving the product, and each was
 * fixed by an edit that a later edit can silently undo. None of them announces
 * itself when it breaks:
 *
 *   1. A public URL minted for a private bucket renders a broken image. The
 *      upload still succeeds, the row still saves, and the picture is simply
 *      absent — on a report card printed months later.
 *   2. A stored reference validated as `z.url()` refuses the PATH the uploader
 *      now writes. The file reaches the bucket and the column stays empty, with
 *      nothing on screen to say so. This one shipped once already (S18).
 *   3. A search term interpolated raw into `.or()` answers 400 for any name
 *      carrying a comma, and every caller reads that as "no such person".
 *   4. The origin check on `/api` is nine lines in one file. Deleting it
 *      returns the product to a state where any website could drive its API
 *      with a signed-in user's cookies, and every test still passes.
 *
 * See 0394, 0395 and 0396, and §6.8–§6.10 of the test documentation.
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const ROOT = process.cwd();
const SRC = join(ROOT, 'src');

/** The buckets that hold documents and are private. */
const PRIVATE_BUCKETS = [
  'student-docs',
  'staff-docs',
  'admission-docs',
  'discipline-attachments',
  'visitor-photos',
];

const fail = [];
const note = (message) => fail.push(message);

/** Every `.ts`/`.tsx` under `src`, with comments and strings left intact. */
function sources(dir = SRC, out = []) {
  for (const entry of readdirSync(dir)) {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) {
      sources(path, out);
    } else if (/\.tsx?$/.test(entry)) {
      out.push(path);
    }
  }
  return out;
}

/**
 * Comments blanked, so a rule written *about* in prose is not a violation.
 *
 * Blanked rather than removed: a block comment spans lines, and deleting it
 * shifts every line number after it. The first version of this file did delete
 * them and reported positions that pointed at unrelated code — which is exactly
 * the kind of guard that gets ignored.
 */
function code(text) {
  return text
    .replace(/\/\*[\s\S]*?\*\//g, (block) => block.replace(/[^\n]/g, ' '))
    .replace(/^(\s*)\/\/.*$/gm, (line) => line.replace(/[^\n]/g, ' '));
}

const files = sources().map((path) => ({
  path: relative(ROOT, path),
  raw: readFileSync(path, 'utf8'),
}));

/* ── 1. No public URL is minted for a private bucket ───────────────────────── */

console.log('A private bucket is never handed out as a public URL');

let publicUrlHits = 0;
for (const file of files) {
  const body = code(file.raw);
  if (!body.includes('getPublicUrl')) continue;

  // Which bucket is this file talking to? `getPublicUrl` is still correct for
  // `logos` and `inventory-images`, which are public on purpose.
  for (const bucket of PRIVATE_BUCKETS) {
    if (body.includes(`'${bucket}'`) || body.includes(`"${bucket}"`)) {
      publicUrlHits += 1;
      note(
        `${file.path} calls getPublicUrl and names the private bucket '${bucket}'. ` +
          'That link does not resolve — the object is only reachable through a signed ' +
          'URL. Use `signStored`/`signOn` from `lib/storage/signed` at the point of display.',
      );
    }
  }
}
console.log(`  ${publicUrlHits === 0 ? '✓' : '✗'} no getPublicUrl against a private bucket`);

/* ── 2. A stored reference is a path, not a URL ────────────────────────────── */

console.log('\nA stored file reference is validated as a path, not a URL');

/** Fields that hold a storage reference. */
const REFERENCE_FIELD = /\b(photo_url|file_url|image_url|father_photo_url|mother_photo_url)\s*:\s*([^,\n]+)/g;

let urlValidatorHits = 0;
for (const file of files) {
  if (!file.path.includes('schema') && !file.path.endsWith('actions.ts')) continue;
  const body = code(file.raw);

  for (const match of body.matchAll(REFERENCE_FIELD)) {
    const [, field, declared] = match;
    // `z.url()` on any of these refuses the path the uploaders now write.
    if (/\bz\.url\s*\(/.test(declared)) {
      urlValidatorHits += 1;
      note(
        `${file.path} validates \`${field}\` with \`z.url()\`. The buckets went private ` +
          'in 0394 and the uploaders store a PATH, so this refuses every upload — the file ' +
          'reaches the bucket and the column stays empty, with no error on screen. ' +
          'Use `z.string().min(1).max(500)`.',
      );
    }
  }
}
console.log(`  ${urlValidatorHits === 0 ? '✓' : '✗'} no z.url() guarding a stored reference`);

/* ── 3. Search text is quoted before it reaches a PostgREST filter ─────────── */

console.log('\nSearch text is quoted before it reaches `.or()`');

/*
  The shape that breaks: an interpolation inside an `ilike` operand that is not
  a quoted one. `likeOperand`/`eqOperand` produce `"…"`, and the whole codebase
  now goes through them, so the rule can be exact — no exemptions by variable
  name, no "this file looks like it sanitises somewhere".

  A variable holding the result counts, which is the common shape:

      const like = likeOperand(term);
      query.or(`first_name.ilike.${like},last_name.ilike.${like}`)

  so an interpolation is accepted when the name it carries was assigned from one
  of the two helpers somewhere in the same file.
*/
const RAW_LIKE = /\.(?:i?like)\.(?:%)?\$\{\s*([A-Za-z_$][\w$]*)/g;
const OPERAND_CALL = /\.(?:i?like|eq)\.\$\{\s*(?:likeOperand|eqOperand)\s*\(/;

let rawFilterHits = 0;
for (const file of files) {
  const body = code(file.raw);
  if (!body.includes('.or(')) continue;

  /** Names in this file that hold a quoted operand. */
  const quoted = new Set(
    [...body.matchAll(/(?:const|let)\s+([A-Za-z_$][\w$]*)\s*=\s*(?:likeOperand|eqOperand)\s*\(/g)].map(
      (match) => match[1],
    ),
  );

  for (const [index, line] of body.split('\n').entries()) {
    if (OPERAND_CALL.test(line)) continue;  // inlined, e.g. `ilike.${likeOperand(x)}`

    const names = [...line.matchAll(RAW_LIKE)].map((match) => match[1]);
    if (names.length === 0) continue;
    if (names.every((name) => quoted.has(name))) continue;

    rawFilterHits += 1;
    note(
      `${file.path}:${index + 1} interpolates straight into a PostgREST filter. ` +
        'A search for "Smith, John" sends grammar PostgREST cannot parse and answers ' +
        '400 PGRST100 — which every caller reads as "no such person". ' +
        'Wrap it in `likeOperand`/`eqOperand` from `lib/db/filter-text`.',
    );
  }
}
console.log(`  ${rawFilterHits === 0 ? '✓' : '✗'} no raw interpolation into a filter expression`);

/* ── 4. The API origin check is still there ────────────────────────────────── */

console.log('\nThe /api origin check is still in the proxy');

const proxy = code(readFileSync(join(SRC, 'proxy.ts'), 'utf8'));

const checks = [
  ["reads the request's Origin", /headers\.get\(\s*['"]origin['"]\s*\)/i],
  ['compares it against this host', /x-forwarded-host|headers\.get\(\s*['"]host['"]\s*\)/i],
  ['guards the /api prefix', /pathname\.startsWith\(\s*['"]\/api\//],
  ['refuses with a 403', /status:\s*403/],
];

for (const [what, pattern] of checks) {
  const present = pattern.test(proxy);
  console.log(`  ${present ? '✓' : '✗'} ${what}`);
  if (!present) {
    note(
      `src/proxy.ts no longer ${what}. Next.js origin-checks server actions ` +
        'but NOT route handlers, and ~30 of them under /api authenticate from the ' +
        'session cookie alone. Without this, a page on any website can make a ' +
        "signed-in user's browser drive them. See 0395's sibling note and §6.8.",
    );
  }
}

/* ── Verdict ──────────────────────────────────────────────────────────────── */

if (fail.length === 0) {
  console.log('\nG-storage PASS');
  process.exit(0);
}

console.log('\nG-storage FAIL\n');
for (const message of fail) console.log(`  • ${message}`);
process.exit(1);
