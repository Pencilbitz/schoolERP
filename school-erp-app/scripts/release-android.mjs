#!/usr/bin/env node
/**
 * Builds the Android app and publishes it as the update that installed
 * copies offer by themselves (lib/app_update.dart).
 *
 *   node scripts/release-android.mjs webdb [options]
 *
 * Run from school-erp-app/. It:
 *  1. Raises the version in pubspec.yaml (1.0.7+8 → 1.0.8+9). Android
 *     installs an update only over a lower version code, so an unraised build
 *     is never offered. `--same-version` skips this, for rebuilding a release
 *     that did not publish.
 *  2. Builds the release APK and copies it over
 *     build/app/outputs/flutter-apk/app-release-<target>.apk, in place.
 *  3. Uploads it to that database's public `app-releases` bucket as
 *     android/app-release.apk (replaced each time), then writes
 *     android/latest.json, which is what the phones read. The manifest goes
 *     last, so it never names a file that is not there yet.
 *
 * The one build, `webdb`: the database in ../school-erp/.env.local, with web
 * links and the web's own forms at --portal (default: the Vercel deployment,
 * which reads the same database). A LAN address such as
 * http://192.168.1.48:3000 works only on that Wi-Fi. The old `production`
 * build (the qyjg… database) is no longer made: nothing serves its web side.
 *
 * Options:
 *  --notes "…"     what changed, shown in the app's "Update available" card
 *  --required      no "Later": the app cannot be used until it is updated
 *  --same-version  do not raise the version
 *  --no-publish    build and copy only
 *
 * FLUTTER names the flutter executable when it is not on PATH. Keys are read
 * from files and the environment and never printed.
 */
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const appDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const webDir = resolve(appDir, '..', 'school-erp');
const outDir = join(appDir, 'build', 'app', 'outputs', 'flutter-apk');
const BUCKET = 'app-releases';
const APK_OBJECT = 'android/app-release.apk';
const MANIFEST_OBJECT = 'android/latest.json';

function fail(message) {
  console.error(`\n✗ ${message}`);
  process.exit(1);
}

// ── arguments ──
const argv = process.argv.slice(2);
const target = argv[0];
if (target !== 'webdb') {
  fail('The one build is webdb: `node scripts/release-android.mjs webdb`.');
}
const flag = (name) => argv.includes(name);
const option = (name) => {
  const i = argv.indexOf(name);
  return i > 0 && i + 1 < argv.length ? argv[i + 1] : undefined;
};
const notes = option('--notes') ?? '';
const portal = option('--portal') ?? 'https://school-erp-d6qr.vercel.app';

/** KEY=value lines, quotes and stray carriage returns dropped. */
function readEnv(file) {
  if (!existsSync(file)) return {};
  const env = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m) env[m[1]] = m[2].replace(/^['"]|['"]$/g, '');
  }
  return env;
}

// ── where this build points, and who may publish to it ──
const env = readEnv(join(webDir, '.env.local'));
const supabaseUrl = env.NEXT_PUBLIC_SUPABASE_URL;
const anon = env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
const serviceKey = env.SUPABASE_SERVICE_ROLE_KEY;
if (!supabaseUrl || !anon) fail('../school-erp/.env.local has no Supabase URL or anon key.');
const defines = [`SUPABASE_URL=${supabaseUrl}`, `SUPABASE_ANON_KEY=${anon}`, `PORTAL_URL=${portal}`];
const publish = !flag('--no-publish') && Boolean(serviceKey);

// ── 1. the version ──
const pubspecPath = join(appDir, 'pubspec.yaml');
let pubspec = readFileSync(pubspecPath, 'utf8');
const versionLine = pubspec.match(/^version:\s*(\d+)\.(\d+)\.(\d+)\+(\d+)\s*$/m);
if (!versionLine) fail('pubspec.yaml has no `version: X.Y.Z+N` line.');
let [, major, minor, patch, code] = versionLine.map(Number);
if (!flag('--same-version')) {
  patch += 1;
  code += 1;
  pubspec = pubspec.replace(versionLine[0], `version: ${major}.${minor}.${patch}+${code}`);
  writeFileSync(pubspecPath, pubspec);
}
const versionName = `${major}.${minor}.${patch}`;
console.log(`▸ ${target}: version ${versionName} (code ${code})`);

// ── 2. the build ──
const flutter = process.env.FLUTTER || 'flutter';
const args = ['build', 'apk', '--release', ...defines.map((d) => `--dart-define=${d}`)];
const quote = (s) => `"${s}"`;
const build = spawnSync([quote(flutter), ...args.map(quote)].join(' '), {
  cwd: appDir,
  stdio: 'inherit',
  shell: true,
});
if (build.status !== 0) fail('The build failed (see above). The version in pubspec.yaml was already raised.');

const built = join(outDir, 'app-release.apk');
const kept = join(outDir, `app-release-${target}.apk`);
copyFileSync(built, kept);
const size = statSync(kept).size;
console.log(`▸ Updated ${kept} (${(size / 1048576).toFixed(1)} MB)`);

if (!publish) {
  console.log(
    flag('--no-publish')
      ? '▸ Not published (--no-publish).'
      : '▸ Not published: ../school-erp/.env.local has no SUPABASE_SERVICE_ROLE_KEY.',
  );
  process.exit(0);
}

// ── 3. publish ──
async function storage(method, path, body, headers = {}) {
  return fetch(`${supabaseUrl}/storage/v1/${path}`, {
    method,
    headers: { Authorization: `Bearer ${serviceKey}`, apikey: serviceKey, ...headers },
    body,
  });
}

const bucket = await storage('GET', `bucket/${BUCKET}`);
if (!bucket.ok) {
  const made = await storage(
    'POST',
    'bucket',
    JSON.stringify({ id: BUCKET, name: BUCKET, public: true }),
    { 'content-type': 'application/json' },
  );
  if (!made.ok && made.status !== 409) {
    fail(`Could not create the ${BUCKET} bucket: ${made.status} ${await made.text()}`);
  }
  console.log(`▸ Created the public ${BUCKET} bucket`);
} else if (!(await bucket.json()).public) {
  fail(`The ${BUCKET} bucket exists but is not public, so phones cannot read it.`);
}

const upload = await storage('POST', `object/${BUCKET}/${APK_OBJECT}`, readFileSync(kept), {
  'content-type': 'application/vnd.android.package-archive',
  'cache-control': 'max-age=60',
  'x-upsert': 'true',
});
if (!upload.ok) {
  const text = await upload.text();
  const tooBig = upload.status === 413 || /too large|maximum allowed size|exceeded/i.test(text);
  fail(
    tooBig
      ? `The storage refused a ${(size / 1048576).toFixed(1)} MB file (the free plan takes 50 MB a file). The build and pubspec.yaml are kept; make the APK smaller and run again with --same-version.`
      : `Uploading the APK failed: ${upload.status} ${text}`,
  );
}

const manifest = {
  versionCode: code,
  versionName,
  // Relative to latest.json; the query keeps a cached older file out of the way.
  apk: `app-release.apk?v=${code}`,
  notes,
  required: flag('--required'),
  publishedAt: new Date().toISOString(),
};
const written = await storage('POST', `object/${BUCKET}/${MANIFEST_OBJECT}`, JSON.stringify(manifest, null, 2), {
  'content-type': 'application/json',
  'cache-control': 'max-age=0',
  'x-upsert': 'true',
});
if (!written.ok) fail(`Writing latest.json failed: ${written.status} ${await written.text()}`);

console.log(`▸ Published ${versionName} (code ${code}) to ${supabaseUrl}/storage/v1/object/public/${BUCKET}/${MANIFEST_OBJECT}`);
console.log('  Installed copies older than this offer the update the next time they are opened.');
