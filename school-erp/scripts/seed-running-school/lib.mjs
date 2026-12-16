/**
 * Shared plumbing for the running-school seeder.
 *
 * Every stage in this folder fills one tenant (DEMOSCH01 by default) with two
 * academic years of believable activity: 2025-2026 run to completion, and
 * 2026-2027 running up to AS_OF. Stages are separate files so a module can be
 * re-run on its own; they find each other's rows through `loadContext()`
 * rather than through state files, so the database is the only hand-off.
 *
 *   SCHOOL=DEMOSCH01 node scripts/seed-running-school/00-core.mjs
 */
import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

/* -------------------------------------------------------------------------- */
/* Config                                                                      */
/* -------------------------------------------------------------------------- */

export const SCHOOL_CODE = process.env.SCHOOL ?? 'DEMOSCH01';
export const PASSWORD = 'Demo@12345';
export const MAIL_DOMAIN = `${SCHOOL_CODE.toLowerCase()}.school`;

export const YEARS = {
  past: { name: '2025-2026', start: '2025-04-01', end: '2026-03-31' },
  current: { name: '2026-2027', start: '2026-04-01', end: '2027-03-31' },
};

/**
 * The last day the current year has "happened" up to. Everything dated in
 * 2026-2027 stops here, so the school reads as running rather than finished.
 */
export const AS_OF = process.env.AS_OF ?? '2026-10-31';

/**
 * The seed's story was written with 31 Oct 2026 as "today": the leave requests
 * still waiting, the discipline cases under review, the last few weeks of bus
 * trips. A later AS_OF moves those near-today dates forward with it, in whole
 * weeks so every weekday stays the weekday it was written for. History further
 * back (holidays, exams, the monsoon) stays where it is.
 */
const STORY_TODAY = '2026-10-31';
export const SHIFT_DAYS = Math.max(
  0,
  Math.floor((Date.parse(`${AS_OF}T00:00:00Z`) - Date.parse(`${STORY_TODAY}T00:00:00Z`)) / 86400000 / 7) * 7,
);
/** A near-today date from the story, moved with AS_OF. */
export const near = (isoDate) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + SHIFT_DAYS);
  return d.toISOString().slice(0, 10);
};

/**
 * Staff logins this seeder creates. `staffKey` ties each to a STAFF row.
 * The principal's login can be any address: PRINCIPAL_EMAIL / PRINCIPAL_PASSWORD
 * make an existing mailbox the school's administrator. PRINCIPAL_PASSWORD is
 * used only if the seed creates the login; an existing login keeps the
 * password its owner set (see `sessionFor`).
 */
export const LOGINS = {
  principal: {
    email: (process.env.PRINCIPAL_EMAIL ?? `principal@${MAIL_DOMAIN}`).toLowerCase(),
    password: process.env.PRINCIPAL_PASSWORD ?? PASSWORD,
    roleName: 'Administrator',
    coarse: 'admin',
  },
  teacher: { email: `teacher@${MAIL_DOMAIN}`, roleName: 'Teacher', coarse: 'staff' },
  accounts: { email: `accounts@${MAIL_DOMAIN}`, roleName: 'Accountant', coarse: 'staff' },
  frontdesk: { email: `frontdesk@${MAIL_DOMAIN}`, roleName: 'Front Desk', coarse: 'staff' },
};

/* -------------------------------------------------------------------------- */
/* Clients                                                                     */
/* -------------------------------------------------------------------------- */

function env() {
  const raw = readFileSync(new URL('../../.env.local', import.meta.url), 'utf8');
  const values = {};
  for (const line of raw.split(/\r?\n/)) {
    const m = line.match(/^([A-Z_][A-Z0-9_]*)=(.*)$/);
    if (m) values[m[1]] = m[2].trim().replace(/^"(.*)"$/, '$1');
  }
  return values;
}

const ENV = env();
export const URL_ = ENV.NEXT_PUBLIC_SUPABASE_URL;
const SERVICE_KEY = ENV.SUPABASE_SERVICE_ROLE_KEY;
const ANON_KEY = ENV.NEXT_PUBLIC_SUPABASE_ANON_KEY;

if (!URL_ || !SERVICE_KEY || SERVICE_KEY === '[SENSITIVE]') {
  console.error('Missing NEXT_PUBLIC_SUPABASE_URL / SUPABASE_SERVICE_ROLE_KEY in .env.local');
  process.exit(1);
}

/* -------------------------------------------------------------------------- */
/* Pacing — this database is production                                        */
/* -------------------------------------------------------------------------- */

/**
 * Every request from every client below goes through this fetch.
 *
 * The project behind .env.local is the deployed app's own, on a small
 * burstable instance. A seed is thousands of writes; fired back to back they
 * are a sustained load that can drain its CPU credits and take the live app
 * down. So requests start one after another, each followed by a rest
 * proportional to how long it took (SEED_DUTY, default 0.8 — roughly half the
 * time idle), a slow answer buys a longer pause, and repeated gateway errors
 * (502/503/504/52x — the 522 means the database is down) stop the run
 * outright rather than pile on.
 */
const sleepMs = (ms) => new Promise((r) => setTimeout(r, ms));
const MIN_GAP_MS = Number(process.env.SEED_GAP_MS ?? 120);
const DUTY = Number(process.env.SEED_DUTY ?? 0.8);
const SLOW_MS = 6000;
let gate = Promise.resolve();
let restUntil = 0;
let gatewayErrors = 0;
export const pace = { requests: 0, slow: 0, pausedMs: 0 };

/**
 * A request that never left this machine is retried; anything else is not.
 *
 * A DNS lookup that fails, or a connection refused or timed out before it was
 * made, means the database never saw the request, so sending it again cannot
 * write a row twice. This machine's network drops out now and then (a 20:46
 * DNS failure on 2026-12-03 killed a 73-minute stage that restarts from
 * scratch). So wait for the network to return, up to about ten minutes,
 * instead of failing. A failure after the request may have arrived (a reset
 * mid-answer) is still thrown, because only the caller knows whether a retry
 * is safe.
 */
const NEVER_SENT = new Set(['ENOTFOUND', 'EAI_AGAIN', 'ECONNREFUSED', 'UND_ERR_CONNECT_TIMEOUT', 'ENETUNREACH', 'EHOSTUNREACH']);
async function fetchThroughOutage(input, init) {
  const waits = [15, 30, 60, 90, 120, 120, 120, 120]; // seconds, ~11 min in all
  for (let attempt = 0; ; attempt++) {
    try {
      return await fetch(input, init);
    } catch (error) {
      const code = error?.cause?.code ?? error?.code;
      if (!NEVER_SENT.has(code) || attempt >= waits.length) throw error;
      console.warn(`  ⚠ network down (${code}) — the request was never sent; retrying in ${waits[attempt]}s`);
      await sleepMs(waits[attempt] * 1000);
    }
  }
}

async function pacedFetch(input, init) {
  const turn = gate.then(async () => {
    const wait = restUntil - Date.now();
    if (wait > 0) await sleepMs(wait);
  });
  gate = turn;
  await turn;
  const t0 = Date.now();
  let res;
  try {
    res = await fetchThroughOutage(input, init);
  } finally {
    const took = Date.now() - t0;
    pace.requests++;
    let rest = Math.max(MIN_GAP_MS, took * DUTY);
    if (took > SLOW_MS) {
      pace.slow++;
      rest = Math.min(90000, took * 4);
      console.warn(`  ⚠ slow answer (${(took / 1000).toFixed(1)}s) — resting ${(rest / 1000).toFixed(0)}s`);
    }
    pace.pausedMs += rest;
    restUntil = Math.max(restUntil, Date.now() + rest);
  }
  if ([502, 503, 504, 520, 521, 522, 523, 524].includes(res.status)) {
    gatewayErrors++;
    console.warn(`  ⚠ gateway ${res.status} (${gatewayErrors} in a row) — resting 60s`);
    restUntil = Math.max(restUntil, Date.now() + 60000);
    if (gatewayErrors >= 3) {
      console.error('✗ The database keeps answering with gateway errors. Stopping so the live app can recover — check the Supabase dashboard, then re-run; finished work is kept.');
      process.exit(3);
    }
  } else {
    gatewayErrors = 0;
  }
  return res;
}

/** Service role: bypasses RLS. Every write below names the school explicitly. */
export const db = createClient(URL_, SERVICE_KEY, { auth: { persistSession: false }, global: { fetch: pacedFetch } });

/* -------------------------------------------------------------------------- */
/* Sessions — the seed signs in as REAL people's logins                        */
/* -------------------------------------------------------------------------- */

/*
 * The principal's login is a real person's (DEMOSCHOOL's is the school's own
 * mailbox, info@schooldemo.com), and parents and staff demo the app on the
 * seeded logins. They stay signed in on their phones while a stage runs. Two
 * things the seed used to do signed every one of those phones out:
 *
 *  - `signOut()` with no scope. supabase-js defaults to 'global', which ends
 *    EVERY session the login holds: the phone app, the browser, everything.
 *    The app then says "Your session has ended on the server".
 *  - Resetting an existing login's password (`updateUserById({ password })`).
 *    The auth server ends every session on any password write, and the
 *    password the person had chosen for themselves was overwritten too.
 *
 * So the seed never needs anybody's password. It mints its own session from a
 * one-time link (nothing is emailed: `generateLink` returns the link instead of
 * sending it), and it ends only that session. A password is written only when
 * the seed CREATES a login.
 */

/** A session for an existing login, minted without its password. */
export async function sessionFor(email) {
  const client = createClient(URL_, ANON_KEY, { auth: { persistSession: false }, global: { fetch: pacedFetch } });
  const link = must(`link for ${email}`, await db.auth.admin.generateLink({ type: 'magiclink', email }));
  // 'email', not 'magiclink': the auth server rejects the latter for a token hash.
  const { data, error } = await client.auth.verifyOtp({ type: 'email', token_hash: link.properties.hashed_token });
  if (error) throw new Error(`sign-in ${email}: ${error.message}`);
  return { client, session: data.session, user: data.user };
}

/** End the seed's own session, and only that one. Never a bare `signOut()`. */
export async function signOutHere(client) {
  await client.auth.signOut({ scope: 'local' });
}

/**
 * A client signed in as one of this school's own logins, with its session
 * pinned to this school.
 *
 * Several RPCs (`promote_students`, `carry_fee_setup_forward`, the numbering
 * functions) resolve the tenant from `current_school_id()`, which reads
 * `session_identity` for the token's session and falls back to the profile.
 * Writing the row ourselves means a person who has since walked through
 * another school's door cannot redirect these calls.
 */
export async function signedIn(loginKey = 'principal') {
  const login = LOGINS[loginKey];
  const { client, session, user } = await sessionFor(login.email);

  const claims = JSON.parse(Buffer.from(session.access_token.split('.')[1], 'base64url').toString());
  const school = await getSchool();
  const role = must(
    'role for pin',
    await db.from('roles').select('id').eq('school_id', school.id).eq('name', login.roleName).single(),
  );
  must(
    'pin session',
    await db.from('session_identity').upsert(
      {
        session_id: claims.session_id,
        user_id: user.id,
        school_id: school.id,
        role: login.coarse,
        role_id: role.id,
      },
      { onConflict: 'session_id' },
    ),
  );
  client.userId = user.id;
  return client;
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

/** Unwrap a PostgREST result, failing loudly so a broken step never seeds half. */
export function must(label, { data, error }) {
  if (error) {
    const err = new Error(`✗ ${label}: ${error.message}${error.details ? ` — ${error.details}` : ''}`);
    err.cause = error;
    throw err;
  }
  return data;
}

/** Insert in chunks; PostgREST rejects very large bodies. Returns selected rows. */
export async function insertMany(table, rows, { chunk = 500, select = 'id' } = {}) {
  const out = [];
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const q = db.from(table).insert(part);
    const data = must(`insert ${table} [${i}..${i + part.length}]`, await (select ? q.select(select) : q));
    if (data) out.push(...data);
  }
  return out;
}

/**
 * Read every row of a query. PostgREST caps a response at 1000 rows
 * (`max_rows`), so anything bigger has to be paged or it silently truncates.
 * `build` returns a fresh query each call; it must include an `.order()`.
 */
export async function selectAll(label, build, pageSize = 1000) {
  const out = [];
  for (let from = 0; ; from += pageSize) {
    const data = must(label, await build().range(from, from + pageSize - 1));
    out.push(...data);
    if (data.length < pageSize) return out;
  }
}

/** Count rows for a school in a table — the existence check stages skip on. */
export async function countFor(table, schoolId, extra = (q) => q) {
  const { count, error } = await extra(
    db.from(table).select('*', { count: 'exact', head: true }).eq('school_id', schoolId),
  );
  if (error) throw new Error(`count ${table}: ${error.message}`);
  return count ?? 0;
}

/* -------------------------------------------------------------------------- */
/* Deterministic randomness — the same seed rebuilds the same school           */
/* -------------------------------------------------------------------------- */

export function rng(seed) {
  let a = typeof seed === 'number' ? seed : [...String(seed)].reduce((h, c) => (h * 31 + c.charCodeAt(0)) >>> 0, 7);
  const next = () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  next.int = (lo, hi) => lo + Math.floor(next() * (hi - lo + 1));
  next.pick = (list) => list[Math.floor(next() * list.length)];
  next.chance = (p) => next() < p;
  next.shuffle = (list) => {
    const copy = [...list];
    for (let i = copy.length - 1; i > 0; i--) {
      const j = Math.floor(next() * (i + 1));
      [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
  };
  return next;
}

/* -------------------------------------------------------------------------- */
/* Dates                                                                       */
/* -------------------------------------------------------------------------- */

export const iso = (d) => d.toISOString().slice(0, 10);
export const addDays = (isoDate, n) => {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return iso(d);
};
export const weekday = (isoDate) => new Date(`${isoDate}T00:00:00Z`).getUTCDay(); // 0 = Sunday

/** Every date from `start` to `end`, inclusive. */
export function eachDay(start, end) {
  const out = [];
  for (let d = start; d <= end; d = addDays(d, 1)) out.push(d);
  return out;
}

/** An IST wall-clock time on a date, as an absolute timestamp. */
export const istTimestamp = (isoDate, hhmm) => new Date(`${isoDate}T${hhmm}:00+05:30`).toISOString();

/**
 * Working days of a year, as the school ran it: Monday to Saturday, minus
 * every holiday row that closes the school. Capped at AS_OF for the current
 * year so nothing is dated in the future.
 */
export function schoolDays(year, holidays) {
  const closed = new Set();
  for (const h of holidays) {
    if (h.closes_school === false) continue;
    for (const d of eachDay(h.start_date, h.end_date)) closed.add(d);
  }
  const end = year.end < AS_OF ? year.end : AS_OF;
  return eachDay(year.start, end).filter((d) => weekday(d) !== 0 && !closed.has(d));
}

/* -------------------------------------------------------------------------- */
/* Context — what every stage after core reads back                            */
/* -------------------------------------------------------------------------- */

let schoolCache = null;
export async function getSchool() {
  if (!schoolCache) {
    schoolCache = must(
      `school ${SCHOOL_CODE}`,
      await db.from('schools').select('id, code, name').eq('code', SCHOOL_CODE).single(),
    );
  }
  return schoolCache;
}

/**
 * The school as core left it: both years, their classes and sections, every
 * student row in each year, staff, subjects, holidays and the seeded logins.
 */
export async function loadContext() {
  const school = await getSchool();
  const sid = school.id;

  const sessions = must('sessions', await db.from('academic_sessions').select('*').eq('school_id', sid));
  const past = sessions.find((s) => s.name === YEARS.past.name);
  const current = sessions.find((s) => s.name === YEARS.current.name);
  if (!past || !current) throw new Error('Run 00-core.mjs first: both academic years must exist.');

  const classes = must(
    'classes',
    await db.from('classes').select('id, name, sort_order, academic_session_id').eq('school_id', sid).order('sort_order'),
  );
  const sections = must(
    'sections',
    await db.from('sections').select('id, name, class_id, class_teacher_id, sort_order').eq('school_id', sid),
  );
  const students = await selectAll('students', () =>
    db
      .from('students')
      .select(
        'id, admission_no, first_name, last_name, gender, dob, class_name, section, class_id, section_id, roll_no, ' +
          'academic_session_id, status, promoted, promoted_from_id, date_of_admission, father_name, mother_name, ' +
          'guardian_name, guardian_phone, phone, email, house_id, inactive_from',
      )
      .eq('school_id', sid)
      .order('admission_no'),
  );
  const staff = must(
    'staff',
    await db
      .from('staff')
      .select('id, employee_no, first_name, last_name, gender, department, designation, department_id, designation_id, profile_id, email, phone, date_of_joining, details')
      .eq('school_id', sid)
      .order('employee_no'),
  );
  const subjects = must('subjects', await db.from('subjects').select('id, name, code, subject_type').eq('school_id', sid));
  const classSubjects = await selectAll('class_subjects', () =>
    db.from('class_subjects').select('id, class_id, section_id, subject_id, staff_id, academic_session_id, is_elective, max_marks, pass_marks').eq('school_id', sid).order('id'),
  );
  const holidays = must('holidays', await db.from('holidays').select('*').eq('school_id', sid));
  const roles = must('roles', await db.from('roles').select('id, name').eq('school_id', sid));

  const logins = {};
  for (const [key, login] of Object.entries(LOGINS)) {
    const p = must(`profile ${login.email}`, await db.from('profiles').select('id').eq('email', login.email).maybeSingle());
    logins[key] = p?.id ?? null;
  }

  const year = (session) => ({
    session,
    classes: classes.filter((c) => c.academic_session_id === session.id),
    sections: sections.filter((s) => classes.find((c) => c.id === s.class_id)?.academic_session_id === session.id),
    students: students.filter((s) => s.academic_session_id === session.id),
    classSubjects: classSubjects.filter((c) => c.academic_session_id === session.id),
    holidays: holidays.filter((h) => h.academic_session_id === session.id),
  });

  const ctx = {
    school,
    schoolId: sid,
    past: { ...year(past), ...YEARS.past },
    current: { ...year(current), ...YEARS.current },
    staff,
    subjects,
    roles,
    logins,
    roleId: (name) => roles.find((r) => r.name === name)?.id ?? null,
  };
  ctx.past.days = schoolDays(ctx.past, ctx.past.holidays);
  ctx.current.days = schoolDays(ctx.current, ctx.current.holidays);
  return ctx;
}

export function banner(title) {
  console.log(`\n── ${title} ${'─'.repeat(Math.max(0, 60 - title.length))}`);
}
