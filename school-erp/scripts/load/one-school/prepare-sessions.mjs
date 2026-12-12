#!/usr/bin/env node
/**
 * One-school load test, step 1 of 2: sign the test school's people in and write
 * the session file that `one-school.k6.js` reads.
 *
 *   STAGING_SUPABASE_URL=https://<staging-ref>.supabase.co \
 *   STAGING_SUPABASE_ANON_KEY=<the staging project's anon key> \
 *   node scripts/load/one-school/prepare-sessions.mjs
 *
 * Options (all optional):
 *   --code LOAD25          the seeded school's code; every session is checked to land in it
 *   --domain load25.test   the seeded logins' email domain
 *   --teachers 140         staff logins e<office+1>..e<office+teachers>
 *   --office 0             staff logins e1..e<office>, promoted to school admin (see README)
 *   --parents 400          guardian logins, one per family (g1, g3, g5, ...)
 *   --concurrency 4        sign-ins in flight at once
 *   --out <file>           default: .sessions.json beside this script (git-ignored)
 *
 * Password: LOAD_PASSWORD, default `Load@12345` (the seed's default).
 *
 * ── Why it reads no .env file ───────────────────────────────────────────────
 * `.env.local` in this repository is the PRODUCTION project: the deployed app's
 * own database. A load test pointed at it would take every school down. So the
 * staging project is named in variables that nothing else uses, and the script
 * refuses outright if the URL is production's, by its ref and by comparing it
 * with whatever `.env.local` holds.
 *
 * ── Why passwords, and no service-role key ──────────────────────────────────
 * It signs in exactly the way the login page does (GoTrue's password grant),
 * then reads what it needs with each person's own token, through the same row
 * security the app runs under. A staging service key never has to leave the
 * dashboard. The seeded LOAD25 logins all carry the seed's password.
 *
 * ── What it writes ──────────────────────────────────────────────────────────
 * For each person: the access token (for the mobile-app scenarios, which talk to
 * PostgREST directly) and the `sb-<ref>-auth-token` cookies @supabase/ssr reads
 * (for the web scenarios). For each teacher, one section they teach, so the
 * register they "mark" is one row security lets them write. Tokens last as long
 * as the project's JWT expiry (an hour by default): run this right before k6.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

/** A refusal or a failure with a plain-language reason: printed without a stack, exit 2. */
class Stop extends Error {}

// Every failure ends here, and the exit code is SET rather than forced:
// process.exit() while fetch's sockets are still closing trips a libuv
// assertion on Windows and the process dies with 127 instead of the reason.
process.on('uncaughtException', (error) => {
  console.error(error instanceof Stop ? error.message : error?.stack || String(error));
  process.exitCode = error instanceof Stop ? 2 : 1;
});

const HERE = dirname(fileURLToPath(import.meta.url));
const REPO = resolve(HERE, '..', '..', '..');

/** The deployed app's project (Mumbai). Never the target of a load test. */
const PRODUCTION_REFS = ['qyjgjphpeghjnsqvmqzj'];

const { values: opt } = parseArgs({
  options: {
    code: { type: 'string', default: 'LOAD25' },
    domain: { type: 'string', default: 'load25.test' },
    teachers: { type: 'string', default: '140' },
    office: { type: 'string', default: '0' },
    parents: { type: 'string', default: '400' },
    concurrency: { type: 'string', default: '4' },
    out: { type: 'string', default: join(HERE, '.sessions.json') },
  },
});

const TEACHERS = whole(opt.teachers, '--teachers');
const OFFICE = whole(opt.office, '--office');
const PARENTS = whole(opt.parents, '--parents');
const CONCURRENCY = Math.max(1, whole(opt.concurrency, '--concurrency'));
const PASSWORD = process.env.LOAD_PASSWORD || 'Load@12345';

const URL_ = (process.env.STAGING_SUPABASE_URL || '').trim().replace(/\/+$/, '');
const ANON = (process.env.STAGING_SUPABASE_ANON_KEY || '').trim();

if (!URL_ || !ANON) {
  stop(
    'Set STAGING_SUPABASE_URL and STAGING_SUPABASE_ANON_KEY to the STAGING project ' +
      '(Supabase dashboard → Project Settings → API). This script never reads .env.local.',
  );
}

let host;
try {
  host = new URL(URL_).hostname;
} catch {
  stop(`STAGING_SUPABASE_URL is not a URL: ${URL_}`);
}
// @supabase/ssr names its cookie after the first label of the project's host.
const REF = host.split('.')[0];
refuseProduction();

const COOKIE = `sb-${REF}-auth-token`;

// ---------------------------------------------------------------------------

const started = Date.now();
console.log(`staging project ${REF} · school ${opt.code} · ${OFFICE} office, ${TEACHERS} teachers, ${PARENTS} parents`);

const officeEmails = range(1, OFFICE).map((n) => `e${n}@${opt.domain}`);
const teacherEmails = range(OFFICE + 1, OFFICE + TEACHERS).map((n) => `e${n}@${opt.domain}`);
// Fathers only (odd numbers): the seed files each family's two guardians as
// consecutive numbers, and two parents of one child are one family's worth of
// reads, not two families'.
const parentEmails = range(1, PARENTS).map((n) => `g${2 * n - 1}@${opt.domain}`);

// The school, its active year and its sections, read once with the first
// teacher's (or office account's) own token.
const probeEmail = teacherEmails[0] ?? officeEmails[0];
if (!probeEmail) stop('Ask for at least one teacher or office account: the school is read through one.');
const probe = await signIn(probeEmail);
const school = await readSchool(probe);
console.log(`school ${school.code} (${school.id}) · active year ${school.yearName} · ${school.sections.length} sections`);

const office = await pool(officeEmails, async (email) => person(email, await signIn(email)));
const teachers = await pool(teacherEmails, async (email, i) => {
  const session = email === probeEmail ? probe : await signIn(email);
  const who = person(email, session);
  who.section = await sectionFor(session, i);
  return who;
});
const parents = await pool(parentEmails, async (email) => person(email, await signIn(email)));

const everyone = [...office, ...teachers, ...parents];
const earliestExpiry = Math.min(...everyone.map((p) => p.expiresAt));

const file = {
  generatedAt: new Date().toISOString(),
  supabaseUrl: URL_,
  ref: REF,
  anonKey: ANON,
  cookieName: COOKIE,
  school: { id: school.id, code: school.code, yearId: school.yearId },
  earliestExpiry,
  office,
  teachers,
  parents,
};
writeFileSync(opt.out, JSON.stringify(file));

const minutes = Math.floor((earliestExpiry * 1000 - Date.now()) / 60_000);
console.log(
  `\nwrote ${opt.out}\n` +
    `${everyone.length} sessions in ${Math.round((Date.now() - started) / 1000)} s; ` +
    `the first expires in ${minutes} min — start k6 now (k6 refuses a run that would outlast the tokens).`,
);

// ---------------------------------------------------------------------------

function refuseProduction() {
  if (PRODUCTION_REFS.includes(REF) || PRODUCTION_REFS.some((ref) => URL_.includes(ref))) {
    stop(`REFUSED: ${URL_} is the production project. Load tests run against a staging copy only.`);
  }
  // Belt and braces: whatever .env.local points at is what the app (and the
  // deployed site) use, even if production is ever moved to a new ref.
  const envFile = join(REPO, '.env.local');
  if (existsSync(envFile)) {
    const match = readFileSync(envFile, 'utf8').match(/^\s*NEXT_PUBLIC_SUPABASE_URL\s*=\s*["']?([^"'\s]+)/m);
    if (match) {
      let appHost = null;
      try {
        appHost = new URL(match[1]).hostname;
      } catch {
        /* not a URL: nothing to compare */
      }
      if (appHost && appHost === host) {
        stop(`REFUSED: ${URL_} is the project .env.local uses — the live app's database. Use a staging project.`);
      }
    }
  }
}

/** GoTrue's password grant — the call the login page's signInWithPassword makes. */
async function signIn(email) {
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(`${URL_}/auth/v1/token?grant_type=password`, {
      method: 'POST',
      headers: { apikey: ANON, 'content-type': 'application/json' },
      body: JSON.stringify({ email, password: PASSWORD }),
    });
    // The project's sign-in rate limit (Authentication → Rate Limits). Raise it
    // on staging before a run; until then, back off and keep going.
    if (res.status === 429 && attempt < 10) {
      const wait = Math.min(60_000, 2_000 * 2 ** attempt);
      console.log(`  rate limited on ${email}; waiting ${wait / 1000} s`);
      await sleep(wait);
      continue;
    }
    const body = await res.json().catch(() => ({}));
    if (!res.ok || !body.access_token) {
      const why = body.error_description || body.msg || body.message || body.error || '';
      stop(`sign-in failed for ${email}: ${res.status} ${why}`);
    }
    if (!body.expires_at) body.expires_at = Math.floor(Date.now() / 1000) + Number(body.expires_in || 3600);
    return body;
  }
}

/** What one VU needs: the token for PostgREST and the cookies for the web. */
function person(email, session) {
  return {
    email,
    userId: session.user.id,
    accessToken: session.access_token,
    expiresAt: session.expires_at,
    cookies: sessionCookies(session),
  };
}

/** The @supabase/ssr cookie: `base64-` + base64url JSON, in 3180-char chunks. */
function sessionCookies(session) {
  const value = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url');
  const SIZE = 3180;
  if (value.length <= SIZE) return [[COOKIE, value]];
  const out = [];
  for (let i = 0; i * SIZE < value.length; i += 1) out.push([`${COOKIE}.${i}`, value.slice(i * SIZE, (i + 1) * SIZE)]);
  return out;
}

async function rest(session, path) {
  const res = await fetch(`${URL_}/rest/v1/${path}`, {
    headers: { apikey: ANON, authorization: `Bearer ${session.access_token}` },
  });
  const text = await res.text();
  if (!res.ok) throw new Error(`GET /rest/v1/${path} → ${res.status} ${text.slice(0, 300)}`);
  return text ? JSON.parse(text) : null;
}

async function readSchool(session) {
  const [profile] = await rest(session, `profiles?select=school_id&id=eq.${session.user.id}`);
  if (!profile?.school_id) stop(`${probeEmail} has no school on its profile. Is ${opt.code} seeded on this project?`);

  const [row] = await rest(session, `schools?select=id,code&id=eq.${profile.school_id}`);
  if (!row || row.code !== opt.code) {
    stop(`${probeEmail} belongs to school ${row?.code ?? profile.school_id}, not ${opt.code}. Wrong --code or --domain?`);
  }

  const [year] = await rest(session, `academic_sessions?select=id,name&school_id=eq.${row.id}&is_active=eq.true`);
  if (!year) stop(`${opt.code} has no active academic year, so nothing can be marked.`);

  const classes = await rest(session, `classes?select=id,name&school_id=eq.${row.id}&academic_session_id=eq.${year.id}`);
  const className = new Map(classes.map((c) => [c.id, c.name]));
  const sections = (await rest(session, `sections?select=id,name,class_id&school_id=eq.${row.id}`))
    .filter((s) => className.has(s.class_id))
    .map((s) => ({ classId: s.class_id, className: className.get(s.class_id), sectionId: s.id, sectionName: s.name }));
  if (!sections.length) stop(`${opt.code} has no sections in its active year.`);

  return { id: row.id, code: row.code, yearId: year.id, yearName: year.name, sections };
}

/**
 * A section this teacher actually teaches (the seed deals subjects round-robin),
 * so the register they mark is one their permissions cover. A teacher with no
 * subject gets a section dealt round-robin instead; k6's pre-flight says so if
 * row security then refuses the write.
 */
async function sectionFor(session, i) {
  const [staff] = await rest(session, `staff?select=id&profile_id=eq.${session.user.id}`);
  if (staff) {
    const [taught] = await rest(
      session,
      `class_subjects?select=section_id&staff_id=eq.${staff.id}&academic_session_id=eq.${school.yearId}&section_id=not.is.null&limit=1`,
    );
    const hit = taught && school.sections.find((s) => s.sectionId === taught.section_id);
    if (hit) return hit;
  }
  return school.sections[i % school.sections.length];
}

/** Runs `fn` over `items`, `CONCURRENCY` at a time, keeping their order. */
async function pool(items, fn) {
  const out = new Array(items.length);
  let next = 0;
  let done = 0;
  async function worker() {
    while (next < items.length) {
      const i = next++;
      out[i] = await fn(items[i], i);
      done += 1;
      if (done % 50 === 0 || done === items.length) console.log(`  ${done}/${items.length}`);
    }
  }
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, items.length) }, worker));
  return out;
}

function range(from, to) {
  const out = [];
  for (let n = from; n <= to; n += 1) out.push(n);
  return out;
}

function whole(value, name) {
  const n = Number(value);
  if (!Number.isInteger(n) || n < 0) stop(`${name} must be a whole number, got ${value}`);
  return n;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

function stop(message) {
  throw new Stop(message);
}
