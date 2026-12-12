/**
 * Stage 60 — communication, helpdesk, chat and the parent portal.
 *
 * What a school that has run for two years has said to its families, and they
 * to it:
 *
 *   parent portal   ~10 families given logins the way `activateGuardianAccounts`
 *                   does it (auth user → `profiles` row with role `parent` and
 *                   the school's Parent role → the membership trigger → the
 *                   guardian row linked), usernames from the app's `admission`
 *                   source: `<admission no><f|m>@<code>.parent.local`.
 *   communication   ~65 notices and campaigns across both years, templates, the
 *                   approval flow, read receipts, the bell, and per-recipient
 *                   delivery history in `message_log` (sent / failed only).
 *   parent forms    four forms with questions, frozen recipients and replies.
 *   helpdesk        ~40 tickets through the existing queues, with replies,
 *                   internal notes, status history and SLA misses.
 *   chat            class-teacher ↔ parent threads, staff threads, the synced
 *                   department / class groups, two committee groups, reports,
 *                   keyword filters, monitors, templates.
 *
 * ── Nothing here can be delivered ──────────────────────────────────────────
 * No `message_outbox` row is written (the pg_cron drain would send it), no
 * campaign is a scheduled draft (`claim_due_campaigns` would sweep it), no chat
 * message is `pending` in `chat_scheduled_messages`, and every alert rule is
 * written switched OFF (the hourly alert sweep reads enabled rules only). The
 * delivery history is log rows of sends that already happened.
 *
 * ── message_log is partitioned by month ────────────────────────────────────
 * Rows can only land in months that have a partition (creating one is DDL).
 * Each month is probed first; months without one are skipped and reported.
 * Every row has a deterministic id and is upserted, so re-running this stage
 * after the partitions exist fills in exactly what was skipped.
 *
 * Re-runnable: every row has a deterministic id derived from its meaning, and
 * every section either upserts with ignore-duplicates or skips when its
 * sentinel row is present. Tickets (whose numbers and history come from
 * triggers) are rebuilt one at a time only if their curated trail is missing.
 *
 *   node scripts/seed-running-school/60-communication.mjs [--only=staffparents,logins,settings,comms,forms,helpdesk,chat,verify]
 */
import { createHash } from 'node:crypto';

import {
  AS_OF,
  SCHOOL_CODE,
  addDays,
  banner,
  db,
  getSchool,
  istTimestamp,
  loadContext,
  rng,
  selectAll,
  sessionFor,
  signOutHere,
  signedIn,
} from './lib.mjs';

/* -------------------------------------------------------------------------- */
/* Config                                                                      */
/* -------------------------------------------------------------------------- */

const PARENT_PASSWORD = 'Parent@12345';
const CODE_SLUG = SCHOOL_CODE.toLowerCase().replace(/[^a-z0-9]/g, '');
const PARENT_DOMAIN = `${CODE_SLUG}.parent.local`;
// The school's own name, as its row has it: messages sign off with it.
const SCHOOL_NAME_SHORT = (await getSchool()).name;
const END = istTimestamp(AS_OF, '23:59');
const ONLY = (process.argv.find((a) => a.startsWith('--only=')) ?? '').slice(7).split(',').filter(Boolean);
const want = (name) => ONLY.length === 0 || ONLY.includes(name);

/**
 * The seed's own session for one of these logins, minted without its password
 * (`sessionFor`), in the `{ data, error }` shape the checks below read.
 */
async function signInAs(email) {
  try {
    const { client, session, user } = await sessionFor(email);
    return { client, data: { session, user }, error: null };
  } catch (error) {
    return { client: null, data: null, error };
  }
}

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

/** A uuid derived from a meaning, so a re-run writes the same row, not a second one. */
function uid(key) {
  const h = createHash('sha1').update(`${SCHOOL_CODE}:stage60:${key}`).digest('hex');
  const variant = (8 + (parseInt(h[16], 16) % 4)).toString(16);
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-5${h.slice(13, 16)}-${variant}${h.slice(17, 20)}-${h.slice(20, 32)}`;
}
/** A number in [0,1) derived from a meaning — decisions that must not shift when lists change. */
function chance(key) {
  return parseInt(createHash('sha1').update(`${SCHOOL_CODE}:dice:${key}`).digest('hex').slice(0, 8), 16) / 0x100000000;
}
const T = (date, hhmm) => istTimestamp(date, hhmm);
const plus = (iso, minutes) => new Date(new Date(iso).getTime() + minutes * 60000).toISOString();
const lt = (a, b) => new Date(a).getTime() < new Date(b).getTime();
const istDate = (iso) => new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const groupBy = (list, key) => {
  const out = new Map();
  for (const item of list) {
    const k = key(item);
    if (!out.has(k)) out.set(k, []);
    out.get(k).push(item);
  }
  return out;
};
function notAfterEnd(iso, label) {
  if (lt(END, iso)) throw new Error(`${label} is dated ${iso}, after AS_OF ${AS_OF}`);
  return iso;
}

const TRANSIENT = /timeout|timed out|canceling statement|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|Bad Gateway|Service Unavailable|Gateway Timeout|upstream/i;

/** Run one PostgREST call; retry once on a timeout-looking failure. */
async function q(label, build) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await build();
    } catch (error) {
      res = { error: { message: error.message } };
    }
    if (!res.error) return res.data;
    if (attempt === 0 && TRANSIENT.test(res.error.message ?? '')) {
      console.log(`  … ${label}: ${res.error.message} — retrying once`);
      await sleep(3000);
      continue;
    }
    const err = new Error(`✗ ${label}: ${res.error.message}${res.error.details ? ` — ${res.error.details}` : ''}`);
    err.cause = res.error;
    throw err;
  }
}

/** Insert-or-skip by key. Deterministic ids make this the whole re-run story. */
async function put(table, rows, { onConflict = 'id', chunk = 400 } = {}) {
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    await q(`upsert ${table} [${i}..${i + part.length}]`, () =>
      db.from(table).upsert(part, { onConflict, ignoreDuplicates: true }),
    );
  }
  return rows.length;
}

async function exists(table, id) {
  const data = await q(`exists ${table}`, () => db.from(table).select('id').eq('id', id).maybeSingle());
  return Boolean(data);
}

/** Strip anything that looks like a passcode, the way lib/messaging/send.ts previews. */
const redact = (body) => body.replace(/\b[A-Z0-9]{8,}\b/g, '••••••••').slice(0, 160);
const plain = (body) => body.replace(/\s+/g, ' ').trim();

/* -------------------------------------------------------------------------- */
/* Context                                                                     */
/* -------------------------------------------------------------------------- */

const R = rng(`${SCHOOL_CODE}-communication`);
let ctx;
let sid;
const S = {}; // shared state between sections

async function loadAll() {
  ctx = await loadContext();
  sid = ctx.schoolId;
  for (const [k, v] of Object.entries(ctx.logins)) if (!v) throw new Error(`login ${k} missing — run 00-core first`);

  const guardians = await selectAll('guardians', () =>
    db.from('guardians').select('id, full_name, phone, email, relation, profile_id, login_enabled, username, is_active').eq('school_id', sid).order('id'),
  );
  const links = await selectAll('guardian_students', () =>
    db.from('guardian_students').select('guardian_id, student_id, relation, is_primary').eq('school_id', sid).order('id'),
  );
  const allStudents = [...ctx.past.students, ...ctx.current.students];
  const studentById = new Map(allStudents.map((s) => [s.id, s]));
  const gById = new Map(guardians.map((g) => [g.id, g]));
  const linksByStudent = groupBy(links, (l) => l.student_id);
  const linksByGuardian = groupBy(links, (l) => l.guardian_id);

  // Families: the father/mother pair a child is linked to. Siblings share it.
  const famByKey = new Map();
  for (const st of allStudents) {
    const ls = linksByStudent.get(st.id) ?? [];
    const father = ls.map((l) => gById.get(l.guardian_id)).find((g) => g?.relation === 'father');
    const mother = ls.map((l) => gById.get(l.guardian_id)).find((g) => g?.relation === 'mother');
    if (!father && !mother) continue;
    const key = `${father?.id ?? '-'}|${mother?.id ?? '-'}`;
    if (!famByKey.has(key)) famByKey.set(key, { key, father, mother, rows: [] });
    famByKey.get(key).rows.push(st);
  }
  const families = [...famByKey.values()].sort((a, b) => a.key.localeCompare(b.key));
  for (const f of families) {
    f.adms = [...new Set(f.rows.map((r) => r.admission_no))].sort();
    f.rowIn = (year, adm = null) =>
      f.rows.find((r) => r.academic_session_id === ctx[year].session.id && (!adm || r.admission_no === adm)) ?? null;
    f.rowsIn = (year) => f.rows.filter((r) => r.academic_session_id === ctx[year].session.id);
  }
  const familyOfStudent = new Map();
  for (const f of families) for (const r of f.rows) familyOfStudent.set(r.id, f);

  const staffByName = (first, last) => {
    const s = ctx.staff.find((x) => x.first_name === first && (!last || x.last_name === last));
    if (!s) throw new Error(`staff ${first} ${last ?? ''} not found`);
    return s;
  };
  const sectionOf = (year, className, sec) => {
    const cls = ctx[year].classes.find((c) => c.name === className);
    if (!cls) throw new Error(`class ${className} ${year}`);
    const section = sec ? ctx[year].sections.find((s) => s.class_id === cls.id && s.name === sec) : null;
    if (sec && !section) throw new Error(`section ${className} ${sec} ${year}`);
    return { cls, section };
  };

  const parentRole = await q('parent role', () =>
    db.from('roles').select('id').eq('school_id', sid).eq('scope', 'parent').order('created_at').limit(1).maybeSingle(),
  );
  const queues = await q('queues', () => db.from('ticket_queues').select('id, code, name, default_priority').eq('school_id', sid));
  const categories = await q('categories', () => db.from('ticket_categories').select('id, queue_id, name').eq('school_id', sid));
  const statuses = await q('statuses', () => db.from('ticket_statuses').select('slug, name, is_terminal, progress_floor').eq('school_id', sid));
  const sla = await q('sla', () => db.from('ticket_sla_policies').select('queue_id, priority, response_minutes, resolution_minutes').eq('school_id', sid));
  const departments = await q('departments', () => db.from('departments').select('id, name').eq('school_id', sid));
  const conversations = await q('conversations', () =>
    db.from('conversations').select('id, kind, name, group_kind, sync_section_id, sync_department_id').eq('school_id', sid),
  );

  Object.assign(S, {
    guardians, gById, links, linksByStudent, linksByGuardian, studentById, families, familyOfStudent,
    staffByName, sectionOf, parentRoleId: parentRole?.id ?? null, queues, categories, statuses, sla, departments, conversations,
  });

  // Who is who among the logins, for message text and actor names.
  S.who = {
    P: { profile: ctx.logins.principal, staff: staffByName('Lakshmi', 'Narayan') },
    T: { profile: ctx.logins.teacher, staff: staffByName('Deepa', 'Nair') },
    A: { profile: ctx.logins.accounts, staff: staffByName('Srinivas', 'Murthy') },
    F: { profile: ctx.logins.frontdesk, staff: staffByName('Swathi', 'Gowda') },
  };
  for (const v of Object.values(S.who)) v.name = `${v.staff.first_name} ${v.staff.last_name}`;
}

const yearOf = (date) => (date >= ctx.current.start ? 'current' : 'past');
const sessionOf = (date) => ctx[yearOf(date)].session.id;

function activeOn(st, date) {
  if (st.date_of_admission && st.date_of_admission > date) return false;
  if (st.inactive_from && st.inactive_from <= date) return false;
  return true;
}

/* -------------------------------------------------------------------------- */
/* 1. Parent portal logins                                                     */
/* -------------------------------------------------------------------------- */

/**
 * Ten families, chosen for what they let a demo show: four in Deepa Nair's class
 * both years (she is the class teacher with a login), two with two children,
 * one in Grade 10, one new Nursery admission (a single year), two elsewhere.
 */
function chooseFamilies() {
  const { families, sectionOf } = S;
  const g5a = sectionOf('current', 'Grade 5', 'A').section;
  const g4a = sectionOf('past', 'Grade 4', 'A').section;
  const both = (f) => f.adms.every((adm) => f.rowIn('past', adm) && f.rowIn('current', adm));
  const activeNow = (f) => f.rowsIn('current').length > 0 && f.rowsIn('current').every((r) => r.status === 'active');
  const single = families.filter((f) => f.adms.length === 1 && f.father && f.mother);
  const taken = new Set();
  const pick = (list, n) => {
    const chosen = R.shuffle(list.filter((f) => !taken.has(f.key))).slice(0, n);
    chosen.forEach((f) => taken.add(f.key));
    return chosen;
  };
  const inCurrentClass = (f, name) => f.rowsIn('current').some((r) => r.class_name === name);

  let g5 = pick(single.filter((f) => both(f) && activeNow(f) && f.rowIn('current').section_id === g5a.id && f.rowIn('past').section_id === g4a.id), 4);
  if (g5.length < 4) g5 = g5.concat(pick(single.filter((f) => both(f) && activeNow(f) && f.rowIn('current').section_id === g5a.id), 4 - g5.length));
  const sib = pick(
    families.filter((f) => f.adms.length === 2 && f.father && f.mother && both(f) && activeNow(f) && !f.rowsIn('current').some((r) => r.section_id === g5a.id)),
    2,
  );
  const g10 = pick(single.filter((f) => both(f) && activeNow(f) && inCurrentClass(f, 'Grade 10')), 1);
  const fresh = pick(single.filter((f) => !f.rowIn('past') && activeNow(f) && ['Nursery', 'LKG'].includes(f.rowIn('current').class_name)), 1);
  const g2 = pick(single.filter((f) => both(f) && activeNow(f) && inCurrentClass(f, 'Grade 2')), 1);
  const g7 = pick(single.filter((f) => both(f) && activeNow(f) && inCurrentClass(f, 'Grade 7')), 1);
  const list = [...g5, ...sib, ...g10, ...fresh, ...g2, ...g7];
  if (list.length !== 10) throw new Error(`could only choose ${list.length} portal families`);
  return list;
}

const LOGIN_PLAN = [
  { tag: 'L1', who: ['mother', 'father'], on: '2025-07-28' },
  { tag: 'L2', who: ['father'], on: '2025-07-29' },
  { tag: 'L3', who: ['mother'], on: '2025-08-01' },
  { tag: 'L4', who: ['mother', 'father'], on: '2025-08-04' },
  { tag: 'L5', who: ['father', 'mother'], on: '2025-07-30' },
  { tag: 'L6', who: ['mother'], on: '2025-08-11' },
  { tag: 'L7', who: ['mother', 'father'], on: '2025-08-02' },
  { tag: 'L8', who: ['mother', 'father'], on: '2026-08-05' },
  { tag: 'L9', who: ['mother'], on: '2025-09-15' },
  { tag: 'L10', who: ['father', 'mother'], on: '2026-06-15' },
];

function planLogins() {
  const fams = chooseFamilies();
  S.portal = {}; // tag -> family
  S.loginByGuardian = new Map(); // guardian id -> { profileId?, on, email, username, key }
  S.loginKeys = {}; // 'L1m' -> login
  fams.forEach((fam, i) => {
    const plan = LOGIN_PLAN[i];
    fam.tag = plan.tag;
    S.portal[plan.tag] = fam;
    let on = plan.on;
    if (plan.tag === 'L8') {
      const adm = fam.rowIn('current').date_of_admission;
      if (adm && adm > on) on = addDays(adm, 4);
    }
    for (const rel of plan.who) {
      const g = fam[rel];
      // The username source the app calls `admission`: the lowest admission
      // number of the children this guardian is linked to, plus f / m.
      const adm = [...(S.linksByGuardian.get(g.id) ?? [])]
        .map((l) => S.studentById.get(l.student_id)?.admission_no)
        .filter(Boolean)
        .sort()[0];
      const username = `${adm}${rel === 'father' ? 'f' : 'm'}`.toLowerCase().replace(/[^a-z0-9]/g, '');
      const login = { guardian: g, fam, rel, on, username, email: `${username}@${PARENT_DOMAIN}`, key: `${plan.tag}${rel[0]}`, profileId: g.profile_id };
      S.loginByGuardian.set(g.id, login);
      S.loginKeys[login.key] = login;
    }
  });
}

/** The login a family holds on a date (mother first), or null. */
function familyLogin(fam, date, prefer = null) {
  const logins = [fam.mother, fam.father]
    .filter(Boolean)
    .map((g) => S.loginByGuardian.get(g.id))
    .filter((l) => l && l.on <= date && l.profileId);
  if (prefer) return logins.find((l) => l.rel === prefer) ?? logins[0] ?? null;
  return logins[0] ?? null;
}
const guardianProfileOn = (g, date) => {
  const l = S.loginByGuardian.get(g.id);
  return l && l.profileId && l.on <= date ? l.profileId : null;
};

async function listParentUsers() {
  const out = new Map();
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    for (const u of data.users) if (u.email?.endsWith(`@${PARENT_DOMAIN}`)) out.set(u.email.toLowerCase(), u);
    if (data.users.length < 1000) return out;
  }
}

async function ensureParentLogins() {
  banner('parent portal logins');
  const existing = await listParentUsers();
  let created = 0;
  let kept = 0;
  const credentialLogs = [];
  for (const login of Object.values(S.loginKeys)) {
    if (login.viaStaff) continue; // one account per person — see section 8
    const g = login.guardian;
    let user = existing.get(login.email);
    if (!user) {
      const { data, error } = await db.auth.admin.createUser({
        email: login.email,
        password: PARENT_PASSWORD,
        email_confirm: true,
        user_metadata: { full_name: g.full_name, role: 'parent' },
      });
      if (error) throw new Error(`create ${login.email}: ${error.message}`);
      user = data.user;
      created++;
    } else {
      // Its password stays as it is: writing one would sign the parent out of
      // the app on every re-run (see `sessionFor` in lib.mjs).
      kept++;
    }
    login.profileId = user.id;
    const activated = T(login.on, '11:00');

    // What activateGuardianAccounts writes, in its order.
    await q(`profile ${login.email}`, () =>
      db.from('profiles').upsert({
        id: user.id,
        email: login.email,
        full_name: g.full_name,
        phone: g.phone,
        role: 'parent',
        role_id: S.parentRoleId,
        school_id: sid,
        is_active: true,
      }),
    );
    await q(`guardian ${login.email}`, () =>
      db.from('guardians')
        .update({ username: login.username, login_enabled: true, profile_id: user.id, credentials_sent_at: plus(activated, 2) })
        .eq('id', g.id)
        .eq('school_id', sid),
    );
    // Backdate the account to the day the office issued it; last seen recently.
    const lastSeenDay = addDays(AS_OF, -Math.floor(chance(`seen:${login.key}`) * 9));
    await q(`profile dates ${login.email}`, () =>
      db.from('profiles').update({ created_at: activated, last_seen_at: T(lastSeenDay, `${String(17 + Math.floor(chance(`seenh:${login.key}`) * 5)).padStart(2, '0')}:${String(Math.floor(chance(`seenm:${login.key}`) * 60)).padStart(2, '0')}`) }).eq('id', user.id),
    );
    await q(`membership date ${login.email}`, () =>
      db.from('school_members').update({ created_at: activated }).eq('user_id', user.id).eq('school_id', sid),
    );

    // The credentials SMS and email (purpose parent.login), as the app logs
    // them: never previewed, because the body carries the password.
    for (const ch of ['sms', 'email']) {
      if (ch === 'email' && !g.email) continue;
      credentialLogs.push({
        id: uid(`ml:parent.login:${g.id}:${ch}`),
        school_id: sid,
        channel: ch,
        purpose: 'parent.login',
        recipient: ch === 'sms' ? g.phone : g.email,
        status: 'sent',
        provider: ch === 'sms' ? 'springedge' : 'resend',
        provider_ref: ch === 'sms' ? String(41000000 + Math.floor(chance(`ref:${g.id}`) * 8999999)) : uid(`resend:${g.id}`),
        error: null,
        preview: null,
        entity_type: 'guardian',
        entity_id: g.id,
        created_by: ctx.logins.principal,
        created_at: plus(activated, ch === 'sms' ? 1 : 2),
        academic_session_id: sessionOf(login.on),
        recipient_profile_id: user.id,
        recipient_kind: 'guardian',
      });
    }
    console.log(`✓ ${login.email.padEnd(36)} ${g.full_name.padEnd(24)} ${login.fam.tag} from ${login.on}`);
  }
  S.credentialLogs = credentialLogs;
  console.log(`  ${created} created, ${kept} already there (passwords left as they are)`);
}

/** Read back the profile ids of logins created on an earlier run. */
async function attachExistingLogins() {
  const ids = Object.values(S.loginKeys).map((l) => l.guardian.id);
  const rows = await q('guardian logins', () => db.from('guardians').select('id, profile_id, login_enabled').in('id', ids));
  for (const r of rows) {
    const l = S.loginByGuardian.get(r.id);
    if (r.profile_id) l.profileId = r.profile_id;
  }
}

/* -------------------------------------------------------------------------- */
/* message_log, month by month                                                 */
/* -------------------------------------------------------------------------- */

const partitionKnown = new Map(); // 'YYYY-MM' -> boolean
S.logSkipped = new Map(); // month -> rows skipped
S.logWritten = 0;

async function monthHasPartition(sample) {
  const month = sample.created_at.slice(0, 7);
  if (partitionKnown.has(month)) return partitionKnown.get(month);
  const { error } = await db.from('message_log').upsert([sample], { onConflict: 'id,created_at', ignoreDuplicates: true });
  const ok = !error;
  if (error && !/no partition/i.test(error.message)) throw new Error(`message_log probe: ${error.message}`);
  partitionKnown.set(month, ok);
  return ok;
}

async function writeLogs(rows) {
  const byMonth = groupBy(rows, (r) => r.created_at.slice(0, 7));
  for (const [month, list] of [...byMonth.entries()].sort()) {
    if (!(await monthHasPartition(list[0]))) {
      S.logSkipped.set(month, (S.logSkipped.get(month) ?? 0) + list.length);
      continue;
    }
    await put('message_log', list, { onConflict: 'id,created_at', chunk: 400 });
    S.logWritten += list.length;
  }
}

/* -------------------------------------------------------------------------- */
/* 2. Templates and module settings                                            */
/* -------------------------------------------------------------------------- */

const TEMPLATES = {
  fee_sms: {
    name: 'Fee due reminder — SMS', channel: 'sms', category: 'fees', dlt: '1107174512309876501', approval: 'approved', date: '2025-04-02',
    title: 'Fee due reminder',
    body: `Dear Parent, {{term}} fee for {{student_name}} is due on {{due_date}}. Please pay online through the parent portal or at the school accounts counter (9 am to 1 pm). - ${SCHOOL_NAME_SHORT}`,
  },
  holiday: {
    name: 'Holiday notice', channel: 'notice', category: 'holidays', date: '2025-04-03',
    title: 'Holiday on {{date}} — {{occasion}}',
    body: 'The school will remain closed on {{date}} on account of {{occasion}}. Classes resume on {{reopen_date}}. School buses will not run.',
  },
  ptm: {
    name: 'Parent-teacher meeting', channel: 'notice', category: 'events', date: '2025-07-15',
    title: 'Parent-Teacher Meeting on {{date}}',
    body: 'The Parent-Teacher Meeting for all classes will be held on {{date}} from 9 am to 12:30 pm. Please meet the class teacher first; subject teachers will be available in their classrooms.',
  },
  exam_tt: {
    name: 'Examination timetable', channel: 'notice', category: 'exams', date: '2025-06-28',
    title: '{{exam}} from {{start}} to {{end}}',
    body: '{{exam}} will be held from {{start}} to {{end}}. The timetable and portion have been shared in the school diary and on the parent portal. Students must report by 8:15 am.',
  },
  results: {
    name: 'Results published', channel: 'push', category: 'exams', date: '2025-10-01',
    title: '{{exam}} results are on the portal',
    body: '{{exam}} report cards are now available on the parent portal. Printed report cards will be handed over at the PTM.',
  },
  transport_sms: {
    name: 'Transport change — SMS', channel: 'sms', category: 'transport', dlt: '1107174512309876502', approval: 'approved', date: '2025-06-18',
    title: 'Transport update',
    body: `Dear Parent, {{message}} For queries call the transport office. - ${SCHOOL_NAME_SHORT}`,
  },
  reopen_sms: {
    name: 'School reopening — SMS', channel: 'sms', category: 'general', dlt: '1107174512309876503', approval: 'approved', date: '2025-05-20',
    title: 'School reopens',
    body: `Dear Parent, school reopens on {{date}} at 8:30 am. Buses run on the regular timetable from day one. - ${SCHOOL_NAME_SHORT}`,
  },
  event_email: {
    name: 'Event invitation — email', channel: 'email', category: 'events', date: '2025-11-20',
    title: 'You are invited: {{event}}',
    body: `Dear Parents,\n\nWe are delighted to invite you to {{event}} on {{date}} at {{time}}. Please carry the invitation card sent with your child.\n\nWarm regards,\nPrincipal, ${SCHOOL_NAME_SHORT}`,
  },
  staff_meeting: {
    name: 'Staff meeting', channel: 'notice', audience: 'staff', category: 'staff', date: '2025-06-01',
    title: 'Staff meeting on {{date}}',
    body: 'All teaching staff are requested to attend the staff meeting on {{date}} at {{time}} in the AV room. Agenda: {{agenda}}.',
  },
  wa_fee: {
    name: 'Fee overdue — WhatsApp', channel: 'whatsapp', category: 'fees', dlt: 'fee_overdue_v2', approval: 'submitted', date: '2026-09-15', active: true,
    title: 'Fee overdue',
    body: 'Dear {{parent_name}}, the {{term}} fee for {{student_name}} is overdue. Please pay at the earliest to avoid a late fee. Ignore if already paid.',
  },
  absent_sms: {
    name: 'Absent today — SMS', channel: 'sms', category: 'attendance', dlt: null, approval: 'rejected', date: '2025-07-05', active: false,
    note: 'Rejected by the operator: the variable {{student_name}} exceeds 30 characters. Re-register with a shorter variable.',
    title: 'Absent today',
    body: `Dear Parent, your ward {{student_name}} of {{class}} is absent today ({{date}}). Please inform the class teacher. - ${SCHOOL_NAME_SHORT}`,
  },
  birthday: {
    name: 'Birthday wishes', channel: 'push', category: 'general', date: '2025-07-20',
    title: 'Happy birthday, {{first_name}}!',
    body: `Wishing {{first_name}} a very happy birthday from everyone at ${SCHOOL_NAME_SHORT}! 🎂`,
  },
};

async function ensureSettings() {
  banner('templates + settings');
  const P = ctx.logins.principal;
  const rows = Object.entries(TEMPLATES).map(([key, t], i) => ({
    id: uid(`tpl:${key}`),
    school_id: sid,
    name: t.name,
    title: t.title,
    body: t.body,
    channel: t.channel,
    audience: t.audience ?? 'parents',
    dlt_template_id: t.dlt ?? null,
    is_active: t.active ?? true,
    sort_order: i * 10,
    created_by: P,
    created_at: T(t.date, '10:00'),
    updated_at: T(t.date, '10:00'),
    category: t.category,
    sender_id: t.channel === 'sms' ? 'DMSCHL' : null,
    approval_status: t.approval ?? 'none',
    approval_date: t.approval === 'approved' || t.approval === 'rejected' ? addDays(t.date, 6) : null,
    approval_note: t.note ?? null,
  }));
  await put('communication_templates', rows);
  console.log(`✓ ${rows.length} templates`);

  // Approval: switched on in July 2026 for the channels that cost money or
  // reach every family; administrators are exempt.
  const haveApproval = await q('approval settings', () => db.from('communication_approval_settings').select('school_id').eq('school_id', sid).maybeSingle());
  if (!haveApproval) {
    await q('approval settings insert', () =>
      db.from('communication_approval_settings').insert({
        school_id: sid, is_enabled: true, channels: ['sms', 'whatsapp', 'notice'], exempt_admins: true,
        allow_self_approval: false, allow_approver_edit: true, require_reject_remark: true,
        updated_at: T('2026-07-01', '09:30'), updated_by: P,
      }),
    );
  }
  const haveRouting = await q('routing settings', () => db.from('message_routing_settings').select('school_id').eq('school_id', sid).maybeSingle());
  if (!haveRouting) {
    await q('routing insert', () =>
      db.from('message_routing_settings').insert({
        school_id: sid, is_enabled: false, preferred_channel: 'whatsapp', fallback_channel: 'sms', urgent_up_to: 1, urgent_channel: 'sms',
        updated_at: T('2026-09-15', '12:00'), updated_by: P,
      }),
    );
  }
  console.log('✓ approval (on since 1 Jul 2026: sms, whatsapp, notice) and routing (saved, off)');

  // Alert rules: written OFF. The hourly alert sweep reads enabled rules only,
  // and other stages are inserting attendance, fees and exams right now.
  const pause = 'Paused 28 Oct 2026 while the SMS sender ID is re-registered on DLT. Turn back on once the operator approves.';
  const rules = [
    { key: 'student.birthday', channels: ['sms'], audience: 'parents', send_hour: 8, note: pause, created: '2025-07-20' },
    { key: 'student.enrolled', channels: ['sms', 'email'], audience: 'parents', send_hour: null, note: pause, created: '2025-07-20' },
    { key: 'fee.due_reminder', channels: ['sms', 'email'], audience: 'parents', lead_days: 3, send_hour: 10, note: 'Not used — Accounts sends fee reminders as campaigns.', created: '2025-07-20' },
    { key: 'attendance.student_absent', channels: ['sms'], audience: 'parents', send_hour: null, note: 'Off by choice — class teachers call the family when a child is absent.', created: '2025-07-20' },
  ];
  await put(
    'communication_alert_rules',
    rules.map((r) => ({
      id: uid(`rule:${r.key}`), school_id: sid, event_key: r.key, is_enabled: false, channels: r.channels, audience: r.audience,
      lead_days: r.lead_days ?? 0, send_hour: r.send_hour, note: r.note, updated_by: P,
      created_at: T(r.created, '10:30'), updated_at: T('2026-10-28', '16:10'),
      class_ids: [], section_ids: [], department_ids: [], staff_ids: [], footer_note: null,
    })),
    { onConflict: 'school_id,event_key' },
  );
  const live = await q('enabled rules', () => db.from('communication_alert_rules').select('id').eq('school_id', sid).eq('is_enabled', true));
  if (live.length) throw new Error(`${live.length} alert rule(s) are ENABLED for ${SCHOOL_CODE} — refusing to continue`);
  console.log(`✓ ${rules.length} alert rules, all switched OFF`);

  // A few people who declined a channel (absence means enabled).
  const prefs = [];
  const pref = (login, module, channel) =>
    login?.profileId &&
    prefs.push({ id: uid(`pref:${login.key}:${module}:${channel}`), school_id: sid, profile_id: login.profileId, module, channel, is_enabled: false, created_at: T(addDays(login.on, 9), '21:10'), updated_at: T(addDays(login.on, 9), '21:10') });
  pref(S.loginKeys.L1m, 'fees', 'sms');
  pref(S.loginKeys.L1m, 'portal', 'email');
  pref(S.loginKeys.L4f, 'attendance', 'email');
  pref(S.loginKeys.L5f, 'fees', 'email');
  pref(S.loginKeys.L7m, 'transport', 'sms');
  prefs.push({ id: uid('pref:T:library'), school_id: sid, profile_id: ctx.logins.teacher, module: 'library', channel: 'sms', is_enabled: false, created_at: T('2025-09-02', '16:00'), updated_at: T('2025-09-02', '16:00') });
  await put('notification_preferences', prefs, { onConflict: 'school_id,profile_id,module,channel' });
  console.log(`✓ ${prefs.length} channel opt-outs`);

  await seedAlertHistory();
}

/**
 * What the two alerts that WERE on fired, from launch (Jul 2025) to the pause:
 * birthday wishes to the father's phone, and a welcome to new families.
 */
async function seedAlertHistory() {
  const from = '2025-07-28';
  const until = '2026-10-27';
  const logs = [];
  const msgs = [];
  for (const year of ['past', 'current']) {
    for (const st of ctx[year].students) {
      if (!st.dob) continue;
      const md = st.dob.slice(5);
      const y = year === 'past' ? (md >= '04-01' ? '2025' : '2026') : md >= '04-01' ? '2026' : '2027';
      const day = `${y}-${md}`;
      if (day < from || day > until || !activeOn(st, day) || md === '02-29') continue;
      const father = (S.linksByStudent.get(st.id) ?? []).map((l) => S.gById.get(l.guardian_id)).find((g) => g?.relation === 'father');
      if (!father) continue;
      const at = T(day, '08:00');
      const failed = chance(`bday:${st.id}`) < 0.03;
      logs.push({
        id: uid(`alert:bday:${st.id}:${day}`), school_id: sid, event_key: 'student.birthday', fired_at: at, status: 'queued',
        channels: ['sms'], recipients: 1, sent: 0, failed: 0, skipped: 0, queued: 1, detail: null,
        entity_type: 'students', entity_id: st.id, actor_id: null, created_at: at, academic_session_id: ctx[year].session.id,
      });
      msgs.push({
        id: uid(`ml:alert:bday:${st.id}:${day}`), school_id: sid, channel: 'sms', purpose: 'alert.student.birthday', recipient: father.phone,
        status: failed ? 'failed' : 'sent', provider: 'springedge',
        provider_ref: failed ? null : String(42000000 + Math.floor(chance(`ref:bday:${st.id}`) * 8999999)),
        error: failed ? 'DND: the number is registered on the Do Not Disturb list' : null,
        preview: redact(`Dear Parent, wishing ${st.first_name} a very happy birthday from everyone at ${SCHOOL_NAME_SHORT}! - ${SCHOOL_NAME_SHORT}`),
        entity_type: 'students', entity_id: st.id, created_by: null, created_at: plus(at, 1),
        academic_session_id: ctx[year].session.id, recipient_profile_id: guardianProfileOn(father, day), recipient_kind: 'guardian',
      });
    }
  }
  // New admissions of 2026-27 — the welcome went out the day they were enrolled.
  for (const st of ctx.current.students.filter((s) => !s.promoted_from_id && s.date_of_admission && s.date_of_admission >= '2026-01-01')) {
    const day = st.date_of_admission <= until ? st.date_of_admission : null;
    if (!day) continue;
    const father = (S.linksByStudent.get(st.id) ?? []).map((l) => S.gById.get(l.guardian_id)).find((g) => g?.relation === 'father');
    if (!father) continue;
    const at = T(day, '12:30');
    logs.push({
      id: uid(`alert:enrolled:${st.id}`), school_id: sid, event_key: 'student.enrolled', fired_at: at, status: 'queued',
      channels: father.email ? ['sms', 'email'] : ['sms'], recipients: 1, sent: 0, failed: 0, skipped: 0, queued: father.email ? 2 : 1,
      detail: null, entity_type: 'students', entity_id: st.id, actor_id: ctx.logins.frontdesk, created_at: at, academic_session_id: sessionOf(day),
    });
    const body = `Dear Parent, welcome to ${SCHOOL_NAME_SHORT}! ${st.first_name} is enrolled in ${st.class_name} for 2026-27 (admission no ${st.admission_no}). - ${SCHOOL_NAME_SHORT}`;
    msgs.push({
      id: uid(`ml:alert:enrolled:${st.id}:sms`), school_id: sid, channel: 'sms', purpose: 'alert.student.enrolled', recipient: father.phone,
      status: 'sent', provider: 'springedge', provider_ref: String(43000000 + Math.floor(chance(`ref:en:${st.id}`) * 8999999)), error: null,
      preview: redact(body), entity_type: 'students', entity_id: st.id, created_by: ctx.logins.frontdesk, created_at: plus(at, 1),
      academic_session_id: sessionOf(day), recipient_profile_id: guardianProfileOn(father, day), recipient_kind: 'guardian',
    });
    if (father.email) {
      msgs.push({
        id: uid(`ml:alert:enrolled:${st.id}:email`), school_id: sid, channel: 'email', purpose: 'alert.student.enrolled', recipient: father.email,
        status: 'sent', provider: 'resend', provider_ref: uid(`resend:en:${st.id}`), error: null, preview: redact(body),
        entity_type: 'students', entity_id: st.id, created_by: ctx.logins.frontdesk, created_at: plus(at, 2),
        academic_session_id: sessionOf(day), recipient_profile_id: guardianProfileOn(father, day), recipient_kind: 'guardian',
      });
    }
  }
  await put('communication_alert_log', logs);
  await writeLogs(msgs);
  console.log(`✓ ${logs.length} alert firings (birthdays, welcomes) logged; ${msgs.length} alert messages offered to message_log`);
}

/* -------------------------------------------------------------------------- */
/* 3. Communications                                                           */
/* -------------------------------------------------------------------------- */

const FATHERS = ['father'];
const PARENTS = ['father', 'mother'];

/**
 * k, date, time, by, title, body, then:
 *   notice: aud (all | parents | students | staff | class) [+ cls: [class, section?]]
 *   campaign: ch [channels], mode, seg {kind, rel, classes, subset}
 */
const COMMS = [
  // ── 2025-26 ────────────────────────────────────────────────────────────
  { k: 'c01', d: '2025-04-02', t: '09:30', by: 'P', aud: 'all', pr: 'normal', tag: 'General', title: 'Welcome to the academic year 2025-26',
    body: 'Dear parents and students, welcome back! Classes for Grades 1 to 10 begin on Thursday 3 April at 8:30 am, and Nursery to UKG on Monday 7 April. Children must carry their ID cards from the first day.' },
  { k: 'c02', d: '2025-04-08', t: '10:15', by: 'A', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS }, pr: 'high', tag: 'Fees', tpl: 'fee_sms', title: 'Term 1 fee due on 15 April',
    body: `Dear Parent, Term 1 fee for 2025-26 is due on 15 April. Please pay online through the parent portal or at the school accounts counter (9 am to 1 pm). Late fee applies after 25 April. - ${SCHOOL_NAME_SHORT}` },
  { k: 'c03', d: '2025-04-11', t: '12:00', by: 'F', aud: 'all', tpl: 'holiday', title: 'Holiday on Monday 14 April — Ambedkar Jayanti',
    body: 'The school will remain closed on Monday 14 April on account of Ambedkar Jayanti. Classes resume on Tuesday 15 April. School buses will not run.' },
  { k: 'c04', d: '2025-04-22', t: '11:00', by: 'P', aud: 'all', tag: 'Holidays', title: 'Summer vacation from 26 April to 1 June',
    body: 'School will remain closed for the summer vacation from Saturday 26 April to Sunday 1 June. Classes resume on Monday 2 June. Holiday homework has been shared by the class teachers and is on the notice board.' },
  { k: 'c05', d: '2025-05-29', t: '10:00', by: 'P', ch: ['sms', 'email'], seg: { kind: 'parents', rel: PARENTS }, tpl: 'reopen_sms', title: 'School reopens on Monday 2 June',
    body: `Dear Parent, school reopens on Monday 2 June at 8:30 am. Buses run on the regular timetable from day one; please check the revised stop timings shared by the transport office. - ${SCHOOL_NAME_SHORT}` },
  { k: 'c06', d: '2025-06-05', t: '15:30', by: 'F', aud: 'all', tpl: 'holiday', title: 'Holiday on Saturday 7 June — Bakrid',
    body: 'The school will remain closed on Saturday 7 June on account of Bakrid. Classes resume on Monday 9 June.' },
  { k: 'c07', d: '2025-06-11', t: '13:00', by: 'P', aud: 'class', cls: ['Grade 10'], title: 'Grade 10: CBSE registration documents',
    body: 'Parents of Grade 10 students are requested to submit a self-attested copy of the birth certificate and Aadhaar card by 20 June for CBSE board registration. Please check the spelling of names on the form sent home.' },
  { k: 'c08', d: '2025-06-20', t: '16:00', by: 'F', ch: ['sms'], seg: { kind: 'parents', rel: PARENTS }, tag: 'Transport', tpl: 'transport_sms', title: 'Revised bus timings from Monday 23 June',
    body: `Dear Parent, due to road work on Bannerghatta Road, morning pick-up on Routes 2 and 4 will be 10 minutes earlier from Monday 23 June. Evening drop timings are unchanged. For queries call the transport office. - ${SCHOOL_NAME_SHORT}` },
  { k: 'c09', d: '2025-07-01', t: '11:30', by: 'P', aud: 'parents', tpl: 'exam_tt', tag: 'Exams', title: 'Unit Test 1 from 14 to 19 July',
    body: 'Unit Test 1 for Grades 3 to 10 will be held from Monday 14 July to Saturday 19 July in the first two periods; regular classes continue after the test. The portion has been written in the school diary.' },
  { k: 'c10', d: '2025-07-14', t: '10:30', by: 'A', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS }, pr: 'high', tag: 'Fees', tpl: 'fee_sms', title: 'Term 2 fee due on 31 July',
    body: `Dear Parent, Term 2 fee for 2025-26 is due on 31 July. Please pay online through the parent portal or at the school accounts counter (9 am to 1 pm). - ${SCHOOL_NAME_SHORT}` },
  { k: 'c11', d: '2025-07-19', t: '12:00', by: 'P', aud: 'parents', tpl: 'ptm', tag: 'PTM', title: 'Parent-Teacher Meeting on Saturday 26 July',
    body: 'The Parent-Teacher Meeting for all classes will be held on Saturday 26 July from 9 am to 12:30 pm. Unit Test 1 answer sheets will be shown to parents. Please meet the class teacher first; subject teachers will be in their classrooms.' },
  { k: 'c12', d: '2025-07-28', t: '09:00', by: 'P', aud: 'parents', pr: 'high', title: 'The parent portal and app are live',
    body: `We are happy to launch the ${SCHOOL_NAME_SHORT} parent portal. You can see attendance, fee dues, notices and results, apply for leave and message the class teacher. Login details are being sent class by class over the next two weeks.` },
  { k: 'c13', d: '2025-08-12', t: '12:00', by: 'P', aud: 'all', tag: 'Events', title: 'Independence Day celebration on 15 August',
    body: 'Flag hoisting at 8 am on Friday 15 August, followed by a cultural programme. Students should come in full white uniform. Parents are welcome. The school will close at 10:30 am.' },
  { k: 'c14', d: '2025-08-25', t: '15:00', by: 'F', aud: 'all', tpl: 'holiday', title: 'Holiday on Wednesday 27 August — Ganesh Chaturthi',
    body: 'The school will remain closed on Wednesday 27 August on account of Ganesh Chaturthi. Classes resume on Thursday 28 August.' },
  { k: 'c15', d: '2025-09-01', t: '14:00', by: 'P', aud: 'staff', tpl: 'staff_meeting', title: "Teachers' Day — programme and staff lunch",
    body: "Students of Grade 10 will conduct the Teachers' Day programme on Friday 5 September from 11 am. Staff lunch at 1 pm in the multipurpose hall. Regular classes until 10:40 am." },
  { k: 'c16', d: '2025-09-04', t: '11:00', by: 'P', aud: 'parents', tpl: 'exam_tt', tag: 'Exams', title: 'Half-Yearly Examinations from 15 to 26 September',
    body: 'The Half-Yearly Examinations will be held from Monday 15 September to Friday 26 September. The timetable is pasted in the school diary. Students must report by 8:15 am. Admit cards will be issued after Term 2 dues are cleared.' },
  { k: 'c17', d: '2025-09-24', t: '12:30', by: 'P', aud: 'all', tag: 'Holidays', title: 'Dasara vacation from 27 September to 5 October',
    body: 'School remains closed for the Dasara vacation from Saturday 27 September to Sunday 5 October. Classes resume on Monday 6 October. Happy Dasara to all our families!' },
  { k: 'c18', d: '2025-10-09', t: '16:00', by: 'P', ch: ['push', 'email', 'sms'], mode: 'smart', seg: { kind: 'parents', rel: PARENTS }, tpl: 'results', tag: 'Exams', title: 'Half-yearly results are on the portal',
    body: 'Half-yearly report cards are now available on the parent portal. Printed report cards will be handed over at the PTM. Please contact the class teacher for any clarification.' },
  { k: 'c19', d: '2025-10-16', t: '11:00', by: 'P', aud: 'all', tag: 'Holidays', title: 'Deepavali holidays from 20 to 22 October',
    body: 'School remains closed from Monday 20 to Wednesday 22 October for Deepavali. We request children to celebrate a safe and green Deepavali. Classes resume on Thursday 23 October.' },
  { k: 'c20', d: '2025-10-28', t: '10:00', by: 'P', aud: 'all', tag: 'Events', title: 'Kannada Rajyotsava celebration on 31 October',
    body: 'Kannada Rajyotsava will be celebrated in school on Friday 31 October, as 1 November is a holiday. Students may come in traditional attire. A quiz on Karnataka will be held for Grades 6 to 9.' },
  { k: 'c21', d: '2025-11-10', t: '10:00', by: 'A', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS }, pr: 'high', tag: 'Fees', tpl: 'fee_sms', title: 'Term 3 fee due on 15 November',
    body: `Dear Parent, Term 3 fee for 2025-26 is due on 15 November. Please pay online through the parent portal or at the school accounts counter (9 am to 1 pm). - ${SCHOOL_NAME_SHORT}` },
  { k: 'c22', d: '2025-11-11', t: '13:00', by: 'P', aud: 'students', tag: 'Events', title: "Children's Day on Friday 14 November",
    body: "Children's Day will be celebrated on Friday 14 November. Students may come in colour dress. Nursery to UKG will have a fancy dress parade at 10 am, and parents of pre-primary children are invited." },
  { k: 'c23', d: '2025-11-25', t: '12:00', by: 'P', aud: 'parents', tag: 'Events', title: 'Annual Sports Day on Saturday 13 December',
    body: "The Annual Sports Day will be held on Saturday 13 December at the school ground from 8 am. Students should wear their house T-shirts. Parents' races at 11 am! The event ends by 1 pm." },
  { k: 'c24', d: '2025-11-27', t: '15:00', by: 'T', aud: 'class', cls: ['Grade 4', 'A'], title: 'Grade 4 A — sports day practice',
    body: 'Grade 4 A children will practise the drill display from 1 to 6 December in the last period. Please send them with sports shoes and a water bottle.' },
  { k: 'c25', d: '2025-12-01', t: '11:00', by: 'P', aud: 'class', cls: ['Grade 10'], tag: 'Exams', title: 'Grade 10 pre-board examination schedule',
    body: 'Pre-board 1 for Grade 10 will be held from 8 to 12 December along with Unit Test 2. The detailed timetable has been shared by the class teacher.' },
  { k: 'c26', d: '2025-12-16', t: '16:30', by: 'F', ch: ['email'], seg: { kind: 'parents', rel: PARENTS }, status: 'failed', tag: 'Events', title: 'Sports Day photographs',
    error: 'Nothing could be sent: email is not set up for this school yet. Add a sender on Settings → Messaging.',
    body: 'Dear Parents, photographs from the Annual Sports Day are now available. Please visit the school office with a pen drive to collect a copy.' },
  { k: 'c27', d: '2025-12-19', t: '12:00', by: 'P', aud: 'all', tag: 'Holidays', title: 'Christmas vacation from 24 December to 1 January',
    body: 'School remains closed for the Christmas vacation from Wednesday 24 December to Thursday 1 January. Classes resume on Friday 2 January. Merry Christmas and a happy new year!' },
  { k: 'c28', d: '2026-01-07', t: '11:00', by: 'P', aud: 'parents', pr: 'high', tag: 'Events', title: 'Annual Day on Saturday 31 January',
    body: "Our Annual Day 'Rang Tarang' will be held on Saturday 31 January at 4 pm in the school auditorium. Students taking part will rehearse from 19 January. Please fill the participation consent form on the parent portal by 12 January." },
  { k: 'c29', d: '2026-01-12', t: '15:00', by: 'P', aud: 'staff', title: 'Annual Day duty roster',
    body: 'The duty roster for Annual Day has been put up in the staff room. Class teachers must collect costume money by 20 January and hand it to the accounts office with a list.' },
  { k: 'c30', d: '2026-01-22', t: '12:00', by: 'F', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS }, tag: 'Transport', tpl: 'transport_sms', title: 'No bus service on 26 January',
    body: `Dear Parent, Republic Day flag hoisting is at 8 am on Monday 26 January; attendance is optional. School buses will not run that day. For queries call the transport office. - ${SCHOOL_NAME_SHORT}` },
  { k: 'c31', d: '2026-02-09', t: '11:00', by: 'P', aud: 'parents', tpl: 'exam_tt', tag: 'Exams', title: 'Annual Examinations from 2 to 14 March',
    body: 'The Annual Examinations will be held from Monday 2 March to Saturday 14 March. The timetable and portion are in the school diary and on the parent portal. Students must report by 8:15 am.' },
  { k: 'c32', d: '2026-02-16', t: '10:00', by: 'A', ch: ['sms', 'email'], seg: { kind: 'parents', rel: FATHERS, subset: 0.18 }, pr: 'high', tag: 'Fees', title: 'Pending fees before the annual examinations',
    body: `Dear Parent, our records show pending fee dues for your ward. Kindly clear all dues by 25 February so that admit cards for the annual examinations can be issued. Please ignore if already paid. - ${SCHOOL_NAME_SHORT}` },
  { k: 'c33', d: '2026-02-20', t: '12:00', by: 'P', aud: 'class', cls: ['Grade 10'], tag: 'Exams', title: 'CBSE admit cards',
    body: 'CBSE admit cards for Grade 10 will be distributed on Monday 23 February. Students must collect them in person and get them signed by a parent.' },
  { k: 'c34', d: '2026-03-17', t: '12:00', by: 'F', aud: 'all', tag: 'Holidays', title: 'Holidays: Ugadi (19 March) and Ramzan (21 March)',
    body: 'The school will remain closed on Thursday 19 March for Ugadi and on Saturday 21 March for Ramzan.' },
  { k: 'c35', d: '2026-03-20', t: '11:00', by: 'P', aud: 'parents', tag: 'PTM', title: 'Results Day and PTM on Saturday 28 March',
    body: 'Annual results will be declared on Saturday 28 March. Report cards will be handed over to parents in person between 9 am and 12:30 pm. Books for 2026-27 will be on sale at the school store from 1 April.' },
  { k: 'c36', d: '2026-03-25', t: '16:00', by: 'P', ch: ['push', 'email', 'sms'], mode: 'smart', seg: { kind: 'parents', rel: PARENTS }, title: 'Re-registration and books for 2026-27',
    body: 'Classes for 2026-27 begin on Wednesday 1 April. The book list and uniform sizes for the new class are on the parent portal. Please complete re-registration and the Term 1 fee by 15 April.' },

  // ── 2026-27 ────────────────────────────────────────────────────────────
  { k: 'c37', d: '2026-04-01', t: '08:00', by: 'P', aud: 'all', tag: 'General', title: 'Welcome to 2026-27',
    body: 'Welcome to the new academic year! School timings are 8:45 am to 2:20 pm for Grades 1 to 10, and 8:45 am to 12:20 pm for Nursery to UKG. New students, please collect your ID cards from the front office.' },
  { k: 'c38', d: '2026-04-06', t: '10:00', by: 'A', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS }, pr: 'high', tag: 'Fees', tpl: 'fee_sms', title: 'Term 1 fee due on 15 April',
    body: `Dear Parent, Term 1 fee for 2026-27 is due on 15 April. Please pay online through the parent portal or at the school accounts counter (9 am to 1 pm). - ${SCHOOL_NAME_SHORT}` },
  { k: 'c39', d: '2026-04-11', t: '12:00', by: 'F', aud: 'all', tpl: 'holiday', title: 'Holiday on Tuesday 14 April — Ambedkar Jayanti',
    body: 'The school will remain closed on Tuesday 14 April on account of Ambedkar Jayanti. Classes resume on Wednesday 15 April.' },
  { k: 'c40', d: '2026-04-20', t: '11:30', by: 'P', aud: 'all', tag: 'Holidays', title: 'Summer vacation from 25 April to 7 June',
    body: 'School will remain closed for the summer vacation from Saturday 25 April to Sunday 7 June. Classes resume on Monday 8 June. Holiday homework has been shared by the class teachers.' },
  { k: 'c41', d: '2026-05-30', t: '10:00', by: 'P', ch: ['email', 'push'], seg: { kind: 'parents', rel: PARENTS }, tag: 'Transport', title: 'Transport registration for 2026-27',
    body: "Please fill the 'Transport requirement 2026-27' form on the parent portal by 20 June so that routes can be planned before school reopens. A new stop is added only where at least four children board." },
  { k: 'c42', d: '2026-06-04', t: '10:00', by: 'F', ch: ['sms'], seg: { kind: 'parents', rel: PARENTS }, tpl: 'reopen_sms', title: 'School reopens on Monday 8 June',
    body: `Dear Parent, school reopens on Monday 8 June at 8:30 am. Buses run on the regular timetable from day one. - ${SCHOOL_NAME_SHORT}` },
  { k: 'c43', d: '2026-06-01', t: '13:00', by: 'P', aud: 'staff', tpl: 'staff_meeting', title: 'Staff orientation on 4 and 5 June',
    body: 'All teaching staff to report at 9 am on Thursday 4 June for the orientation programme. Session on the revised CBSE assessment guidelines by the Vice Principal on Friday.' },
  { k: 'c44', d: '2026-06-24', t: '12:00', by: 'F', aud: 'all', tpl: 'holiday', title: 'Holiday on Friday 26 June — Muharram',
    body: 'The school will remain closed on Friday 26 June on account of Muharram. Classes resume on Saturday 27 June.' },
  { k: 'c45', d: '2026-06-29', t: '16:00', by: 'P', ch: ['push', 'sms'], seg: { kind: 'parents', rel: PARENTS }, tag: 'Transport', title: 'New bus routes from 1 July',
    body: 'From Wednesday 1 July, Route 5 will cover Hulimavu and Arekere. Stop timings have been updated on the parent portal under Transport. Please be at the stop five minutes early.' },
  { k: 'c46', d: '2026-07-03', t: '11:00', by: 'P', aud: 'parents', tpl: 'exam_tt', tag: 'Exams', title: 'Unit Test 1 from 13 to 18 July',
    body: 'Unit Test 1 for Grades 3 to 10 will be held from Monday 13 July to Saturday 18 July in the first two periods. The portion has been written in the school diary.' },
  { k: 'c47', d: '2026-07-14', t: '10:00', by: 'A', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS }, pr: 'high', tag: 'Fees', tpl: 'fee_sms', appr: 'ok', title: 'Term 2 fee due on 31 July',
    body: `Dear Parent, Term 2 fee for 2026-27 is due on 31 July. Please pay online through the parent portal or at the school accounts counter (9 am to 1 pm). - ${SCHOOL_NAME_SHORT}` },
  { k: 'c48', d: '2026-07-18', t: '12:00', by: 'P', aud: 'parents', tpl: 'ptm', tag: 'PTM', title: 'Parent-Teacher Meeting on Saturday 25 July',
    body: 'The Parent-Teacher Meeting for all classes will be held on Saturday 25 July from 9 am to 12:30 pm. Please meet the class teacher first; subject teachers will be available in their classrooms.' },
  { k: 'c49', d: '2026-08-03', t: '15:00', by: 'T', aud: 'class', cls: ['Grade 5', 'A'], appr: 'ok', title: 'Grade 5 A — Maths Olympiad registration',
    body: 'Children interested in the International Maths Olympiad may register through the class teacher by 10 August. Registration fee ₹125. Practice papers will be shared in class.' },
  { k: 'c50', d: '2026-08-10', t: '12:00', by: 'P', ch: ['push', 'email', 'sms'], mode: 'smart', seg: { kind: 'parents', rel: PARENTS }, tag: 'Events', title: 'Independence Day on Saturday 15 August',
    body: 'Flag hoisting at 8 am followed by a cultural programme by Grades 6 to 9. Students should come in full white uniform. School closes at 10:30 am. Parents are welcome.' },
  { k: 'c51', d: '2026-08-20', t: '10:30', by: 'A', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS, subset: 0.22 }, pr: 'high', tag: 'Fees', appr: 'ok', title: 'Term 2 fee overdue',
    body: `Dear Parent, Term 2 fee for your ward is overdue. A late fee of Rs 50 per week applies from 1 September. Please pay online or at the accounts counter. Ignore if already paid. - ${SCHOOL_NAME_SHORT}` },
  { k: 'c52', d: '2026-08-28', t: '11:00', by: 'P', aud: 'parents', tpl: 'exam_tt', tag: 'Exams', title: 'Half-Yearly Examinations from 16 to 26 September',
    body: 'The Half-Yearly Examinations will be held from Wednesday 16 September to Saturday 26 September. The timetable and portion are in the school diary and on the parent portal. Students must report by 8:15 am.' },
  { k: 'c53', d: '2026-09-01', t: '09:30', by: 'P', ch: ['sms'], seg: { kind: 'staff' }, title: "Teachers' Day — staff lunch on 5 September",
    body: "Dear colleagues, the Teachers' Day programme by Grade 10 students is at 11 am on Saturday 5 September, followed by lunch at 1 pm. All staff, including support staff, are invited. - Principal" },
  { k: 'c54', d: '2026-09-10', t: '11:00', by: 'F', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS }, tpl: 'holiday', appr: 'ok', title: 'Holiday on Monday 14 September — Ganesh Chaturthi',
    body: `Dear Parent, the school will remain closed on Monday 14 September for Ganesh Chaturthi. Classes resume on Tuesday 15 September. - ${SCHOOL_NAME_SHORT}` },
  { k: 'c55', d: '2026-09-11', t: '15:00', by: 'P', ch: ['email'], seg: { kind: 'parents', rel: PARENTS }, tag: 'Exams', title: 'Half-yearly examination portions',
    body: `Dear Parents,\n\nThe portion for each subject of the Half-Yearly Examinations is on the parent portal and in the school diary. Please make sure children revise their Unit Test 1 corrections.\n\nPrincipal, ${SCHOOL_NAME_SHORT}` },
  { k: 'c56', d: '2026-09-28', t: '12:00', by: 'F', aud: 'all', tpl: 'holiday', appr: 'ok', title: 'Holiday on Friday 2 October — Gandhi Jayanti',
    body: 'The school will remain closed on Friday 2 October on account of Gandhi Jayanti. Classes resume on Saturday 3 October.' },
  { k: 'c57', d: '2026-10-03', t: '16:30', by: 'P', ch: ['push', 'email', 'sms'], mode: 'smart', seg: { kind: 'parents', rel: PARENTS }, tpl: 'results', tag: 'PTM', title: 'Half-yearly results and PTM on Saturday 10 October',
    body: 'Half-yearly report cards are now on the parent portal. Please meet the class teacher at the PTM on Saturday 10 October between 9 am and 12:30 pm. Slots for Grades 9 and 10 begin at 11 am.' },
  { k: 'c58', d: '2026-10-05', t: '10:00', by: 'T', aud: 'class', cls: ['Grade 5', 'A'], appr: 'reject', tag: 'PTM', title: 'Grade 5 A — PTM slots on 10 October',
    draft: 'PTM slots for Grade 5 A on Saturday 10 October: roll numbers 1 to 15 from 9 am, 16 to 30 from 10:45 am.',
    remark: 'Please mention the room number and ask parents to bring the signed report card acknowledgement.',
    body: 'PTM slots for Grade 5 A on Saturday 10 October, in Room 12: roll numbers 1 to 15 from 9 am, 16 to 30 from 10:45 am. Please bring the signed report card acknowledgement slip.' },
  { k: 'c59', d: '2026-10-06', t: '14:00', by: 'P', ch: ['push', 'sms'], seg: { kind: 'staff', dept: 'Academics' }, title: 'PTM duty briefing on Friday 9 October',
    body: 'Dear teachers, a short briefing for the PTM on Saturday will be held on Friday 9 October at 2:30 pm in the AV room. Please bring your class report cards. - Principal' },
  { k: 'c60', d: '2026-10-12', t: '11:00', by: 'F', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS }, appr: 'ok', tag: 'Holidays', title: 'Dasara vacation from 17 to 25 October',
    body: `Dear Parent, the school remains closed for the Dasara vacation from Saturday 17 October to Sunday 25 October. Classes resume on Monday 26 October. - ${SCHOOL_NAME_SHORT}` },
  { k: 'c61', d: '2026-10-14', t: '08:30', by: 'F', ch: ['whatsapp'], seg: { kind: 'parents', rel: PARENTS }, appr: 'ok', tag: 'Transport', title: 'Bus delays due to metro barricading',
    body: 'Due to metro work barricading near Jayadeva junction, buses on Routes 2, 3 and 4 may be 15 to 20 minutes late this week. Thank you for your patience.' },
  { k: 'c62', d: '2026-10-24', t: '17:00', by: 'F', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS }, tpl: 'reopen_sms', appr: 'ok', title: 'School reopens on Monday 26 October',
    body: `Dear Parent, school reopens on Monday 26 October at 8:30 am after the Dasara vacation. Buses run on the regular timetable. - ${SCHOOL_NAME_SHORT}` },
  { k: 'c63', d: '2026-10-28', t: '11:00', by: 'P', aud: 'all', tag: 'Holidays', title: 'Kannada Rajyotsava (1 November) and Deepavali (9–10 November)',
    body: 'The school remains closed on Sunday 1 November for Kannada Rajyotsava (celebrated in school on Saturday 31 October) and on Monday 9 and Tuesday 10 November for Deepavali.' },
  { k: 'c64', d: '2026-10-29', t: '12:00', by: 'P', aud: 'parents', tag: 'Events', title: 'Science Exhibition on Saturday 21 November',
    body: 'Students of Grades 6 to 9 can exhibit projects at the Science Exhibition on 21 November. Please fill the participation form on the parent portal by 7 November. Projects must be built by the students themselves.' },
  { k: 'c67', d: '2026-10-30', t: '11:30', by: 'P', ch: ['push'], seg: { kind: 'staff', dept: 'Academics' }, tag: 'Exams', title: 'Pre-board question papers due 14 November',
    body: 'Dear teachers, question papers for Pre-board 1 (Grades 9 and 10) and Unit Test 2 are due to the Vice Principal by Saturday 14 November, in the exam cell folder. - Principal' },
  { k: 'c65', d: '2026-10-30', t: '16:00', by: 'T', aud: 'class', cls: ['Grade 5', 'A'], status: 'draft', appr: 'pending', title: "Grade 5 A — Children's Day class celebration",
    body: "We will celebrate Children's Day in class on Friday 13 November. Children may bring one healthy snack to share — no cakes or chocolates, please. Colour dress is allowed." },
  { k: 'c66', d: '2026-10-31', t: '11:00', by: 'P', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS }, status: 'draft', tag: 'Exams', title: 'Unit Test 2 from 7 to 11 December',
    body: `Dear Parent, Unit Test 2 for Grades 3 to 10 will be held from 7 to 11 December. The portion will be shared in the school diary by 20 November. - ${SCHOOL_NAME_SHORT}` },
  // November, for a run whose AS_OF has reached the end of it.
  ...(AS_OF >= '2026-11-30' ? [
    { k: 'c68', d: '2026-11-05', t: '10:00', by: 'P', aud: 'all', tag: 'Holidays', title: 'Deepavali holidays on 9 and 10 November',
      body: 'School remains closed on Monday 9 and Tuesday 10 November for Deepavali. Classes resume on Wednesday 11 November. Wishing all our families a safe, happy and green Deepavali!' },
    { k: 'c69', d: '2026-11-11', t: '12:30', by: 'P', aud: 'students', tag: 'Events', title: "Children's Day on Saturday 14 November",
      body: "Children's Day will be celebrated on Saturday 14 November. Students may come in colour dress. Nursery to UKG will have a fancy dress parade at 10 am, and the teachers will present a programme for Grades 1 to 10." },
    { k: 'c70', d: '2026-11-16', t: '10:30', by: 'A', ch: ['sms'], seg: { kind: 'parents', rel: FATHERS, subset: 0.2 }, pr: 'high', tag: 'Fees', appr: 'ok', title: 'Term 3 fee overdue',
      body: `Dear Parent, Term 3 fee for your ward is overdue. A late fee of Rs 50 per week applies. Please pay online or at the accounts counter. Ignore if already paid. - ${SCHOOL_NAME_SHORT}` },
    { k: 'c71', d: '2026-11-18', t: '11:00', by: 'P', aud: 'parents', tag: 'Events', title: 'Science Exhibition this Saturday — parents welcome',
      body: 'The Science Exhibition by Grades 6 to 9 is on Saturday 21 November from 9 am to 12:30 pm in the school hall. Parents are welcome to visit. Grades 1 to 5 have regular classes that day.' },
    { k: 'c72', d: '2026-11-25', t: '11:00', by: 'P', aud: 'parents', tpl: 'exam_tt', tag: 'Exams', title: 'Unit Test 2 date sheet (7 to 11 December)',
      body: 'Unit Test 2 for Grades 3 to 10 will be held from Monday 7 December to Friday 11 December in the first two periods. The date sheet and portion are on the parent portal and in the school diary.' },
    { k: 'c73', d: '2026-11-27', t: '14:00', by: 'P', ch: ['push'], seg: { kind: 'staff', dept: 'Academics' }, tag: 'Events', title: 'Annual Day — practice schedule',
      body: 'Dear teachers, Annual Day practice for the selected students will run in the last two periods from Monday 30 November. Class teachers, please share the list of participants with the cultural committee by Saturday. - Principal' },
    { k: 'c74', d: '2026-11-30', t: '09:30', by: 'F', aud: 'all', appr: 'ok', tag: 'General', title: 'Winter uniform from Tuesday 1 December',
      body: "Students may wear the school sweater or blazer from Tuesday 1 December. Only the school-approved navy sweater is allowed; please label it with your child's name and class." },
  ] : []),
];

/** Who a parents segment reached on a date: guardians of the children active then. */
function parentRecipients(c, date) {
  const year = yearOf(date);
  let kids = ctx[year].students.filter((s) => activeOn(s, date));
  if (c.seg.classes) kids = kids.filter((s) => c.seg.classes.includes(s.class_name));
  const out = new Map();
  for (const kid of kids) {
    for (const l of S.linksByStudent.get(kid.id) ?? []) {
      const g = S.gById.get(l.guardian_id);
      if (!g || !c.seg.rel.includes(g.relation) || !g.is_active) continue;
      if (!out.has(g.id)) out.set(g.id, { kind: 'guardian', id: g.id, g, kids: [] });
      out.get(g.id).kids.push(kid);
    }
  }
  let list = [...out.values()].sort((a, b) => a.id.localeCompare(b.id));
  if (c.seg.subset) {
    // Defaulters are a property of the FAMILY: both parents or neither.
    const famKey = (r) => S.familyOfStudent.get(r.kids[0].id)?.key ?? r.id;
    list = list.filter((r) => chance(`${c.k}:subset:${famKey(r)}`) < c.seg.subset);
  }
  return list.map((r) => ({
    ...r,
    name: r.g.full_name,
    phone: r.g.phone,
    email: r.g.email,
    profileId: guardianProfileOn(r.g, date),
  }));
}

function staffRecipients(c) {
  const dept = c.seg.dept ? S.departments.find((d) => d.name === c.seg.dept)?.id : null;
  return ctx.staff
    .filter((s) => !dept || s.department_id === dept)
    .map((s) => ({ kind: 'staff', id: s.id, name: `${s.first_name} ${s.last_name}`, phone: s.phone, email: s.email, profileId: s.profile_id && (STAFF_ON.get(s.id) ?? '2025-04-01') <= c.d ? s.profile_id : null }));
}

const SMS_ERRORS = ['DND: the number is registered on the Do Not Disturb list', 'Invalid mobile number', 'Absent subscriber — the handset was switched off'];

/** One delivery attempt, as the drain would have logged it. */
function attempt(c, person, ch) {
  const r = chance(`${c.k}:${person.id}:${ch}`);
  if (ch === 'sms' && r < 0.022) return { status: 'failed', error: SMS_ERRORS[Math.floor(r * 1000) % SMS_ERRORS.length] };
  if (ch === 'email' && r < 0.012) return { status: 'failed', error: '550 5.1.1 The email account that you tried to reach does not exist.' };
  if (ch === 'whatsapp' && r < 0.07) return { status: 'failed', error: 'Message undeliverable: the recipient is not a valid WhatsApp user (131026).' };
  return { status: 'sent', error: null };
}
const PROVIDER = { sms: 'springedge', email: 'resend', push: 'fcm', whatsapp: 'meta' };
function providerRef(c, person, ch) {
  const n = chance(`ref:${c.k}:${person.id}:${ch}`);
  if (ch === 'sms') return String(40000000 + Math.floor(n * 59999999));
  if (ch === 'email') return uid(`resend:${c.k}:${person.id}`);
  if (ch === 'push') return `projects/schoolradar-erp/messages/${uid(`fcm:${c.k}:${person.id}`)}`;
  return `wamid.HBgM${createHash('sha1').update(`${c.k}:${person.id}`).digest('base64').replace(/[^A-Za-z0-9]/g, '').slice(0, 30)}`;
}

/** Route one campaign to channels: normal mode = every ticked channel; smart = push → email → sms. */
function deliveries(c, recipients, sentAt) {
  const out = [];
  let skipped = 0;
  recipients.forEach((person, i) => {
    const addressable = (ch) => (ch === 'push' ? Boolean(person.profileId) : ch === 'email' ? Boolean(person.email) : Boolean(person.phone));
    let chans;
    if (c.mode === 'smart') {
      const first = ['push', 'email', 'sms'].find((ch) => c.ch.includes(ch) && addressable(ch));
      chans = first ? [first] : [];
      if (!first) skipped++;
    } else {
      chans = c.ch.filter((ch) => {
        if (addressable(ch)) return true;
        skipped++;
        return false;
      });
    }
    for (const ch of chans) {
      const res = attempt(c, person, ch);
      out.push({ person, ch, ...res, at: plus(sentAt, 0.25 + i * 0.04 + (ch === 'email' ? 0.5 : 0)) });
    }
  });
  return { out, skipped };
}

async function ensureCommunications() {
  banner('notices + campaigns');
  const author = (k) => S.who[k].profile;
  const rows = [];
  const events = [];
  const reads = [];
  const bells = [];
  const logs = [];

  for (const c of COMMS) {
    const id = uid(`comm:${c.k}`);
    c.id = id;
    const year = yearOf(c.d);
    const created = T(c.d, c.t);
    const isNotice = !c.ch;
    const status = c.status ?? 'sent';
    let approvalStatus = 'not_required';
    let submittedAt = null;
    let approvalAt = null;
    let sentAt = status === 'sent' ? plus(created, 3 + Math.floor(chance(`lag:${c.k}`) * 12)) : null;

    // The approval round trip, where the school reads it first (Jul 2026 on).
    if (c.appr) {
      submittedAt = plus(created, 2);
      if (c.appr === 'pending') {
        approvalStatus = 'pending';
        events.push({ action: 'submitted', at: submittedAt, actor: author(c.by), title: c.title, body: c.body });
      } else if (c.appr === 'reject') {
        const rejectedAt = plus(created, 150);
        const editedAt = plus(created, 240);
        const resubmitted = plus(editedAt, 1);
        approvalAt = plus(resubmitted, 70);
        approvalStatus = 'approved';
        events.push(
          { action: 'submitted', at: submittedAt, actor: author(c.by), title: c.title, body: c.draft },
          { action: 'rejected', at: rejectedAt, actor: ctx.logins.principal, remark: c.remark, title: c.title, body: c.draft },
          { action: 'edited', at: editedAt, actor: author(c.by), title: c.title, body: c.body },
          { action: 'submitted', at: resubmitted, actor: author(c.by), title: c.title, body: c.body },
          { action: 'approved', at: approvalAt, actor: ctx.logins.principal, title: c.title, body: c.body },
        );
        sentAt = plus(approvalAt, 4);
      } else {
        approvalAt = plus(submittedAt, 35 + Math.floor(chance(`appr:${c.k}`) * 90));
        approvalStatus = 'approved';
        events.push(
          { action: 'submitted', at: submittedAt, actor: author(c.by), title: c.title, body: c.body },
          { action: 'approved', at: approvalAt, actor: ctx.logins.principal, title: c.title, body: c.body, remark: chance(`apprnote:${c.k}`) < 0.3 ? 'Okay to send.' : null },
        );
        sentAt = plus(approvalAt, 3);
      }
      events.forEach((e) => (e.c = e.c ?? c));
    }
    if (sentAt) notAfterEnd(sentAt, `${c.k} sent_at`);

    let cls = null;
    let section = null;
    if (c.aud === 'class') ({ cls, section } = S.sectionOf(year, c.cls[0], c.cls[1]));
    const tpl = c.tpl ? TEMPLATES[c.tpl] : null;

    // Delivery outcome for campaigns.
    let delivered = 0;
    let failed = 0;
    let unreachable = 0;
    let recipients = [];
    if (!isNotice) {
      recipients = c.seg.kind === 'staff' ? staffRecipients(c) : parentRecipients(c, c.d);
      if (status === 'sent') {
        const { out, skipped } = deliveries(c, recipients, sentAt);
        delivered = out.filter((o) => o.status === 'sent').length;
        failed = out.filter((o) => o.status === 'failed').length + skipped;
        unreachable = skipped;
        for (const o of out) {
          logs.push({
            id: uid(`ml:${c.k}:${o.person.id}:${o.ch}`),
            school_id: sid,
            channel: o.ch,
            purpose: 'communication.send',
            recipient: o.ch === 'push' ? o.person.profileId : o.ch === 'email' ? o.person.email : o.person.phone,
            status: o.status,
            provider: PROVIDER[o.ch],
            provider_ref: o.status === 'sent' ? providerRef(c, o.person, o.ch) : null,
            error: o.error,
            preview: redact(plain(o.ch === 'email' ? c.body : c.body)),
            entity_type: 'communications',
            entity_id: id,
            created_by: author(c.by),
            created_at: o.at,
            academic_session_id: ctx[year].session.id,
            recipient_profile_id: o.person.profileId ?? null,
            recipient_kind: o.person.kind,
          });
        }
        // The bell: every recipient holding a login, whatever the channel.
        for (const person of recipients.filter((p) => p.profileId)) {
          const readAt = chance(`bellread:${c.k}:${person.profileId}`) < 0.82 ? plus(sentAt, 20 + Math.floor(chance(`bellt:${c.k}:${person.profileId}`) * 2000)) : null;
          bells.push({
            id: uid(`bell:${c.k}:${person.profileId}`),
            school_id: sid, user_id: person.profileId, title: c.title, body: plain(c.body).slice(0, 500), kind: 'info', category: 'communication',
            link: `/communication/message/campaign/${id}`, entity_type: 'communications', entity_id: id, actor_id: null,
            read_at: readAt && lt(readAt, END) ? readAt : null, created_at: plus(sentAt, 0.2), academic_session_id: ctx[year].session.id,
          });
        }
      }
    }

    const segments = isNotice
      ? []
      : [
          c.seg.kind === 'staff'
            ? { kind: 'staff', filters: c.seg.dept ? [S.departments.find((d) => d.name === c.seg.dept).id] : [], roles: [], genders: [], ids: [], classes: [], houses: [], routes: [], children: [] }
            : { kind: 'parents', filters: c.seg.rel, roles: [], genders: [], ids: [], classes: [], houses: [], routes: [], children: [] },
        ];
    const channels = isNotice ? [] : c.ch;

    rows.push({
      id,
      school_id: sid,
      title: c.title,
      body: c.body,
      channel: isNotice ? 'notice' : c.ch[0],
      audience: isNotice ? c.aud : 'all',
      class_name: cls?.name ?? null,
      section: section?.name ?? null,
      class_id: cls?.id ?? null,
      section_id: section?.id ?? null,
      status,
      sent_at: status === 'sent' ? sentAt : null,
      delivered_count: delivered,
      failed_count: failed,
      unreachable_count: unreachable,
      error: c.error ?? null,
      created_by: author(c.by),
      created_at: created,
      updated_at: sentAt ?? approvalAt ?? submittedAt ?? created,
      scheduled_for: null, // never: a due draft is swept and SENT by claim_due_campaigns
      template_id: tpl ? uid(`tpl:${c.tpl}`) : null,
      mode: c.mode ?? 'normal',
      channels,
      segments,
      priority: c.pr ?? 'normal',
      tag: c.tag ?? null,
      dlt_template_id: channels.includes('sms') ? (tpl?.dlt && tpl.channel === 'sms' ? tpl.dlt : '1107174512309876599') : null,
      attachments: [],
      approval_status: approvalStatus,
      approval_note: null,
      approval_by: approvalAt ? ctx.logins.principal : null,
      approval_at: approvalAt,
      submitted_at: submittedAt,
      submitted_by: submittedAt ? author(c.by) : null,
      academic_session_id: ctx[year].session.id,
      dispatch_claimed_at: null,
    });
    c._sentAt = sentAt;
    c._cls = cls;
    c._section = section;
    c._recipients = recipients;
  }

  // Refuse anything the campaign sweeper could pick up.
  for (const r of rows) {
    if (r.status === 'draft' && r.scheduled_for) throw new Error(`${r.title}: a scheduled draft would be SENT by the sweeper`);
  }
  await put('communications', rows, { chunk: 100 });
  console.log(`✓ ${rows.length} communications (${rows.filter((r) => r.channel === 'notice').length} notices, ${rows.filter((r) => r.status === 'draft').length} drafts, ${rows.filter((r) => r.status === 'failed').length} failed)`);

  await put(
    'communication_approval_events',
    events.map((e, i) => ({
      id: uid(`apprev:${e.c.k}:${i}:${e.action}`), school_id: sid, communication_id: e.c.id, action: e.action, remark: e.remark ?? null,
      title: e.title, body: e.body, actor_id: e.actor, created_at: e.at,
    })),
  );
  console.log(`✓ ${events.length} approval events`);

  // Read receipts: portal parents on the notice board, staff on staff notices.
  const staffLogins = Object.values(S.who).map((w) => w.profile);
  for (const c of COMMS) {
    if ((c.status ?? 'sent') !== 'sent') continue;
    const year = yearOf(c.d);
    const readers = [];
    if (!c.ch && c.aud === 'staff') readers.push(...staffLogins.filter((p) => p !== S.who[c.by].profile).map((p) => ({ p, odds: 0.9 })));
    else if (!c.ch && c.aud === 'all') readers.push(...staffLogins.filter((p) => p !== S.who[c.by].profile).map((p) => ({ p, odds: 0.6 })));
    if (c.aud !== 'staff') {
      for (const login of Object.values(S.loginKeys)) {
        if (!login.profileId || login.on > c.d) continue;
        const kids = login.fam.rowsIn(year).filter((r) => activeOn(r, c.d));
        if (!kids.length) continue;
        if (c.aud === 'class' && !kids.some((r) => r.class_id === c._cls.id && (!c._section || r.section_id === c._section.id))) continue;
        if (c.ch && !c._recipients.some((r) => r.profileId === login.profileId)) continue;
        readers.push({ p: login.profileId, odds: c.ch ? 0.55 : login.rel === 'mother' ? 0.8 : 0.6 });
      }
    }
    for (const { p, odds } of readers) {
      if (chance(`read:${c.k}:${p}`) >= odds) continue;
      const at = plus(c._sentAt, 12 + Math.floor(chance(`readt:${c.k}:${p}`) ** 2 * 4000));
      if (lt(END, at)) continue;
      reads.push({ communication_id: c.id, profile_id: p, school_id: sid, read_at: at });
    }
  }
  await put('communication_reads', reads, { onConflict: 'communication_id,profile_id' });
  console.log(`✓ ${reads.length} read receipts`);

  await put('notifications', bells, { chunk: 300 });
  console.log(`✓ ${bells.length} bell entries for campaign recipients with a login`);

  await writeLogs([...logs, ...(S.credentialLogs ?? [])]);
  console.log(`✓ ${logs.length} campaign deliveries offered to message_log`);
}

/* -------------------------------------------------------------------------- */
/* 4. Parent forms                                                             */
/* -------------------------------------------------------------------------- */

const LOCALITIES = ['Jayanagar 4th Block', 'JP Nagar 2nd Phase', 'BTM Layout 2nd Stage', 'HSR Layout Sector 2', 'Koramangala 5th Block', 'Banashankari 2nd Stage', 'Basavanagudi', 'Kumaraswamy Layout', 'Uttarahalli', 'Bannerghatta Road', 'Bilekahalli', 'Arekere', 'Hulimavu', 'Puttenahalli', 'Padmanabhanagar', 'Girinagar', 'Konanakunte', 'Begur', 'Wilson Garden'];
const LANDMARKS = ['Near the Ganesha temple', 'Opposite the BDA complex', 'Behind Big Bazaar', 'Next to the Cafe Coffee Day', 'Near the water tank', 'Corner of 9th Cross', 'Opposite the park gate', 'Near Reliance Fresh', 'Beside the SBI ATM', 'Near the metro pillar 58'];
const SUGGESTIONS = [
  'More outdoor sports in the evening, please.', 'The canteen menu could have more fruit options.', 'Please share homework on the portal as well as the diary.',
  'Very happy with the class teacher this year. Thank you!', 'Buses could be more punctual on Route 3.', 'Please have a PTM before the half-yearly exams as well.',
  'Library books should be changed every week instead of every fortnight.', 'Too much homework on weekends for primary classes.', 'Excellent Annual Day, the children enjoyed it.',
  'Would like more communication about what is taught each week.',
];
const PROJECTS = ['Rainwater harvesting model', 'Smart irrigation using a moisture sensor', 'Solar-powered street light', 'How lungs work — a working model', 'Water purification with sand and charcoal', 'Wind energy from a fan blade', 'Volcano eruption (baking soda)', 'Electric quiz board', 'Plant growth under coloured light', 'Waste segregation robot arm'];

const FORMS = [
  {
    k: 'f_survey', year: 'past', title: 'Parent satisfaction survey 2025-26', by: 'P',
    description: 'Tell us how the year went. The survey takes three minutes and the replies go to the principal only.',
    opens: '2026-02-16', closes: '2026-03-07', status: 'closed', audience: { kind: 'all' }, rate: 0.56,
    questions: [
      { k: 'sec', kind: 'section', label: 'Your experience this year', help: 'One to five stars: one is poor, five is excellent.' },
      { k: 'overall', kind: 'rating', label: 'Overall, how satisfied are you with the school this year?', req: true, settings: { scale: 5 } },
      { k: 'teaching', kind: 'rating', label: 'Quality of teaching', req: true, settings: { scale: 5 } },
      { k: 'comm', kind: 'rating', label: 'Communication from the school (notices, SMS, portal)', settings: { scale: 5 } },
      { k: 'safety', kind: 'rating', label: 'Safety and transport', settings: { scale: 5 } },
      { k: 'improve', kind: 'multi_choice', label: 'What should we improve next year?', options: ['Sports facilities', 'Library', 'Canteen food', 'Transport punctuality', 'Homework load', 'Communication', 'Parent-teacher meetings'] },
      { k: 'recommend', kind: 'yes_no', label: `Would you recommend ${SCHOOL_NAME_SHORT} to other parents?`, req: true },
      { k: 'more', kind: 'long_text', label: 'Any other suggestions?' },
    ],
    answer: (key) => {
      const base = 3 + Math.floor(chance(`${key}:mood`) * 3); // 3..5
      const wobble = (q) => Math.max(1, Math.min(5, base + (chance(`${key}:${q}`) < 0.25 ? -1 : chance(`${key}:${q}`) > 0.85 ? 1 : 0) - (q === 'safety' && chance(`${key}:bus`) < 0.2 ? 1 : 0)));
      const improve = ['Sports facilities', 'Library', 'Canteen food', 'Transport punctuality', 'Homework load', 'Communication', 'Parent-teacher meetings'].filter((o, i) => chance(`${key}:imp:${i}`) < [0.45, 0.2, 0.35, 0.25, 0.3, 0.15, 0.12][i]);
      return {
        overall: { number: wobble('overall') }, teaching: { number: wobble('teaching') }, comm: { number: wobble('comm') }, safety: { number: wobble('safety') },
        improve: improve.length ? { options: improve } : null,
        recommend: { text: base >= 4 || chance(`${key}:rec`) < 0.6 ? 'Yes' : 'No' },
        more: chance(`${key}:more`) < 0.35 ? { text: SUGGESTIONS[Math.floor(chance(`${key}:sug`) * SUGGESTIONS.length)] } : null,
      };
    },
  },
  {
    k: 'f_annualday', year: 'past', title: 'Annual Day 2026 participation consent', by: 'P',
    description: "Annual Day 'Rang Tarang' is on Saturday 31 January at 4 pm. Please give consent for your child to take part, by 12 January.",
    opens: '2026-01-05', closes: '2026-01-12', status: 'closed', audience: { kind: 'classes', classes: ['Grade 3', 'Grade 4', 'Grade 5'] }, rate: 0.86,
    questions: [
      { k: 'consent', kind: 'yes_no', label: 'I give consent for my child to take part in the Annual Day programme on 31 January', req: true },
      { k: 'costume', kind: 'single_choice', label: 'Costume', options: ['Buy from school (₹450)', 'We will arrange it ourselves'], req: true, when: ['consent', ['Yes']] },
      { k: 'rehearsal', kind: 'yes_no', label: 'My child can attend the Saturday rehearsals (9 to 11 am)', when: ['consent', ['Yes']] },
      { k: 'photo', kind: 'yes_no', label: 'I consent to photographs and videos of my child being used in the school magazine', req: true },
      { k: 'medical', kind: 'short_text', label: 'Any medical condition or allergy we should know about?' },
    ],
    answer: (key) => {
      const yes = chance(`${key}:consent`) < 0.93;
      return {
        consent: { text: yes ? 'Yes' : 'No' },
        costume: yes ? { text: chance(`${key}:cost`) < 0.72 ? 'Buy from school (₹450)' : 'We will arrange it ourselves' } : null,
        rehearsal: yes ? { text: chance(`${key}:reh`) < 0.88 ? 'Yes' : 'No' } : null,
        photo: { text: chance(`${key}:photo`) < 0.9 ? 'Yes' : 'No' },
        medical: chance(`${key}:med`) < 0.12 ? { text: ['Mild asthma — carries an inhaler', 'Allergic to peanuts', 'Dust allergy', 'Wears spectacles'][Math.floor(chance(`${key}:medt`) * 4)] } : null,
      };
    },
  },
  {
    k: 'f_transport', year: 'current', title: 'Transport requirement 2026-27', by: 'P',
    description: 'Routes for 2026-27 are planned from these replies. Please answer even if your child will not use the school bus.',
    opens: '2026-05-30', closes: '2026-06-20', status: 'closed', audience: { kind: 'all' }, rate: 0.77,
    questions: [
      { k: 'use', kind: 'single_choice', label: 'Will your child use school transport in 2026-27?', options: ['Yes — both ways', 'Yes — morning only', 'Yes — evening only', 'No'], req: true },
      { k: 'area', kind: 'dropdown', label: 'Pick-up area', options: LOCALITIES, req: true, when: ['use', ['Yes — both ways', 'Yes — morning only', 'Yes — evening only']] },
      { k: 'landmark', kind: 'short_text', label: 'Nearest landmark', help: 'Helps the driver find the stop', when: ['use', ['Yes — both ways', 'Yes — morning only', 'Yes — evening only']] },
      { k: 'moved', kind: 'yes_no', label: 'Has your address changed since last year?' },
      { k: 'address', kind: 'long_text', label: 'New address', when: ['moved', ['Yes']] },
    ],
    answer: (key) => {
      const r = chance(`${key}:use`);
      const use = r < 0.52 ? 'Yes — both ways' : r < 0.58 ? 'Yes — morning only' : r < 0.62 ? 'Yes — evening only' : 'No';
      const rides = use !== 'No';
      const moved = chance(`${key}:moved`) < 0.08;
      const area = LOCALITIES[Math.floor(chance(`${key}:area`) * LOCALITIES.length)];
      return {
        use: { text: use },
        area: rides ? { text: area } : null,
        landmark: rides && chance(`${key}:lm`) < 0.6 ? { text: LANDMARKS[Math.floor(chance(`${key}:lmt`) * LANDMARKS.length)] } : null,
        moved: { text: moved ? 'Yes' : 'No' },
        address: moved ? { text: `#${10 + Math.floor(chance(`${key}:no`) * 400)}, ${1 + Math.floor(chance(`${key}:cr`) * 18)}th Cross, ${area}, Bengaluru` } : null,
      };
    },
  },
  {
    k: 'f_science', year: 'current', title: 'Science Exhibition 2026 — participation', by: 'P',
    description: 'The Science Exhibition is on Saturday 21 November. Teams of up to three; projects must be built by the students.',
    opens: '2026-10-29', closes: '2026-11-07', status: 'published', audience: { kind: 'classes', classes: ['Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'] }, rate: 0.24, drafts: 0.05,
    questions: [
      { k: 'join', kind: 'yes_no', label: 'Will your child participate?', req: true },
      { k: 'category', kind: 'single_choice', label: 'Project category', options: ['Working model', 'Static model', 'Experiment demonstration', 'Research poster'], req: true, when: ['join', ['Yes']] },
      { k: 'title', kind: 'short_text', label: 'Project title (tentative)', when: ['join', ['Yes']] },
      { k: 'team', kind: 'number', label: 'Number of students in the team', settings: { min: 1, max: 3 }, when: ['join', ['Yes']] },
      { k: 'power', kind: 'yes_no', label: 'Will you need electricity at the stall?', when: ['join', ['Yes']] },
    ],
    answer: (key) => {
      const yes = chance(`${key}:join`) < 0.7;
      const cat = ['Working model', 'Static model', 'Experiment demonstration', 'Research poster'][Math.floor(chance(`${key}:cat`) * 4)];
      return {
        join: { text: yes ? 'Yes' : 'No' },
        category: yes ? { text: cat } : null,
        title: yes && chance(`${key}:t`) < 0.8 ? { text: PROJECTS[Math.floor(chance(`${key}:pt`) * PROJECTS.length)] } : null,
        team: yes ? { number: 1 + Math.floor(chance(`${key}:team`) * 3) } : null,
        power: yes ? { text: cat === 'Working model' || chance(`${key}:pw`) < 0.3 ? 'Yes' : 'No' } : null,
      };
    },
  },
];

async function ensureForms() {
  banner('parent forms');
  const formRows = [];
  const qRows = [];
  const recRows = [];
  const respRows = [];
  const ansRows = [];
  for (const f of FORMS) {
    const formId = uid(`form:${f.k}`);
    const published = T(f.opens, '10:00');
    const closedAt = f.status === 'closed' ? T(addDays(f.closes, 1), '09:15') : null;
    formRows.push({
      id: formId, school_id: sid, title: f.title, description: f.description, status: f.status, opens_on: f.opens, closes_on: f.closes,
      audience: f.audience, allow_edit: true, published_at: published, closed_at: closedAt, created_by: S.who[f.by].profile,
      created_at: T(addDays(f.opens, -2), '15:20'), updated_at: closedAt ?? published,
    });
    const qid = (k) => uid(`form:${f.k}:q:${k}`);
    f.questions.forEach((qq, i) => {
      qRows.push({
        id: qid(qq.k), school_id: sid, form_id: formId, position: i + 1, kind: qq.kind, label: qq.label, help_text: qq.help ?? null,
        is_required: Boolean(qq.req), options: qq.options ?? [], settings: qq.settings ?? {},
        show_when_question_id: qq.when ? qid(qq.when[0]) : null, show_when_values: qq.when ? qq.when[1] : [],
        created_at: T(addDays(f.opens, -2), '15:20'),
      });
    });

    // Frozen recipients: the children active on the day it was published.
    const classes = f.audience.kind === 'classes' ? f.audience.classes : null;
    const kids = ctx[f.year].students.filter((s) => activeOn(s, f.opens) && (!classes || classes.includes(s.class_name)));
    const lastDay = f.closes < AS_OF ? f.closes : AS_OF;
    const span = Math.max(1, (new Date(lastDay) - new Date(f.opens)) / 86400000);
    for (const kid of kids) {
      recRows.push({ form_id: formId, student_id: kid.id, school_id: sid, class_at_issue: `${kid.class_name} ${kid.section}`, issued_at: published });
      const fam = S.familyOfStudent.get(kid.id);
      const hasLogin = fam && familyLogin(fam, lastDay);
      const rate = Math.min(0.97, f.rate + (hasLogin ? 0.3 : 0));
      const roll = chance(`resp:${f.k}:${kid.id}`);
      const submitted = roll < rate;
      const draft = !submitted && f.drafts && roll < rate + f.drafts;
      if (!submitted && !draft) continue;
      // Replies come early: most in the first few days.
      const dayOffset = Math.floor(chance(`respd:${f.k}:${kid.id}`) ** 2.2 * span);
      const day = addDays(f.opens, Math.min(dayOffset, Math.floor(span)));
      const hh = 7 + Math.floor(chance(`resph:${f.k}:${kid.id}`) * 15);
      const at = T(day, `${String(hh).padStart(2, '0')}:${String(Math.floor(chance(`respm:${f.k}:${kid.id}`) * 60)).padStart(2, '0')}`);
      if (lt(END, at)) continue;
      const login = fam ? familyLogin(fam, day) : null;
      const respId = uid(`resp:${f.k}:${kid.id}`);
      respRows.push({
        id: respId, school_id: sid, form_id: formId, student_id: kid.id, status: submitted ? 'submitted' : 'draft',
        submitted_by: submitted ? (login?.profileId ?? null) : null, submitted_at: submitted ? at : null,
        created_at: plus(at, -4), updated_at: at,
      });
      const answers = f.answer(`${f.k}:${fam?.key ?? kid.id}:${kid.admission_no}`);
      const keep = draft ? f.questions.slice(0, 2).map((x) => x.k) : null;
      for (const qq of f.questions) {
        if (qq.kind === 'section') continue;
        const a = answers[qq.k];
        if (!a || (keep && !keep.includes(qq.k))) continue;
        ansRows.push({
          id: uid(`ans:${f.k}:${kid.id}:${qq.k}`), school_id: sid, response_id: respId, question_id: qid(qq.k),
          answer_text: a.text ?? null, answer_number: a.number ?? null, answer_date: null, answer_options: a.options ?? [], files: [], updated_at: at,
        });
      }
    }
  }
  await put('parent_forms', formRows);
  await put('parent_form_questions', qRows);
  await put('parent_form_recipients', recRows, { onConflict: 'form_id,student_id' });
  await put('parent_form_responses', respRows);
  await put('parent_form_answers', ansRows, { chunk: 500 });
  console.log(`✓ ${formRows.length} forms, ${qRows.length} questions, ${recRows.length} recipients, ${respRows.length} responses (${respRows.filter((r) => r.status === 'draft').length} drafts), ${ansRows.length} answers`);
  console.log(`  ${respRows.filter((r) => r.submitted_by).length} submitted from a portal login; the rest have no submitter recorded`);
}

/* -------------------------------------------------------------------------- */
/* 5. Helpdesk                                                                 */
/* -------------------------------------------------------------------------- */

/** Who answers each queue (seats), and who among the logins hears about it. */
function queueSeats() {
  const q = (code) => S.queues.find((x) => x.code === code).id;
  const dept = (name) => S.departments.find((d) => d.name === name).id;
  const staff = (first, last) => S.staffByName(first, last).id;
  const role = (name) => ctx.roleId(name);
  const P = S.who.P.staff.id;
  const F = S.who.F.staff.id;
  const A = S.who.A.staff.id;
  return [
    ['academics', { role_id: role('Teacher') }, true, false],
    ['academics', { staff_id: P }, true, true],
    ['fees', { department_id: dept('Accounts') }, true, false],
    ['fees', { staff_id: P }, true, true],
    ['transport', { department_id: dept('Transport') }, true, false],
    ['transport', { staff_id: F }, true, false],
    ['transport', { staff_id: P }, true, true],
    ['facilities', { department_id: dept('Support Services') }, true, false],
    ['facilities', { staff_id: staff('Anita', 'Joshi') }, true, true],
    ['facilities', { staff_id: F }, true, false],
    ['it_support', { staff_id: staff('Anil', 'Kamath') }, true, true],
    ['it_support', { staff_id: staff('Sneha', 'Agarwal') }, true, false],
    ['hr', { staff_id: staff('Anita', 'Joshi') }, true, false],
    ['hr', { staff_id: A }, true, false],
    ['hr', { staff_id: P }, true, true],
    ['general', { staff_id: F }, true, true],
    ['general', { department_id: dept('Administration') }, true, false],
  ].map(([code, grantee, respond, manage], i) => ({
    id: uid(`seat:${code}:${i}`), school_id: sid, queue_id: q(code), role_id: null, department_id: null, staff_id: null, ...grantee,
    can_create: true, can_respond: respond, can_manage: manage, created_at: T('2025-06-02', '10:00'), updated_at: T('2025-06-02', '10:00'),
  }));
}
const QUEUE_EARS = { academics: ['T', 'P'], fees: ['A', 'P'], transport: ['F', 'P'], facilities: ['F'], it_support: ['P'], hr: ['P', 'A'], general: ['F', 'P'] };

/**
 * One ticket per entry. `by` is who raised it:
 *   { p: 'L3m' }                         a portal parent
 *   { office: { fam: 'N1', rel, cls } }  the front desk, logging a parent's call
 *   { staff: 'T' }                       a member of staff with a login
 *   { officeStaff: ['Mary','Joseph'] }   the front desk, for staff without one
 * `flow` is [hours after raising, 'msg' | 'note' | 'st', actor, text or status].
 * Actor 'R' is whoever raised it.
 */
const TICKETS = [
  // ── 2025-26 ────────────────────────────────────────────────────────────
  // A family's ticket carries its queue's default priority (the portal does
  // not let a family choose); staff and the office choose their own.
  { k: 't01', d: '2025-06-05', t: '08:40', q: 'transport', cat: 'Bus timing', pr: 'high', by: { office: { fam: 'N1', rel: 'father', year: 'past' } }, assign: 'Naveen',
    subject: 'Bus 3 reaching JP Nagar 2nd Phase stop 25 minutes late',
    desc: 'Father called: the morning bus on Route 3 has been reaching the JP Nagar 2nd Phase stop around 7:35 instead of 7:10 for three days. The children are reaching school after the assembly.',
    flow: [[0.4, 'note', 'F', 'Called Naveen sir — a new driver has been on Route 3 since Monday and is still learning the stops.'], [0.5, 'st', 'F', 'acknowledged'], [1.6, 'msg', 'P', 'The transport in-charge will ride Route 3 tomorrow morning and re-time the stops. Please let the parent know.'], [2, 'st', 'P', 'in_progress'], [21, 'msg', 'R', 'Naveen sir rode the bus today; it reached the stop at 7:12. Informed the father — he thanked us.'], [22, 'st', 'F', 'resolved'], [170, 'st', 'F', 'closed']] },
  { k: 't02', d: '2025-06-12', t: '11:20', q: 'fees', cat: 'Online payment failed', pr: 'medium', by: { office: { fam: 'N2', rel: 'father', year: 'past' } }, assign: 'A',
    subject: 'Online payment debited but no receipt',
    desc: 'Parent at the counter: paid the Term 1 fee by UPI on 10 June, the amount is debited from his account but no receipt has been generated. UPI reference given to accounts.',
    flow: [[1.5, 'msg', 'A', 'Checked with the bank — the payment reached us late because of a gateway timeout. Receipt generated and sent to the parent by email.'], [1.6, 'st', 'A', 'resolved'], [98, 'st', 'A', 'closed']] },
  { k: 't03', d: '2025-06-20', t: '09:05', q: 'it_support', cat: 'Device or printer', pr: 'medium', by: { staff: 'T' }, assign: 'Anil',
    subject: 'Projector in Grade 4 A is not turning on',
    desc: 'Projector in Grade 4 A is not turning on. The power light blinks red and then goes off. I need it for the EVS video lessons.',
    flow: [[2, 'msg', 'P', 'Anil sir will check it after the third period today.'], [2.1, 'st', 'P', 'acknowledged'], [5, 'note', 'F', 'Anil sir checked: the lamp has fused. Replacement ordered from the vendor.'], [5.1, 'st', 'P', 'in_progress'], [50, 'msg', 'P', 'The projector lamp was replaced this morning. Please check and confirm.'], [52, 'msg', 'R', 'Working fine now, thank you.'], [53, 'st', 'P', 'resolved'], [140, 'st', 'P', 'closed']] },
  { k: 't04', d: '2025-07-10', t: '10:30', q: 'facilities', cat: 'Washroom & water', pr: 'high', by: { staff: 'F' }, assign: 'Anita',
    subject: 'Water cooler near the staff room is leaking',
    desc: 'The water cooler near the staff room is leaking and the floor is wet. Someone could slip — I have kept a caution board there.',
    flow: [[0.5, 'msg', 'P', 'Please switch it off at the mains until the plumber comes.'], [0.6, 'st', 'P', 'acknowledged'], [6, 'note', 'F', 'Plumber came; the inlet valve has to be replaced and the part is available only tomorrow.'], [6.1, 'st', 'P', 'in_progress'], [31, 'note', 'F', 'Valve replaced, cooler working. No leak.'], [31.5, 'st', 'P', 'resolved'], [120, 'st', 'P', 'closed']] },
  { k: 't05', d: '2025-08-04', t: '12:15', q: 'academics', cat: 'Syllabus & books', pr: 'medium', by: { office: { fam: 'N3', rel: 'mother', cls: 'Grade 6', year: 'past' } }, assign: 'P',
    subject: 'Request to change second language from Hindi to Kannada',
    desc: 'Mother visited the office: they have moved from Delhi to Bengaluru and would like the child (Grade 6) to take Kannada instead of Hindi from this term.',
    flow: [[4, 'msg', 'P', 'This is possible in Grade 6. The child will need a two-week bridge course with Mr. Manjunath. Please ask the parent to give a written request.'], [4.2, 'st', 'P', 'waiting'], [26, 'note', 'F', 'Written request received and filed.'], [27, 'st', 'P', 'in_progress'], [69.5, 'msg', 'P', 'Subject changed in the records from 11 August. Bridge classes in the 7th period on Mondays and Thursdays.'], [70, 'st', 'P', 'resolved'], [200, 'st', 'P', 'closed']] },
  { k: 't06', d: '2025-08-13', t: '20:40', q: 'general', cat: 'Information request', pr: 'low', by: { p: 'L6m' }, assign: 'F',
    subject: 'Cannot see the fee details on the portal',
    desc: 'I logged in to the new parent portal, but the fee page is empty for my child. Attendance shows correctly.',
    flow: [[13, 'msg', 'F', 'Good morning ma’am. The fee page lists only open dues; Term 1 is fully paid, so nothing is listed. The paid receipts are under Fees → History.'], [13.2, 'st', 'F', 'waiting'], [24, 'msg', 'R', 'Found it, thank you!'], [25, 'st', 'F', 'resolved'], [140, 'st', 'F', 'closed']] },
  { k: 't07', d: '2025-08-18', t: '09:40', q: 'hr', cat: 'Payroll query', pr: 'medium', by: { staff: 'T' }, assign: 'A',
    subject: 'PF deducted twice in the July payslip',
    desc: 'PF deducted twice in the July payslip. Gross is the same as June but the net pay is ₹1,800 less.',
    flow: [[5.5, 'msg', 'A', 'You are right ma’am — the July run picked up the arrears line twice. The excess ₹1,800 will be refunded with the August salary.'], [7, 'msg', 'R', 'Thank you sir.'], [7.5, 'st', 'A', 'resolved'], [200, 'st', 'A', 'closed']] },
  { k: 't08', d: '2025-08-30', t: '17:10', q: 'transport', cat: 'Safety concern', pr: 'high', by: { p: 'L7m' }, assign: 'Naveen',
    subject: 'Bus attendant did not wait for my child at the gate',
    desc: 'Today the evening bus left the school gate while my child was still walking to it. We had to bring the child home in an auto. The attendant should check that every child has boarded.',
    flow: [[0.7, 'msg', 'P', 'I am very sorry this happened. I have asked the transport in-charge to speak to the attendant tonight. We will call you tomorrow morning.'], [0.8, 'st', 'P', 'in_progress'], [15, 'note', 'F', 'Naveen sir spoke to Gowramma (attendant). She will now use the boarding list at the gate before the bus moves.'], [16, 'msg', 'P', 'The attendant has been counselled and will check every child against the boarding list from today. Thank you for telling us.'], [17, 'msg', 'R', 'Thank you ma’am. Hope it does not repeat.'], [17.5, 'st', 'P', 'resolved'], [150, 'st', 'P', 'closed']] },
  { k: 't09', d: '2025-09-08', t: '16:30', q: 'facilities', cat: 'Electrical', pr: 'low', by: { officeStaff: ['Basavaraj', 'Hosamani'] }, assign: 'Anita',
    subject: 'Light in the bus parking area is not working',
    desc: 'Driver Basavaraj reports that the light in the bus parking area is not working. It is dark when the buses come back in the evening.',
    flow: [[17, 'msg', 'P', 'The electrician has been asked to replace the fitting this week.'], [20, 'note', 'F', 'Electrician informed — needs a new LED fitting.'], [20.1, 'st', 'F', 'in_progress'], [96, 'note', 'F', 'New fitting installed.'], [96.2, 'st', 'F', 'resolved'], [190, 'st', 'F', 'closed']] },
  { k: 't10', d: '2025-09-26', t: '10:05', q: 'fees', cat: 'Concession or waiver', pr: 'medium', by: { p: 'L5f' }, assign: 'A',
    subject: 'Sibling concession not applied to Term 2 fee',
    desc: 'Both my children study in the school, but the 10% sibling concession was not applied to the Term 2 fee of the younger one.',
    flow: [[3, 'msg', 'A', 'Good morning sir. Could you share the admission number of the elder child so that I can link the two records?'], [3.1, 'st', 'A', 'waiting'], [6, 'msg', 'R', 'Both are linked to my mobile number — the elder one is in the same school, admission number on the ID card attached to the earlier form.'], [6.2, 'st', 'A', 'in_progress'], [70, 'msg', 'A', 'Concession applied; the excess of ₹1,450 has been adjusted against Term 3. A revised receipt is on the portal.'], [70.2, 'st', 'A', 'resolved'], [300, 'st', 'A', 'closed']] },
  { k: 't11', d: '2025-10-14', t: '08:20', q: 'it_support', cat: 'Biometric device', pr: 'high', by: { staff: 'P' }, assign: 'Anil',
    subject: 'Biometric device at the main gate is not syncing punches',
    desc: 'Biometric device at the main gate is not syncing punches since Monday. Staff attendance for two days is missing on the dashboard.',
    flow: [[1.5, 'note', 'F', 'Anil sir is in class till 11; will check after that.'], [1.6, 'st', 'F', 'acknowledged'], [3.5, 'msg', 'F', 'The device lost its network settings after the power cut on Sunday. Reconfigured; the old punches are syncing now.'], [4, 'st', 'F', 'resolved'], [100, 'st', 'R', 'closed']] },
  { k: 't12', d: '2025-11-05', t: '19:15', q: 'academics', cat: 'Marks & report card', pr: 'medium', by: { p: 'L1m' }, assign: 'T',
    subject: 'Half-yearly maths total looks wrong',
    desc: 'In the half-yearly maths paper, the marks on each page add up to 42 but the total written on the cover is 38. The report card also shows 38.',
    flow: [[2.5, 'msg', 'T', 'Thank you for pointing this out. I re-checked the paper — the total is 42. I have corrected it in the system.'], [2.6, 'st', 'T', 'resolved'], [36, 'msg', 'R', 'Thank you ma’am, but the report card on the portal still shows 38.'], [40, 'msg', 'P', 'The report card has to be re-published after a correction. Done now — it shows 42.'], [40.5, 'st', 'P', 'resolved'], [190, 'st', 'P', 'closed']] },
  { k: 't13', d: '2025-11-20', t: '11:00', q: 'general', cat: 'Suggestion', pr: 'low', by: { office: { fam: 'N4', rel: 'father', year: 'past' } }, assign: 'P',
    subject: 'Suggestion: shaded waiting area at the pick-up gate',
    desc: 'A parent suggested a shaded waiting area at the pick-up gate. Parents wait in the sun at 2:20 pm and in the rain during the monsoon.',
    flow: [[22, 'msg', 'P', 'Good suggestion. We have added a covered waiting area at the pick-up gate to next year’s works budget.'], [22.2, 'st', 'P', 'resolved'], [200, 'st', 'P', 'closed']] },
  { k: 't14', d: '2025-12-02', t: '09:40', q: 'facilities', cat: 'Electrical', pr: 'medium', by: { staff: 'T' }, assign: 'Anita',
    subject: 'Ceiling fan in Grade 4 A is making a loud noise',
    desc: 'Ceiling fan in Grade 4 A (the one near the window) is making a loud grinding noise and wobbling.',
    flow: [[1, 'msg', 'F', 'Electrician informed, he will check it today.'], [5, 'note', 'F', 'Electrician says the bearing is gone. Will replace the fan on Thursday.'], [5.1, 'st', 'F', 'in_progress'], [50, 'msg', 'F', 'Fan replaced — please check.'], [51, 'msg', 'R', 'Thank you, it is quiet now.'], [51.5, 'st', 'F', 'resolved'], [180, 'st', 'F', 'closed']] },
  { k: 't15', d: '2025-12-16', t: '18:30', q: 'general', cat: 'Information request', pr: 'low', by: { p: 'L2f' }, assign: 'F',
    subject: 'Lost: blue jacket and water bottle',
    desc: 'My child lost a blue school jacket and a Milton water bottle on Sports Day. Has anyone handed them in?',
    flow: [[15, 'msg', 'F', 'Both are in the lost and found box at the front office. They can be collected during the lunch break.'], [15.1, 'st', 'F', 'resolved'], [120, 'st', 'F', 'closed']] },
  { k: 't16', d: '2026-01-19', t: '11:45', q: 'fees', cat: 'Challan or receipt', pr: 'low', by: { office: { fam: 'N5', rel: 'father', cls: 'Grade 7', year: 'past' } }, assign: 'A',
    subject: 'Duplicate fee receipt needed for income-tax claim',
    desc: 'Father of a Grade 7 student needs duplicate fee receipts for all three terms for his income-tax claim.',
    flow: [[5, 'msg', 'A', 'Duplicate receipts for Terms 1 to 3 printed and signed. Kept at the front office for collection.'], [5.1, 'st', 'A', 'resolved'], [29, 'note', 'F', 'Parent collected the receipts.'], [30, 'st', 'F', 'closed']] },
  { k: 't17', d: '2026-02-03', t: '09:10', q: 'it_support', cat: 'Device or printer', pr: 'medium', by: { staff: 'F' }, assign: 'Anil',
    subject: 'Front office printer jams on every second page',
    desc: 'Front office printer jams on every second page. Printing receipts and gate passes is very slow.',
    flow: [[3, 'msg', 'P', 'Anil sir is on exam duty this week; I have asked the vendor to visit.'], [3.1, 'st', 'P', 'acknowledged'], [74, 'msg', 'P', 'The vendor will come on Thursday with a new pickup roller.'], [74.2, 'st', 'P', 'in_progress'], [97, 'msg', 'P', 'Roller replaced. Please check.'], [98, 'msg', 'R', 'Printing fine now.'], [98.5, 'st', 'P', 'resolved'], [200, 'st', 'P', 'closed']] },
  { k: 't18', d: '2026-02-23', t: '07:20', q: 'academics', cat: 'Syllabus & books', pr: 'medium', by: { p: 'L7f' }, assign: 'P',
    subject: 'Grade 9 annual exam portion for Social Science',
    desc: 'Is the Grade 9 Social Science portion for the annual exam the full syllabus or only from Chapter 6 onwards? There are two different versions in the class notes.',
    flow: [[3, 'msg', 'P', 'The annual examination covers the full syllabus, with 30% weightage for Chapters 1 to 5. The subject teacher will confirm in class today.'], [3.1, 'st', 'P', 'resolved'], [140, 'st', 'P', 'closed']] },
  { k: 't19', d: '2026-03-10', t: '09:30', q: 'hr', cat: 'Leave record', pr: 'medium', by: { staff: 'T' }, assign: 'P',
    subject: 'Leave record shows two days of LOP for approved sick leave',
    desc: 'My leave record shows two days of loss of pay for 3 and 4 March, but the sick leave was approved with a medical certificate.',
    flow: [[5, 'msg', 'P', 'The approval was entered after the payroll cut-off. Accounts will reverse the LOP in the March salary.'], [5.2, 'st', 'P', 'in_progress'], [6, 'msg', 'A', 'Reversal done, it will reflect in the March payslip.'], [6.2, 'st', 'A', 'resolved'], [190, 'st', 'P', 'closed']] },
  { k: 't20', d: '2026-03-24', t: '10:20', q: 'fees', cat: 'Refund', pr: 'medium', by: { p: 'L9m' }, assign: 'A',
    subject: 'Refund of transport fee for March',
    desc: 'We stopped using the school bus from 1 March as we moved closer to the school, but the March transport fee was collected with Term 3.',
    flow: [[3, 'msg', 'A', 'Could you please share the date on which you informed the transport office? We need it for the refund approval.'], [3.1, 'st', 'A', 'waiting'], [27, 'msg', 'R', 'I gave a letter at the front office on 26 February.'], [28, 'st', 'A', 'in_progress'], [235, 'msg', 'A', 'Refund of ₹1,850 has been processed to your bank account. It should reflect in 3 to 5 working days.'], [235.3, 'st', 'A', 'resolved'], [400, 'st', 'A', 'closed']] },

  // ── 2026-27 ────────────────────────────────────────────────────────────
  { k: 't21', d: '2026-04-08', t: '18:45', q: 'academics', cat: 'Syllabus & books', pr: 'medium', by: { p: 'L4m' }, assign: 'T',
    subject: 'EVS textbook missing from the Grade 5 book kit',
    desc: 'The Grade 5 book kit we bought from the school store does not have the EVS textbook.',
    flow: [[3, 'msg', 'T', 'The EVS books are delayed from the publisher. The store will give them out in the first week of June; till then the PDF is shared with the class.'], [3.1, 'st', 'T', 'resolved'], [170, 'st', 'T', 'closed']] },
  { k: 't22', d: '2026-06-10', t: '10:30', q: 'transport', cat: 'Route or stop change', pr: 'medium', by: { office: { fam: 'N6', rel: 'mother', year: 'current' } }, assign: 'Naveen',
    subject: 'Change of pick-up stop from BTM 2nd Stage to Bilekahalli',
    desc: 'Mother called: the family has moved to Bilekahalli. They want pick-up and drop at the Bilekahalli stop on Route 4 from next week.',
    flow: [[2, 'note', 'F', 'Route 4 has a seat. Naveen sir is fine with the stop change from Monday 15 June.'], [2.1, 'st', 'F', 'in_progress'], [3, 'msg', 'P', 'Approved. Please update the boarding list and inform the family.'], [26, 'note', 'F', 'Family informed; boarding list updated.'], [26.2, 'st', 'F', 'resolved'], [170, 'st', 'F', 'closed']] },
  { k: 't23', d: '2026-06-15', t: '08:55', q: 'it_support', cat: 'App or website problem', pr: 'high', by: { staff: 'T' }, assign: 'Anil',
    subject: "Marks entry shows 'not assigned' for Grade 5 B maths",
    desc: "Marks entry shows 'not assigned' for Grade 5 B maths, although I teach the section this year. I cannot enter the class test marks.",
    flow: [[1.5, 'msg', 'P', 'The Grade 5 B maths mapping still had last year’s teacher. Corrected under Academics → Subject teachers; please try again.'], [2, 'msg', 'R', 'Working now, thank you ma’am.'], [2.2, 'st', 'P', 'resolved'], [170, 'st', 'P', 'closed']] },
  { k: 't24', d: '2026-07-01', t: '07:45', q: 'fees', cat: 'Refund', pr: 'medium', by: { p: 'L10f' }, assign: 'A',
    subject: 'Term 1 fee paid twice by UPI',
    desc: 'I paid the Term 1 fee twice by UPI on 30 June by mistake (two transactions of ₹24,500). Please refund one.',
    flow: [[3, 'msg', 'A', 'Good morning sir. Both payments are visible. I have raised the refund for the second one.'], [3.1, 'st', 'A', 'in_progress'], [56, 'msg', 'A', 'The refund has been processed from our side and will be credited to the same account in 2 to 3 working days. The refund receipt is on the portal.'], [56.2, 'st', 'A', 'resolved'], [240, 'st', 'A', 'closed']] },
  { k: 't25', d: '2026-07-20', t: '19:40', q: 'academics', cat: 'Teacher availability', pr: 'medium', by: { p: 'L2f' }, assign: 'T',
    subject: 'PTM slot after 11 am on 25 July',
    desc: 'I have office in the morning on Saturday. Can I meet the class teacher after 11 am at the PTM?',
    flow: [[1.5, 'msg', 'T', 'Yes sir, I will be in the classroom till 12:30. Please come any time after 11.'], [1.6, 'st', 'T', 'resolved'], [140, 'st', 'T', 'closed']] },
  { k: 't26', d: '2026-08-05', t: '10:10', q: 'facilities', cat: 'Electrical', pr: 'medium', by: { staff: 'A' }, assign: 'Anita',
    subject: 'AC in the accounts office is not cooling',
    desc: 'AC in the accounts office is not cooling since yesterday; it only blows warm air.',
    flow: [[1, 'msg', 'F', 'The AC technician is booked for Friday morning — the earliest he could come.'], [1.1, 'st', 'F', 'acknowledged'], [46, 'note', 'F', 'Gas refilled and filter cleaned.'], [46.1, 'msg', 'F', 'Fixed — please check.'], [47, 'msg', 'R', 'Cooling fine now. Thanks.'], [47.5, 'st', 'F', 'resolved'], [190, 'st', 'F', 'closed']] },
  { k: 't27', d: '2026-08-12', t: '12:20', q: 'facilities', cat: 'Furniture', pr: 'low', by: { officeStaff: ['Mary', 'Joseph'] }, assign: 'Anita',
    subject: 'Sick room needs a second cot',
    desc: 'School nurse Mary Joseph requests a second cot for the sick room. On some days two children need to lie down at the same time.',
    flow: [[6, 'msg', 'P', 'Approved — please get two quotes.'], [48, 'note', 'F', 'Anita ma’am has the quotes; order placed with Nilkamal.'], [48.1, 'st', 'F', 'in_progress'], [160, 'note', 'F', 'Cot delivered and placed in the sick room.'], [160.2, 'st', 'F', 'resolved'], [330, 'st', 'F', 'closed']] },
  { k: 't28', d: '2026-08-26', t: '08:15', q: 'transport', cat: 'Safety concern', pr: 'high', by: { p: 'L7m' }, assign: 'P',
    subject: 'Route 2 driver using his phone while driving',
    desc: 'This morning I saw the Route 2 driver talking on his phone while driving with the children on board. Please take action.',
    flow: [[0.3, 'msg', 'P', 'Thank you for alerting me. This is not acceptable. I am looking into it right away.'], [0.4, 'st', 'P', 'in_progress'], [4, 'note', 'P', 'CCTV checked with Naveen: the driver was on the phone for about two minutes near Arekere. Written warning issued.'], [5.2, 'msg', 'P', 'We checked the bus camera and the driver has been given a written warning. The transport in-charge will ride Route 2 for the rest of the week.'], [5.5, 'msg', 'R', 'Thank you for the quick action, madam.'], [6, 'st', 'P', 'resolved'], [160, 'st', 'P', 'closed']] },
  { k: 't29', d: '2026-09-03', t: '20:30', q: 'general', cat: 'Information request', pr: 'low', by: { p: 'L8m' }, assign: 'F',
    subject: 'Half-yearly exam timetable for Nursery',
    desc: 'Is there a half-yearly exam for Nursery? We could not find a timetable for our class.',
    flow: [[13, 'msg', 'F', 'Nursery and LKG do not write the half-yearly exams. Classes run as usual, and the teachers do an activity-based assessment.'], [13.1, 'st', 'F', 'resolved'], [190, 'st', 'F', 'closed']] },
  { k: 't30', d: '2026-09-18', t: '09:30', q: 'academics', cat: 'Syllabus & books', pr: 'medium', by: { staff: 'T' }, assign: 'P',
    subject: 'Four maths workbooks short for Grade 5 A',
    desc: 'Four maths workbooks short for Grade 5 A — two new admissions and two damaged copies.',
    flow: [[5, 'msg', 'P', 'The store has asked the publisher for more copies. I will update you.'], [5.1, 'st', 'P', 'waiting'], [400, 'msg', 'P', 'Copies received at the store — please collect four.'], [401, 'msg', 'R', 'Collected, thank you ma’am.'], [401.5, 'st', 'P', 'resolved'], [520, 'st', 'P', 'closed']] },
  { k: 't31', d: '2026-09-25', t: '19:50', q: 'academics', cat: 'Marks & report card', pr: 'medium', by: { p: 'L3m' }, assign: 'T',
    subject: "Child's name misspelt on the report card",
    desc: "My child's surname is misspelt on the half-yearly report card. Please correct it before the PTM.",
    flow: [[2, 'msg', 'T', 'Corrected in the student record; the report card will be printed with the correct spelling.'], [2.1, 'st', 'T', 'resolved'], [330, 'msg', 'R', 'Thank you ma’am, but the hall ticket for the unit test also has the old spelling. Can that be corrected too?'], [334, 'note', 'T', 'Hall tickets are printed from the exam module snapshot — asked the office to regenerate them.']] },
  { k: 't32', d: '2026-10-06', t: '20:10', q: 'academics', cat: 'Marks & report card', pr: 'medium', by: { p: 'L1f' }, assign: 'T',
    subject: 'Half-yearly science marks lower than the answer sheet',
    desc: 'The science marks on the portal are 34, but the answer sheet that came home shows 37.',
    flow: [[1.5, 'msg', 'T', 'Thank you sir. I am checking with the science teacher, Mr. Pillai, and will get back to you after the vacation.'], [1.6, 'st', 'T', 'in_progress'], [13, 'note', 'T', 'Mr. Pillai is on leave till 26 Oct; will re-total the paper then.']] },
  { k: 't33', d: '2026-10-08', t: '10:30', q: 'fees', cat: 'Online payment failed', pr: 'medium', by: { office: { fam: 'N7', rel: 'father', year: 'current' } }, assign: 'A',
    subject: 'Card convenience fee charged twice',
    desc: 'Parent says the card convenience fee of ₹245 was charged twice for the Term 2 payment on 5 October.',
    flow: [[0.5, 'msg', 'A', 'Please ask the parent for the bank statement page showing both debits; I will take it up with the gateway.'], [0.6, 'st', 'A', 'waiting'], [26, 'note', 'F', 'Called the parent twice — he will send the statement after the vacation.']] },
  { k: 't34', d: '2026-10-12', t: '11:40', q: 'it_support', cat: 'Device or printer', pr: 'medium', by: { staff: 'F' }, assign: 'Anil',
    subject: 'Visitor management tablet is not printing passes',
    desc: 'Visitor management tablet is not printing visitor passes since this morning. The printer shows as offline.',
    flow: [[3, 'msg', 'P', 'Anil sir will look at it after the vacation. Please use the manual visitor register till then.'], [3.1, 'st', 'P', 'acknowledged']] },
  { k: 't35', d: '2026-10-14', t: '07:50', q: 'transport', cat: 'Route or stop change', pr: 'high', by: { p: 'L5m' }, assign: 'Naveen',
    subject: 'Bus not coming into our lane after metro barricading',
    desc: 'Since the metro barricading near Jayadeva, the Route 3 bus is not coming into our lane. The children have to walk 600 metres along the main road.',
    flow: [[1.2, 'msg', 'F', 'Good morning ma’am, we have informed the transport in-charge. He will check an alternate stop today.'], [1.3, 'st', 'F', 'acknowledged'], [6, 'note', 'F', 'Naveen sir suggests a temporary stop at the 4th Cross junction; needs the principal’s approval.'], [6.1, 'st', 'F', 'in_progress'], [9, 'msg', 'P', 'From Monday 26 October the bus will stop at the 4th Cross junction until the barricading is removed. We will keep this open till then.'], [9.5, 'msg', 'R', 'Thank you. 4th Cross is much better.']] },
  { k: 't36', d: '2026-10-26', t: '08:30', q: 'facilities', cat: 'Classroom', pr: 'medium', by: { staff: 'T' }, assign: 'Anita',
    subject: 'Grade 5 A window latch is broken',
    desc: 'Grade 5 A window latch is broken — rain water comes in on the children near the window.',
    flow: [[1, 'msg', 'F', 'Informed Anita ma’am; the carpenter is booked for Monday 2 November.'], [1.1, 'st', 'F', 'acknowledged']] },
  { k: 't37', d: '2026-10-27', t: '09:20', q: 'academics', cat: 'Homework & assignments', pr: 'low', by: { office: { fam: 'N8', rel: 'mother', cls: 'Grade 3', year: 'current' } }, assign: 'P',
    subject: 'Too much holiday homework for Grade 3',
    desc: 'Mother of a Grade 3 child says the Dasara holiday homework took more than two hours a day and the child could not finish it.',
    flow: [[5, 'msg', 'P', 'Shared with the Grade 3 class teachers. We will review the holiday homework load at the next staff meeting.'], [5.1, 'st', 'P', 'acknowledged']] },
  { k: 't38', d: '2026-10-28', t: '19:30', q: 'general', cat: 'Complaint', pr: 'low', by: { p: 'L9m' }, assign: null,
    subject: 'Canteen serving oily snacks every day',
    desc: 'My child says the canteen serves samosas and bajji almost every day. Can healthier snacks be included?', flow: [] },
  { k: 't39', d: '2026-10-29', t: '11:15', q: 'hr', cat: 'Service certificate', pr: 'low', by: { officeStaff: ['Mohammed', 'Rafiq'] }, assign: 'Anita',
    subject: 'Salary certificate needed for a bank loan',
    desc: 'Driver Mohammed Rafiq needs a salary certificate for a two-wheeler loan from Canara Bank.',
    flow: [[4, 'msg', 'P', 'Anita ma’am will prepare it; I will sign on Monday.'], [4.1, 'st', 'P', 'acknowledged']] },
  { k: 't41', d: '2026-10-31', t: '08:15', q: 'general', cat: 'Information request', pr: 'low', by: { p: 'SPm' }, assign: 'F',
    subject: 'Spelling of my daughter’s name in the CBSE registration list',
    desc: 'In the Grade 10 CBSE registration list shared for checking, my daughter’s surname is spelt “Pande”. It should be “Pandey”, as on her birth certificate. Please correct it before the list is submitted.',
    flow: [[1.5, 'msg', 'F', 'Thank you sir. Forwarded to the exam cell — the correction will be made before the list of candidates is uploaded.'], [1.6, 'st', 'F', 'in_progress']] },
  { k: 't40', d: '2026-10-30', t: '20:45', q: 'fees', cat: 'Challan or receipt', pr: 'medium', by: { p: 'L10m' }, assign: null,
    subject: 'Fee structure letter for company reimbursement',
    desc: 'My company reimburses school fees. Could you issue a letter with the 2026-27 fee structure on the school letterhead?', flow: [] },
];

function pickOfficeFamily(spec) {
  S.officeFam = S.officeFam ?? {};
  if (S.officeFam[spec.fam]) return S.officeFam[spec.fam];
  const used = new Set(Object.values(S.officeFam).map((f) => f.key));
  const loginFams = new Set(Object.values(S.portal).map((f) => f.key));
  const list = S.families.filter((f) => !loginFams.has(f.key) && !used.has(f.key) && f[spec.rel] && f.rowsIn(spec.year).some((r) => r.status === 'active' && (!spec.cls || r.class_name === spec.cls)));
  const fam = list[Math.floor(chance(`office:${spec.fam}`) * list.length)];
  S.officeFam[spec.fam] = fam;
  return fam;
}

async function ensureHelpdesk() {
  banner('helpdesk');
  await put('ticket_queue_members', queueSeats());
  console.log('✓ queue rosters');

  const statusOf = new Map(S.statuses.map((s) => [s.slug, s]));
  const terminal = (slug) => statusOf.get(slug)?.is_terminal ?? false;
  const floor = (slug) => statusOf.get(slug)?.progress_floor ?? 0;
  const bells = [];
  let made = 0;
  let kept = 0;

  /*
   * Numbers. The allocator labels a ticket with the year that is active when it
   * is raised (school_session_token), so last year's tickets carried last
   * year's label. Raising them today would stamp 2026-27 on a 2025 ticket, so
   * each is given the number it would have been given then, in date order —
   * the trigger keeps a number it is handed.
   */
  const ordered = [...TICKETS].sort((x, y) => T(x.d, x.t).localeCompare(T(y.d, y.t)));
  const seq = { past: 0, current: 0 };
  for (const spec of ordered) {
    const y = yearOf(spec.d);
    const name = ctx[y].session.name; // '2025-2026'
    spec._no = `TKT-${name.slice(0, 4)}-${name.slice(7, 9)}-${String(++seq[y]).padStart(4, '0')}`;
    spec._digest = createHash('sha1').update(JSON.stringify({ ...spec, _digest: undefined })).digest('hex').slice(0, 10);
  }
  const plans = [];

  for (const spec of ordered) {
    const id = uid(`tkt:${spec.k}`);
    const created = notAfterEnd(T(spec.d, spec.t), spec.k);
    const year = yearOf(spec.d);
    const queue = S.queues.find((x) => x.code === spec.q);
    const cat = S.categories.find((c) => c.queue_id === queue.id && c.name === spec.cat);
    if (!cat) throw new Error(`${spec.k}: category ${spec.cat} not in ${spec.q}`);
    const policy = S.sla.find((p) => p.queue_id === queue.id && p.priority === spec.pr);

    // Who raised it.
    let raisedBy;
    let raisedAs;
    let student = null;
    let guardian = null;
    let staffRow = null;
    let contact = { name: null, phone: null, email: null };
    if (spec.by.p) {
      const login = S.loginKeys[spec.by.p];
      if (!login?.profileId) throw new Error(`${spec.k}: ${spec.by.p} has no login`);
      if (login.on > spec.d) throw new Error(`${spec.k}: ${spec.by.p} had no login on ${spec.d}`);
      raisedBy = login.profileId;
      raisedAs = 'parent';
      guardian = login.guardian;
      const kids = login.fam.rowsIn(year).filter((r) => activeOn(r, spec.d));
      student = kids[kids.length - 1] ?? login.fam.rowsIn(year)[0];
      contact = { name: guardian.full_name, phone: guardian.phone, email: guardian.email };
    } else if (spec.by.office) {
      const fam = pickOfficeFamily(spec.by.office);
      raisedBy = S.who.F.profile;
      raisedAs = 'office';
      guardian = fam[spec.by.office.rel];
      student = fam.rowsIn(spec.by.office.year).find((r) => r.status === 'active' && (!spec.by.office.cls || r.class_name === spec.by.office.cls));
      contact = { name: guardian.full_name, phone: guardian.phone, email: guardian.email };
    } else if (spec.by.staff) {
      raisedBy = S.who[spec.by.staff].profile;
      raisedAs = 'staff';
      staffRow = S.who[spec.by.staff].staff;
    } else {
      raisedBy = S.who.F.profile;
      raisedAs = 'office';
      staffRow = S.staffByName(spec.by.officeStaff[0], spec.by.officeStaff[1]);
      contact = { name: `${staffRow.first_name} ${staffRow.last_name}`, phone: staffRow.phone ?? null, email: null };
    }
    const profileOf = (actor) => (actor === 'R' ? raisedBy : S.who[actor].profile);
    const assignee = spec.assign
      ? ['P', 'T', 'A', 'F'].includes(spec.assign)
        ? S.who[spec.assign].staff
        : S.staffByName(spec.assign, { Naveen: 'Shetty', Anita: 'Joshi', Anil: 'Kamath' }[spec.assign])
      : null;

    // Walk the flow once to know the trail and the final state.
    const flow = spec.flow.map(([h, type, actor, payload]) => ({ at: plus(created, h * 60), type, actor, author: profileOf(actor), payload }));
    for (const e of flow) notAfterEnd(e.at, `${spec.k} event`);
    const history = [{ from: null, to: 'new', by: raisedBy, at: created }];
    const activity = [{ action: 'ticket.created', changes: { priority: spec.pr, queue_id: queue.id, raised_as: raisedAs, status: 'new' }, by: raisedBy, at: created }];
    let status = 'new';
    let progress = 0;
    let firstResponse = null;
    let resolvedAt = null;
    let closedAt = null;
    let reopened = 0;
    let assignedTo = null;
    const messages = [];
    const notes = [];

    const setStatus = (to, by, at) => {
      if (to === status) return;
      const from = status;
      history.push({ from, to, by, at });
      activity.push({ action: 'ticket.status_changed', changes: { from, to }, by, at });
      if (terminal(to)) {
        if (!resolvedAt) resolvedAt = at;
        closedAt = at;
        if (progress !== 100) activity.push({ action: 'ticket.progress_changed', changes: { from: progress, to: 100 }, by, at });
        progress = 100;
      } else {
        if (terminal(from)) {
          resolvedAt = null;
          closedAt = null;
          reopened++;
          const p = progress >= 100 ? 50 : progress;
          if (p !== progress) activity.push({ action: 'ticket.progress_changed', changes: { from: progress, to: p }, by, at });
          progress = p;
        }
        const f = Math.max(progress, floor(to));
        if (f !== progress) activity.push({ action: 'ticket.progress_changed', changes: { from: progress, to: f }, by, at });
        progress = f;
      }
      status = to;
    };
    const claim = (by, at, viaReply) => {
      if (assignedTo || !assignee) return;
      assignedTo = assignee.id;
      if (viaReply) activity.push({ action: 'ticket.claimed_by_reply', changes: { to: assignee.id }, by, at });
      else activity.push({ action: 'ticket.assigned', changes: { from: null, to: assignee.id }, by, at });
    };

    // An office raise names its owner at once; otherwise the first move by the
    // owner (or the desk triaging) assigns it.
    if (raisedAs === 'office' && assignee) claim(raisedBy, plus(created, 0.2), false);
    for (const e of flow) {
      if (e.type === 'msg') {
        messages.push(e);
        activity.push({ action: 'ticket.message_posted', changes: {}, by: e.author, at: e.at });
        if (e.author !== raisedBy) {
          if (!firstResponse) firstResponse = e.at;
          if (!assignedTo && assignee && S.who[e.actor]?.staff.id === assignee.id) claim(e.author, e.at, true);
        } else if (terminal(status)) {
          // The raiser answering a finished ticket reopens it (0547 trigger).
          activity.push({ action: 'ticket.reopened_by_reply', changes: { from: status, to: 'reopened' }, by: e.author, at: e.at });
          setStatus('reopened', e.author, e.at);
        }
      } else if (e.type === 'note') {
        notes.push(e);
        activity.push({ action: 'ticket.note_added', changes: {}, by: e.author, at: e.at });
        claim(e.author, plus(e.at, -0.5), false);
      } else {
        claim(e.author, plus(e.at, -0.3), false);
        setStatus(e.payload, e.author, e.at);
      }
    }
    if (!spec.flow.length && assignee) claim(S.who.P.profile, plus(created, 30), false);

    spec._id = id;
    const tag = `tkt:${spec.k}:${spec._digest}`;
    plans.push({ spec, id, tag, created, year, queue, cat, policy, raisedBy, raisedAs, student, guardian, staffRow, contact, history, activity, messages, notes,
      final: { status, progress, assigned_to: assignedTo, first_responded_at: firstResponse, resolved_at: resolvedAt, reopened_count: reopened,
        response_due_at: policy ? plus(created, policy.response_minutes) : null,
        resolution_due_at: policy ? plus(created, policy.resolution_minutes) : null },
      closedAt, terminalNow: terminal(status) });
  }

  // Which are already built exactly as written (their curated trail's last row
  // carries this version's digest)? The rest are taken down first, all of them,
  // so no number is held by a stale row while its new owner is inserted.
  const stale = [];
  for (const p of plans) {
    if (await exists('ticket_activity_logs', uid(`${p.tag}:a:${p.activity.length - 1}`))) {
      kept++;
      p.keep = true;
    } else if (await exists('tickets', p.id)) stale.push(p);
  }
  for (const p of stale) {
    for (const t of ['ticket_messages', 'ticket_internal_notes', 'ticket_status_history', 'ticket_activity_logs']) {
      await q(`clear ${t} ${p.spec.k}`, () => db.from(t).delete().eq('school_id', sid).eq('ticket_id', p.id));
    }
    await q(`clear ticket ${p.spec.k}`, () => db.from('tickets').delete().eq('school_id', sid).eq('id', p.id));
  }

  for (const p of plans.filter((x) => !x.keep)) {
    const { spec, id, created, year, queue, cat, raisedBy, raisedAs, student, guardian, staffRow, contact, history, activity, messages, notes, final, closedAt } = p;
    await q(`raise ${spec.k}`, () =>
      db.from('tickets').insert({
        id, school_id: sid, ticket_no: spec._no, subject: spec.subject, description: spec.desc, queue_id: queue.id, category_id: cat.id, priority: spec.pr,
        status: 'new', progress: 0, raised_by: raisedBy, raised_as: raisedAs, student_id: student?.id ?? null, guardian_id: guardian?.id ?? null,
        staff_id: staffRow?.id ?? null, contact_name: contact.name, contact_phone: contact.phone, contact_email: contact.email,
        academic_session_id: ctx[year].session.id, created_at: created,
      }),
    );
    if (messages.length) {
      await q(`messages ${spec.k}`, () =>
        db.from('ticket_messages').insert(messages.map((m, i) => ({ id: uid(`${p.tag}:m:${i}`), school_id: sid, ticket_id: id, author_id: m.author, body: m.payload, created_at: m.at }))),
      );
    }
    if (notes.length) {
      await q(`notes ${spec.k}`, () =>
        db.from('ticket_internal_notes').insert(notes.map((n, i) => ({ id: uid(`${p.tag}:n:${i}`), school_id: sid, ticket_id: id, author_id: n.author, body: n.payload, created_at: n.at }))),
      );
    }
    // The final state. Due dates as the trigger would have set them on the day
    // it was raised (it uses now(), so they are rewritten here).
    await q(`settle ${spec.k}`, () => db.from('tickets').update(final).eq('id', id).eq('school_id', sid));
    // Moving into a terminal status stamps closed_at = now(); put the real one back.
    if (p.terminalNow) await q(`closed_at ${spec.k}`, () => db.from('tickets').update({ closed_at: closedAt }).eq('id', id).eq('school_id', sid));

    // Replace the trail the triggers wrote (stamped with today's clock) with
    // the one this ticket actually had.
    await q(`trail ${spec.k}`, () => db.from('ticket_status_history').delete().eq('school_id', sid).eq('ticket_id', id));
    await q(`activity ${spec.k}`, () => db.from('ticket_activity_logs').delete().eq('school_id', sid).eq('ticket_id', id));
    await q(`history ${spec.k}`, () =>
      db.from('ticket_status_history').insert(history.map((h, i) => ({ id: uid(`${p.tag}:h:${i}`), school_id: sid, ticket_id: id, from_status: h.from, to_status: h.to, changed_by: h.by, created_at: h.at }))),
    );
    await q(`activity insert ${spec.k}`, () =>
      db.from('ticket_activity_logs').insert(activity.map((a, i) => ({ id: uid(`${p.tag}:a:${i}`), school_id: sid, ticket_id: id, action: a.action, changes: a.changes, actor_id: a.by, created_at: a.at }))),
    );
    made++;
  }

  // Ticket numbers, now that the allocator has issued them.
  const tickets = await q('ticket numbers', () => db.from('tickets').select('id, ticket_no, raised_by, raised_as, status, assigned_to').eq('school_id', sid));
  const byId = new Map(tickets.map((t) => [t.id, t]));
  const loginStaffProfile = new Map(Object.values(S.who).map((w) => [w.staff.id, w.profile]));

  // The bell, as notify.ts rings it.
  for (const spec of TICKETS) {
    const t = byId.get(spec._id);
    if (!t) continue;
    const created = T(spec.d, spec.t);
    const family = t.raised_as === 'parent';
    const link = family ? `/parent/helpdesk/${t.id}` : `/helpdesk/${t.id}`;
    const ring = (key, userId, at, title, body, kind = 'info', href = `/helpdesk/${t.id}`) => {
      if (!userId || lt(END, at)) return;
      const recent = !lt(at, T('2026-10-26', '00:00'));
      const read = !recent ? chance(`tbell:${key}`) < 0.95 : chance(`tbell:${key}`) < 0.35;
      bells.push({
        id: uid(`tbell:${spec.k}:${spec._digest}:${key}`), school_id: sid, user_id: userId, title, body: body.slice(0, 500), kind, category: 'helpdesk', link: href,
        entity_type: 'tickets', entity_id: t.id, actor_id: null, created_at: at, academic_session_id: sessionOf(spec.d),
        read_at: read ? plus(at, 10 + Math.floor(chance(`tbellt:${key}`) * 600)) : null,
      });
    };
    const owner = spec.assign && ['P', 'T', 'A', 'F'].includes(spec.assign) ? S.who[spec.assign].profile : null;
    if (owner && t.raised_as === 'office' && owner !== t.raised_by) ring('raised', owner, plus(created, 0.2), `Ticket ${t.ticket_no} is yours`, spec.subject);
    else for (const ear of QUEUE_EARS[spec.q]) if (S.who[ear].profile !== t.raised_by) ring(`raised:${ear}`, S.who[ear].profile, plus(created, 0.2), `New ticket ${t.ticket_no}`, spec.subject);
    spec.flow.forEach(([h, type, actor, payload], i) => {
      const at = plus(created, h * 60 + 0.2);
      const author = actor === 'R' ? t.raised_by : S.who[actor].profile;
      if (type === 'msg') {
        if (author !== t.raised_by) ring(`m${i}`, t.raised_by, at, `Reply on ticket ${t.ticket_no}`, payload, 'info', link);
        else {
          const target = (t.assigned_to && loginStaffProfile.get(t.assigned_to)) || null;
          const ears = target ? [target] : QUEUE_EARS[spec.q].map((e) => S.who[e].profile);
          ears.filter((p) => p !== author).forEach((p, j) => ring(`m${i}:${j}`, p, at, `Reply on ticket ${t.ticket_no}`, payload));
        }
      } else if (type === 'st' && author !== t.raised_by) {
        const name = S.statuses.find((s) => s.slug === payload)?.name ?? payload;
        ring(`s${i}`, t.raised_by, at, `Ticket ${t.ticket_no} is now ${name}`, '', terminal(payload) ? 'success' : 'info', link);
      }
    });
  }
  const keepBells = new Set(bells.map((b) => b.id));
  const oldBells = await q('old helpdesk bells', () =>
    db.from('notifications').select('id').eq('school_id', sid).eq('category', 'helpdesk').eq('entity_type', 'tickets').in('entity_id', TICKETS.map((x) => x._id)),
  );
  const drop = oldBells.map((b) => b.id).filter((x) => !keepBells.has(x));
  for (let i = 0; i < drop.length; i += 100) {
    await q('drop stale helpdesk bells', () => db.from('notifications').delete().eq('school_id', sid).in('id', drop.slice(i, i + 100)));
  }
  await put('notifications', bells, { chunk: 300 });
  console.log(`✓ ${TICKETS.length} tickets (${made} built, ${kept} already there), ${bells.length} helpdesk bell entries`);
  S.ticketsByKey = Object.fromEntries(TICKETS.map((s) => [s.k, byId.get(s._id)]));
}

/* -------------------------------------------------------------------------- */
/* 6. Chat                                                                     */
/* -------------------------------------------------------------------------- */

function chatScript() {
  const kid = (tag, i = 0) => {
    const fam = S.portal[tag];
    const row = fam.rowsIn('current')[i] ?? fam.rowsIn('past')[i];
    return row;
  };
  const he = (st) => (st.gender === 'F' ? 'she' : 'he');
  const him = (st) => (st.gender === 'F' ? 'her' : 'him');
  const his = (st) => (st.gender === 'F' ? 'her' : 'his');
  const child = (st) => (st.gender === 'F' ? 'daughter' : 'son');
  const first = (name) => name.split(' ')[0];
  const k1 = kid('L1');
  const k2 = kid('L2');
  const k3 = kid('L3');
  const k4 = kid('L4');
  const k5a = kid('L5', 0);
  const k5b = kid('L5', 1);
  const k8 = kid('L8');
  const m1 = first(S.portal.L1.mother.full_name);
  const tMention = `@[${S.who.T.name}](${S.who.T.profile})`;
  const fMention = `@[${S.who.F.name}](${S.who.F.profile})`;

  return [
    { key: 'dm:T:L1m', kind: 'dm', members: ['T', 'L1m'], msgs: [
      ['2025-08-06', '19:42', 'L1m', `Good evening ma'am, this is ${k1.first_name}'s mother. We just got the portal login — thank you!`],
      ['2025-08-06', '20:15', 'T', `Welcome ${m1}! You can message me here for anything about ${k1.first_name}.`],
      ['2025-08-21', '07:10', 'L1m', `Ma'am, ${k1.first_name} has had fever since last night, so ${he(k1)} won't come today. I have applied for leave on the portal.`],
      ['2025-08-21', '08:05', 'T', `Thank you for letting me know. Get well soon, ${k1.first_name}! I'll ask a classmate to share today's notes.`],
      ['2025-09-10', '18:30', 'L1m', `Ma'am, in the maths homework on page 42, the answer to question 5 in the book looks wrong. Should ${he(k1)} follow the book?`],
      ['2025-09-10', '19:02', 'T', "Good catch — it's a printing error. The answer is 3/8. I'll tell the class tomorrow.", { star: 'L1m' }],
      ['2025-11-06', '17:20', 'L1m', `Thank you for the PTM feedback, ma'am. We'll work on ${his(k1)} handwriting at home.`],
      ['2025-11-06', '17:45', 'T', 'Sure. Ten minutes of copy-writing every day will help a lot.'],
      ['2026-01-20', '20:10', 'L1m', 'Is there an Annual Day rehearsal on Saturday too?'],
      ['2026-01-20', '20:31', 'T', `Yes, Saturday 9 to 11 am. Please send ${him(k1)} with a snack.`],
      ['2026-03-28', '13:05', 'L1m', `Thank you for a wonderful year, ma'am 🙏 ${k1.first_name} is so happy you will be ${his(k1)} class teacher again in Grade 5!`, { react: ['T', '❤️'] }],
      ['2026-03-28', '13:20', 'T', "That's lovely to hear! See you in June 😊"],
      ['2026-06-17', '07:55', 'L1m', "Good morning ma'am, the EVS textbook is still not available at the store."],
      ['2026-06-17', '09:10', 'T', `I've informed the office. Copies are expected by Friday; till then ${he(k1)} can use the PDF I shared.`],
      ['2026-09-08', '18:40', 'L1m', "Ma'am, could you share the half-yearly maths portion again? The diary page got torn."],
      ['2026-09-08', '19:05', 'T', "Chapters 1 to 6, except 'Patterns'. A revision worksheet will be sent tomorrow."],
      ['2026-10-10', '13:15', 'L1m', 'Thanks for your time at the PTM today.'],
      ['2026-10-10', '13:40', 'T', `My pleasure. ${k1.first_name} has improved a lot in fractions 👍`, { react: ['L1m', '🙏'] }],
    ] },
    { key: 'dm:T:L2f', kind: 'dm', members: ['T', 'L2f'], unread: { T: 2 }, msgs: [
      ['2025-08-12', '21:05', 'L2f', `Ma'am, ${k2.first_name} forgot ${his(k2)} water bottle in class today. Blue Milton bottle.`],
      ['2025-08-13', '08:20', 'T', `Found it, it's with me. ${k2.first_name} can collect it in the first period.`],
      ['2025-12-09', '07:30', 'L2f', `${k2.first_name} has a dental appointment at 11 today. I'll pick ${him(k2)} up at 10:45 from the office.`],
      ['2025-12-09', '07:52', 'T', 'Noted. Please sign the gate-pass register at the front office.'],
      ['2026-07-02', '19:15', 'L2f', "Ma'am, is the Maths Olympiad registration open for Grade 5?"],
      ['2026-07-03', '08:40', 'T', 'Yes, the notice will go out soon. The registration fee is ₹125.'],
      ['2026-08-08', '20:00', 'L2f', `Paid the olympiad fee, ma'am. Sending the receipt with ${k2.first_name} on Monday.`],
      ['2026-08-09', '07:30', 'T', 'Reminder: Maths Olympiad registration closes tomorrow. Please send the form if not done already.', { scheduled: true }],
      ['2026-08-09', '08:10', 'L2f', "Thanks ma'am, already done 👍"],
      ['2026-10-29', '20:10', 'L2f', "Ma'am, can you also add me to the class WhatsApp group? Other parents said there is one.", { flag: ['whatsapp group'], reportOpen: true }],
      ['2026-10-30', '18:20', 'L2f', `And will there be a class party on Children's Day? ${k2.first_name} wants to know what to bring.`],
    ] },
    { key: 'dm:T:L3m', kind: 'dm', members: ['T', 'L3m'], msgs: [
      ['2025-08-04', '16:30', 'L3m', `Hello ma'am, I'm ${k3.first_name}'s mother. ${k3.first_name} is finding long division difficult.`],
      ['2025-08-04', '17:10', 'T', `Thanks for telling me. I'll give ${him(k3)} some extra practice sheets this week.`],
      ['2025-08-18', '18:00', 'L3m', 'The worksheets are helping, thank you!'],
      ['2026-02-12', '19:30', 'L3m', `Ma'am, can we meet before the annual exams to discuss ${his(k3)} preparation?`],
      ['2026-02-13', '08:15', 'T', `Yes, Saturday at 11 am after class. I'll keep ${his(k3)} test papers ready.`],
      ['2026-09-21', '20:45', 'L3m', `Ma'am, can you take tuition for ${k3.first_name} at home on weekends? Please share your personal number, it's easier on WhatsApp.`, { flag: ['tuition', 'personal number'], reportDismissed: true }],
      ['2026-09-22', '07:50', 'T', `I'm sorry, teachers may not give private classes to their own students. I'm happy to help ${him(k3)} in the remedial period on Wednesdays — and you can message me here any time.`],
      ['2026-09-22', '08:30', 'L3m', `Understood ma'am, thank you. We'll send ${him(k3)} for the remedial class.`],
      ['2026-10-06', '18:00', 'L3m', `${k3.first_name} says ${he(k3)} lost 2 marks for not writing units. Is that correct?`],
      ['2026-10-06', '18:40', 'T', "Yes, units carry half a mark each in the marking scheme. I've explained it in class."],
    ] },
    { key: 'dm:T:L4m', kind: 'dm', members: ['T', 'L4m'], unread: { T: 2 }, msgs: [
      ['2025-09-03', '07:05', 'L4m', `Good morning ma'am, ${k4.first_name} has a mild cough, please let ${him(k4)} sit away from the fan.`],
      ['2025-09-03', '07:40', 'T', 'Sure, will do.'],
      ['2026-01-29', '21:10', 'L4m', "Ma'am, what colour socks for the Annual Day dance?"],
      ['2026-01-29', '21:30', 'T', 'White socks and black shoes. The costume will be given on Friday.'],
      ['2026-08-27', '19:00', 'L4m', `Ma'am, ${k4.first_name} was upset today about being moved to the back bench. Is there an issue?`],
      ['2026-08-28', '08:00', 'T', `No issue at all — we rotate seats every month so everyone gets a turn in front. ${k4.first_name} will be back in the second row next month.`],
      ['2026-10-30', '19:40', 'L4m', `Ma'am, ${k4.first_name} needs the science notes for chapter 7, ${he(k4)} was absent on Wednesday.`],
      ['2026-10-30', '19:41', 'L4m', 'Can you please share them here?'],
    ] },
    { key: 'dm:T:L4f', kind: 'dm', members: ['T', 'L4f'], msgs: [
      ['2026-10-12', '21:30', 'L4f', `Ma'am, ${k4.first_name} got 31 out of 50 in maths. At the PTM you said ${he(k4)} is doing well. This is very unprofessional. You are deliberately cutting marks and targeting my ${child(k4)}.`, { reportBy: 'T' }],
      ['2026-10-13', '07:40', 'T', "Sir, I understand your concern. I'd be glad to go through the answer sheet with you. The principal and I are available on Thursday at 2:30 pm."],
      ['2026-10-15', '15:10', 'L4f', "Met the principal today. Sorry for my message, ma'am — I was upset."],
      ['2026-10-15', '15:30', 'T', `No problem at all, sir. Let's work together for ${k4.first_name}.`],
    ] },
    { key: 'dm:P:L5f', kind: 'dm', members: ['P', 'L5f'], msgs: [
      ['2025-09-25', '18:10', 'L5f', `Good evening madam. My two children study here (${k5a.first_name} and ${k5b.first_name}). The sibling concession was not applied to the Term 2 fee.`],
      ['2025-09-26', '09:30', 'P', "Good morning. Thank you for writing. I've asked the accounts team to check — please also raise it on the help desk so it is tracked."],
      ['2025-09-26', '10:05', 'L5f', 'Done madam, I have raised a request.'],
      ['2025-10-01', '16:00', 'P', 'The concession has been applied and the excess adjusted against Term 3. Accounts will share a revised receipt.'],
      ['2025-10-01', '16:20', 'L5f', 'Thank you madam 🙏'],
      ['2026-07-04', '18:30', 'L5f', `Madam, will the school start football coaching this year? ${k5b.first_name} is very keen.`],
      ['2026-07-06', '09:15', 'P', 'Yes, our sports coach will start after-school football for Grades 5 to 8 from August. Details will come in a notice.'],
    ] },
    { key: 'dm:P:L7m', kind: 'dm', members: ['P', 'L7m'], msgs: [
      ['2026-08-26', '08:10', 'L7m', 'Madam, I saw the Route 2 driver using his phone while driving this morning. Very worrying.'],
      ['2026-08-26', '08:25', 'P', "Thank you for alerting me. This is unacceptable — I'm looking into it right away and will call you today."],
      ['2026-08-26', '13:30', 'P', 'We checked the bus camera and spoke to the driver. He has been given a written warning, and the transport in-charge will ride Route 2 this week.'],
      ['2026-08-26', '13:45', 'L7m', 'Thank you for the quick action, madam.'],
      ['2026-09-30', '19:20', 'L7m', 'Madam, will there be extra classes for Grade 10 before the pre-boards?'],
      ['2026-10-01', '08:50', 'P', 'Yes, from 3 November, 2:30 to 3:30 pm on weekdays for maths and science. A notice will be sent.'],
    ] },
    { key: 'dm:F:L8m', kind: 'dm', members: ['F', 'L8m'], msgs: [
      ['2026-08-07', '11:30', 'L8m', `Hello, we got the portal login. Where do we collect the ID card for ${k8.first_name}?`],
      ['2026-08-07', '11:45', 'F', 'Hello! ID cards for new admissions are ready at the front office. You can collect them between 9 am and 1 pm.'],
      ['2026-08-07', '11:47', 'F', 'Please bring the admission receipt.'],
      ['2026-08-10', '10:05', 'L8m', `Collected, thank you. Also, which day is library day for ${k8.class_name}?`],
      ['2026-08-10', '10:20', 'F', `${k8.class_name} ${k8.section} has library on Thursdays.`],
      ['2026-10-08', '12:15', 'L8m', 'Is the school open on 10 October for the PTM?'],
      ['2026-10-08', '12:30', 'F', `Yes, the PTM is from 9 am to 12:30 pm. ${k8.class_name} parents can come any time in that window.`],
    ] },
    { key: 'dm:A:L10f', kind: 'dm', members: ['A', 'L10f'], msgs: [
      ['2026-07-02', '17:40', 'L10f', 'Hi, I paid the Term 1 fee twice by UPI by mistake on 30 June. Please help.'],
      ['2026-07-03', '10:15', 'A', 'Good morning sir. I can see both payments. I have raised a refund; it will be credited to the same account in 5 to 7 working days.'],
      ['2026-07-09', '18:05', 'L10f', 'Received the refund today. Thanks!'],
      ['2026-07-10', '09:00', 'A', 'Welcome sir. The refund receipt is on the portal under Fees.'],
    ] },
    { key: 'dm:P:T', kind: 'dm', members: ['P', 'T'], msgs: [
      ['2025-04-03', '08:05', 'P', 'Deepa, please send me the Grade 4 A timetable once it is final.'],
      ['2025-04-03', '09:40', 'T', "Sent to your email, ma'am."],
      ['2025-07-25', '15:10', 'P', 'Can you coordinate the Grade 4 PTM seating with Shalini tomorrow?'],
      ['2025-07-25', '15:22', 'T', "Yes ma'am, we'll set up rooms 11 and 12."],
      ['2025-11-17', '12:30', 'T', "Ma'am, I'd like to attend the CBSE maths workshop on 29 November. Can I apply for on-duty leave?"],
      ['2025-11-17', '13:05', 'P', 'Approved. Please arrange a substitute for your periods.'],
      ['2026-01-31', '21:15', 'P', 'Wonderful performance by Grade 4 today. Thank you for all the effort!', { react: ['T', '🙏'] }],
      ['2026-01-31', '21:40', 'T', "Thank you ma'am, the children loved it 😊"],
      ['2026-04-06', '10:00', 'P', 'You will continue with the same children as class teacher of Grade 5 A this year.'],
      ['2026-04-06', '10:12', 'T', "Thank you ma'am, happy to."],
      ['2026-09-15', '16:45', 'T', "Ma'am, the invigilation chart for 17 September has me in two rooms at the same time."],
      ['2026-09-15', '17:00', 'P', 'Thanks for flagging — corrected. You are in Room 14 only.', { edited: 4 }],
      ['2026-10-05', '12:35', 'P', "Deepa, I've sent the PTM notice back — please add the room number and the acknowledgement note."],
      ['2026-10-05', '13:55', 'T', "Done ma'am, resubmitted."],
      ['2026-10-13', '08:00', 'T', "Ma'am, I've reported a message from a Grade 5 A parent. Could we meet him together?"],
      ['2026-10-13', '08:20', 'P', "Yes, Thursday 2:30 pm in my office. I'll call him today."],
      ['2026-10-29', '16:10', 'P', 'Please send me the Grade 5 A list for the Science Exhibition by Monday.'],
      ['2026-10-29', '16:32', 'T', "Grade 5 isn't in the exhibition this year ma'am — only 6 to 9. Shall I send the Grade 5 science club list instead?"],
      ['2026-10-30', '09:05', 'P', 'Yes please, that will help.'],
    ] },
    { key: 'dm:A:F', kind: 'dm', members: ['A', 'F'], unread: { A: 1 }, msgs: [
      ['2025-06-02', '09:15', 'F', 'Srinivas sir, a parent at the counter says the online payment is debited but not showing.'],
      ['2025-06-02', '09:22', 'A', "Ask them to raise it on the help desk with the UPI reference. I'll check with the bank."],
      ['2026-01-19', '11:40', 'F', 'A Grade 7 B parent needs duplicate receipts for income tax.'],
      ['2026-01-19', '11:55', 'A', "Please log it on the desk, I'll issue them today."],
      ['2026-04-10', '14:20', 'A', 'Swathi, please do not accept cash above ₹20,000 at the counter — only cheque, DD or online.'],
      ['2026-04-10', '14:25', 'F', 'Noted sir.'],
      ['2026-07-14', '12:20', 'A', 'The Term 2 fee SMS is approved and going out now. Expect calls this afternoon.'],
      ['2026-07-14', '12:22', 'F', 'Okay sir 👍'],
      ['2026-10-08', '10:30', 'F', 'A parent says the card convenience fee was charged twice. Logged on the desk.'],
      ['2026-10-08', '10:50', 'A', "Thanks, I've asked for the bank statement."],
      ['2026-10-30', '15:45', 'F', 'Sir, there are 6 receipts in the tray waiting for your signature.'],
    ] },
    { key: 'dm:P:A', kind: 'dm', members: ['P', 'A'], msgs: [
      ['2025-04-15', '17:30', 'P', 'Srinivas, how many families have paid Term 1 so far?'],
      ['2025-04-15', '17:45', 'A', "About 68%. A reminder SMS will go on 20 April to the rest."],
      ['2026-02-16', '09:40', 'A', "Ma'am, I'm sending the pending-fee reminder to the defaulters today, as discussed."],
      ['2026-02-16', '09:52', 'P', 'Okay. Please keep the tone polite and mention the admit cards.'],
      ['2026-08-20', '10:05', 'A', "Ma'am, the Term 2 overdue reminder is waiting for your approval."],
      ['2026-08-20', '10:30', 'P', 'Approved.'],
      ['2026-10-27', '12:00', 'P', 'Please share the Term 2 collection summary before the management meeting on Friday.'],
      ['2026-10-27', '15:20', 'A', "Sent to your email, ma'am. Collection is at 91%."],
    ] },
    { key: 'dm:T:F', kind: 'dm', members: ['T', 'F'], msgs: [
      ['2025-12-09', '07:55', 'T', 'Swathi, a Grade 4 A parent will collect their child at 10:45 for a dental appointment.'],
      ['2025-12-09', '08:01', 'F', "Okay ma'am, I'll call you when the parent arrives."],
      ['2026-06-17', '09:12', 'T', 'Swathi, can you check when the Grade 5 EVS books are expected at the store?'],
      ['2026-06-17', '10:30', 'F', "The vendor says Friday, ma'am."],
      ['2026-10-26', '08:20', 'T', 'The window latch in Grade 5 A is broken again — I have raised a ticket.'],
      ['2026-10-26', '08:35', 'F', "Noted ma'am, I've informed Anita ma'am."],
    ] },
    { key: 'dept:Academics', kind: 'synced', dept: 'Academics', members: ['P', 'T'], unread: { T: 1 }, msgs: [
      ['2025-06-02', '08:10', 'P', 'Welcome back, everyone! Staff meeting today at 2:30 pm in the AV room.'],
      ['2025-06-02', '08:25', 'T', "Noted ma'am."],
      ['2025-07-10', '15:00', 'P', 'Unit Test 1 question papers must reach the exam cell by Friday.'],
      ['2025-09-12', '14:20', 'P', `${tMention} please share the Grade 4 invigilation list by tomorrow.`, { mention: 'T' }],
      ['2025-09-12', '14:40', 'T', "Will do ma'am."],
      ['2025-12-05', '16:10', 'P', 'Sports Day house practice: please release students in the 7th period this week.'],
      ['2026-03-16', '12:00', 'P', "Annual exam marks entry closes on 23 March. Please don't wait for the last day 🙂"],
      ['2026-06-04', '08:30', 'P', 'Welcome to 2026-27! Orientation begins at 9 am in the AV room.'],
      ['2026-07-08', '15:30', 'T', "Ma'am, the Grade 5 maths workbooks have arrived; distributing tomorrow."],
      ['2026-08-31', '13:00', 'P', 'The half-yearly exam duty roster is pinned here. Please check your rooms and timings.', { pin: true, star: 'P' }],
      ['2026-09-25', '14:00', 'P', 'Thank you all for the smooth half-yearly exams. Marks entry closes on 3 October.', { react: ['T', '👍'] }],
      ['2026-10-09', '15:30', 'P', 'PTM tomorrow: please be in your classrooms by 8:45 am with the report cards.'],
      ['2026-10-09', '15:41', 'T', "Grade 5 A is ready, ma'am 👍"],
      ['2026-10-29', '16:00', 'P', 'Science Exhibition on 21 November — class teachers of Grades 6 to 9, please collect names by 7 November.'],
    ] },
    { key: 'class:past:Grade 4:A', kind: 'synced', section: ['past', 'Grade 4', 'A'], members: ['T'], msgs: [
      ['2025-06-03', '08:00', 'T', 'Welcome to Grade 4 A! Please bring your new notebooks covered in brown paper by Friday.'],
      ['2025-07-11', '14:10', 'T', 'The Unit Test 1 portion is written in your diary. Revise chapters 1 to 3.'],
      ['2025-12-01', '13:30', 'T', 'Drill practice for Sports Day starts tomorrow. Bring sports shoes.'],
      ['2026-03-27', '14:00', 'T', 'Results Day tomorrow — come with your parents between 9 and 12:30. Well done on a great year!'],
    ] },
    { key: 'class:current:Grade 5:A', kind: 'synced', section: ['current', 'Grade 5', 'A'], members: ['T'], msgs: [
      ['2026-06-08', '08:05', 'T', 'Welcome to Grade 5 A! The timetable is on the notice board.'],
      ['2026-07-09', '14:05', 'T', 'Maths workbooks will be given out tomorrow. Write your name on the first page.'],
      ['2026-09-11', '14:15', 'T', 'The half-yearly maths revision worksheet was given today. Complete it by Monday.'],
      ['2026-10-26', '08:10', 'T', 'Welcome back after Dasara! Science chapter 7 test on Friday.'],
      ['2026-10-30', '14:00', 'T', "Children's Day celebration in class on 13 November — details will go to your parents."],
    ] },
    { key: 'group:annualday', kind: 'group', name: 'Annual Day 2026 — Core Team', description: "Planning for 'Rang Tarang', 31 January 2026", members: ['P', 'T', 'F', 'A'], created: ['2025-12-20', '10:00'], msgs: [
      ['2025-12-20', '10:02', 'P', 'Creating this group to coordinate Annual Day. First meeting on 6 January at 2:45 pm.'],
      ['2026-01-06', '15:40', 'P', "Theme confirmed: 'Rang Tarang — colours of Karnataka'. Each grade gets one dance or skit.", { pin: true }],
      ['2026-01-06', '15:52', 'T', 'Grade 4 will do the Yakshagana-inspired dance.'],
      ['2026-01-07', '11:10', 'A', 'The costume vendor quote is ₹450 per child. Shall I share it with the class teachers?'],
      ['2026-01-07', '11:30', 'P', 'Yes please. Parents may also arrange their own.'],
      ['2026-01-19', '09:00', 'F', 'Auditorium booking confirmed for 30 and 31 January. Sound vendor on the evening of the 30th.'],
      ['2026-01-24', '16:20', 'T', 'Rehearsal schedule for Saturday is on the notice board.'],
      ['2026-01-28', '12:00', 'A', 'Costume money collected from 9 of 11 classes so far.'],
      ['2026-01-30', '18:30', 'F', `Chief guest confirmed for tomorrow, arriving at 3:45 pm. ${fMention} will receive at the gate.`, { mention: 'F' }],
      ['2026-01-31', '21:00', 'P', 'Thank you everyone — a wonderful evening! 🙏', { react: ['T', '🎉'] }],
      ['2026-01-31', '21:05', 'T', 'Thank you ma’am! 🎉'],
      ['2026-01-31', '21:20', 'F', 'Thank you ma’am.'],
    ] },
    { key: 'group:examcell', kind: 'group', name: 'Half-Yearly Exam Cell 2026', description: 'Question papers, seating and answer sheets', members: ['P', 'T', 'F'], created: ['2026-08-31', '10:55'], msgs: [
      ['2026-08-31', '11:00', 'P', 'Exam cell group for the half-yearly exams. Question papers are due by 8 September.'],
      ['2026-09-07', '16:10', 'T', 'Grade 5 maths papers submitted in a sealed cover.'],
      ['2026-09-08', '10:00', 'F', 'Photocopier serviced; printing starts tomorrow at 7 am.'],
      ['2026-09-15', '15:30', 'P', 'The seating plan is pasted outside each room. Please check.'],
      ['2026-09-16', '08:05', 'F', 'All papers for today handed to the invigilators.'],
      ['2026-09-26', '13:00', 'P', 'Exams done! Answer sheets go back to students by 5 October.'],
      ['2026-10-03', '17:00', 'T', 'Grade 5 A marks entry completed.'],
      ['2026-10-03', '17:15', 'P', 'Thanks Deepa 👍'],
    ] },
  ];
}

async function ensureChat(convs = chatScript(), sentinelKey = 'chat:sentinel', extras = true) {
  banner(extras ? 'chat' : 'chat — staff who are also parents');
  const profileOf = (key) => (S.who[key] ? S.who[key].profile : S.sp?.[key] ? S.sp[key].login.profileId : S.loginKeys[key]?.profileId);
  const nameOf = (key) => (S.who[key] ? S.who[key].name : S.sp?.[key] ? S.sp[key].name : S.loginKeys[key]?.guardian.full_name);
  for (const c of convs) for (const m of c.members) if (!profileOf(m)) throw new Error(`chat ${c.key}: ${m} has no login`);

  const sentinel = uid(sentinelKey);
  const done = await q('chat sentinel', () => db.from('chat_activity_log').select('id').eq('id', sentinel).maybeSingle());
  if (done) {
    console.log('· chat already seeded — kept');
    return;
  }

  const convRows = [];
  const partRows = [];
  const stateRows = [];
  const msgRows = [];
  const reactRows = [];
  const starRows = [];
  const mentionRows = [];
  const activity = [];
  const reports = [];
  const scheduled = [];
  const lastByConv = [];

  for (const c of convs) {
    // The conversation itself: our own, or the one a trigger already made.
    if (c.kind === 'synced') {
      let found;
      if (c.dept) {
        const dept = S.departments.find((d) => d.name === c.dept);
        found = S.conversations.find((x) => x.group_kind === 'department' && x.sync_department_id === dept.id);
      } else {
        const { section } = S.sectionOf(...c.section);
        found = S.conversations.find((x) => x.group_kind === 'class' && x.sync_section_id === section.id);
      }
      if (!found) throw new Error(`synced group for ${c.key} not found`);
      c.id = found.id;
      c.name = found.name;
    } else {
      c.id = uid(`conv:${c.key}`);
      const firstAt = T(c.msgs[0][0], c.msgs[0][1]);
      const createdAt = c.created ? T(c.created[0], c.created[1]) : plus(firstAt, -0.5);
      const creator = c.kind === 'group' ? 'P' : c.msgs[0][2];
      const ids = c.members.map(profileOf);
      convRows.push({
        id: c.id, school_id: sid, kind: c.kind === 'dm' ? 'dm' : 'group', name: c.name ?? null, description: c.description ?? null,
        group_kind: c.kind === 'group' ? 'custom' : null, send_policy: 'everyone', created_by: profileOf(creator), created_at: createdAt,
        dm_key: c.kind === 'dm' ? [...ids].sort().join(':') : null, is_broadcast: false,
        add_policy: 'admins_only', edit_policy: 'admins_only',
      });
      c.members.forEach((m) => partRows.push({ conversation_id: c.id, profile_id: profileOf(m), role: c.kind === 'group' && m === 'P' ? 'admin' : 'member', is_synced: false, joined_at: createdAt }));
      if (c.kind === 'group') {
        activity.push({ conv: c.id, actor: 'P', at: createdAt, type: 'group.created', label: c.name, meta: { members: c.members.length - 1 } });
      }
    }

    // Messages, with who read what and when.
    const msgs = c.msgs.map(([d, t, sender, body, opts = {}], i) => ({ i, at: notAfterEnd(T(d, t), `${c.key} message`), sender, body, opts, id: uid(`msg:${c.key}:${i}`) }));
    const others = (sender) => c.members.filter((m) => m !== sender);
    const lastRead = {};
    for (const m of msgs) {
      const readTimes = [];
      for (const p of others(m.sender)) {
        const tail = c.unread?.[p] ?? 0;
        const laterByOthers = msgs.filter((x) => x.i > m.i && x.sender !== p).length;
        const unreadForP = tail > 0 && laterByOthers < tail && m.sender !== p;
        if (unreadForP) continue;
        const nextOwn = msgs.find((x) => x.i > m.i && x.sender === p);
        let at = plus(m.at, 4 + Math.floor(chance(`chatread:${c.key}:${m.i}:${p}`) * 200));
        if (nextOwn && lt(nextOwn.at, at)) at = plus(nextOwn.at, -1);
        if (lt(at, m.at)) at = plus(m.at, 0.5);
        if (lt(END, at)) continue;
        readTimes.push(at);
        if (!lastRead[p] || lt(lastRead[p], at)) lastRead[p] = at;
      }
      if (!lastRead[m.sender] || lt(lastRead[m.sender], m.at)) lastRead[m.sender] = m.at;
      m.readAt = readTimes.length && (c.kind === 'dm' || readTimes.length) ? readTimes.sort()[0] : null;
      const delivered = plus(m.at, 1 + Math.floor(chance(`chatdel:${c.key}:${m.i}`) * 3));
      m.deliveredAt = m.readAt && lt(m.readAt, delivered) ? m.readAt : lt(END, delivered) ? null : delivered;
    }

    for (const m of msgs) {
      const sender = profileOf(m.sender);
      const pinnedAt = m.opts.pin ? plus(m.at, 1) : null;
      msgRows.push({
        id: m.id, school_id: sid, conversation_id: c.id, sender_id: sender, body: m.body, created_at: m.at,
        delivered_at: c.kind === 'synced' && c.members.length === 1 ? null : m.deliveredAt,
        read_at: c.kind === 'synced' && c.members.length === 1 ? null : m.readAt,
        reply_to_id: null, is_forwarded: false, edited_at: m.opts.edited ? plus(m.at, m.opts.edited) : null, deleted_at: null,
        pinned_at: pinnedAt, pinned_by: pinnedAt ? sender : null, link_preview: null, client_token: null, is_monitor_note: false,
      });
      activity.push({ conv: c.id, actor: m.sender, at: plus(m.at, 0.05), type: 'message.sent', entity: m.id, meta: { hasAttachment: false } });
      if (m.opts.edited) activity.push({ conv: null, actor: m.sender, at: plus(m.at, m.opts.edited), type: 'message.edited', entity: m.id });
      if (pinnedAt) activity.push({ conv: c.id, actor: m.sender, at: pinnedAt, type: 'message.pinned', entity: m.id });
      if (m.opts.react) {
        const [who, emoji] = m.opts.react;
        const at = plus(m.at, 15 + Math.floor(chance(`react:${c.key}:${m.i}`) * 120));
        if (!lt(END, at)) {
          reactRows.push({ message_id: m.id, profile_id: profileOf(who), conversation_id: c.id, emoji, created_at: at });
          activity.push({ conv: null, actor: who, at, type: 'message.reacted', entity: m.id, meta: { emoji } });
        }
      }
      if (m.opts.star) {
        const at = plus(m.at, 40);
        starRows.push({ message_id: m.id, profile_id: profileOf(m.opts.star), created_at: at });
        activity.push({ conv: null, actor: m.opts.star, at, type: 'message.starred', entity: m.id });
      }
      if (m.opts.mention) mentionRows.push({ message_id: m.id, profile_id: profileOf(m.opts.mention), created_at: m.at });
      if (m.opts.scheduled) {
        scheduled.push({
          id: uid(`sched:${c.key}:${m.i}`), school_id: sid, conversation_id: c.id, sender_id: sender, body: m.body, send_at: m.at, status: 'sent',
          client_token: uid(`schedtok:${c.key}:${m.i}`), sent_message_id: m.id, failure_reason: null,
          created_at: plus(m.at, -11 * 60), updated_at: plus(m.at, 0.1), sent_at: plus(m.at, 0.1), cancelled_at: null,
        });
      }
      // Reports: what the flag trigger and the report button write.
      if (m.opts.flag) {
        const dismissed = m.opts.reportDismissed;
        reports.push({
          id: uid(`report:${c.key}:${m.i}:auto`), school_id: sid, message_id: m.id, conversation_id: c.id, reporter_id: null,
          reason: `Automatically flagged: matched "${m.opts.flag.join('", "')}"`, status: dismissed ? 'dismissed' : 'open',
          resolved_by: dismissed ? S.who.P.profile : null, resolved_at: dismissed ? plus(m.at, 13.75 * 60) : null,
          resolution_note: dismissed ? 'Parent asked for private tuition; the teacher declined as per policy. No action needed.' : null,
          created_at: m.at, taken_down_at: null,
        });
        if (dismissed) {
          activity.push({ conv: c.id, actor: 'P', at: plus(m.at, 13.5 * 60), type: 'monitor.viewed_conversation' });
          activity.push({ conv: c.id, actor: 'P', at: plus(m.at, 13.75 * 60), type: 'report.dismissed', entity: uid(`report:${c.key}:${m.i}:auto`) });
        }
      }
      if (m.opts.reportBy) {
        const reportedAt = plus(m.at, 10 * 60 + 5);
        reports.push({
          id: uid(`report:${c.key}:${m.i}:user`), school_id: sid, message_id: m.id, conversation_id: c.id, reporter_id: profileOf(m.opts.reportBy),
          reason: 'Aggressive and accusatory message to the class teacher after the PTM.', status: 'resolved',
          resolved_by: S.who.P.profile, resolved_at: T('2026-10-15', '16:00'),
          resolution_note: 'Met the parent with the class teacher on 15 October. The answer sheet was reviewed together and the parent apologised in the thread.',
          created_at: reportedAt, taken_down_at: null,
        });
        activity.push({ conv: c.id, actor: m.opts.reportBy, at: reportedAt, type: 'report.created', entity: uid(`report:${c.key}:${m.i}:user`) });
        activity.push({ conv: c.id, actor: 'P', at: plus(reportedAt, 45), type: 'monitor.viewed_conversation' });
        activity.push({ conv: c.id, actor: 'P', at: T('2026-10-15', '16:00'), type: 'report.resolved', entity: uid(`report:${c.key}:${m.i}:user`) });
      }
    }
    for (const p of c.members) {
      stateRows.push({ conversation_id: c.id, profile_id: profileOf(p), muted: false, archived: false, hidden_at: null, last_read_at: lastRead[p] ?? null, notification_preference: 'all', updated_at: lastRead[p] ?? plus(msgs[0].at, -1) });
    }
    const last = msgs[msgs.length - 1];
    lastByConv.push({ id: c.id, at: last.at, preview: last.body.replace(/@\[([^\]]+)\]\([0-9a-fA-F-]{36}\)/g, '@$1').slice(0, 140) });
  }

  await put('conversations', convRows);
  await put('conversation_participants', partRows, { onConflict: 'conversation_id,profile_id' });
  // Messages in time order, so the conversation-touch trigger lands on the last.
  msgRows.sort((a, b) => a.created_at.localeCompare(b.created_at));
  await put('messages', msgRows, { chunk: 200 });
  for (const l of lastByConv) {
    await q('conversation preview', () => db.from('conversations').update({ last_message_at: l.at, last_message_preview: l.preview }).eq('id', l.id).eq('school_id', sid));
  }
  await put('conversation_state', stateRows, { onConflict: 'conversation_id,profile_id' });
  await put('message_reactions', reactRows, { onConflict: 'message_id,profile_id' });
  await put('message_stars', starRows, { onConflict: 'message_id,profile_id' });
  await put('message_mentions', mentionRows, { onConflict: 'message_id,profile_id' });
  await put('chat_scheduled_messages', scheduled);
  // One scheduled message that was cancelled before it went: the Dasara break.
  const g5 = convs.find((c) => c.key === 'class:current:Grade 5:A') ?? convs[convs.length - 1];
  if (extras) await put('chat_scheduled_messages', [{
    id: uid('sched:g5:cancelled'), school_id: sid, conversation_id: g5.id, sender_id: S.who.T.profile,
    body: 'Reminder: bring your art material (chart paper, glue, colour pencils) tomorrow.', send_at: T('2026-10-19', '07:30'), status: 'cancelled',
    client_token: uid('schedtok:g5:cancelled'), sent_message_id: null, failure_reason: null,
    created_at: T('2026-10-14', '15:10'), updated_at: T('2026-10-16', '13:40'), sent_at: null, cancelled_at: T('2026-10-16', '13:40'),
  }]);
  const pending = await q('pending scheduled', () => db.from('chat_scheduled_messages').select('id').eq('school_id', sid).eq('status', 'pending'));
  if (pending.length) throw new Error(`${pending.length} chat message(s) are pending — the chat sweeper would post them`);
  await put('chat_reports', reports);
  console.log(`✓ ${convs.length} conversations (${convRows.length} new), ${msgRows.length} messages, ${reports.length} reports, ${scheduled.length + 1} scheduled (sent/cancelled only)`);

  const P = S.who.P.profile;
  if (!extras) {
    const actRows = activity.map((a, i) => ({
      id: uid(`chatact:sp:${a.type}:${a.entity ?? a.conv ?? ''}:${a.at}:${i}`), school_id: sid, conversation_id: a.conv ?? null,
      actor_id: profileOf(a.actor), actor_name: nameOf(a.actor), event_type: a.type, entity_id: a.entity ?? null, entity_label: a.label ?? null,
      meta: a.meta ?? {}, created_at: a.at,
    }));
    actRows.push({ id: sentinel, school_id: sid, actor_id: P, actor_name: S.who.P.name, event_type: 'monitor.viewed_conversation', entity_id: null, entity_label: null, meta: {}, created_at: T('2026-10-31', '10:20'), conversation_id: convs[0].id });
    await put('chat_activity_log', actRows, { chunk: 300 });
    console.log(`✓ ${actRows.length} activity entries`);
    return;
  }
  // Moderation set-up, written AFTER the messages so the flag/block triggers
  // never act on this seed's own inserts.
  const filters = [
    ['tuition', 'flag', false], ['personal number', 'flag', false], ['whatsapp group', 'flag', false],
    ['idiot', 'block', true], ['stupid', 'block', true], ['bloody', 'block', true],
  ];
  await put('chat_keyword_filters', filters.map(([kw, action, whole], i) => ({ id: uid(`kw:${kw}`), school_id: sid, keyword: kw, action, whole_word: whole, created_at: plus(T('2025-08-01', '11:00'), i) })));
  filters.forEach(([kw, action, whole], i) => activity.push({ conv: null, actor: 'P', at: plus(T('2025-08-01', '11:00'), i), type: 'keyword_filter.created', entity: uid(`kw:${kw}`), label: kw, meta: { action, whole_word: whole } }));

  const g5Section = S.sectionOf('current', 'Grade 5', 'A').section;
  const g10Section = S.sectionOf('current', 'Grade 10', 'A').section;
  const academics = S.departments.find((d) => d.name === 'Academics');
  await put('chat_monitors', [
    { id: uid('mon:P:g5a'), school_id: sid, monitor_profile_id: P, scope_kind: 'section', section_id: g5Section.id, department_id: null, is_active: true, created_by: P, created_at: T('2026-06-10', '12:00'), updated_at: T('2026-06-10', '12:00'), include_direct: true, can_intervene: true },
    { id: uid('mon:P:g10a'), school_id: sid, monitor_profile_id: P, scope_kind: 'section', section_id: g10Section.id, department_id: null, is_active: true, created_by: P, created_at: T('2026-06-10', '12:01'), updated_at: T('2026-06-10', '12:01'), include_direct: true, can_intervene: false },
    { id: uid('mon:P:academics'), school_id: sid, monitor_profile_id: P, scope_kind: 'department', section_id: null, department_id: academics.id, is_active: true, created_by: P, created_at: T('2025-08-01', '11:10'), updated_at: T('2025-08-01', '11:10'), include_direct: false, can_intervene: false },
  ]);

  await put('chat_templates', [
    { id: uid('ctpl:T:leave'), school_id: sid, owner_profile_id: S.who.T.profile, title: 'Leave noted', shortcut: 'leave', body: 'Thank you for letting me know. I have noted the leave in the register. Get well soon!', usage_count: 23, created_by: S.who.T.profile, created_at: T('2025-08-22', '17:00'), updated_at: T('2025-08-22', '17:00') },
    { id: uid('ctpl:T:hw'), school_id: sid, owner_profile_id: S.who.T.profile, title: 'Homework in the diary', shortcut: 'hw', body: "Today's homework is written in the diary. Please check and sign it.", usage_count: 41, created_by: S.who.T.profile, created_at: T('2025-08-22', '17:02'), updated_at: T('2025-08-22', '17:02') },
    { id: uid('ctpl:T:meet'), school_id: sid, owner_profile_id: S.who.T.profile, title: 'Happy to meet', shortcut: 'meet', body: "I'd be happy to meet. I'm free after 2:30 pm on weekdays — please tell me a day that suits you.", usage_count: 9, created_by: S.who.T.profile, created_at: T('2025-09-01', '15:00'), updated_at: T('2025-09-01', '15:00') },
    { id: uid('ctpl:school:fees'), school_id: sid, owner_profile_id: null, title: 'Fee questions', shortcut: 'fees', body: 'For fee questions, please contact the accounts office (9 am to 1 pm) or raise a request on the help desk under Fees & Accounts.', usage_count: 17, created_by: P, created_at: T('2025-08-01', '11:20'), updated_at: T('2025-08-01', '11:20') },
    { id: uid('ctpl:school:office'), school_id: sid, owner_profile_id: null, title: 'Office hours', shortcut: 'office', body: 'The front office is open from 8:30 am to 4 pm on weekdays and 8:30 am to 1 pm on Saturdays.', usage_count: 12, created_by: P, created_at: T('2025-08-01', '11:21'), updated_at: T('2025-08-01', '11:21') },
    { id: uid('ctpl:F:idcard'), school_id: sid, owner_profile_id: S.who.F.profile, title: 'ID card collection', shortcut: 'idcard', body: 'ID cards can be collected from the front office between 9 am and 1 pm. Please bring the admission receipt.', usage_count: 6, created_by: S.who.F.profile, created_at: T('2026-06-08', '10:00'), updated_at: T('2026-06-08', '10:00') },
  ]);

  activity.push({ conv: null, actor: 'P', at: T('2025-07-25', '16:30'), type: 'chat.settings_changed', meta: { class_teacher_initiates: true, parent_initiates_class_teacher: true, staff_direct_messages: true } });
  const actRows = activity.map((a, i) => ({
    id: uid(`chatact:${a.type}:${a.entity ?? a.conv ?? ''}:${a.at}:${i}`), school_id: sid, conversation_id: a.conv ?? null,
    actor_id: profileOf(a.actor), actor_name: nameOf(a.actor), event_type: a.type, entity_id: a.entity ?? null, entity_label: a.label ?? null,
    meta: a.meta ?? {}, created_at: a.at,
  }));
  actRows.push({ id: sentinel, school_id: sid, actor_id: P, actor_name: S.who.P.name, event_type: 'monitor.viewed_conversation', entity_id: null, entity_label: null, meta: {}, created_at: T('2026-10-31', '10:15'), conversation_id: g5.id });
  await put('chat_activity_log', actRows, { chunk: 300 });
  console.log(`✓ ${filters.length} keyword filters, 3 monitors, 6 templates, ${actRows.length} activity entries`);
}

/* -------------------------------------------------------------------------- */
/* 7. Verify                                                                   */
/* -------------------------------------------------------------------------- */

async function verify() {
  banner('verify');
  const count = async (table, f = (x) => x) => {
    const { count: n, error } = await f(db.from(table).select('*', { count: 'exact', head: true }).eq('school_id', sid));
    return error ? `ERR ${error.message}` : n;
  };
  const tables = [
    'communications', 'communication_reads', 'communication_templates', 'communication_approval_events', 'communication_approval_settings',
    'communication_alert_rules', 'communication_alert_log', 'message_log', 'message_outbox', 'message_routing_settings', 'notifications',
    'notification_preferences', 'parent_forms', 'parent_form_questions', 'parent_form_recipients', 'parent_form_responses', 'parent_form_answers',
    'tickets', 'ticket_messages', 'ticket_internal_notes', 'ticket_status_history', 'ticket_activity_logs', 'ticket_queue_members',
    'conversations', 'messages', 'chat_reports', 'chat_keyword_filters', 'chat_monitors', 'chat_templates', 'chat_scheduled_messages', 'chat_activity_log',
  ];
  for (const t of tables) console.log(`  ${t.padEnd(34)} ${await count(t)}`);
  console.log(`  ${'guardians with a login'.padEnd(34)} ${await count('guardians', (x) => x.eq('login_enabled', true))}`);

  const outbox = await count('message_outbox');
  console.log(`\n  message_outbox for ${SCHOOL_CODE}: ${outbox}  ${outbox === 0 ? '✓ nothing queued to send' : '✗ NOT EMPTY'}`);
  const liveRules = await count('communication_alert_rules', (x) => x.eq('is_enabled', true));
  const dueDrafts = await count('communications', (x) => x.eq('status', 'draft').not('scheduled_for', 'is', null));
  const pendingChat = await count('chat_scheduled_messages', (x) => x.eq('status', 'pending'));
  console.log(`  enabled alert rules: ${liveRules}; scheduled drafts: ${dueDrafts}; pending scheduled chat: ${pendingChat}`);

  const reach = await q('reach', () =>
    db.from('vw_communication_reach').select('title, channel, status, delivered_count, failed_count, read_count, messages_sent, messages_not_sent, sent_at').eq('school_id', sid).order('sent_at', { ascending: false }).limit(1000),
  );
  const sum = (k) => reach.reduce((s, r) => s + (r[k] ?? 0), 0);
  console.log(`\n  vw_communication_reach: ${reach.length} rows; delivered ${sum('delivered_count')}, failed ${sum('failed_count')}, read ${sum('read_count')}, log sent ${sum('messages_sent')}, log not sent ${sum('messages_not_sent')}`);
  for (const r of reach.filter((x) => x.channel !== 'notice').slice(0, 6)) {
    console.log(`    ${(r.sent_at ?? 'draft').slice(0, 10)} ${r.channel.padEnd(8)} ${r.status.padEnd(6)} ✓${String(r.delivered_count).padStart(4)} ✗${String(r.failed_count).padStart(3)} log ${r.messages_sent}/${r.messages_not_sent}  ${r.title}`);
  }

  // The office's own screens, as the principal.
  const principal = await signedIn('principal');
  const dash = await principal.rpc('communication_dashboard', { p_session_id: ctx.current.session.id });
  if (dash.error) console.log(`  ✗ communication_dashboard: ${dash.error.message}`);
  else console.log(`  communication_dashboard (2026-27, as principal): total ${dash.data.total}, sent ${dash.data.sent}, draft ${dash.data.draft}, failed ${dash.data.failed}, delivered ${dash.data.delivered}`);
  const asPrincipal = await principal.from('vw_communication_reach').select('communication_id', { count: 'exact', head: true });
  console.log(`  vw_communication_reach as principal: ${asPrincipal.error ? asPrincipal.error.message : asPrincipal.count} rows`);
  const desk = await principal
    .from('tickets')
    .select('id, ticket_no, status, priority, created_at, response_due_at, resolution_due_at, first_responded_at, resolved_at, queue:ticket_queues!tickets_queue_id_school_id_fkey ( name )')
    .order('created_at', { ascending: false });
  if (desk.error) console.log(`  ✗ helpdesk list: ${desk.error.message}`);
  else {
    const terminal = new Set(S.statuses.filter((s) => s.is_terminal).map((s) => s.slug));
    const open = desk.data.filter((t) => !terminal.has(t.status));
    const now = new Date(END).getTime();
    const late = desk.data.filter((t) =>
      (t.first_responded_at && t.response_due_at && t.first_responded_at > t.response_due_at) ||
      (t.resolved_at && t.resolution_due_at && t.resolved_at > t.resolution_due_at) ||
      (!terminal.has(t.status) && t.resolution_due_at && new Date(t.resolution_due_at).getTime() < now));
    console.log(`  helpdesk as principal: ${desk.data.length} tickets, ${open.length} open, ${late.length} missed an SLA target; newest ${desk.data[0]?.ticket_no} (${desk.data[0]?.queue?.name})`);
  }
  const msgs = await principal.from('messages').select('id', { count: 'exact', head: true });
  console.log(`  chat messages visible to the principal: ${msgs.error ? msgs.error.message : msgs.count}`);

  // A parent signs in, enters the school's parent door, and sees both years.
  const login = S.loginKeys.L5f ?? Object.values(S.loginKeys)[0];
  const { client: parent, data: signedInData, error: signErr } = await signInAs(login.email);
  if (signErr) {
    console.log(`  ✗ parent sign-in ${login.email}: ${signErr.message}`);
    return;
  }
  const claims = JSON.parse(Buffer.from(signedInData.session.access_token.split('.')[1], 'base64url').toString());
  const door = await db.rpc('enter_parent_door', { p_user: signedInData.user.id, p_school: sid, p_session: claims.session_id });
  console.log(`  parent ${login.email} signed in; enter_parent_door → ${door.error ? door.error.message : door.data}`);
  const kids = await parent.rpc('my_children');
  if (kids.error) console.log(`  ✗ my_children: ${kids.error.message}`);
  else for (const k of kids.data) console.log(`    my_children: ${k.session_name.padEnd(10)} ${k.first_name} ${k.last_name ?? ''} — ${k.class_name} ${k.section}${k.is_current_session ? ' (current)' : ''}`);
  const board = await parent.from('communications').select('id', { count: 'exact', head: true });
  const mine = await parent.from('tickets').select('id', { count: 'exact', head: true });
  const forms = await parent.from('parent_form_recipients').select('form_id', { count: 'exact', head: true });
  const convs = await parent.from('conversations').select('id', { count: 'exact', head: true });
  console.log(`    sees ${board.count ?? board.error?.message} notices, ${mine.count ?? mine.error?.message} of their own tickets, ${forms.count ?? forms.error?.message} form issues, ${convs.count ?? convs.error?.message} chats`);
  await signOutHere(parent);
}

/* -------------------------------------------------------------------------- */
/* 8. Staff who are also parents — one login, two doors                        */
/* -------------------------------------------------------------------------- */

/**
 * `student_staff_parents` already says these three members of staff are the
 * parents of children on the roll. One person, one account:
 *
 *   staff door   school_members.coarse_role staff/admin + their staff role, and
 *                staff.profile_id — exactly what 00-core's ensureLogins writes;
 *   parent door  the guardian row that already represents them, pointed at the
 *                SAME user (profile_id, login_enabled, username = the address
 *                they sign in with) — `listDoors` offers a parent door for any
 *                school where an active guardians row names the user, and
 *                `enter_parent_door` (0224/0343) asks for nothing else.
 *
 * The Parent role is deliberately NOT added to the staff membership:
 * `activate_membership` picks the first role BY NAME, and "Parent" sorts before
 * "Teacher", so a teacher holding both would open the staff door as a parent.
 *
 * Ayesha Siddiqui already had a parent-only portal login from section 1; that
 * account is kept (same user id, so every read, bell and ticket stays hers) and
 * moved onto her staff address, rather than minting a second identity.
 */
const SP_PASSWORD = 'Demo@12345';
const SP_ON = '2026-10-29'; // the day the office gave them staff logins and linked them
const STAFF_PARENT_PREFS = [
  { key: 'SPa', staff: ['Ayesha', 'Siddiqui'], role: 'Teacher', coarse: 'staff', rel: 'mother', adm: 'ADM0344' },
  { key: 'SPr', staff: ['Ramesh', 'Hegde'], role: 'Administrator', coarse: 'admin', rel: 'father', adm: 'ADM0332' },
  { key: 'SPm', staff: ['Manoj', 'Pandey'], role: 'Teacher', coarse: 'staff', rel: 'father', adm: 'ADM0037' },
];
/** When each staff login came to exist — campaigns before it could not reach it. */
const STAFF_ON = new Map();

/**
 * The staff role a member of staff opens their staff door with, from the
 * designation this tenant actually gave them. Only the four roles a new school
 * is seeded with exist, so a designation outside them lands on the nearest.
 */
function doorFor(staff) {
  const d = staff.designation ?? '';
  if (/principal|head|coordinator/i.test(d)) return { role: 'Administrator', coarse: 'admin' };
  if (staff.department === 'Accounts' || /account|bursar|finance/i.test(d)) return { role: 'Accountant', coarse: 'staff' };
  if (staff.department === 'Academics') return { role: 'Teacher', coarse: 'staff' };
  return { role: 'Front Desk', coarse: 'staff' };
}

/**
 * Every member of staff this tenant's own families already name as a parent.
 *
 * Both doors need exactly one thing: a `guardians` row whose `full_name` is a
 * staff member's and whose relation is father or mother. Which staff that
 * picks out is decided per tenant by 50-admissions' matcher, so it cannot be
 * written down here — only DEMOSCH01 would ever match.
 *
 * `student_staff_parents` is the confirmed list and is what we intersect with:
 * 50-admissions deliberately plants a NAMESAKE guardian who is not staff's
 * child, and a name match alone would hand that family a staff door.
 */
async function staffParentCandidates() {
  // The office's CONFIRMED decisions, not the matcher's raw list:
  // `student_staff_parents` also holds name-only guesses and the namesake the
  // office rejected, and either would hand a stranger's child to a teacher.
  const confirmed = await q('staff parents', () =>
    db.from('student_family_links').select('student_id, staff_id, relation').eq('school_id', sid).eq('kind', 'staff_child').eq('decision', 'confirmed'),
  );
  const staffById = new Map(ctx.staff.map((s) => [s.id, s]));
  const byStudent = groupBy(confirmed, (m) => m.student_id);

  // A confirmed row names one year's student row; the family holds both years'.
  const found = new Map();
  for (const st of [...ctx.current.students, ...ctx.past.students]) {
    const fam = S.familyOfStudent.get(st.id);
    const marks = (fam?.rows ?? [st]).flatMap((r) => byStudent.get(r.id) ?? []);
    for (const m of marks) {
      const staff = staffById.get(m.staff_id);
      if (!staff) continue;
      const fullName = `${staff.first_name} ${staff.last_name}`;
      const guardian = (S.linksByStudent.get(st.id) ?? [])
        .map((l) => S.gById.get(l.guardian_id))
        .find((g) => g && g.full_name === fullName && (g.relation === 'father' || g.relation === 'mother'));
      if (!guardian || !fam) continue;
      const hit = found.get(staff.id) ?? { staff, rel: guardian.relation, guardian, fam, students: [] };
      if (!hit.students.some((x) => x.id === st.id)) hit.students.push(st);
      found.set(staff.id, hit);
    }
  }
  return [...found.values()].sort((a, b) => String(a.staff.employee_no).localeCompare(String(b.staff.employee_no)));
}

async function planStaffParents() {
  S.sp = {};
  const candidates = await staffParentCandidates();
  const taken = new Set();
  const specs = [];

  // 1. A preferred spec, where this tenant's own data supports it unchanged.
  for (const pref of STAFF_PARENT_PREFS) {
    const cand = candidates.find(
      (c) =>
        `${c.staff.first_name} ${c.staff.last_name}` === pref.staff.join(' ') &&
        c.rel === pref.rel &&
        c.students.some((s) => s.admission_no === pref.adm),
    );
    if (cand) {
      specs.push({ ...pref, cand });
      taken.add(cand.staff.id);
    }
  }

  // 2. The keys that left — the chat script and ticket t41 name SPa/SPr/SPm —
  //    filled from this tenant's staff-parents, preferring the same relation.
  for (const pref of STAFF_PARENT_PREFS) {
    if (specs.some((s) => s.key === pref.key)) continue;
    const cand =
      candidates.find((c) => !taken.has(c.staff.id) && c.rel === pref.rel) ??
      candidates.find((c) => !taken.has(c.staff.id));
    if (!cand) continue;
    taken.add(cand.staff.id);
    specs.push({ key: pref.key, ...doorFor(cand.staff), rel: cand.rel, cand });
  }

  // 3. Anybody else this tenant says holds both doors gets both doors.
  let extra = 0;
  for (const cand of candidates) {
    if (taken.has(cand.staff.id)) continue;
    taken.add(cand.staff.id);
    specs.push({ key: `SP${++extra}`, ...doorFor(cand.staff), rel: cand.rel, cand });
  }

  for (const spec of specs) {
    const { cand } = spec;
    const { staff, guardian, fam } = cand;
    const fullName = `${staff.first_name} ${staff.last_name}`;
    spec.staff = [staff.first_name, staff.last_name];
    // Every child of theirs on the roll, which is what the console line reports.
    spec.adm = [...new Set(cand.students.map((s) => s.admission_no))].sort().join(', ');
    let login = S.loginByGuardian.get(guardian.id);
    if (login) {
      login.portalSince = login.on; // the parent door is older than the staff one
    } else {
      login = { guardian, fam, rel: spec.rel, on: SP_ON, key: spec.key, profileId: guardian.profile_id };
      fam.tag = fam.tag ?? spec.key;
      S.loginByGuardian.set(guardian.id, login);
      S.loginKeys[spec.key] = login;
    }
    Object.assign(login, { viaStaff: spec, email: staff.email, username: staff.email });
    S.sp[spec.key] = { spec, staff, guardian, login, name: fullName };
    STAFF_ON.set(staff.id, SP_ON);
  }
  if (!Object.keys(S.sp).length) throw new Error('no staff-parent candidates — run 50-admissions-frontoffice.mjs first');
}

async function findAuthUser(email) {
  for (let page = 1; ; page++) {
    const { data, error } = await db.auth.admin.listUsers({ page, perPage: 1000 });
    if (error) throw error;
    const hit = data.users.find((u) => u.email?.toLowerCase() === email.toLowerCase());
    if (hit || data.users.length < 1000) return hit ?? null;
  }
}

/** Bring one staff-parent's account to: staff door + parent door, nothing else. */
async function settleStaffParent(sp) {
  const { spec, staff, guardian, login, name } = sp;
  const roleId = ctx.roleId(spec.role);
  const parentRoleIds = (await q('parent roles', () => db.from('roles').select('id').eq('school_id', sid).eq('scope', 'parent'))).map((r) => r.id);

  // The account: the one the guardian row already points at, else the one at
  // the staff address, else a new one.
  let user = null;
  const current = (await q(`guardian ${name}`, () => db.from('guardians').select('profile_id').eq('id', guardian.id).single())).profile_id;
  if (current) {
    const { data, error } = await db.auth.admin.getUserById(current);
    if (error) throw new Error(`user of ${name}: ${error.message}`);
    user = data.user;
  }
  user = user ?? (await findAuthUser(staff.email));
  if (!user) {
    const { data, error } = await db.auth.admin.createUser({ email: staff.email, password: SP_PASSWORD, email_confirm: true, user_metadata: { full_name: name } });
    if (error) throw new Error(`create ${staff.email}: ${error.message}`);
    user = data.user;
    sp.created = true;
  } else {
    // The documented password goes on only when a parent login is first moved
    // to the staff address. On a re-run the account is already there, and a
    // password write would sign this person out of the app everywhere.
    const moving = user.email?.toLowerCase() !== staff.email.toLowerCase();
    const { error } = await db.auth.admin.updateUserById(user.id, {
      email: staff.email,
      ...(moving ? { password: SP_PASSWORD } : {}),
      email_confirm: true,
      user_metadata: { full_name: name },
    });
    if (error) throw new Error(`update ${staff.email}: ${error.message}`);
  }

  // Staff door — 00-core's ensureLogins, step for step.
  await q(`profile ${staff.email}`, () =>
    db.from('profiles').update({ school_id: sid, role: spec.coarse, role_id: roleId, full_name: name, email: staff.email }).eq('id', user.id),
  );
  const member = await q(`member ${staff.email}`, () =>
    db.from('school_members').upsert({ user_id: user.id, school_id: sid, coarse_role: spec.coarse, is_active: true }, { onConflict: 'user_id,school_id' }).select('id').single(),
  );
  await q(`member role ${staff.email}`, () => db.from('school_member_roles').upsert({ member_id: member.id, role_id: roleId }, { onConflict: 'member_id,role_id' }));
  // A parent role on the staff membership would be chosen ahead of "Teacher".
  if (parentRoleIds.length) await q(`drop parent role ${staff.email}`, () => db.from('school_member_roles').delete().eq('member_id', member.id).in('role_id', parentRoleIds));
  await q(`link staff ${staff.email}`, () => db.from('staff').update({ profile_id: user.id, login_enabled: true, email: staff.email }).eq('id', staff.id).eq('school_id', sid));

  // Parent door — the existing guardian row, pointed at the same user.
  await q(`guardian door ${name}`, () =>
    db.from('guardians').update({ profile_id: user.id, login_enabled: true, username: staff.email, is_active: true }).eq('id', guardian.id).eq('school_id', sid),
  );

  // Dates: an account that already existed keeps its own; a new one is dated
  // the day the office made it.
  if (sp.created || !login.portalSince) {
    await q(`dates ${staff.email}`, () => db.from('profiles').update({ created_at: T(SP_ON, '10:05'), last_seen_at: T('2026-10-31', '16:40') }).eq('id', user.id));
    await q(`member date ${staff.email}`, () => db.from('school_members').update({ created_at: T(SP_ON, '10:05') }).eq('id', member.id));
  } else {
    await q(`seen ${staff.email}`, () => db.from('profiles').update({ last_seen_at: T('2026-10-31', '20:15') }).eq('id', user.id));
  }

  login.profileId = user.id;
  staff.profile_id = user.id;
  sp.userId = user.id;
  sp.memberId = member.id;
  return user;
}

async function ensureStaffParents() {
  banner('staff who are also parents');
  for (const sp of Object.values(S.sp)) {
    await settleStaffParent(sp);
    console.log(`✓ ${sp.staff.email.padEnd(34)} staff (${sp.spec.role}) + parent of ${sp.spec.adm}${sp.login.portalSince ? ` — parent since ${sp.login.portalSince}` : ''}`);
  }
}

function chatScriptStaffParents() {
  const kidOf = (key) =>
    S.sp[key].login.fam.rowsIn('current').find((r) => r.status === 'active') ??
    S.sp[key].login.fam.rowsIn('current')[0] ??
    S.sp[key].login.fam.rows[0];
  // Who these keys resolved to is per tenant, so the copy names them from the data.
  const first = (key) => (S.sp[key]?.name ?? '').split(' ')[0];
  const where = (st) => `${st.class_name}${st.section ? ` ${st.section}` : ''}`;
  const parentWord = (key) => (S.sp[key]?.spec.rel === 'mother' ? 'mother' : 'father');
  const zoya = S.sp.SPa.login.fam.rowsIn('current').find((r) => r.admission_no === 'ADM0350') ?? kidOf('SPa');
  const sujay = kidOf('SPr');
  const riya = kidOf('SPm');
  const l7 = S.portal.L7.rowsIn('current')[0];
  const l5 = S.portal.L5.rowsIn('current').find((r) => r.class_name === 'Grade 6') ?? S.portal.L5.rowsIn('current')[0];
  const hisher = (st) => (st.gender === 'F' ? 'her' : 'his');
  return [
    // Ayesha as a PARENT, with her daughter's Hindi teacher.
    { key: 'sp:dm:SPa:SPm', kind: 'dm', members: ['SPa', 'SPm'], msgs: [
      ['2026-10-29', '17:40', 'SPa', `${first('SPm')} sir, ${first('SPa')} here — as ${zoya.first_name}'s ${parentWord('SPa')} this time 🙂 ${zoya.first_name} (${where(zoya)}) says there is a Hindi dictation on Monday. Which lesson?`],
      ['2026-10-29', '18:05', 'SPm', `Lesson 6, 'Hamara Bagicha' — the first 15 words in the word box. I'll send the list home with ${zoya.first_name} tomorrow.`],
      ['2026-10-29', '18:09', 'SPa', 'Thank you sir!'],
    ] },
    // Ayesha as a TEACHER (Science, Grade 10), with a Grade 10 parent.
    { key: 'sp:dm:SPa:L7m', kind: 'dm', members: ['SPa', 'L7m'], msgs: [
      ['2026-10-30', '19:10', 'L7m', `Ma'am, when is the last date for the science practical record? ${l7.first_name} has two experiments left to write.`],
      ['2026-10-30', '20:02', 'SPa', 'Records are due on 14 November, before the pre-boards. Two pending experiments is fine — they can be finished in the lab period on Thursday.'],
      ['2026-10-30', '20:15', 'L7m', 'Thank you ma’am, that is a relief.'],
    ] },
    // Manoj as a TEACHER (Hindi, Grade 6 A), with a parent.
    { key: 'sp:dm:SPm:L5m', kind: 'dm', members: ['SPm', 'L5m'], unread: { SPm: 1 }, msgs: [
      ['2026-10-30', '16:20', 'SPm', `Namaste. ${l5.first_name} has not submitted the Hindi letter-writing assignment from before the vacation. Could you please remind ${hisher(l5) === 'her' ? 'her' : 'him'}?`],
      ['2026-10-30', '19:45', 'L5m', 'Sorry sir, it is done — will send it tomorrow.'],
      ['2026-10-31', '07:30', 'L5m', 'Sent with the Hindi notebook today.'],
    ] },
    // Ramesh as a PARENT — his son's class teacher has no login, so the office.
    { key: 'sp:dm:SPr:F', kind: 'dm', members: ['SPr', 'F'], msgs: [
      ['2026-10-30', '13:10', 'SPr', `Swathi, wearing my parent hat: ${sujay.first_name} (${where(sujay)}) lost ${hisher(sujay)} ID card. Can a duplicate be printed?`],
      ['2026-10-30', '13:25', 'F', 'Yes sir, ₹100 for the duplicate. It will be ready on Monday.'],
      ['2026-10-30', '13:27', 'SPr', 'Thanks — I will pay at the counter.'],
    ] },
    // Ramesh as VICE PRINCIPAL, in the Academics staff group.
    { key: 'sp:dept:Academics', kind: 'synced', dept: 'Academics', members: ['P', 'T', 'SPr', 'SPa', 'SPm'], msgs: [
      ['2026-10-30', '15:30', 'SPr', 'Pre-board 1 timetable (Grades 9 and 10) is in the exam cell folder. Question papers due to me by 14 November.'],
      ['2026-10-30', '15:48', 'SPa', 'Noted sir. Science papers will be ready by the 12th.'],
      ['2026-10-30', '16:02', 'SPm', 'Hindi too 👍'],
    ] },
    // Manoj as a PARENT, with the vice principal about Riya's board registration.
    { key: 'sp:dm:SPm:SPr', kind: 'dm', members: ['SPm', 'SPr'], unread: { SPr: 1 }, msgs: [
      ['2026-10-31', '08:20', 'SPm', `${first('SPr')} sir, as ${riya.first_name}'s ${parentWord('SPm')} — I have raised a help desk request about the spelling of ${hisher(riya)} name in the CBSE registration list. Could the exam cell check before the list is submitted?`],
    ] },
  ];
}

/** Sign in as each staff-parent and walk through both doors, as the app does. */
async function verifyStaffParents() {
  banner('verify — one login, two doors');
  for (const sp of Object.values(S.sp)) {
    const { client, data, error } = await signInAs(sp.staff.email);
    if (error) {
      console.log(`  ✗ ${sp.staff.email}: ${error.message}`);
      continue;
    }
    const claims = JSON.parse(Buffer.from(data.session.access_token.split('.')[1], 'base64url').toString());
    // The door list, exactly as src/lib/auth/doors.ts builds it.
    const [{ data: memberships }, { data: guardianRows }] = await Promise.all([
      db.rpc('memberships_for', { p_user: data.user.id }),
      db.from('guardians').select('id, school_id').eq('profile_id', data.user.id).eq('is_active', true),
    ]);
    const here = (memberships ?? []).filter((m) => m.school_id === sid);
    const doors = [];
    for (const m of here) {
      if (m.coarse_role === 'admin' || m.coarse_role === 'staff') doors.push(`staff[${(m.role_names ?? []).join(',')}]`);
      if ((guardianRows ?? []).some((g) => g.school_id === sid)) doors.push('parent');
    }
    // Staff door first: activate_membership pins this session to the staff identity.
    const staffDoor = await db.rpc('activate_membership', { p_user: data.user.id, p_school: sid, p_session: claims.session_id });
    const canChat = await client.rpc('can_do', { p_page_key: 'communication_chat', p_action: 'view' });
    const roster = await client.from('students').select('id', { count: 'exact', head: true });
    const kidsAsStaff = await client.rpc('my_children');
    console.log(`  ${sp.staff.email}: doors in ${SCHOOL_CODE} = ${doors.join(' + ') || 'NONE'}`);
    console.log(`    staff door ${staffDoor.data ? 'entered' : 'REFUSED'}: can_do(chat,view)=${canChat.error ? canChat.error.message : canChat.data}, students visible ${roster.error ? roster.error.message : roster.count}, my_children ${kidsAsStaff.data?.length ?? 0}`);
    // Then the parent door, on a fresh session of the same account.
    const s2 = await signInAs(sp.staff.email);
    const client2 = s2.client;
    const claims2 = JSON.parse(Buffer.from(s2.data.session.access_token.split('.')[1], 'base64url').toString());
    const parentDoor = await db.rpc('enter_parent_door', { p_user: data.user.id, p_school: sid, p_session: claims2.session_id });
    const kids = await client2.rpc('my_children');
    const board = await client2.from('communications').select('id', { count: 'exact', head: true });
    console.log(`    parent door ${parentDoor.data ? 'entered' : 'REFUSED'}: my_children = ${(kids.data ?? []).map((k) => `${k.first_name} (${k.class_name} ${k.section}, ${k.session_name})`).join('; ') || kids.error?.message || 'none'}; notices ${board.count ?? board.error?.message}`);
    // What entering the parent door did to the staff door (see the report).
    const after = await db.rpc('memberships_for', { p_user: data.user.id });
    const m2 = (after.data ?? []).find((m) => m.school_id === sid);
    sp.flipped = m2?.coarse_role === 'parent';
    console.log(`    after the parent door: membership coarse_role = ${m2?.coarse_role} [${(m2?.role_names ?? []).join(',')}]${sp.flipped ? '  ← staff door lost; restoring' : ''}`);
    await signOutHere(client);
    await signOutHere(client2);
    if (sp.flipped) await settleStaffParent(sp);
  }
}


/** The user's checklist, as signed-in people see it — anything empty is called out. */
async function verifyUserList() {
  banner('verify — what signed-in people see');
  const empty = [];
  const note = (label, n) => {
    console.log(`  ${label.padEnd(54)} ${n}`);
    if (n === 0 || n === null || n === undefined) empty.push(label);
  };
  const teacher = await signedIn('teacher');
  note('teacher@: conversations', (await teacher.from('conversations').select('id', { count: 'exact', head: true })).count);
  note('teacher@: chat messages', (await teacher.from('messages').select('id', { count: 'exact', head: true })).count);
  const principal = await signedIn('principal');
  note('principal@: helpdesk tickets', (await principal.from('tickets').select('id', { count: 'exact', head: true })).count);
  note('principal@: notices + campaigns', (await principal.from('communications').select('id', { count: 'exact', head: true })).count);

  const login = S.loginKeys.L1m;
  const { client: parent, data: si, error } = await signInAs(login.email);
  if (error) {
    console.log(`  ✗ ${login.email}: ${error.message}`);
    return;
  }
  const claims = JSON.parse(Buffer.from(si.session.access_token.split('.')[1], 'base64url').toString());
  await db.rpc('enter_parent_door', { p_user: si.user.id, p_school: sid, p_session: claims.session_id });
  const kids = (await parent.rpc('my_children')).data ?? [];
  const child = kids.find((k) => k.is_current_session) ?? kids[0];
  note(`parent ${login.email}: my_children (2026-27)`, kids.length);
  if (child) {
    note(`  conversations`, (await parent.from('conversations').select('id', { count: 'exact', head: true })).count);
    note(`  own help desk tickets`, (await parent.from('tickets').select('id', { count: 'exact', head: true })).count);
    note(`  notices on the board`, (await parent.from('communications').select('id', { count: 'exact', head: true })).count);
    note(`  form issues`, (await parent.from('parent_form_recipients').select('form_id', { count: 'exact', head: true })).count);
    note(`  attendance rows for ${child.first_name} (2026-27)`, (await parent.from('attendance').select('id', { count: 'exact', head: true }).eq('student_id', child.id)).count);
    note(`  fee challans for ${child.first_name}`, (await parent.from('fee_challans').select('id', { count: 'exact', head: true }).eq('student_id', child.id)).count);
    note(`  fee receipts for ${child.first_name}`, (await parent.from('fee_receipts').select('id', { count: 'exact', head: true }).eq('student_id', child.id)).count);
    const results = await parent.rpc('my_child_results', { p_student_id: child.id });
    note(`  results (my_child_results) for ${child.first_name}`, results.error ? `ERR ${results.error.message}` : (results.data?.length ?? 0));
  }
  await signOutHere(parent);
  console.log(empty.length ? `  ⚠ empty: ${empty.join('; ')}` : '  ✓ nothing on the list is empty');
}

/* -------------------------------------------------------------------------- */
/* Main                                                                        */
/* -------------------------------------------------------------------------- */

async function main() {
  console.log(`Communication, helpdesk, chat and parent portal for ${SCHOOL_CODE}, up to ${AS_OF}`);
  await loadAll();
  planLogins();
  await planStaffParents();
  if (want('staffparents')) await ensureStaffParents();
  if (want('logins')) await ensureParentLogins();
  else await attachExistingLogins();
  if (want('settings')) await ensureSettings();
  if (want('comms')) await ensureCommunications();
  else if (S.credentialLogs?.length) await writeLogs(S.credentialLogs);
  if (want('forms')) await ensureForms();
  if (want('helpdesk')) await ensureHelpdesk();
  if (want('chat')) await ensureChat();
  if (want('chat') || want('staffparents')) await ensureChat(chatScriptStaffParents(), 'chat:sentinel:staffparents', false);

  if (S.logSkipped.size) {
    const total = [...S.logSkipped.values()].reduce((a, b) => a + b, 0);
    console.log(`\n· message_log: ${S.logWritten} rows written; ${total} rows skipped — no partition for ${[...S.logSkipped.keys()].join(', ')}.`);
    console.log('  Re-run this stage once those monthly partitions exist; it fills in exactly the skipped rows.');
  } else if (S.logWritten) console.log(`\n· message_log: ${S.logWritten} rows written`);

  if (want('verify')) await verify();
  if (want('verify') || want('staffparents')) await verifyStaffParents();
  if (want('verify')) await verifyUserList();
  banner('done');
  console.log('  Parent logins (password Parent@12345):');
  for (const l of Object.values(S.loginKeys)) console.log(`    ${l.email.padEnd(36)} ${l.guardian.full_name} (${l.rel}, ${l.fam.tag})${l.viaStaff ? ` — staff login, password ${SP_PASSWORD}` : ''}`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  if (error.cause) console.error(error.cause);
  process.exit(1);
});
