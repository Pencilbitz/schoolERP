#!/usr/bin/env node
/**
 * The school-erp app driver.
 *
 * Everything interesting in this app sits behind a Supabase session, and a
 * refused page answers 200 with a meta-refresh rather than a redirect — so
 * neither `curl` nor a status-code check can tell you whether a screen
 * rendered. This driver signs in for real, installs the session cookie
 * `@supabase/ssr` would have written, and then either drives a headless Chrome
 * over the DevTools Protocol or fetches routes directly.
 *
 * Zero npm dependencies beyond `@supabase/supabase-js`, which the app already
 * has. There is no Playwright and no `chromium-cli` on this machine; Chrome is
 * spoken to over a raw WebSocket.
 *
 *   node .claude/skills/run-school-erp/driver.mjs --base http://localhost:3105 <<'EOF'
 *   login admin
 *   goto /students
 *   wait table
 *   shot students
 *   text h1
 *   EOF
 *
 * Commands (one per line, on stdin; `#` starts a comment):
 *   login [admin|teacher|frontdesk|accounts|super]  sign in, install the cookie
 *   goto <path>                 navigate, wait for load
 *   viewport <W>x<H>            resize the window the page measures (set before goto)
 *   shotview [name]             screenshot the viewport only — shows what is cut off
 *   fits                        does the document fit the window? names what overflows
 *   wait <selector> [ms]        poll until the selector exists (default 30000)
 *   waiturl <substring> [ms]    poll until location.href contains it (nav is async)
 *   waittext <words…>           poll until body innerText contains it
 *   shot [name]                 full-page PNG -> --shots dir, prints the path
 *   click <selector>            real mouse click at the element's centre
 *   clicktext <text>            click a button/link/tab by text (exact match wins)
 *   clickin <scope> <text>      same, but only inside <scope> — use when the sidebar steals it
 *   type <selector> <text>      real keystrokes — a value setter does not reach React
 *   submit [selector]           requestSubmit() — filter forms apply on submit
 *   press <Enter|Tab|Escape>    dispatch a key to the focused element
 *   text [selector]             innerText of body (or selector), first 1500 chars
 *   eval <expression>           evaluate JS in the page, print the JSON result
 *   url                         current location.href
 *   console                     drain page console output collected so far
 *   probe <path>                cookie fetch (no browser): status + rendered/denied
 *   sleep <ms>
 *   quit
 *
 * Exit code is non-zero if any command failed, so a heredoc doubles as a smoke
 * test. `wait` failing is a failure; `probe` reporting "denied" is not.
 */
import { execSync, spawn } from 'node:child_process';
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createInterface } from 'node:readline';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const argv = process.argv.slice(2);
const flag = (name, fallback) => {
  const i = argv.indexOf(name);
  return i === -1 ? fallback : argv[i + 1];
};
// Outside the repo by default: `scratch/` here is tracked, and stray PNGs in a
// `git status` are noise somebody eventually commits by accident.
const SHOTS = flag('--shots', join(tmpdir(), 'erp-shots'));
const HEADED = argv.includes('--headed');
const CHROME =
  flag('--chrome', null) ??
  (process.platform === 'win32'
    ? 'C:/Program Files/Google/Chrome/Application/chrome.exe'
    : '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome');

// fileURLToPath, NOT `new URL(...).pathname` — this checkout lives under
// "Deepak Personal" and a raw pathname arrives percent-encoded, so every
// readFileSync against it misses and the driver cannot even find `.env.local`.
const ROOT = fileURLToPath(new URL('../../../school-erp/', import.meta.url)); // the web app

// node_modules is school-erp/'s, and this file sits outside it — a bare import walks
// up from .claude/ and never finds it. Resolve from the app instead.
const fromApp = createRequire(join(ROOT, 'package.json'));

/**
 * Find THIS checkout's dev server instead of assuming a port.
 *
 * Never assume, and never trust a port just because it answers. The ports move
 * between sessions (:3000, :3001, :3105 have all been this app) and the ones it
 * is not on are often taken by a DIFFERENT Next project on this machine — right
 * now :3001 is `visionbitz_crm_web`. Pointed at a stranger's server, every
 * authenticated probe answers 307 or 500 and it reads exactly like a broken
 * session or a self-inflicted breakage. One session lost most of a day to it.
 *
 * So: match on `next-server` AND on a cwd equal to this checkout.
 */
function detectBase() {
  const sh = (c) => execSync(c, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
  const want = ROOT.replace(/\/$/, '');
  try {
    const ports = new Map();
    let pid = null;
    for (const l of sh('lsof -nP -iTCP -sTCP:LISTEN -F pn').split('\n')) {
      if (l.startsWith('p')) pid = l.slice(1);
      else if (l.startsWith('n') && pid) {
        const m = /:(\d+)$/.exec(l.slice(1));
        if (m) ports.set(pid, (ports.get(pid) ?? new Set()).add(Number(m[1])));
      }
    }
    for (const [p, set] of ports) {
      let cmd = '';
      try { cmd = sh(`ps -p ${p} -o command=`).trim(); } catch { continue; }
      if (!/next-server|next dev/.test(cmd)) continue;
      let cwd = '';
      try {
        cwd = (sh(`lsof -p ${p} -a -d cwd -Fn`).split('\n').filter((l) => l.startsWith('n')).pop() ?? '').slice(1);
      } catch { /* cwd unreadable */ }
      if (cwd.replace(/\/$/, '') !== want) continue;
      return { base: `http://localhost:${[...set].sort((a, b) => a - b)[0]}`, pid: p, cmd };
    }
  } catch { /* lsof unavailable — fall through */ }
  return null;
}

const BASE_FLAG = flag('--base', null);
const DETECTED = BASE_FLAG ? null : detectBase();
const BASE = (BASE_FLAG ?? DETECTED?.base ?? 'http://localhost:3000').replace(/\/$/, '');
if (!BASE_FLAG)
  console.log(
    DETECTED
      ? `--  ${BASE}  (${DETECTED.cmd}, pid ${DETECTED.pid}, cwd is this checkout)`
      : `--  ${BASE}  (no next-server found for this checkout — start one, or pass --base)`,
  );
/**
 * Who the driver can sign in as, and which tenant that lands in.
 *
 * ── Two schools, since the 2026-11-20 purge ────────────────────────────────
 * There used to be twenty-one, and the warning that stood here was about
 * telling them apart: `admin@demo.school` was Greenwood International (DEMO01),
 * not the school coded DEMO. DEMO01, DEV, TEST, GREEN, OAK, ERP, NORTH, ZZT1/2,
 * ZZOUTBOX and DEMOSCH02–10 are all **deleted**, and so are the four
 * `*@demo.school` logins that reached DEMO01. Only two tenants remain:
 *
 *   DEMO       the school the user works in, and every hand-built fixture
 *   DEMOSCH01  "Demo School 1" — two academic years of bulk dummy data
 *
 * `admin@gmail.com` is an admin of both, so it is the account behind every
 * tenant role below and the chooser shows two doors.
 *
 * ── Why some entries carry no password ─────────────────────────────────────
 * The seeded staff accounts have no password on record. `login` mints a
 * one-time link for those instead of calling `signInWithPassword` — the same
 * path `super` has always used. Nothing is emailed.
 *
 * `school` pins the active tenant after sign-in via `activate_membership`.
 * Override per run: `login admin DEMOSCH01`.
 */
const LOGINS = {
  // DEMO — the default, and the only tenant with fixtures behind every module.
  admin: { email: 'admin@gmail.com', password: 'Admin@123', school: 'DEMO' },
  demo: { email: 'admin@gmail.com', password: 'Admin@123', school: 'DEMO' },
  teacher: { email: 'demo@gmail.com', school: 'DEMO' },
  // DEMOSCH01 — the bulk-data school, and the only one with a named account per
  // desk, so the front-desk and accounts seats are its own.
  demosch01: { email: 'admin@gmail.com', password: 'Admin@123', school: 'DEMOSCH01' },
  // DEMOSCHOOL — "Demo Public School", the running-school seed under the
  // SchoolDemo demo login (scripts/seed-running-school, 2026-12-03).
  demoschool: { email: 'info@schoolradar.in', password: 'Next@123', school: 'DEMOSCHOOL' },
  frontdesk: { email: 'frontdesk@demosch01.school', school: 'DEMOSCH01' },
  accounts: { email: 'accounts@demosch01.school', school: 'DEMOSCH01' },
  // The platform console. `/master/*` gates on `is_super_admin()`, which no
  // tenant login satisfies — and this account has no password on record, so it
  // is signed in by minting a link rather than by `signInWithPassword`.
  super: { email: 'deepakvj1810@gmail.com' },
  /*
   * A family, on DEMO.
   *
   * This file used to say a parent session could not be minted and the docs
   * sent you to the sign-in form with `Parent@12345`. That password no longer
   * works on any of them — portal logins are keyed on the PHONE NUMBER since
   * 0316 (`<number>@demo.parent.local`) and were re-minted without it — so the
   * documented route simply fails, and the only honest way in was to reset
   * somebody's fixture password.
   *
   * There was never a reason for the exception: `mintSession` is
   * `generateLink`, which sets no password and touches no inbox, and it works
   * for any account that exists. So a parent is an ordinary row here now.
   *
   * This particular family is chosen because it is the one already holding a
   * row in `device_tokens` — the account to drive when the question is about
   * notifications.
   */
  parent: { email: 'adm0001f@demo.parent.local', school: 'DEMO' },
};

function env() {
  const raw = readFileSync(join(ROOT, '.env.local'), 'utf8');
  return Object.fromEntries(
    raw
      .split('\n')
      .filter((l) => l.includes('=') && !l.trimStart().startsWith('#'))
      // Values may be quoted (`KEY="value"`), as dotenv allows — strip one
      // matching pair, or `new URL('"https://…"')` throws below.
      .map((l) => [
        l.slice(0, l.indexOf('=')).trim(),
        l.slice(l.indexOf('=') + 1).trim().replace(/^(["'])(.*)\1$/, '$2'),
      ]),
  );
}
const E = env();
const REF = new URL(E.NEXT_PUBLIC_SUPABASE_URL).hostname.split('.')[0];

/** The @supabase/ssr cookie shape: `base64-` + base64url JSON, 3180-byte chunks. */
function sessionCookies(session) {
  const value = 'base64-' + Buffer.from(JSON.stringify(session)).toString('base64url');
  const name = `sb-${REF}-auth-token`;
  const SIZE = 3180;
  if (value.length <= SIZE) return [[name, value]];
  const out = [];
  for (let i = 0; i * SIZE < value.length; i += 1)
    out.push([`${name}.${i}`, value.slice(i * SIZE, (i + 1) * SIZE)]);
  return out;
}

let COOKIES = [];
let ROLE = null;

let service = null;
async function serviceClient() {
  if (service) return service;
  const { createClient } = fromApp('@supabase/supabase-js');
  service = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false },
  });
  return service;
}

/** Mint a session without a password: generateLink returns the token rather
 *  than mailing it, so no inbox is touched and no password is set or reset. */
async function mintSession(sb, email) {
  const admin = await serviceClient();
  const { data: link, error: linkError } = await admin.auth.admin.generateLink({
    type: 'magiclink',
    email,
  });
  // `fetch failed` here is Supabase, not the app and not the key — it came back
  // on three runs out of seven one afternoon. Re-run before suspecting a key.
  if (linkError) throw new Error(`could not mint a link for ${email}: ${linkError.message}`);
  const { data, error } = await sb.auth.verifyOtp({
    type: 'email', // NOT 'magiclink' — that is rejected.
    token_hash: link.properties.hashed_token,
  });
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);
  return data.session;
}

/**
 * Pin the session's active tenant.
 *
 * Since migration 0343 the active school is keyed on the access token's
 * `session_id` claim, and a brand-new session has no `session_identity` row —
 * so the app falls back to `profiles.school_id`. For `admin@gmail.com` that has
 * pointed at the school coded ERP, which has no academic session, so
 * `/attendance` answers "Create an academic session first" and every other
 * screen looks empty — which reads exactly like a broken tenant rather than a
 * session landing in the wrong school.
 */
async function pinSchool(session, code) {
  const admin = await serviceClient();
  const { data: school, error } = await admin
    .from('schools')
    .select('id,code,name')
    .eq('code', code)
    .maybeSingle();
  if (error) throw new Error(`could not look up school ${code}: ${error.message}`);
  if (!school) throw new Error(`no school with code ${code}`);
  const claims = JSON.parse(
    Buffer.from(session.access_token.split('.')[1], 'base64url').toString(),
  );
  const { error: rpcError } = await admin.rpc('activate_membership', {
    p_user: session.user.id,
    p_school: school.id,
    p_session: claims.session_id,
  });
  if (rpcError) throw new Error(`could not activate ${code}: ${rpcError.message}`);
  return school;
}

async function login(role = 'admin', school = null) {
  // An address instead of a role signs in that account by minting a link, for
  // databases whose accounts are not the ones named in LOGINS.
  const spec = LOGINS[role] ?? (role.includes('@') ? { email: role } : null);
  if (!spec) throw new Error(`unknown role "${role}" — one of ${Object.keys(LOGINS).join(', ')}, or an email address`);
  const { email, password } = spec;
  const { createClient } = fromApp('@supabase/supabase-js');
  const sb = createClient(E.NEXT_PUBLIC_SUPABASE_URL, E.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false },
  });

  let session;
  if (password) {
    const { data, error } = await sb.auth.signInWithPassword({ email, password });
    // Fall back to a minted link rather than failing: these are long-lived demo
    // accounts and a rotated password should not take the driver down with it.
    if (error) {
      console.log(`    (password rejected for ${email}: ${error.message} — minting a link)`);
      session = await mintSession(sb, email);
    } else {
      session = data.session;
    }
  } else {
    session = await mintSession(sb, email);
  }

  const wanted = school ?? spec.school ?? null;
  let tenant = '';
  if (wanted) {
    const s = await pinSchool(session, wanted);
    tenant = `  [${s.code} — ${s.name}]`;
  }

  COOKIES = sessionCookies(session);
  ROLE = role;
  if (chrome) await installCookies();
  return `${role} <${email}>${tenant}`;
}

// ---------------------------------------------------------------------------
// Chrome over the DevTools Protocol. No Playwright, no puppeteer.
// ---------------------------------------------------------------------------
let chrome = null;
let ws = null;
let nextId = 1;
const pending = new Map();
const consoleLines = [];
let profileDir = null;

/**
 * Remove profiles left by earlier runs whose driver has exited.
 *
 * On Windows Chrome's child processes can outlive quit(), keeping the profile
 * locked past the rmSync there, so each run used to leave 90–200 MB behind.
 * The folder is named after the driver's pid: no such process, no owner.
 */
function sweepStaleProfiles() {
  for (const name of readdirSync(tmpdir())) {
    const match = /^erp-driver-(\d+)$/.exec(name);
    if (!match || Number(match[1]) === process.pid) continue;
    try {
      process.kill(Number(match[1]), 0);
      continue; // its driver is still running
    } catch (error) {
      if (error.code === 'EPERM') continue; // alive, someone else's
    }
    try { rmSync(join(tmpdir(), name), { recursive: true, force: true }); } catch {}
  }
}

async function startChrome() {
  if (chrome) return;
  sweepStaleProfiles();
  profileDir = join(tmpdir(), `erp-driver-${process.pid}`);
  mkdirSync(profileDir, { recursive: true });
  // Port 0 and read back what Chrome actually took. A hard-coded port collides
  // with a stray browser from an earlier killed run, and the failure is silent:
  // Chrome starts, never opens the debug socket, and the driver sits in this
  // poll loop producing no output at all.
  chrome = spawn(
    CHROME,
    [
      ...(HEADED ? [] : ['--headless=new']),
      '--remote-debugging-port=0',
      `--user-data-dir=${profileDir}`,
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-timer-throttling',
      '--window-size=1440,900',
      'about:blank',
    ],
    { stdio: 'ignore' },
  );

  const portFile = join(profileDir, 'DevToolsActivePort');
  let port = null;
  for (let i = 0; i < 150 && port === null; i += 1) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      port = Number(readFileSync(portFile, 'utf8').split('\n')[0]);
    } catch {
      /* not written yet */
    }
  }
  if (!port) throw new Error(`Chrome never wrote ${portFile} — is ${CHROME} runnable?`);

  let target = null;
  for (let i = 0; i < 100 && !target; i += 1) {
    await new Promise((r) => setTimeout(r, 200));
    try {
      const list = await (await fetch(`http://127.0.0.1:${port}/json/list`)).json();
      target = list.find((t) => t.type === 'page');
    } catch {
      /* not up yet */
    }
  }
  if (!target) throw new Error(`Chrome did not expose a page target on :${port}`);

  ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    ws.onopen = res;
    ws.onerror = () => rej(new Error('devtools websocket refused'));
  });
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) {
      const { res, rej } = pending.get(msg.id);
      pending.delete(msg.id);
      msg.error ? rej(new Error(msg.error.message)) : res(msg.result);
    } else if (msg.method === 'Runtime.consoleAPICalled') {
      consoleLines.push(
        `[${msg.params.type}] ` +
          msg.params.args.map((a) => a.value ?? a.description ?? a.type).join(' '),
      );
    } else if (msg.method === 'Runtime.exceptionThrown') {
      consoleLines.push('[exception] ' + msg.params.exceptionDetails.text);
    }
  };
  // A dead socket must fail the pending commands rather than let them hang.
  ws.onclose = () => {
    for (const [id, { rej }] of pending) {
      pending.delete(id);
      rej(new Error('devtools socket closed'));
    }
  };

  await cdp('Page.enable');
  await cdp('Runtime.enable');
  await cdp('Network.enable');
  await cdp('Emulation.setDeviceMetricsOverride', {
    width: 1440,
    height: 900,
    deviceScaleFactor: 1,
    mobile: false,
  });
  if (COOKIES.length) await installCookies();
}

function cdp(method, params = {}) {
  const id = nextId++;
  return new Promise((res, rej) => {
    pending.set(id, { res, rej });
    ws.send(JSON.stringify({ id, method, params }));
    setTimeout(() => {
      if (pending.delete(id)) rej(new Error(`${method} timed out`));
    }, 120_000);
  });
}

async function installCookies() {
  const { hostname } = new URL(BASE);
  for (const [name, value] of COOKIES)
    await cdp('Network.setCookie', { name, value, domain: hostname, path: '/' });
}

/** Evaluate in the page and return the value (awaits promises). */
async function evaluate(expression) {
  await startChrome();
  const { result, exceptionDetails } = await cdp('Runtime.evaluate', {
    expression,
    returnByValue: true,
    awaitPromise: true,
  });
  if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text);
  return result.value;
}

/**
 * Grant browser permissions for the app's own origin.
 *
 * Headless Chrome denies notifications by default and there is no flag that
 * says otherwise, so anything gated on a real grant — the push registration,
 * `enablePushNotifications`, the service worker's `showNotification` — could be
 * read but never exercised. `Browser.grantPermissions` is how the DevTools
 * Protocol says yes on the user's behalf.
 *
 * Defaults to `notifications` because that is the one that matters here. The
 * names are CDP's `PermissionType` values (`geolocation`, `camera`,
 * `clipboardReadWrite`, …), not the Permissions API's.
 *
 *     grant                      # notifications
 *     grant notifications geolocation
 */
async function grant(names = []) {
  await startChrome();
  const permissions = names.length > 0 ? names : ['notifications'];
  await cdp('Browser.grantPermissions', { origin: BASE, permissions });
  return `${permissions.join(', ')} granted for ${BASE}`;
}

async function goto(path) {
  await startChrome();
  const url = path.startsWith('http') ? path : BASE + path;
  await cdp('Page.navigate', { url });
  // Turbopack compiles a route on its first request; give it room.
  for (let i = 0; i < 300; i += 1) {
    await new Promise((r) => setTimeout(r, 200));
    const state = await evaluate('document.readyState');
    if (state === 'complete') break;
  }
  return await evaluate('location.href');
}

async function waitFor(selector, ms = 30_000) {
  await startChrome();
  const deadline = Date.now() + Number(ms);
  while (Date.now() < deadline) {
    const hit = await evaluate(`!!document.querySelector(${JSON.stringify(selector)})`);
    if (hit) return 'found';
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`selector ${selector} never appeared within ${ms}ms`);
}


/**
 * Wait for a client-side navigation to land.
 *
 * App Router navigations are blocking transitions: `router.push` and a `<Link>`
 * click do not change `location.href` until the server has produced the RSC
 * payload. In dev that is a Turbopack compile of the destination route, which
 * on a cold server is tens of seconds. A click that "did nothing" is almost
 * always this.
 */
async function waitUrl(part, ms = 120_000) {
  await startChrome();
  const deadline = Date.now() + Number(ms);
  while (Date.now() < deadline) {
    const href = await evaluate('location.href');
    if (href.includes(part)) return href;
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`url never contained ${part} within ${ms}ms`);
}

async function waitText(needle, ms = 120_000) {
  await startChrome();
  const deadline = Date.now() + Number(ms);
  const expr = `(document.body.innerText || '').includes(${JSON.stringify(needle)})`;
  while (Date.now() < deadline) {
    if (await evaluate(expr)) return 'found';
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`text "${needle}" never appeared within ${ms}ms`);
}

/**
 * Resize the window the page thinks it has.
 *
 * Chrome is started at 1440x900 and the metrics override is set once, so every
 * run used to answer one window size — fine for "did this render", useless for
 * anything that is a function of the height available. The signed-out screens
 * are exactly that: they are `h-dvh` and scale their type and artwork off `dvh`,
 * so a 1440x900 shot cannot tell you whether a 1366x640 laptop gets a page that
 * fits or one with the footer pushed off the bottom.
 *
 * Takes `1366x640`. The override is what the page measures — `dvh`, `vh` and
 * every media query read it — and it outlives the navigation, so set it BEFORE
 * `goto` and it holds for the rest of the run.
 */
async function viewport(spec) {
  await startChrome();
  const match = /^(\d+)x(\d+)$/.exec(String(spec ?? ''));
  if (!match) throw new Error(`viewport wants WxH, e.g. 1366x640 — got "${spec}"`);
  const [width, height] = [Number(match[1]), Number(match[2])];
  await cdp('Emulation.setDeviceMetricsOverride', {
    width,
    height,
    deviceScaleFactor: 1,
    mobile: height > width,
  });
  return `${width}x${height}`;
}

/**
 * Does the page fit the window, and if not by how much?
 *
 * `shot` captures beyond the viewport, which is the right default — it shows a
 * whole long page in one PNG — but it also means an overflowing page and a
 * fitting one produce screenshots that look equally fine. This reports the
 * numbers instead: the document's scroll height against the window's, plus
 * whichever element is actually sticking out, so a failure names its own cause.
 */
async function fits() {
  return await evaluate(`(() => {
    const doc = document.documentElement;
    const over = doc.scrollHeight - window.innerHeight;
    const wide = doc.scrollWidth - window.innerWidth;
    const culprits = over <= 1 ? [] : [...document.querySelectorAll('body *')]
      .filter((el) => el.getBoundingClientRect().bottom > window.innerHeight + 1)
      .slice(0, 4)
      .map((el) => el.tagName.toLowerCase() + '.' + (el.className.toString().split(' ')[0] || '?'));
    return JSON.stringify({
      window: window.innerWidth + 'x' + window.innerHeight,
      verdict: over <= 1 && wide <= 1 ? 'fits' : 'overflows',
      overflowY: over, overflowX: wide, culprits,
    });
  })()`);
}

async function shot(name = `shot-${Date.now()}`) {
  await startChrome();
  mkdirSync(SHOTS, { recursive: true });
  const { data } = await cdp('Page.captureScreenshot', {
    format: 'png',
    captureBeyondViewport: !VIEWPORT_ONLY,
  });
  const file = join(SHOTS, `${name}.png`);
  writeFileSync(file, Buffer.from(data, 'base64'));
  return file;
}

/**
 * The window and nothing past it — what somebody at that screen size can see.
 *
 * `shot` deliberately captures the whole document, which hides the one thing a
 * fit-to-screen page has to be judged on: what falls below the fold. This
 * captures the viewport alone, so a page that overflows looks cut off in the PNG
 * the way it is cut off on the screen.
 */
let VIEWPORT_ONLY = false;
async function shotview(name) {
  VIEWPORT_ONLY = true;
  try {
    return await shot(name);
  } finally {
    VIEWPORT_ONLY = false;
  }
}

/**
 * Type into a field the way the browser does.
 *
 * The usual "native value setter + dispatch an input event" trick sets the DOM
 * value but does NOT reach React's state here — the filter form then submits
 * with an empty query and nothing happens. Real CDP input events go through the
 * browser's own event pipeline, so React sees them.
 */
async function typeInto(selector, value) {
  await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('no element ' + ${JSON.stringify(selector)});
    el.focus();
    el.select?.();
    return true;
  })()`);
  await cdp('Input.insertText', { text: value });
  return await evaluate(
    `document.querySelector(${JSON.stringify(selector)}).value`,
  );
}

/**
 * Type with real KEY events, for the fields `insertText` cannot reach.
 *
 * `<input type="date">` is the one that matters. It is not a text box — it is
 * three segments the browser drives from keystrokes — so `Input.insertText`
 * puts nothing in it, and the native value setter fills the DOM without ever
 * reaching React's state. The form then submits with no date and answers "Use
 * a valid date", which reads exactly like a broken form.
 *
 * Send the digits: `keys input[name=start] 20102026` fills 20/10/2026 under a
 * dd/mm/yyyy locale. Order follows what the field DISPLAYS, not ISO.
 */
async function keysInto(selector, value) {
  await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('no element ' + ${JSON.stringify(selector)});
    el.focus();
    el.select?.();
    return true;
  })()`);

  for (const ch of value) {
    await cdp('Input.dispatchKeyEvent', {
      type: 'keyDown',
      text: ch,
      unmodifiedText: ch,
      key: ch,
    });
    await cdp('Input.dispatchKeyEvent', { type: 'keyUp', key: ch });
  }

  return await evaluate(`document.querySelector(${JSON.stringify(selector)}).value`);
}

/**
 * Click the way a mouse does.
 *
 * A synthetic `element.click()` is not enough for this UI: Radix triggers
 * (tabs, selects, dropdowns) listen on pointer/mouse-down, so `.click()` reports
 * success and changes nothing — the student page's Health tab stayed on
 * Dashboard through a clean click with no error anywhere. Real CDP mouse events
 * at the element's centre drive Radix and plain buttons alike.
 */
async function clickSelector(selector) {
  const rect = await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('no element ' + ${JSON.stringify(selector)});
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    const r = el.getBoundingClientRect();
    return { x: r.x + r.width / 2, y: r.y + r.height / 2, label: (el.innerText || el.tagName).trim().slice(0, 60) };
  })()`);
  for (const type of ['mouseMoved', 'mousePressed', 'mouseReleased'])
    await cdp('Input.dispatchMouseEvent', {
      type,
      x: rect.x,
      y: rect.y,
      button: 'left',
      buttons: type === 'mousePressed' ? 1 : 0,
      clickCount: 1,
    });
  return rect.label || 'clicked';
}

/**
 * Click by visible text.
 *
 * An EXACT (trimmed, case-insensitive) match wins over a substring one, because
 * the sidebar is full of long labels that swallow short ones: `clicktext Health`
 * used to open the sidebar's "Health & Medical" flyout instead of the student
 * page's "Health" tab, and the screenshot showed a nav overlay covering the
 * screen. Pass a `--in <selector>` style scope by using `clickin` when even that
 * is ambiguous.
 */
async function clickText(needle, scope = 'body') {
  // `clicktext "Sign in"` is a reasonable thing to type; keep the quotes out of
  // the match. (clicktext joins its args, so it needs no SELECTOR_FIRST entry.)
  needle = needle.replace(/^(["'])([\s\S]*)\1$/, '$2');
  await evaluate(`(() => {
    const root = document.querySelector(${JSON.stringify(scope)});
    if (!root) throw new Error('no scope ' + ${JSON.stringify(scope)});
    const wanted = ${JSON.stringify(needle)}.trim().toLowerCase();
    // [role=option] and [cmdk-item] are DIVs, not buttons — they used to be
    // invisible here, so picking from an open Radix Select answered "no
    // clickable element" while an eval proved the items were in the DOM.
    const nodes = [...root.querySelectorAll(
      'button,a,[role=tab],[role=menuitem],[role=menuitemcheckbox],[role=option],[cmdk-item],label,summary',
    )];
    const label = (n) => (n.innerText || '').trim().toLowerCase();
    const hit = nodes.find((n) => label(n) === wanted) ?? nodes.find((n) => label(n).includes(wanted));
    if (!hit) throw new Error('no clickable element matching ' + wanted);
    document.querySelectorAll('[data-driver-hit]').forEach((n) => n.removeAttribute('data-driver-hit'));
    hit.setAttribute('data-driver-hit', '1');
    return true;
  })()`);
  const label = await clickSelector('[data-driver-hit]');
  await evaluate(`document.querySelector('[data-driver-hit]')?.removeAttribute('data-driver-hit')`);
  return label;
}

/**
 * Click through the page's own handler, not the mouse.
 *
 * The complement of `click`, not a replacement — the two paths fail on
 * different things and neither wins outright:
 *
 *   - `click` dispatches real CDP mouse events. Radix triggers need this; they
 *     listen on pointer/mouse-down, so `.click()` reports success and changes
 *     nothing.
 *   - `clickjs` calls `el.click()`. A plain shadcn `<Button onClick>` has gone
 *     the other way — a CDP click reported `ok -> Download` four times over with
 *     the element hit-tested at its centre, `disabled` false and `pointer-events`
 *     auto, and NOTHING happened: no pending state, no action, no console error.
 *     The same button fired instantly from `.click()`.
 *
 * So when a `click` reports ok and the app stays silent, re-fire it here BEFORE
 * going to look at the handler. If a disabled/pending state appears, the
 * handler was fine all along.
 */
async function clickJs(selector) {
  return await evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(selector)});
    if (!el) throw new Error('no element ' + ${JSON.stringify(selector)});
    el.scrollIntoView({ block: 'center', behavior: 'instant' });
    el.click();
    return (el.innerText || el.tagName).trim().slice(0, 60) || 'clicked';
  })()`);
}

/**
 * Click a control inside the row that names something — the SAFE way to act on
 * one record in a table.
 *
 * The obvious hand-rolled version walks up N parents looking for the row's
 * text. Do not: `tbody` is three or four levels up from any cell and its
 * innerText contains EVERY row's text, so the walk matches the first button in
 * the whole table and silently acts on the wrong record. That is not
 * hypothetical — it sent an already-approved fee campaign to 16 real parents
 * while apparently testing a different draft, and then looked like the feature
 * did nothing, because the row under test had never been clicked.
 *
 * `closest()` makes the row itself the boundary, so a miss is a miss.
 *
 *   clickrow "Annual day rehearsal" Approve
 *
 * Works for `li` and `article` card lists too, not just `tr`.
 */
async function clickRow(rowText, label) {
  if (!rowText || !label)
    throw new Error('clickrow wants a row text and a control label, e.g. clickrow "Annual day" Approve');
  const found = await evaluate(`(() => {
    const row = ${JSON.stringify(rowText)}.trim().toLowerCase();
    const want = ${JSON.stringify(label)}.trim().toLowerCase();
    const scope = (el) => el.closest('tr') ?? el.closest('li') ?? el.closest('article');
    const hits = [...document.querySelectorAll('button,a,[role=menuitem],input[type=checkbox]')]
      .filter((el) => (scope(el)?.innerText ?? '').toLowerCase().includes(row))
      .filter((el) => {
        const t = (el.innerText || el.getAttribute('aria-label') || '').trim().toLowerCase();
        return t === want || t.includes(want);
      });
    if (!hits.length) throw new Error('no control matching ' + want + ' in a row containing ' + row);
    // Refuse rather than guess: acting on the wrong record is the whole danger.
    const rows = new Set(hits.map((el) => scope(el)));
    if (rows.size > 1)
      throw new Error(hits.length + ' controls in ' + rows.size + ' different rows match — narrow the row text');
    document.querySelectorAll('[data-driver-hit]').forEach((n) => n.removeAttribute('data-driver-hit'));
    hits[0].setAttribute('data-driver-hit', '1');
    return (scope(hits[0]).innerText || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  })()`);
  await clickSelector('[data-driver-hit]');
  await evaluate(`document.querySelector('[data-driver-hit]')?.removeAttribute('data-driver-hit')`);
  return `${label} in row: ${found}`;
}

/**
 * Put a real file on an `<input type=file>`.
 *
 * A synthesised `File` in a `DataTransfer` does not reliably reach React, so
 * every bulk-import screen was untestable. `DOM.setFileInputFiles` fires the
 * page's own change handler exactly as a person's file picker would.
 * Needs an ABSOLUTE path.
 */
async function upload(selector, path) {
  await startChrome();
  if (!path) throw new Error('upload wants a selector and an absolute file path');
  // `/…` on macOS and Linux, `C:\…` or `C:/…` on Windows.
  if (!path.startsWith('/') && !/^[A-Za-z]:[\\/]/.test(path))
    throw new Error(`upload needs an absolute path — got "${path}"`);
  const { root } = await cdp('DOM.getDocument');
  const { nodeId } = await cdp('DOM.querySelector', { nodeId: root.nodeId, selector });
  if (!nodeId) throw new Error(`no element ${selector}`);
  await cdp('DOM.setFileInputFiles', { nodeId, files: [path] });
  return await evaluate(
    `(() => { const f = document.querySelector(${JSON.stringify(selector)}).files;
      return f.length + ' file(s): ' + [...f].map((x) => x.name + ' ' + x.size + 'b').join(', '); })()`,
  );
}

// ---------------------------------------------------------------------------
// Browserless probe — the fast path, and the only one that sees a denial.
// ---------------------------------------------------------------------------
async function probe(path) {
  if (!COOKIES.length) throw new Error('probe needs a session — run `login` first');
  const started = Date.now();
  // Ten minutes, because a first request that actually renders a cold route can
  // legitimately take minutes here — but a hang must eventually say so rather
  // than sit there forever.
  const res = await fetch(BASE + path, {
    redirect: 'manual',
    signal: AbortSignal.timeout(600_000),
    headers: { cookie: COOKIES.map(([n, v]) => `${n}=${v}`).join('; ') },
  });
  const body = await res.text();
  const ms = Date.now() - started;
  const denied = /denied=/.test(body);
  const poison = ['is not a function', 'not a Zod schema', 'client-reference',
    'Cannot read properties of undefined', 'Functions cannot be passed']
    .filter((p) => body.includes(p));
  const verdict = res.status >= 500 ? 'SERVER ERROR'
    : poison.length ? `POISONED (${poison.join(', ')})`
    : denied ? 'denied'
    : res.status === 200 ? 'rendered'
    : `status ${res.status}`;
  if (res.status >= 500 || poison.length) throw new Error(`${path} -> ${verdict}`);
  return `${res.status} ${verdict} ${ms}ms ${body.length}b`;
}

// ---------------------------------------------------------------------------
async function quit() {
  try { ws?.close(); } catch {}
  if (chrome && chrome.exitCode === null) {
    const ended = new Promise((r) => chrome.once('exit', r));
    // On Windows kill() ends only the parent; its GPU and renderer processes
    // live on, hold the profile open, and the rmSync below fails silently,
    // leaving ~90 MB behind per run. End the whole tree there.
    try {
      if (process.platform === 'win32') execSync(`taskkill /pid ${chrome.pid} /T /F`, { stdio: 'ignore' });
      else chrome.kill();
    } catch {}
    // Chrome writes its profile out as it shuts down, so removing the directory
    // the instant after kill() loses the race: the rmSync succeeds, Chrome then
    // recreates Default/ and Variations/, and $TMPDIR fills with erp-driver-*
    // husks that look exactly like stranded browsers from a killed run.
    await Promise.race([ended, new Promise((r) => setTimeout(r, 3000))]);
  }
  if (profileDir) try { rmSync(profileDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }); } catch {}
}

// A killed driver used to leave its Chrome behind (the profile dir is
// `erp-driver-<pid>` in $TMPDIR, so strays are easy to spot and safe to kill:
// `pkill -f erp-driver-`). Clean up on the way out instead.
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP'])
  process.on(sig, () => { quit().finally(() => process.exit(130)); });

const HANDLERS = {
  login: (a) => login(a[0] ?? 'admin', a[1] ?? null),
  grant: (a) => grant(a),
  // `downloads <abs dir>`: files the page downloads (templates, exports) land
  // there. The whole rest of the line is the folder, so a space needs no quotes.
  downloads: async (a) => {
    const dir = a.join(' ').replace(/^"(.*)"$/, '$1');
    await startChrome();
    // The driver talks to the page target, where Browser.* does not reach.
    await cdp('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: dir });
    return `downloads go to ${dir}`;
  },
  goto: (a) => goto(a[0]),
  wait: (a) => waitFor(a[0], a[1] ?? 30_000),
  waiturl: (a) => waitUrl(a[0], a[1] ?? 120_000),
  waittext: (a) => waitText(a.join(' ')),
  shot: (a) => shot(a[0]),
  shotview: (a) => shotview(a[0]),
  viewport: (a) => viewport(a[0]),
  fits: () => fits(),
  click: (a) => clickSelector(a.join(' ')),
  clickjs: (a) => clickJs(a.join(' ')),
  clickrow: (a) => clickRow(a[0], a.slice(1).join(' ')),
  upload: (a) => upload(a[0], a[1]),
  submit: (a) => evaluate(`(() => {
    const el = document.querySelector(${JSON.stringify(a[0] ?? 'form')});
    if (!el) throw new Error('no form');
    el.requestSubmit();
    return 'submitted';
  })()`),
  clicktext: (a) => clickText(a.join(' ')),
  clickin: (a) => clickText(a.slice(1).join(' '), a[0]),
  type: (a) => typeInto(a[0], a.slice(1).join(' ')),
  keys: (a) => keysInto(a[0], a.slice(1).join(' ')),
  press: (a) => evaluate(`(() => {
    const el = document.activeElement;
    for (const type of ['keydown','keypress','keyup'])
      el.dispatchEvent(new KeyboardEvent(type, { key: ${JSON.stringify(a[0])}, bubbles: true }));
    return 'pressed ' + ${JSON.stringify(a[0])};
  })()`),
  text: async (a) => {
    const sel = a[0] ?? 'body';
    const t = await evaluate(
      `(document.querySelector(${JSON.stringify(sel)})?.innerText ?? '(no match)').slice(0, 1500)`,
    );
    return '\n' + t;
  },
  eval: (a) => evaluate(a.join(' ')),
  url: () => evaluate('location.href'),
  console: () => (consoleLines.splice(0).join('\n') || '(empty)'),
  probe: (a) => probe(a[0]),
  sleep: (a) => new Promise((r) => setTimeout(() => r(`slept ${a[0]}ms`), Number(a[0]))),
  quit: async () => { await quit(); process.exit(failures ? 1 : 0); },
};

/**
 * Commands whose FIRST argument is a selector (or a row's text) and whose rest
 * is free text. Splitting those on whitespace cut a selector in half:
 * `type input[placeholder^="Name, admission"] Kabir` sent the selector
 * `input[placeholder^="Name,` and typed `admission"] Kabir` into nothing — and
 * reported `ok`, so the form looked dead rather than mis-addressed.
 *
 * Quote the first argument and it survives whole:
 *   type "[role=dialog] textarea" Some text
 *   clickrow "Annual day rehearsal" Approve
 *
 * Unquoted lines tokenize exactly as before, and `eval` is deliberately NOT in
 * this set — its quotes are part of the JavaScript.
 */
const SELECTOR_FIRST = new Set([
  'type', 'keys', 'click', 'clickjs', 'clickin', 'clickrow',
  'wait', 'waiturl', 'submit', 'upload', 'text',
]);

function tokenize(line) {
  const parts = line.split(/\s+/);
  const cmd = parts[0];
  if (!SELECTOR_FIRST.has(cmd)) return parts;
  const rest = line.slice(cmd.length);
  const out = [cmd];
  let i = 0;
  while (i < rest.length) {
    while (i < rest.length && /\s/.test(rest[i])) i += 1;
    if (i >= rest.length) break;
    const q = rest[i];
    if (q === '"' || q === "'") {
      const end = rest.indexOf(q, i + 1);
      if (end !== -1) {
        out.push(rest.slice(i + 1, end));
        i = end + 1;
        continue;
      }
      // Unterminated — an apostrophe in ordinary text. Treat it literally
      // rather than swallowing the rest of the line.
    }
    let k = i;
    while (k < rest.length && !/\s/.test(rest[k])) k += 1;
    out.push(rest.slice(i, k));
    i = k;
  }
  return out;
}

let failures = 0;
const rl = createInterface({ input: process.stdin, terminal: false });
for await (const raw of rl) {
  // A comment is `#` at the START of a line, or one surrounded by whitespace —
  // NOT every `#`. The old /#.*$/ ate `click #id` down to `click` ("the provided
  // selector is empty"), cut `type textarea#symptoms Hi` down to `type textarea`
  // (reported ok, typed nothing), and sliced a hex colour in an `eval` in half
  // (SyntaxError that reads like a broken expression). The one case still eaten
  // is literal text containing " # " — `type [id=n] Room # 5`.
  const line = raw.replace(/(^|\s)#(\s.*)?$/, '').trim();
  if (!line) continue;
  const [cmd, ...args] = tokenize(line);
  const fn = HANDLERS[cmd];
  if (!fn) { failures += 1; console.log(`?? unknown command: ${cmd}`); continue; }
  const t0 = Date.now();
  try {
    const out = await fn(args);
    console.log(`ok  ${line}  ->  ${out ?? ''}  (${Date.now() - t0}ms)`);
  } catch (err) {
    failures += 1;
    console.log(`ERR ${line}  ->  ${err.message}  (${Date.now() - t0}ms)`);
  }
}
await quit();
process.exit(failures ? 1 : 0);
