/**
 * One-school load test, step 2 of 2: about 500 people of one school using
 * SchoolRadar at the same time, held for 30 minutes.
 *
 * STAGING ONLY: a staging Supabase project seeded with LOAD25, and a web deploy
 * (Vercel preview) whose env points at that project. See README.md beside this
 * file for the setup. It refuses the production project and schoolradar.in.
 *
 *   k6 run -e BASE_URL=https://<staging web> scripts/load/one-school/one-school.k6.js
 *
 * ── Who it plays ─────────────────────────────────────────────────────────────
 *   parents_web         parents on the website: /parent and its tabs
 *   parents_app         parents on the mobile app: the RPCs and table reads the
 *                       Flutter app makes, straight to PostgREST (no Next.js)
 *   teachers_web        teachers on the website: dashboard, attendance, students
 *   teacher_attendance  teachers saving a register from the app: roll read, then
 *                       one upsert of the whole section (all present)
 *   office_web          office staff: fee counter, dues, students (only when
 *                       prepare-sessions.mjs was run with --office N)
 *   realtime            REALTIME=1: one websocket per open web tab, joined to the
 *                       school's presence channel, as the dashboard shell does
 *
 * Every person waits THINK_MIN..THINK_MAX seconds between screens, so PEAK is
 * "people with the app open and using it", not requests per second.
 *
 * ── Settings (-e NAME=value) ─────────────────────────────────────────────────
 *   BASE_URL            required. The staging web deploy.
 *   SESSIONS            default ./.sessions.json (from prepare-sessions.mjs)
 *   PEAK=500            people at once, split by MIX
 *   MIX=parents_web:40,parents_app:30,teachers_web:16,teacher_attendance:10,office_web:4
 *   RAMP=5m HOLD=30m    ramp up, then hold at PEAK; a 2 m ramp down follows
 *   THINK_MIN=10 THINK_MAX=30   seconds between screens
 *   ATTENDANCE_DATE     default: today in India. Must be a school day in the
 *                       active year, or the calendar trigger refuses the save.
 *   REALTIME=1          add the websocket scenario
 *   VERCEL_BYPASS       the preview's "Protection Bypass for Automation" secret
 *   TEACHER_PAGES / PARENT_PAGES / OFFICE_PAGES   "path:weight,path:weight"
 *
 * ── What it does not cover ───────────────────────────────────────────────────
 * Server actions (saving a form on the web): they need per-build action ids.
 * The web register is saved by one; the app's direct upsert stands in for it.
 * Static files (JS, CSS, images) come from Vercel's CDN, not from this school's
 * database, so they are not fetched. Every page view is a full page load — a
 * real tab navigates client-side and skips the layout's reads — so the web
 * numbers lean pessimistic, which is the right side to err on.
 */
import http from 'k6/http';
import ws from 'k6/ws';
import exec from 'k6/execution';
import { check, sleep } from 'k6';
import { Counter, Rate, Trend } from 'k6/metrics';

// ── Refusals, before a single request ─────────────────────────────────────────

/** The deployed app's database. Never a load-test target. */
const PRODUCTION_REFS = ['qyjgjphpeghjnsqvmqzj'];
/** The live site and every school's subdomain on it. */
const PRODUCTION_DOMAIN = 'schoolradar.in';

const S = JSON.parse(open(__ENV.SESSIONS || './.sessions.json'));
const BASE = (__ENV.BASE_URL || '').trim().replace(/\/+$/, '');

if (!BASE) throw new Error('Set BASE_URL to the STAGING web deploy (-e BASE_URL=https://...).');
const BASE_HOST = BASE.replace(/^https?:\/\//, '').split(/[/:]/)[0].toLowerCase();
if (BASE_HOST === PRODUCTION_DOMAIN || BASE_HOST.endsWith('.' + PRODUCTION_DOMAIN)) {
  throw new Error(`REFUSED: ${BASE} is the live site. Point BASE_URL at the staging deploy.`);
}
if (PRODUCTION_REFS.some((ref) => S.ref === ref || String(S.supabaseUrl).includes(ref))) {
  throw new Error('REFUSED: the session file was made against the production project. Re-run prepare-sessions.mjs on staging.');
}

// ── Settings ──────────────────────────────────────────────────────────────────

const PEAK = int(__ENV.PEAK, 500);
const RAMP = __ENV.RAMP || '5m';
const HOLD = __ENV.HOLD || '30m';
const RAMP_DOWN = '2m';
const THINK_MIN = num(__ENV.THINK_MIN, 10);
const THINK_MAX = Math.max(THINK_MIN, num(__ENV.THINK_MAX, 30));
const ATTENDANCE_DATE = __ENV.ATTENDANCE_DATE || todayInIndia();
const REALTIME = __ENV.REALTIME === '1';
const LAST_SEEN_EVERY_MS = 5 * 60_000; // presence-provider.tsx's LAST_SEEN_EVERY_MS
const UA = 'SchoolRadar-load-test/1 (k6; one-school rehearsal)';

const TEACHER_PAGES = pages(__ENV.TEACHER_PAGES, '/dashboard:3,/attendance:3,/students:2,/exams/dashboard:1');
const PARENT_PAGES = pages(
  __ENV.PARENT_PAGES,
  '/parent:4,/parent/attendance:2,/parent/notices:2,/parent/fees:2,/parent/results:1,/parent/calendar:1',
);
const OFFICE_PAGES = pages(__ENV.OFFICE_PAGES, '/dashboard:2,/fees/collect:3,/fees/dues:1,/students:2,/attendance:1');

// The two web halves of the parents' sessions: website parents take the front
// of the list, app parents the back, so one family is not both at once.
const MIX = shares(
  __ENV.MIX || 'parents_web:40,parents_app:30,teachers_web:16,teacher_attendance:10,office_web:4',
);
const VUS = splitPeak();
const PARENT_SPLIT = Math.max(1, Math.round((S.parents.length * VUS.parents_web) / Math.max(1, VUS.parents_web + VUS.parents_app)));
const POOLS = {
  parents_web: S.parents.slice(0, PARENT_SPLIT),
  parents_app: S.parents.slice(PARENT_SPLIT).length ? S.parents.slice(PARENT_SPLIT) : S.parents,
  teachers_web: S.teachers,
  teacher_attendance: S.teachers,
  office_web: S.office,
  realtime: [...S.teachers, ...S.office, ...S.parents.slice(0, PARENT_SPLIT)],
};

// ── Metrics ───────────────────────────────────────────────────────────────────

const pageMs = new Trend('page_ms', true); // one web page, server time to last byte
const apiMs = new Trend('api_ms', true); // one PostgREST call, as the app makes them
const saveMs = new Trend('attendance_save_ms', true); // one section's register upsert
const signedOut = new Counter('signed_out'); // a page that bounced a signed-in person to /login
const strayRedirect = new Counter('stray_redirect'); // any other redirect on a page the pre-flight saw render
const serverDown = new Rate('server_down'); // 502/503/504/52x: the platform or the DB gave up
const rtJoined = new Rate('realtime_joined');
const rtJoinMs = new Trend('realtime_join_ms', true);

// ── Scenarios and pass marks ──────────────────────────────────────────────────

const SCENARIOS = {};
for (const [name, fn] of [
  ['parents_web', 'parentsWeb'],
  ['parents_app', 'parentsApp'],
  ['teachers_web', 'teachersWeb'],
  ['teacher_attendance', 'teacherAttendance'],
  ['office_web', 'officeWeb'],
]) {
  if (VUS[name] > 0) SCENARIOS[name] = ramping(fn, VUS[name]);
}
if (REALTIME) {
  const tabs = VUS.parents_web + VUS.teachers_web + VUS.office_web;
  if (tabs > 0) SCENARIOS.realtime = ramping('realtime', tabs);
}

export const options = {
  scenarios: SCENARIOS,
  // A tab keeps its cookies; the proxy's idle stamp must survive between views.
  noCookiesReset: true,
  summaryTrendStats: ['avg', 'med', 'p(90)', 'p(95)', 'p(99)', 'max'],
  setupTimeout: '3m',
  thresholds: {
    // Pass marks for one school. A miss fails the run; it does not stop it.
    'http_req_failed{surface:web}': ['rate<0.01'],
    'http_req_failed{surface:api}': ['rate<0.01'],
    page_ms: ['p(95)<2500'],
    api_ms: ['p(95)<800'],
    attendance_save_ms: ['p(95)<1500'],
    signed_out: ['count<1'],
    stray_redirect: ['count<1'],
    ...(REALTIME ? { realtime_joined: ['rate>0.99'] } : {}),
    // The one that STOPS the run: once 5% of answers are the platform or the
    // database giving up, everything after is noise and the DB needs room to
    // recover. Same signal as a 522 during the 2 December outage.
    server_down: [{ threshold: 'rate<0.05', abortOnFail: true, delayAbortEval: '1m' }],
  },
};

// ── Pre-flight ────────────────────────────────────────────────────────────────

/**
 * Proves the run will measure what it claims before 500 people arrive: tokens
 * outlive the run, every page in the mix renders for its persona (200, not a
 * bounce to /login or a "not allowed"), the app reads return a child, and a
 * teacher's register save is accepted. Any failure stops the test here.
 */
export function setup() {
  const problems = [];

  const runSeconds = seconds(RAMP) + seconds(HOLD) + seconds(RAMP_DOWN) + 60;
  const left = S.earliestExpiry - Math.floor(Date.now() / 1000);
  if (left < runSeconds + 120) {
    problems.push(
      `the session tokens expire in ${Math.floor(left / 60)} min but the run needs ${Math.ceil(runSeconds / 60)} min. ` +
        'Run prepare-sessions.mjs again just before k6, or raise the staging JWT expiry (README).',
    );
  }

  const personas = [
    ['parents_web', POOLS.parents_web, PARENT_PAGES],
    ['teachers_web', POOLS.teachers_web, TEACHER_PAGES],
    ['office_web', POOLS.office_web, OFFICE_PAGES],
  ];
  for (const [name, pool, list] of personas) {
    if (!VUS[name]) continue;
    if (!pool.length) {
      problems.push(`${name} has ${VUS[name]} VUs but no sessions (prepare-sessions.mjs --${name.split('_')[0]} N).`);
      continue;
    }
    for (const { path } of list) {
      const res = http.get(BASE + path, {
        redirects: 0,
        headers: { ...webHeaders(), Cookie: cookieHeader(pool[0]) },
        tags: { name: 'preflight', surface: 'preflight' },
      });
      if (res.status !== 200) {
        const where = res.headers.Location ? ` → ${res.headers.Location}` : '';
        problems.push(`${name} ${pool[0].email} ${path}: ${res.status}${where}`);
      }
    }
  }

  if (VUS.parents_app) {
    const kids = rpc(POOLS.parents_app[0], 'my_children', {}, 'preflight');
    if (kids.status !== 200 || !(kids.json() || []).length) {
      problems.push(`parents_app ${POOLS.parents_app[0].email}: my_children → ${kids.status}, ${kids.body && kids.body.slice(0, 200)}`);
    }
  }

  if (VUS.teacher_attendance) {
    const who = POOLS.teacher_attendance[0];
    const roll = readRoll(who, 'preflight');
    if (roll.status !== 200 || !roll.rows.length) {
      problems.push(`teacher_attendance ${who.email}: the roll for ${label(who.section)} read ${roll.status} with ${roll.rows.length} children.`);
    } else {
      const saved = saveRegister(who, roll.rows, 'preflight');
      if (saved.status < 200 || saved.status >= 300) {
        problems.push(
          `teacher_attendance ${who.email}: saving ${label(who.section)} for ${ATTENDANCE_DATE} → ${saved.status} ${saved.body && saved.body.slice(0, 300)}. ` +
            'A holiday or Sunday is refused by the calendar: set ATTENDANCE_DATE to a school day.',
        );
      }
    }
  }

  if (problems.length) {
    exec.test.abort('pre-flight failed — nothing was load-tested:\n  - ' + problems.join('\n  - '));
  }

  console.log(
    `one school: ${S.school.code} · peak ${PEAK} people (` +
      Object.entries(VUS).filter(([, n]) => n).map(([k, n]) => `${k} ${n}`).join(', ') +
      `) · ramp ${RAMP}, hold ${HOLD}${REALTIME ? ' · realtime on' : ''} · registers dated ${ATTENDANCE_DATE}`,
  );
}

// ── Personas ──────────────────────────────────────────────────────────────────

let me = null; // this VU's person, seated on its first iteration
let lastSeenAt = 0;

export function parentsWeb() {
  webVisit('parents_web', PARENT_PAGES);
}

export function teachersWeb() {
  webVisit('teachers_web', TEACHER_PAGES);
}

export function officeWeb() {
  webVisit('office_web', OFFICE_PAGES);
}

/** One screen of a website tab: the page, the 5-minute last-seen stamp, a pause. */
function webVisit(scenario, list) {
  if (!me) {
    me = seat(scenario);
    const jar = http.cookieJar();
    for (const [name, value] of me.cookies) jar.set(BASE, name, value, { path: '/' });
  }

  // The tab's ChatPresenceProvider stamps last-seen on mount and every 5 min.
  if (Date.now() - lastSeenAt >= LAST_SEEN_EVERY_MS) {
    lastSeenAt = Date.now();
    const seen = http.post(BASE + '/api/chat/seen', null, {
      redirects: 0,
      headers: { ...webHeaders(), Origin: BASE },
      tags: { surface: 'web', name: 'POST /api/chat/seen' },
    });
    down(seen);
    check(seen, { 'last-seen stamped (204)': (r) => r.status === 204 });
  }

  const path = pick(list);
  const res = http.get(BASE + path, {
    redirects: 0,
    headers: webHeaders(),
    tags: { surface: 'web', name: path },
  });
  down(res);
  pageMs.add(res.timings.duration, { page: path });
  if (res.status >= 300 && res.status < 400) {
    const to = String(res.headers.Location || '');
    if (to.includes('/login')) signedOut.add(1, { page: path });
    else strayRedirect.add(1, { page: path });
  }
  check(res, { 'page rendered (200)': (r) => r.status === 200 });

  think();
}

/** Parents on the mobile app: open it, look at one or two things, put it away. */
export function parentsApp() {
  if (!me) me = seat('parents_app');

  // Home screen.
  api(rpc(me, 'my_parent_session', {}));
  const kids = rpc(me, 'my_children', {});
  api(kids);
  api(rpc(me, 'my_exam_timetable', {}));
  api(
    rest(
      me,
      'communications?select=id,title,body,audience,tag,sent_at,attachments,class_id,section_id' +
        '&channel=eq.notice&order=sent_at.desc&limit=60',
      'notices',
    ),
  );

  const children = kids.status === 200 ? kids.json() || [] : [];
  const child = children.length ? children[Math.floor(Math.random() * children.length)].id : null;
  think();
  if (!child) return;

  const screens = [attendanceScreen, feesScreen, resultsScreen, messagesScreen];
  const visits = 1 + Math.floor(Math.random() * 2);
  for (let i = 0; i < visits; i += 1) {
    screens[Math.floor(Math.random() * screens.length)](child);
    think();
  }
}

function attendanceScreen(child) {
  const { first, last } = thisMonth();
  api(
    rest(
      me,
      `attendance?select=date,status,day_value,remark&student_id=eq.${child}&date=gte.${first}&date=lte.${last}&order=date.asc`,
      'attendance (month)',
    ),
  );
  api(rest(me, `attendance?select=status,day_value&student_id=eq.${child}`, 'attendance (year)'));
}

function feesScreen(child) {
  api(
    rest(me, `fee_challans?select=id,challan_no,amount,status,valid_till,lines&student_id=eq.${child}&order=valid_till.desc`, 'fee_challans'),
  );
  api(
    rest(
      me,
      'fee_receipts?select=id,receipt_no,fee_for,amount,payment_mode,paid_on,created_at,fine_amount,' +
        `concession_amount,wallet_credit,deleted_at,cancellation_no&student_id=eq.${child}&order=created_at.desc`,
      'fee_receipts',
    ),
  );
}

function resultsScreen(child) {
  api(rpc(me, 'my_child_results', { p_student_id: child }));
}

function messagesScreen() {
  api(rpc(me, 'my_message_history', { p_limit: 50 }));
}

/**
 * A teacher taking the register on the app: read the section's roll, spend a
 * minute or two marking it, save it in one upsert, go and teach. Every child is
 * marked present: an absence makes the app fire a parent alert, and this test
 * is about the register, not the SMS queue. Re-saving the same day is what a
 * correction looks like and is an update in place.
 */
export function teacherAttendance() {
  if (!me) me = seat('teacher_attendance');

  const roll = readRoll(me);
  api(roll.res);
  if (roll.status !== 200 || !roll.rows.length) {
    think();
    return;
  }

  sleep(between(60, 120)); // marking

  const saved = saveRegister(me, roll.rows);
  down(saved);
  saveMs.add(saved.timings.duration);
  check(saved, { 'register saved (2xx)': (r) => r.status >= 200 && r.status < 300 });

  sleep(between(120, 300)); // off to teach; some come back and correct
}

/**
 * One open tab's websocket: join `presence:<school>` keyed on the profile, as
 * presence-provider.tsx does, track every minute, keep the socket alive, and
 * reconnect after a while the way a reload would. Phoenix wire format, vsn 1.0.0.
 */
export function realtime() {
  if (!me) me = seat('realtime');
  const topic = `realtime:presence:${S.school.id}`;
  const url = S.supabaseUrl.replace(/^http/, 'ws') + `/realtime/v1/websocket?apikey=${S.anonKey}&vsn=1.0.0`;
  const holdMs = between(5, 10) * 60_000;
  let ref = 0;
  let joined = false;

  const res = ws.connect(url, { headers: { 'User-Agent': UA }, tags: { surface: 'realtime' } }, (socket) => {
    const send = (t, event, payload) => {
      ref += 1;
      socket.send(JSON.stringify({ topic: t, event, payload, ref: String(ref) }));
      return String(ref);
    };
    const track = () => send(topic, 'presence', { type: 'presence', event: 'track', payload: { online_at: new Date().toISOString() } });
    let joinRef = null;
    let joinStarted = 0;

    socket.on('open', () => {
      joinStarted = Date.now();
      // Known before the send, not taken from its return: a reply that races
      // the assignment would otherwise be dropped as somebody else's.
      joinRef = String(ref + 1);
      send(topic, 'phx_join', {
        config: { broadcast: { ack: false, self: false }, presence: { key: me.userId }, postgres_changes: [], private: false },
        access_token: me.accessToken,
      });
      socket.setInterval(() => send('phoenix', 'heartbeat', {}), 25_000);
      socket.setInterval(() => joined && track(), 60_000);
      socket.setTimeout(() => socket.close(), holdMs);
    });

    socket.on('message', (raw) => {
      let msg;
      try {
        msg = JSON.parse(raw);
      } catch {
        return;
      }
      if (msg.event === 'phx_reply' && msg.ref === joinRef) {
        joined = msg.payload && msg.payload.status === 'ok';
        rtJoined.add(joined);
        rtJoinMs.add(Date.now() - joinStarted);
        if (joined) track();
        else console.warn(`realtime join refused for ${me.email}: ${JSON.stringify(msg.payload).slice(0, 200)}`);
      }
    });

    socket.on('error', (e) => console.warn(`realtime error for ${me.email}: ${e.error ? e.error() : e}`));
  });

  if (!res || res.status !== 101) {
    rtJoined.add(false);
    sleep(5);
  }
}

// ── Requests ──────────────────────────────────────────────────────────────────

function webHeaders() {
  const h = { 'User-Agent': UA, Accept: 'text/html,application/xhtml+xml', 'Accept-Language': 'en-IN' };
  if (__ENV.VERCEL_BYPASS) h['x-vercel-protection-bypass'] = __ENV.VERCEL_BYPASS;
  return h;
}

function apiHeaders(who) {
  return {
    apikey: S.anonKey,
    Authorization: `Bearer ${who.accessToken}`,
    'Content-Type': 'application/json',
    'User-Agent': UA,
  };
}

function rpc(who, fn, params, tag) {
  return http.post(`${S.supabaseUrl}/rest/v1/rpc/${fn}`, JSON.stringify(params), {
    headers: apiHeaders(who),
    tags: { surface: tag || 'api', name: `rpc ${fn}` },
  });
}

function rest(who, path, name, tag) {
  return http.get(`${S.supabaseUrl}/rest/v1/${path}`, {
    headers: apiHeaders(who),
    tags: { surface: tag || 'api', name },
  });
}

/** Times and checks one PostgREST answer. */
function api(res) {
  down(res);
  apiMs.add(res.timings.duration);
  check(res, { 'api answered (2xx)': (r) => r.status >= 200 && r.status < 300 });
}

/** The roll query from mobile/lib/register_data.dart. */
function readRoll(who, tag) {
  const s = who.section;
  const res = rest(
    who,
    `students?select=id,first_name,last_name,roll_no,status&school_id=eq.${S.school.id}` +
      `&class_id=eq.${s.classId}&section_id=eq.${s.sectionId}&academic_session_id=eq.${S.school.yearId}` +
      '&promoted=eq.false&order=roll_no.asc.nullslast',
    'roll',
    tag,
  );
  const rows = res.status === 200 ? (res.json() || []).filter((r) => !r.status || String(r.status).toLowerCase() === 'active') : [];
  return { res, status: res.status, rows };
}

/** The register upsert from mobile/lib/register_data.dart, whole section at once. */
function saveRegister(who, rows, tag) {
  const s = who.section;
  const stamp = new Date().toISOString();
  const payload = rows.map((r) => ({
    school_id: S.school.id,
    academic_session_id: S.school.yearId,
    student_id: r.id,
    class_name: s.className,
    section: s.sectionName || null,
    date: ATTENDANCE_DATE,
    status: 'present',
    remark: null,
    marked_by: who.userId,
    updated_at: stamp,
  }));
  return http.post(`${S.supabaseUrl}/rest/v1/attendance?on_conflict=student_id,date`, JSON.stringify(payload), {
    headers: { ...apiHeaders(who), Prefer: 'resolution=merge-duplicates,return=minimal' },
    tags: { surface: tag || 'api', name: 'attendance upsert' },
  });
}

function down(res) {
  serverDown.add([502, 503, 504, 520, 521, 522, 523, 524].includes(res.status));
}

// ── Helpers ───────────────────────────────────────────────────────────────────

/**
 * This VU's person. VU ids are unique across the whole test but not dense per
 * scenario, so two VUs can land on one session: that is one person with two
 * tabs, which is harmless because the pre-flight guarantees the tokens outlive
 * the run (so nothing refreshes a token another VU is still holding).
 */
function seat(scenario) {
  const pool = POOLS[scenario];
  if (!pool || !pool.length) exec.test.abort(`${scenario} has no sessions in ${__ENV.SESSIONS || '.sessions.json'}`);
  return pool[(exec.vu.idInTest - 1) % pool.length];
}

function cookieHeader(who) {
  return who.cookies.map(([name, value]) => `${name}=${value}`).join('; ');
}

function ramping(fn, vus) {
  return {
    executor: 'ramping-vus',
    exec: fn,
    startVUs: 0,
    stages: [
      { duration: RAMP, target: vus },
      { duration: HOLD, target: vus },
      { duration: RAMP_DOWN, target: 0 },
    ],
    gracefulRampDown: '30s',
    gracefulStop: '30s',
  };
}

/** PEAK split by MIX; office's share moves to teachers when there are no office logins. */
function splitPeak() {
  const mix = { ...MIX };
  if (!S.office.length && mix.office_web) {
    mix.teachers_web = (mix.teachers_web || 0) + mix.office_web;
    mix.office_web = 0;
  }
  const total = Object.values(mix).reduce((a, b) => a + b, 0) || 1;
  const out = { parents_web: 0, parents_app: 0, teachers_web: 0, teacher_attendance: 0, office_web: 0 };
  let given = 0;
  let biggest = 'parents_web';
  for (const k of Object.keys(out)) {
    out[k] = Math.floor((PEAK * (mix[k] || 0)) / total);
    given += out[k];
    if ((mix[k] || 0) > (mix[biggest] || 0)) biggest = k;
  }
  out[biggest] += PEAK - given;
  return out;
}

function shares(text) {
  const out = {};
  for (const part of text.split(',')) {
    const [k, v] = part.split(':').map((x) => x.trim());
    if (!k) continue;
    out[k] = Number(v);
    if (!(out[k] >= 0)) throw new Error(`MIX: "${part}" is not name:number`);
  }
  return out;
}

function pages(text, fallback) {
  return (text || fallback).split(',').map((part) => {
    const at = part.lastIndexOf(':');
    const path = (at > 0 ? part.slice(0, at) : part).trim();
    const weight = at > 0 ? Number(part.slice(at + 1)) : 1;
    if (!path.startsWith('/') || !(weight > 0)) throw new Error(`page list: "${part}" is not /path:weight`);
    return { path, weight };
  });
}

function pick(list) {
  const total = list.reduce((a, p) => a + p.weight, 0);
  let roll = Math.random() * total;
  for (const p of list) {
    roll -= p.weight;
    if (roll < 0) return p.path;
  }
  return list[list.length - 1].path;
}

function think() {
  sleep(between(THINK_MIN, THINK_MAX));
}

function between(lo, hi) {
  return lo + Math.random() * (hi - lo);
}

function label(s) {
  return `${s.className}${s.sectionName ? ' ' + s.sectionName : ''}`;
}

/** The school's day: India, whatever the load generator's clock says. */
function todayInIndia() {
  return new Date(Date.now() + 330 * 60_000).toISOString().slice(0, 10);
}

function thisMonth() {
  const today = todayInIndia();
  const [y, m] = today.split('-').map(Number);
  const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
  const mm = String(m).padStart(2, '0');
  return { first: `${y}-${mm}-01`, last: `${y}-${mm}-${String(last).padStart(2, '0')}` };
}

function seconds(d) {
  const m = String(d).match(/^(\d+(?:\.\d+)?)(ms|s|m|h)$/);
  if (!m) throw new Error(`not a duration: ${d} (use 90s, 5m, 1h)`);
  return Number(m[1]) * { ms: 0.001, s: 1, m: 60, h: 3600 }[m[2]];
}

function int(v, d) {
  const n = v === undefined || v === '' ? d : Number(v);
  if (!Number.isInteger(n) || n < 0) throw new Error(`expected a whole number, got ${v}`);
  return n;
}

function num(v, d) {
  const n = v === undefined || v === '' ? d : Number(v);
  if (!(n >= 0)) throw new Error(`expected a number, got ${v}`);
  return n;
}
