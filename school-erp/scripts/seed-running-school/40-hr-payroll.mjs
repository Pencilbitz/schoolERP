/**
 * Stage 40 — staff HR: shifts, leave, attendance, payroll and the staff lifecycle.
 *
 * Fills one school (DEMOSCH01 by default) with two years of the office side of
 * running a staff room:
 *
 *   org         reporting heads (HODs → Vice Principal / Principal), staff.role_id
 *               for the four logins.
 *   shifts      General 08:15–15:30 and Transport 07:00–16:30, one assignment each.
 *   leave       six types, both leave calendars (2025-26 closed, 2026-27 current),
 *               grants (school / department / person), a two-level approval chain
 *               (reporting head → Principal), the legacy default policy and its
 *               assignments, comp-off rules per department, ~120 requests with
 *               their approval trails, comp-off credits, and balances generated
 *               by the app's own `generate_leave_balances` then charged with what
 *               was actually taken.
 *   attendance  one row per person per working day from their joining date, with
 *               in/out times the shift trigger turns into late / early / day value;
 *               leave on approved leave days; a handful of unauthorised absences.
 *   payroll     settings, components, PT slabs, salary structures (6% increment
 *               from April 2026), a loan and a festival advance, and nineteen
 *               monthly cycles (Apr 2025 → Oct 2026) run through the app's own
 *               `generate_payroll_cycle`, locked and paid (October locked only).
 *   lifecycle   staff groups, remark categories and remarks, one approved
 *               resignation that has not yet reached its last working day.
 *
 * Every write names this school. Nothing here sends a message: no notification,
 * outbox row or e-mail is created by any table or RPC this stage touches.
 *
 * Re-runnable: each step reads what is there and only adds what is missing
 * (attendance per month, payroll per cycle), so a failed run can be restarted.
 *
 *   node scripts/seed-running-school/40-hr-payroll.mjs
 *   node scripts/seed-running-school/40-hr-payroll.mjs --plan     # print the leave plan, write nothing
 */
import {
  AS_OF,
  SCHOOL_CODE,
  YEARS,
  addDays,
  banner,
  db,
  eachDay,
  istTimestamp,
  loadContext,
  must,
  rng,
  selectAll,
  signedIn,
  weekday,
  near,
} from './lib.mjs';

const PLAN_ONLY = process.argv.includes('--plan');

/* -------------------------------------------------------------------------- */
/* Plumbing                                                                    */
/* -------------------------------------------------------------------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const TRANSIENT = /timeout|canceling statement|fetch failed|ECONNRESET|ETIMEDOUT|socket hang up|502|503|504|Bad Gateway/i;

/** Run a PostgREST call; on a timeout or a dropped connection, wait and try once more. */
async function call(label, fn) {
  let res = await fn();
  if (res.error && TRANSIENT.test(`${res.error.message} ${res.error.details ?? ''}`)) {
    console.log(`  … ${label}: ${res.error.message} — retrying once`);
    await sleep(3000);
    res = await fn();
  }
  return must(label, res);
}

async function insertRows(table, rows, { chunk = 500, select = null } = {}) {
  const out = [];
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const data = await call(`insert ${table} [${i}..${i + part.length}]`, () => {
      const q = db.from(table).insert(part);
      return select ? q.select(select) : q;
    });
    if (data) out.push(...data);
  }
  return out;
}

const count = async (table, extra = (q) => q) => {
  const { count: n, error } = await extra(db.from(table).select('*', { count: 'exact', head: true }).eq('school_id', SID));
  if (error) throw new Error(`count ${table}: ${error.message}`);
  return n ?? 0;
};

const hhmm = (mins) => `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`;
const toMin = (t) => {
  const [h, m] = t.split(':').map(Number);
  return h * 60 + m;
};
const at = (date, mins) => istTimestamp(date, hhmm(mins));
const istDate = (ts) => new Date(new Date(ts).getTime() + 330 * 60000).toISOString().slice(0, 10);
const istMins = (ts) => {
  const d = new Date(new Date(ts).getTime() + 330 * 60000);
  return d.getUTCHours() * 60 + d.getUTCMinutes();
};
const monthStart = (d) => `${d.slice(0, 7)}-01`;
const monthEnd = (m) => addDays(`${addMonths(m, 1)}`, -1);
function addMonths(m, n) {
  const d = new Date(`${m.slice(0, 7)}-01T00:00:00Z`);
  d.setUTCMonth(d.getUTCMonth() + n);
  return d.toISOString().slice(0, 10);
}
const round1 = (x) => Math.round(x * 10) / 10;

/* -------------------------------------------------------------------------- */
/* Context                                                                     */
/* -------------------------------------------------------------------------- */

const ctx = await loadContext();
const SID = ctx.schoolId;
const PROFILE = {
  principal: ctx.logins.principal,
  accounts: ctx.logins.accounts,
  frontdesk: ctx.logins.frontdesk,
  teacher: ctx.logins.teacher,
};
if (!PROFILE.principal) throw new Error('principal login missing — run 00-core.mjs first');

const PAST = 2025;
const CURR = 2026;
const leaveYearOf = (d) => (d >= YEARS.current.start ? CURR : PAST);
const yearKeyOf = (d) => (d >= YEARS.current.start ? 'current' : 'past');
const AS_OF_END = istTimestamp(AS_OF, '18:00');

const staff = ctx.staff;
const byName = new Map(staff.map((s) => [`${s.first_name} ${s.last_name}`, s]));
const who = (name) => {
  const s = byName.get(name);
  if (!s) throw new Error(`no staff called ${name}`);
  return s;
};
const nameOf = (s) => `${s.first_name} ${s.last_name}`;
const PRINCIPAL = who('Lakshmi Narayan');
const VP = who('Ramesh Hegde');

const departments = must('departments', await db.from('departments').select('id, name').eq('school_id', SID));
const deptId = (n) => departments.find((d) => d.name === n)?.id ?? null;

const TEACHING_DEPTS = new Set(['Academics', 'Sports']);
const isTeaching = (s) => TEACHING_DEPTS.has(s.department);
const isTransport = (s) => s.department === 'Transport';
/** Who keeps the office open through the summer vacation (admissions, fees, the gate). */
const isVacationDuty = (s) =>
  s.department === 'Administration' ||
  s.department === 'Accounts' ||
  ['Security Guard', 'Housekeeping', 'Principal'].includes(s.designation);

/* Calendar as `leave_day_class` sees it: a school-wide closure, or a Sunday. */
const allHolidays = [...ctx.past.holidays, ...ctx.current.holidays];
const closed = new Set();
const examDays = new Set();
const eventDays = new Set();
for (const h of allHolidays) {
  for (const d of eachDay(h.start_date, h.end_date)) {
    if (h.closes_school && h.is_school_wide !== false) closed.add(d);
    else if (h.holiday_type === 'exam') examDays.add(d);
    else if (h.holiday_type !== 'optional') eventDays.add(d);
  }
}
const isWorking = (d) => weekday(d) !== 0 && !closed.has(d);
function nthWorking(start, n) {
  let c = 0;
  for (let d = start; ; d = addDays(d, 1)) {
    if (isWorking(d) && ++c === n) return d;
  }
}
const workingBetween = (a, b) => eachDay(a, b).filter(isWorking);
const nextWorking = (d) => {
  let x = d;
  while (!isWorking(x)) x = addDays(x, 1);
  return x;
};
const summerVacation = allHolidays.filter((h) => /summer/i.test(h.name)).map((h) => [h.start_date, h.end_date]);

/* -------------------------------------------------------------------------- */
/* Org: who reports to whom                                                    */
/* -------------------------------------------------------------------------- */

function headOf(s) {
  const n = nameOf(s);
  if (s.id === PRINCIPAL.id) return null;
  if (s.id === VP.id) return PRINCIPAL;
  switch (s.designation) {
    case 'Pre-Primary Teacher':
      return n === 'Shalini Rao' ? VP : who('Shalini Rao');
    case 'Sports Coach':
      return who('Prakash Naidu');
    case 'Office Manager':
    case 'Accountant':
    case 'Transport Incharge':
      return PRINCIPAL;
    case 'Receptionist':
    case 'Office Assistant':
    case 'School Nurse':
    case 'Housekeeping':
    case 'Security Guard':
      return who('Anita Joshi');
    case 'Accounts Assistant':
      return who('Srinivas Murthy');
    case 'Driver':
    case 'Bus Attendant':
      return who('Naveen Shetty');
    case 'Lab Assistant':
      return who('Suresh Pillai');
    case 'Counsellor':
    case 'Librarian':
      return VP;
    default:
      return VP; // every other teacher
  }
}
const HEAD = new Map(staff.map((s) => [s.id, headOf(s)?.id ?? null]));

async function seedOrg() {
  banner('org — reporting heads');
  const rows = must('staff heads', await db.from('staff').select('id, reporting_head_id, role_id').eq('school_id', SID));
  const loginRole = new Map([
    [PRINCIPAL.id, ctx.roleId('Administrator')],
    [who('Deepa Nair').id, ctx.roleId('Teacher')],
    [who('Srinivas Murthy').id, ctx.roleId('Accountant')],
    [who('Swathi Gowda').id, ctx.roleId('Front Desk')],
  ]);
  let changed = 0;
  for (const r of rows) {
    const patch = {};
    if ((r.reporting_head_id ?? null) !== HEAD.get(r.id)) patch.reporting_head_id = HEAD.get(r.id);
    if (loginRole.has(r.id) && r.role_id !== loginRole.get(r.id)) patch.role_id = loginRole.get(r.id);
    if (!Object.keys(patch).length) continue;
    await call('staff head', () => db.from('staff').update(patch).eq('id', r.id).eq('school_id', SID));
    changed++;
  }
  console.log(changed ? `✓ ${changed} staff rows updated` : '· reporting heads already set');
}

/* -------------------------------------------------------------------------- */
/* Shifts                                                                      */
/* -------------------------------------------------------------------------- */

const SHIFTS = [
  {
    name: 'General',
    starts_at: '08:15',
    ends_at: '15:30',
    grace_in_minutes: 10,
    grace_out_minutes: 10,
    break_minutes: 40,
    min_full_day_minutes: 300,
    min_half_day_minutes: 150,
    half_day_after_late_minutes: 120,
    weekly_offs: [0],
    is_default: true,
  },
  {
    name: 'Transport',
    starts_at: '07:00',
    ends_at: '16:30',
    grace_in_minutes: 10,
    grace_out_minutes: 10,
    break_minutes: 60,
    min_full_day_minutes: 420,
    min_half_day_minutes: 210,
    half_day_after_late_minutes: 120,
    weekly_offs: [0],
    is_default: false,
  },
];
const shiftOf = (s) => (isTransport(s) ? SHIFTS[1] : SHIFTS[0]);
const shiftIds = {};

async function seedShifts() {
  banner('shifts');
  const existing = must('shifts', await db.from('staff_shifts').select('id, name').eq('school_id', SID));
  for (const sh of SHIFTS) {
    let row = existing.find((e) => e.name === sh.name);
    if (!row) {
      row = (await insertRows('staff_shifts', [{ school_id: SID, ...sh, created_at: '2025-03-20T05:30:00Z' }], { select: 'id, name' }))[0];
      console.log(`✓ shift ${sh.name} ${sh.starts_at}–${sh.ends_at}`);
    }
    shiftIds[sh.name] = row.id;
  }
  const assigned = new Set(
    must('assignments', await db.from('staff_shift_assignments').select('staff_id').eq('school_id', SID)).map((a) => a.staff_id),
  );
  const rows = staff
    .filter((s) => !assigned.has(s.id))
    .map((s) => {
      const from = s.date_of_joining > YEARS.past.start ? s.date_of_joining : YEARS.past.start;
      return {
        school_id: SID,
        staff_id: s.id,
        shift_id: shiftIds[shiftOf(s).name],
        weekday: null,
        effective_from: from,
        note: isTransport(s) ? 'Bus routes start at 07:15' : null,
        created_by: PROFILE.principal,
        created_at: from === YEARS.past.start ? '2025-03-24T06:00:00Z' : `${addDays(from, -3)}T06:00:00Z`,
      };
    });
  if (rows.length) await insertRows('staff_shift_assignments', rows);
  console.log(`· ${Object.keys(shiftIds).length} shifts, ${assigned.size + rows.length} assignments (${rows.length} new)`);
}

/* -------------------------------------------------------------------------- */
/* Leave masters                                                               */
/* -------------------------------------------------------------------------- */

const TYPES = [
  {
    code: 'CL', name: 'Casual Leave', color: 'sky', sort_order: 10, pro_rata: true, max_days_per_request: 3,
    description: 'Short personal leave. Up to 3 days at a time; half days allowed. Lapses at the end of the leave year.',
  },
  {
    code: 'SL', name: 'Sick Leave', color: 'rose', sort_order: 20, pro_rata: true, requires_document: true, document_required_above: 2,
    description: 'Illness or a medical appointment. A medical certificate is needed for more than 2 days.',
  },
  {
    code: 'EL', name: 'Earned Leave', color: 'emerald', sort_order: 30, pro_rata: true, min_days_per_request: 1, requires_notice_days: 7,
    carry_forward_max: 30, lapse_on_year_end: false, allow_encashment: true, encashment_limit: 15, allow_accumulation: true, accumulation_limit: 60,
    description: 'Planned leave, applied 7 days ahead. Up to 30 days carry forward; encashable at exit.',
  },
  {
    code: 'ML', name: 'Maternity Leave', color: 'violet', sort_order: 40, min_days_per_request: 1, max_days_per_request: 182,
    credit_after_joining_days: 80, gender_restriction: 'F',
    description: '26 weeks under the Maternity Benefit Act, 1961, after 80 days of service.',
  },
  {
    code: 'CO', name: 'Compensatory Off', color: 'amber', sort_order: 50, max_days_per_request: 2,
    description: 'Earned for duty on a Sunday or a school holiday; credited by the office, used within the leave year.',
  },
  {
    code: 'LOP', name: 'Loss of Pay', color: 'slate', sort_order: 60, is_paid: false, counts_toward_balance: false,
    description: 'Unpaid leave, deducted from salary for the days taken.',
  },
];
const TYPE = {}; // code → { id, ...meta }

const CALENDARS = [
  { leave_year: PAST, name: '2025-26', starts_on: YEARS.past.start, ends_on: YEARS.past.end },
  { leave_year: CURR, name: '2026-27', starts_on: YEARS.current.start, ends_on: YEARS.current.end },
];
const CAL = {}; // leave_year → id

const NON_TEACHING_DEPTS = ['Administration', 'Accounts', 'Library', 'Transport', 'Health & Wellness', 'Support Services'];

/** The grants the school configured, per leave year. Narrowest wins, as in `effective_leave_grant`. */
function grantSpecs() {
  const out = [];
  for (const cal of CALENDARS) {
    const y = cal.leave_year;
    const school = (code, days, name, cf = 0) => out.push({ y, code, scope: 'school', days, name, cf });
    school('CL', 12, 'Casual Leave');
    school('SL', 10, 'Sick Leave');
    school('EL', 6, 'Earned Leave — teaching staff', 30);
    school('ML', 182, 'Maternity Leave');
    school('CO', 0, 'Compensatory Off (credited when earned)');
    school('LOP', 0, 'Loss of Pay');
    for (const d of NON_TEACHING_DEPTS) out.push({ y, code: 'EL', scope: 'department', dept: d, days: 15, name: `Earned Leave — ${d}`, cf: 30 });
    out.push({ y, code: 'CL', scope: 'staff', staff: PRINCIPAL.id, days: 15, name: 'Casual Leave — Principal', cf: 0 });
  }
  return out;
}

/** What one person is entitled to, mirroring the grants above and the generator's pro-rata. */
function entitlement(s, code, y) {
  let days;
  if (code === 'CL') days = s.id === PRINCIPAL.id ? 15 : 12;
  else if (code === 'SL') days = 10;
  else if (code === 'EL') days = NON_TEACHING_DEPTS.includes(s.department) ? 15 : 6;
  else if (code === 'ML') days = s.gender === 'F' ? 182 : 0;
  else return 0;
  const start = y === PAST ? YEARS.past.start : YEARS.current.start;
  const end = y === PAST ? YEARS.past.end : YEARS.current.end;
  if (['CL', 'SL', 'EL'].includes(code) && s.date_of_joining > start) {
    if (s.date_of_joining > end) return 0;
    const months = (Number(end.slice(0, 4)) * 12 + Number(end.slice(5, 7))) - (Number(s.date_of_joining.slice(0, 4)) * 12 + Number(s.date_of_joining.slice(5, 7))) + 1;
    days = round1((days * Math.min(12, months)) / 12);
  }
  return days;
}

async function seedLeaveMasters() {
  banner('leave — types, calendars, settings, grants, chain');

  // Types
  const existing = must('types', await db.from('leave_types').select('id, code').eq('school_id', SID));
  for (const t of TYPES) {
    const row = {
      school_id: SID,
      code: t.code,
      name: t.name,
      description: t.description,
      color: t.color,
      is_paid: t.is_paid ?? true,
      counts_toward_balance: t.counts_toward_balance ?? true,
      is_active: true,
      sort_order: t.sort_order,
      assign_cycle: 'yearly',
      lapse_on_year_end: t.lapse_on_year_end ?? true,
      pro_rata: t.pro_rata ?? false,
      credit_after_joining_days: t.credit_after_joining_days ?? null,
      allow_encashment: t.allow_encashment ?? false,
      encashment_limit: t.encashment_limit ?? null,
      allow_accumulation: t.allow_accumulation ?? false,
      accumulation_limit: t.accumulation_limit ?? null,
      requires_document: t.requires_document ?? false,
      document_required_above: t.document_required_above ?? null,
      min_days_per_request: t.min_days_per_request ?? 0.5,
      max_days_per_request: t.max_days_per_request ?? null,
      requires_notice_days: t.requires_notice_days ?? null,
      gender_restriction: t.gender_restriction ?? null,
      carry_forward_max: t.carry_forward_max ?? 0,
    };
    const hit = existing.find((e) => e.code.toLowerCase() === t.code.toLowerCase());
    if (hit) {
      await call(`type ${t.code}`, () => db.from('leave_types').update(row).eq('id', hit.id).eq('school_id', SID));
      TYPE[t.code] = { ...t, id: hit.id };
    } else {
      const ins = await insertRows('leave_types', [{ ...row, created_at: '2025-03-20T05:30:00Z' }], { select: 'id' });
      TYPE[t.code] = { ...t, id: ins[0].id };
    }
  }
  console.log(`· ${TYPES.length} leave types`);

  // Calendars: 2026-27 is the current one; 2025-26 is re-opened while this stage writes into it.
  const cals = must('calendars', await db.from('leave_calendars').select('*').eq('school_id', SID));
  for (const c of CALENDARS) {
    let row = cals.find((x) => x.leave_year === c.leave_year);
    if (!row) {
      row = (
        await insertRows('leave_calendars', [{ school_id: SID, ...c, is_current: false, created_at: `${addDays(c.starts_on, -12)}T05:30:00Z` }], {
          select: 'id, is_closed, is_current',
        })
      )[0];
    } else if (row.is_closed) {
      await call('reopen calendar', () => db.from('leave_calendars').update({ is_closed: false }).eq('id', row.id).eq('school_id', SID));
    }
    CAL[c.leave_year] = row.id;
  }
  await call('calendar not current', () => db.from('leave_calendars').update({ is_current: false }).eq('id', CAL[PAST]).eq('school_id', SID));
  await call('calendar current', () => db.from('leave_calendars').update({ is_current: true }).eq('id', CAL[CURR]).eq('school_id', SID));
  console.log('· calendars 2025-26, 2026-27 (current)');

  // Settings
  await call('leave settings', () =>
    db.from('leave_settings').upsert(
      {
        school_id: SID,
        leave_year_start_month: 4,
        leave_year_start_day: 1,
        sandwich_rule: false,
        notify_head_on_apply: true,
        notify_hr_on_apply: false,
        allow_half_day: true,
        allow_negative_balance: false,
        min_notice_days: 0,
        holiday_preceding_leave: 'holiday',
        holiday_succeeding_leave: 'holiday',
        holiday_between_leave: 'holiday',
        allow_without_balance: false,
        lwp_leave_type_id: TYPE.LOP.id,
        between_holidays_as_lwp: false,
        between_holidays_lwp_type_id: null,
        comp_off_leave_type_id: TYPE.CO.id,
        created_at: '2025-03-20T05:30:00Z',
      },
      { onConflict: 'school_id' },
    ),
  );

  // Grants
  const grants = must('grants', await db.from('leave_grants').select('id, leave_type_id, calendar_id, scope, department_id, staff_id').eq('school_id', SID));
  const newGrants = [];
  for (const g of grantSpecs()) {
    const row = {
      school_id: SID,
      leave_type_id: TYPE[g.code].id,
      calendar_id: CAL[g.y],
      scope: g.scope,
      department_id: g.scope === 'department' ? deptId(g.dept) : null,
      staff_id: g.scope === 'staff' ? g.staff : null,
      annual_days: g.days,
      carry_forward_max: g.cf,
      is_active: true,
      name: g.name,
      effective_from: g.y === PAST ? YEARS.past.start : YEARS.current.start,
      effective_to: g.y === PAST ? YEARS.past.end : YEARS.current.end,
    };
    const hit = grants.find(
      (x) =>
        x.leave_type_id === row.leave_type_id &&
        x.calendar_id === row.calendar_id &&
        x.scope === row.scope &&
        (x.department_id ?? null) === row.department_id &&
        (x.staff_id ?? null) === row.staff_id,
    );
    if (!hit) newGrants.push({ ...row, created_at: g.y === PAST ? '2025-03-22T06:00:00Z' : '2026-03-25T06:00:00Z' });
  }
  if (newGrants.length) await insertRows('leave_grants', newGrants);
  console.log(`· grants: ${grantSpecs().length} (${newGrants.length} new)`);

  // Approval chain: reporting head, then the Principal.
  const levels = must('levels', await db.from('leave_approval_levels').select('id, level').eq('school_id', SID).eq('scope', 'school'));
  const wantLevels = [
    { level: 1, strategy: 'reporting_head', staff_id: null },
    { level: 2, strategy: 'staff', staff_id: PRINCIPAL.id },
  ].filter((l) => !levels.some((x) => x.level === l.level));
  if (wantLevels.length) {
    await insertRows(
      'leave_approval_levels',
      wantLevels.map((l) => ({ school_id: SID, scope: 'school', on_unresolved: 'skip', is_active: true, created_at: '2025-03-22T06:00:00Z', ...l })),
    );
  }
  console.log('· approval chain: reporting head → Principal');

  // Comp-off rules per department.
  const coRules = [
    ['Academics', 5],
    ['Sports', 5],
    ['Administration', 3],
    ['Transport', 3],
    ['Support Services', 3],
  ];
  await call('comp-off rules', () =>
    db.from('comp_off_department_settings').upsert(
      coRules.map(([d, max]) => ({ school_id: SID, department_id: deptId(d), is_enabled: true, max_limit: max, created_at: '2025-06-02T06:00:00Z' })),
      { onConflict: 'school_id,department_id' },
    ),
  );
  console.log(`· comp-off enabled for ${coRules.map((r) => r[0]).join(', ')}`);

  // The legacy policy objects some screens still count ("unassigned").
  let policy = must('policy', await db.from('leave_policies').select('id').eq('school_id', SID).eq('is_default', true).maybeSingle());
  if (!policy) {
    policy = (
      await insertRows(
        'leave_policies',
        [
          {
            school_id: SID,
            name: 'Standard Staff Leave Policy',
            description: 'Casual, sick, earned, maternity and comp-off leave for all staff. Reporting head, then Principal.',
            is_default: true,
            is_active: true,
            requires_reporting_head_approval: true,
            requires_department_head_approval: false,
            requires_hr_approval: false,
            min_notice_days: 0,
            allow_half_day: true,
            allow_negative_balance: false,
            created_at: '2025-03-20T05:30:00Z',
          },
        ],
        { select: 'id' },
      )
    )[0];
  }
  TYPE.policyId = policy.id;
  const ents = must('entitlements', await db.from('leave_policy_entitlements').select('leave_type_id, calendar_id').eq('school_id', SID));
  const entRows = [];
  for (const cal of CALENDARS) {
    for (const t of TYPES) {
      if (ents.some((e) => e.leave_type_id === TYPE[t.code].id && e.calendar_id === CAL[cal.leave_year])) continue;
      const g = grantSpecs().find((x) => x.y === cal.leave_year && x.code === t.code && x.scope === 'school');
      entRows.push({
        school_id: SID,
        policy_id: policy.id,
        leave_type_id: TYPE[t.code].id,
        calendar_id: CAL[cal.leave_year],
        annual_days: g.days,
        accrual: 'yearly',
        carry_forward_max: g.cf,
        min_days_per_request: t.min_days_per_request ?? 0.5,
        max_days_per_request: t.max_days_per_request ?? null,
        requires_notice_days: t.requires_notice_days ?? null,
        gender_restriction: t.gender_restriction ? 'female' : null,
        is_active: true,
        created_at: cal.leave_year === PAST ? '2025-03-20T05:30:00Z' : '2026-03-25T06:00:00Z',
        updated_at: cal.leave_year === PAST ? '2025-03-20T05:30:00Z' : '2026-03-25T06:00:00Z',
      });
    }
  }
  if (entRows.length) await insertRows('leave_policy_entitlements', entRows);
  for (const cal of CALENDARS) {
    await call('entitlement dates', () =>
      db.from('leave_policy_entitlements')
        .update({ created_at: cal.leave_year === PAST ? '2025-03-20T05:30:00Z' : '2026-03-25T06:00:00Z' })
        .eq('school_id', SID).eq('calendar_id', CAL[cal.leave_year]).gt('created_at', AS_OF_END),
    );
  }
  const assigned = new Set(
    must('assignments', await db.from('leave_policy_assignments').select('staff_id').eq('school_id', SID)).map((a) => a.staff_id),
  );
  const asg = staff
    .filter((s) => !assigned.has(s.id))
    .map((s) => {
      const from = s.date_of_joining > YEARS.past.start ? s.date_of_joining : YEARS.past.start;
      return {
        school_id: SID,
        staff_id: s.id,
        policy_id: policy.id,
        effective_from: from,
        assigned_by: PROFILE.principal,
        created_at: `${addDays(from, -5)}T06:00:00Z`,
      };
    });
  if (asg.length) await insertRows('leave_policy_assignments', asg);
  console.log(`· default policy, ${entRows.length} new entitlements, ${asg.length} new assignments`);
}

/* -------------------------------------------------------------------------- */
/* Comp off — Sundays and a holiday worked for the big events                  */
/* -------------------------------------------------------------------------- */

/*
 * `grant_comp_off` refuses a day the school was open, and Annual Day (Sat 31 Jan
 * 2026) and Sports Day (Sat 13 Dec 2025) were both ordinary working Saturdays.
 * The days that earn comp off are the closures worked FOR them: the Sunday
 * heats and ground preparation before Sports Day, the Sunday dress rehearsal
 * before Annual Day, and the Independence Day programme on a holiday Saturday.
 */
const COMP_OFF = [
  {
    worked_on: '2025-12-07',
    days: 1,
    note: 'Sunday duty — Annual Sports Day heats and ground preparation',
    names: ['Prakash Naidu', 'Vinod Kumar', 'Ramesh Hegde', 'Rohit Menon', 'Sunita Sharma', 'Suresh Pillai', 'Gopal Desai', 'Mahesh Patil', 'Ramappa Lamani'],
    hours: ['07:30', '13:30'],
  },
  {
    worked_on: '2026-01-25',
    days: 1,
    note: 'Sunday duty — Annual Day dress rehearsal',
    names: ['Radha Srinivasan', 'Joseph Fernandes', 'Shalini Rao', 'Sarah Thomas', 'Neha Kapoor', 'Priya Iyer', 'Anjali Bhat', 'Kavya Murthy', 'Deepa Nair', 'Prakash Naidu', 'Raju Basavaiah', 'Ramappa Lamani', 'Nagamma Hanumaiah', 'Mahesh Patil'],
    hours: ['09:00', '16:00'],
  },
  {
    worked_on: '2026-08-15',
    days: 0.5,
    note: 'Independence Day — flag hoisting and cultural programme (holiday)',
    names: ['Prakash Naidu', 'Vinod Kumar', 'Radha Srinivasan', 'Joseph Fernandes', 'Rekha Verma', 'Karthik Reddy', 'Ramappa Lamani', 'Nagamma Hanumaiah'],
    hours: ['07:30', '11:15'],
  },
];
const compOffWorked = new Map(); // staffId|date → event
for (const e of COMP_OFF) for (const n of e.names) compOffWorked.set(`${who(n).id}|${e.worked_on}`, e);

async function seedCompOff() {
  banner('comp-off credits');
  const have = new Set(must('credits', await db.from('comp_off_credits').select('staff_id, worked_on').eq('school_id', SID)).map((c) => `${c.staff_id}|${c.worked_on}`));
  const rows = [];
  for (const e of COMP_OFF) {
    if (isWorking(e.worked_on)) throw new Error(`${e.worked_on} is a working day — comp off would be refused`);
    for (const n of e.names) {
      const s = who(n);
      if (have.has(`${s.id}|${e.worked_on}`)) continue;
      rows.push({
        school_id: SID,
        staff_id: s.id,
        worked_on: e.worked_on,
        days: e.days,
        note: e.note,
        granted_by: PROFILE.principal,
        created_at: at(nextWorking(addDays(e.worked_on, 1)), 11 * 60 + 20),
      });
    }
  }
  if (rows.length) await insertRows('comp_off_credits', rows);
  console.log(`· ${COMP_OFF.reduce((a, e) => a + e.names.length, 0)} credits (${rows.length} new)`);
}

/* -------------------------------------------------------------------------- */
/* Leave plan                                                                  */
/* -------------------------------------------------------------------------- */

const REASONS = {
  CL: ['Personal work', 'Family function', 'Attending a wedding in the family', 'Bank work', 'House shifting', "Child's PTM at school", 'Travelling to native place', 'Religious function at home', 'Passport appointment', 'Property registration work', 'Guests at home', 'Vehicle RTO work'],
  SL: ['Fever and cold', 'Viral fever', 'Severe migraine', 'Stomach infection', 'Dental treatment', "Doctor's appointment", 'Back pain — advised rest by doctor', 'Eye infection', 'Throat infection'],
  EL: ['Family vacation', "Sister's wedding", 'Travelling to native place for a family event', 'Pilgrimage to Tirupati', "Father's cataract surgery", 'Family trip to Kerala'],
};
const APPROVE_NOTES = ['Approved.', 'Approved — please hand over your classes to the substitute teacher.', 'Ok. Arrange substitution with the coordinator.', 'Approved.'];

/** One leave request, with its trail, built the way submit/decide/finalize would leave it. */
function buildPlan() {
  const R = rng(`${SCHOOL_CODE}-hr-leave-v1`);
  const plan = [];
  const busy = new Map(); // staffId → [[start,end]]
  const used = new Map(); // staffId|year|code → days

  const credits = new Map(); // staffId|year → days
  for (const e of COMP_OFF) for (const n of e.names) {
    const k = `${who(n).id}|${leaveYearOf(e.worked_on)}`;
    credits.set(k, (credits.get(k) ?? 0) + e.days);
  }
  const available = (s, code, y) => {
    const cap = code === 'CO' ? credits.get(`${s.id}|${y}`) ?? 0 : entitlement(s, code, y);
    return cap - (used.get(`${s.id}|${y}|${code}`) ?? 0);
  };
  const overlaps = (s, a, b) => (busy.get(s.id) ?? []).some(([x, y]) => a <= y && b >= x);
  const ML_WINDOW = { staff: who('Pooja Shetty').id, from: '2025-08-18', to: '2026-02-14' };

  function add(spec) {
    const s = typeof spec.who === 'string' ? who(spec.who) : spec.who;
    const code = spec.code;
    const half = !!spec.half;
    if (!isWorking(spec.start)) throw new Error(`plan: ${spec.start} is not a working day (${nameOf(s)} ${code})`);
    const end = half ? spec.start : spec.end ?? nthWorking(spec.start, spec.n ?? 1);
    const total = half ? 0.5 : workingBetween(spec.start, end).length;
    const y = leaveYearOf(spec.start);
    if (leaveYearOf(end) !== y) return false;
    if (s.date_of_joining > spec.start) return false;
    if (overlaps(s, spec.start, end)) return false;
    if (s.id === ML_WINDOW.staff && code !== 'ML' && spec.start <= ML_WINDOW.to && end >= ML_WINDOW.from) return false;
    const status = spec.status ?? 'approved';
    const holds = status === 'approved' || status === 'pending';
    if (holds && code !== 'LOP' && available(s, code, y) < total) {
      if (spec.scripted) throw new Error(`plan: ${nameOf(s)} has no ${code} left for ${spec.start}`);
      return false;
    }
    const req = { s, code, start: spec.start, end, half, session: half ? spec.session ?? R.pick(['first_half', 'second_half']) : null, total, y, status, spec };
    if (holds) {
      busy.set(s.id, [...(busy.get(s.id) ?? []), [spec.start, end]]);
      if (code !== 'LOP') used.set(`${s.id}|${y}|${code}`, (used.get(`${s.id}|${y}|${code}`) ?? 0) + total);
    }
    plan.push(req);
    return true;
  }

  /* ---- 2025-26: the stories ---------------------------------------------- */
  add({ scripted: true, who: 'Pooja Shetty', code: 'ML', start: '2025-08-18', end: '2026-02-14', applied: ['2025-07-28', '10:30'],
    reason: 'Maternity leave — expected date of delivery 6 Sep 2025. Medical certificate attached.' });
  for (const [st, n] of [['2025-06-23', 2], ['2025-07-21', 3], ['2025-08-28', 2], ['2025-10-13', 3], ['2025-11-24', 2]])
    add({ scripted: true, who: 'Raju Basavaiah', code: 'CL', start: st, n });
  add({ scripted: true, who: 'Raju Basavaiah', code: 'LOP', start: '2026-01-19', n: 3, reason: 'Family function at native place (Hassan) — casual leave exhausted' });
  for (const st of ['2025-06-09', '2025-08-04', '2025-09-08', '2025-11-10']) add({ scripted: true, who: 'Gowramma Kempaiah', code: 'CL', start: st, n: 3 });
  add({ scripted: true, who: 'Gowramma Kempaiah', code: 'SL', start: '2025-12-15', n: 2 });
  add({ scripted: true, who: 'Gowramma Kempaiah', code: 'LOP', start: '2026-02-09', n: 5, reason: 'Mother hospitalised at Mandya — no leave balance left' });
  for (const st of ['2025-07-07', '2025-09-01', '2025-10-27', '2026-01-05']) add({ scripted: true, who: 'Shivakumar Nayak', code: 'CL', start: st, n: 3 });
  add({ scripted: true, who: 'Shivakumar Nayak', code: 'LOP', start: '2026-03-16', n: 3, reason: 'Personal work at native village — casual leave exhausted' });

  add({ scripted: true, who: 'Vinod Kumar', code: 'CO', start: '2025-12-22', reason: 'Comp off for Sports Day heats (7 Dec)' });
  add({ scripted: true, who: 'Rohit Menon', code: 'CO', start: '2026-02-06', reason: 'Comp off for Sports Day duty (7 Dec)' });
  add({ scripted: true, who: 'Radha Srinivasan', code: 'CO', start: '2026-02-16', reason: 'Comp off for Annual Day rehearsal (25 Jan)' });
  add({ scripted: true, who: 'Ramappa Lamani', code: 'CO', start: '2026-02-20', reason: 'Comp off — Sunday duty' });
  add({ scripted: true, who: 'Prakash Naidu', code: 'CO', start: '2026-02-23', n: 2, reason: 'Comp off for Sports Day and Annual Day Sundays' });
  add({ scripted: true, who: 'Deepa Nair', code: 'CO', start: '2026-02-27', half: true, session: 'second_half', reason: 'Comp off (Annual Day rehearsal) — half day' });
  add({ scripted: true, who: 'Joseph Fernandes', code: 'CO', start: '2026-03-20', reason: 'Comp off for Annual Day rehearsal (25 Jan)' });

  add({ scripted: true, who: 'Farhan Ahmed', code: 'CL', start: '2025-09-22', n: 2, status: 'rejected', reject: [1, 'Half-yearly examinations are on and you are on the invigilation roster. Please apply after 26 Sep.'], applied: ['2025-09-17', '16:10'] });
  add({ scripted: true, who: 'Karthik Reddy', code: 'CL', start: '2025-12-13', status: 'rejected', reject: [1, 'Annual Sports Day — all staff are on duty.'], applied: ['2025-12-09', '15:50'] });
  add({ scripted: true, who: 'Basavaraj Hosamani', code: 'EL', start: '2025-11-03', n: 6, status: 'rejected', reject: [2, 'Two drivers are already on leave that week. Please re-apply for the December break.'], applied: ['2025-10-20', '16:30'] });
  add({ scripted: true, who: 'Neha Kapoor', code: 'CL', start: '2026-03-09', n: 3, status: 'rejected', reject: [1, 'Annual examinations are in progress. Not possible this week.'], applied: ['2026-03-04', '16:05'] });
  add({ scripted: true, who: 'Meena Krishnan', code: 'CL', start: '2025-07-31', n: 2, status: 'cancelled', cancel: ['2025-07-28', 'Function postponed'], applied: ['2025-07-24', '16:20'] });
  add({ scripted: true, who: 'Anil Kamath', code: 'EL', start: '2025-10-27', n: 3, status: 'cancelled', cancel: ['2025-10-15', 'Travel plan cancelled'], applied: ['2025-10-06', '15:40'] });

  /* ---- 2026-27: the stories ---------------------------------------------- */
  add({ scripted: true, who: 'Shivakumar Nayak', code: 'CL', start: '2026-07-27', n: 3, reason: 'Travelling to native village for harvest' });
  add({ scripted: true, who: 'Shivakumar Nayak', code: 'LOP', start: '2026-07-30', n: 3, reason: 'Extended stay at native village — beyond the 3-day casual leave limit' });
  add({ scripted: true, who: 'Gowramma Kempaiah', code: 'LOP', start: '2026-10-05', n: 2, reason: "Son's college admission at Mysuru — keeping casual leave for Deepavali" });
  add({ scripted: true, who: 'Rekha Verma', code: 'CO', start: '2026-09-04', half: true, session: 'first_half', reason: 'Comp off for Independence Day programme' });
  add({ scripted: true, who: 'Ramappa Lamani', code: 'CO', start: '2026-10-09', half: true, session: 'second_half', reason: 'Comp off for Independence Day duty' });
  add({ scripted: true, who: 'Pavithra Shenoy', code: 'EL', start: '2026-06-08', n: 6, status: 'rejected', reject: [1, 'School reopens on 8 June and the fee counter needs you. Please take it after 20 June.'], applied: ['2026-05-25', '11:40'], reason: 'Family trip to Kerala' });
  add({ scripted: true, who: 'Pavithra Shenoy', code: 'EL', start: '2026-06-22', n: 5, applied: ['2026-06-01', '16:15'], reason: 'Family trip to Kerala (rescheduled)' });
  add({ scripted: true, who: 'Manoj Pandey', code: 'CL', start: '2026-07-16', n: 2, status: 'rejected', reject: [1, 'Unit Test 1 is on this week. Please reschedule.'], applied: ['2026-07-13', '15:55'] });
  add({ scripted: true, who: 'Sneha Agarwal', code: 'CL', start: '2026-08-28', status: 'cancelled', cancel: ['2026-08-24', 'Not needed — exam duty swapped'], applied: ['2026-08-20', '16:00'] });
  add({ scripted: true, who: 'Vivek Acharya', code: 'CL', start: '2026-09-11', reason: 'Bank work (home loan documentation)', applied: ['2026-09-08', '15:45'] });
  // Waiting on somebody, as of the end of October.
  add({ scripted: true, who: 'Deepa Nair', code: 'CL', start: near('2026-11-19'), n: 2, status: 'pending', pendingLevel: 1, applied: [near('2026-10-29'), '17:05'], reason: 'Family function in Thrissur' });
  add({ scripted: true, who: 'Geetha Raman', code: 'CL', start: near('2026-11-10'), n: 2, status: 'pending', pendingLevel: 2, applied: [near('2026-10-27'), '15:20'], reason: 'House shifting' });
  add({ scripted: true, who: 'Naveen Shetty', code: 'EL', start: near('2026-11-16'), n: 6, status: 'pending', pendingLevel: 1, applied: [near('2026-10-26'), '10:45'], reason: "Sister's wedding at Udupi" });
  add({ scripted: true, who: 'Mary Joseph', code: 'CL', start: near('2026-11-13'), status: 'pending', pendingLevel: 1, applied: [near('2026-10-30'), '14:30'], reason: 'Passport appointment' });
  add({ scripted: true, who: 'Arvind Joshi', code: 'CL', start: near('2026-11-11'), status: 'pending', pendingLevel: 1, applied: [near('2026-10-31'), '12:10'], reason: "Daughter's school annual day" });
  add({ scripted: true, who: 'Shruti Menon', code: 'CL', start: near('2026-11-09'), half: true, session: 'first_half', status: 'pending', pendingLevel: 1, applied: [near('2026-10-31'), '15:30'], reason: "Doctor's appointment" });

  /* ---- Everybody else, at random ----------------------------------------- */
  const pool = staff.filter((s) => s.id !== who('Pooja Shetty').id || true);
  for (const [yk, budget] of [['past', 50], ['current', 32]]) {
    const window = yk === 'past' ? ctx.past.days : ctx.current.days.filter((d) => d <= addDays(AS_OF, -3));
    let made = 0;
    for (let guard = 0; made < budget && guard < 20000; guard++) {
      const s = R.pick(pool);
      const teach = isTeaching(s);
      const x = R();
      const code = x < 0.58 ? 'CL' : x < 0.88 ? 'SL' : !teach || R.chance(0.35) ? 'EL' : 'CL';
      const start = R.pick(window);
      if (teach && (examDays.has(start) || eventDays.has(start))) continue;
      let n = 1;
      let half = false;
      if (code === 'CL') {
        const r = R();
        if (r < 0.14) half = true;
        else n = r < 0.66 ? 1 : r < 0.92 ? 2 : 3;
      } else if (code === 'SL') {
        const r = R();
        if (r < 0.1) half = true;
        else n = r < 0.55 ? 1 : r < 0.82 ? 2 : r < 0.95 ? 3 : 4;
      } else {
        n = teach ? R.int(1, 3) : R.int(2, 5);
      }
      const end = half ? start : nthWorking(start, n);
      if (teach && workingBetween(start, end).some((d) => examDays.has(d) || eventDays.has(d))) continue;
      if (yk === 'current' && end > addDays(AS_OF, -2)) continue;
      const status = R.chance(0.035) ? 'cancelled' : 'approved';
      const ok = add({ who: s, code, start, n, half, status, cancel: status === 'cancelled' ? [null, R.pick(['Plan changed', 'Not required any more', 'Postponed'])] : null });
      if (ok) made++;
    }
  }

  /* ---- Timestamps and the approval trail --------------------------------- */
  const principalId = PRINCIPAL.id;
  for (const r of plan) {
    const sp = r.spec;
    const RR = rng(`${SCHOOL_CODE}-leave-${r.s.employee_no}-${r.start}-${r.code}`);
    r.reason = sp.reason ?? (r.code === 'CO' ? 'Compensatory off' : RR.pick(REASONS[r.code] ?? REASONS.CL));
    // When it was asked for.
    let created;
    if (sp.applied) created = istTimestamp(sp.applied[0], sp.applied[1]);
    else if (r.code === 'SL' && RR.chance(0.55)) {
      const back = nextWorking(addDays(r.end, 1));
      created = at(back, RR.int(9 * 60 + 5, 10 * 60 + 30)); // applied on return
    } else if (r.code === 'SL') created = at(r.start, RR.int(6 * 60 + 50, 7 * 60 + 55));
    else if (r.code === 'CL' && RR.chance(0.18)) created = at(r.start, RR.int(7 * 60, 8 * 60)); // emergency
    else {
      const lead = r.code === 'EL' ? RR.int(8, 20) : r.code === 'ML' ? 21 : r.code === 'LOP' ? RR.int(2, 6) : RR.int(1, 6);
      let d = addDays(r.start, -lead);
      while (weekday(d) === 0) d = addDays(d, -1);
      created = at(d, RR.int(15 * 60 + 35, 17 * 60 + 40));
    }
    if (r.status !== 'pending' && created > AS_OF_END) created = istTimestamp(AS_OF, '09:00');
    r.created = created;

    // The chain, as build_leave_approval_chain resolves it.
    const head = HEAD.get(r.s.id);
    const chain = [];
    const pendingIds = new Set();
    if (!head) chain.push({ level: 1, role: 'reporting_head', approver: null, status: 'skipped', note: 'No reporting head on record' });
    else {
      chain.push({ level: 1, role: 'reporting_head', approver: head, status: 'pending' });
      pendingIds.add(head);
    }
    if (principalId === r.s.id) chain.push({ level: 2, role: 'staff', approver: null, status: 'skipped', note: 'Cannot approve their own leave' });
    else if (pendingIds.has(principalId)) chain.push({ level: 2, role: 'staff', approver: null, status: 'skipped', note: 'Already approving at an earlier level' });
    else chain.push({ level: 2, role: 'staff', approver: principalId, status: 'pending' });
    r.chain = chain;

    // Decide it.
    let t = created;
    const decideAt = () => {
      let ms = new Date(t).getTime() + RR.int(40, 26 * 60) * 60000;
      let d = istDate(new Date(ms).toISOString());
      let m = istMins(new Date(ms).toISOString());
      if (m < 9 * 60 + 20) m = 9 * 60 + 20 + RR.int(0, 80);
      if (m > 17 * 60 + 40) {
        d = addDays(d, 1);
        m = 9 * 60 + 20 + RR.int(0, 120);
      }
      while (weekday(d) === 0) d = addDays(d, 1);
      let ts = at(d, m);
      if (r.status !== 'pending' && ts > AS_OF_END) ts = AS_OF_END;
      if (ts < t) ts = new Date(new Date(t).getTime() + 30 * 60000).toISOString();
      t = ts;
      return ts;
    };
    const open = chain.filter((c) => c.status === 'pending');
    r.decidedBy = null;
    r.decidedAt = null;
    r.decisionNote = null;
    r.currentLevel = null;
    if (r.status === 'approved') {
      for (const c of open) {
        c.status = 'approved';
        c.decidedBy = c.approver;
        c.decidedAt = decideAt();
        c.note = RR.chance(0.3) ? (r.code === 'SL' && r.total > 2 ? 'Approved. Submit the medical certificate on return.' : r.code === 'SL' ? 'Approved. Get well soon.' : RR.pick(APPROVE_NOTES)) : null;
        r.decidedBy = c.approver;
        r.decidedAt = c.decidedAt;
        r.decisionNote = c.note;
      }
      if (!open.length) r.decidedAt = created; // nobody above them: approved on submission
    } else if (r.status === 'rejected') {
      const [lvl, note] = sp.reject;
      for (const c of open) {
        if (c.level < lvl) {
          c.status = 'approved';
          c.decidedBy = c.approver;
          c.decidedAt = decideAt();
        } else if (c.level === lvl) {
          c.status = 'rejected';
          c.decidedBy = c.approver;
          c.decidedAt = decideAt();
          c.note = note;
          r.decidedBy = c.approver;
          r.decidedAt = c.decidedAt;
          r.decisionNote = note;
        } else {
          c.status = 'skipped';
          c.note = `Not reached — refused at level ${lvl}`;
        }
      }
    } else if (r.status === 'pending') {
      const lvl = sp.pendingLevel ?? 1;
      for (const c of open) {
        if (c.level < lvl) {
          c.status = 'approved';
          c.decidedBy = c.approver;
          c.decidedAt = decideAt();
        }
      }
      r.currentLevel = Math.min(...open.filter((c) => c.status === 'pending').map((c) => c.level));
    } else if (r.status === 'cancelled') {
      for (const c of open) c.status = 'skipped';
      const [day, why] = sp.cancel;
      const cd = day ?? (() => {
        let d = addDays(r.start, -1);
        while (weekday(d) === 0) d = addDays(d, -1);
        return d < istDate(created) ? istDate(created) : d;
      })();
      r.cancelledAt = at(cd, RR.int(8 * 60 + 30, 18 * 60));
      if (r.cancelledAt < created) r.cancelledAt = new Date(new Date(created).getTime() + 3 * 3600e3).toISOString();
      r.cancelReason = why;
    }
    r.updatedAt = r.status === 'cancelled' ? r.cancelledAt : r.status === 'pending' ? (open.find((c) => c.decidedAt)?.decidedAt ?? created) : (r.decidedAt ?? created);
  }

  plan.sort((a, b) => (a.created < b.created ? -1 : 1));
  return plan;
}

async function seedLeaveRequests(plan) {
  banner('leave requests');
  const have = await count('leave_requests');
  const haveApprovals = await count('leave_request_approvals');
  const wantApprovals = plan.reduce((a, r) => a + r.chain.length, 0);
  if (have === plan.length && haveApprovals === wantApprovals) {
    console.log(`· ${have} requests and ${haveApprovals} approval rows already present — kept`);
    return;
  }
  if (have > 0) {
    console.log(`· ${have} partial requests from an earlier run — clearing this school's own rows`);
    await call('clear approvals', () => db.from('leave_request_approvals').delete().eq('school_id', SID));
    await call('clear requests', () => db.from('leave_requests').delete().eq('school_id', SID));
  }
  const rows = plan.map((r) => ({
    school_id: SID,
    staff_id: r.s.id,
    reporting_head_id: HEAD.get(r.s.id),
    leave_type: TYPE[r.code].name,
    leave_type_id: TYPE[r.code].id,
    policy_id: TYPE.policyId,
    start_date: r.start,
    end_date: r.end,
    is_half_day: r.half,
    half_day_session: r.session,
    total_days: r.total,
    days: Math.max(1, Math.ceil(r.total)),
    lwp_days: 0,
    reason: r.reason,
    status: r.status,
    decided_by: r.decidedBy,
    decided_at: r.status === 'approved' || r.status === 'rejected' ? r.decidedAt : null,
    decision_note: r.decisionNote,
    current_level: r.status === 'pending' ? r.currentLevel : null,
    cancelled_at: r.status === 'cancelled' ? r.cancelledAt : null,
    cancel_reason: r.status === 'cancelled' ? r.cancelReason : null,
    created_at: r.created,
    updated_at: r.updatedAt,
  }));
  const ids = await insertRows('leave_requests', rows, { select: 'id' });
  const approvals = [];
  plan.forEach((r, i) => {
    for (const c of r.chain) {
      approvals.push({
        school_id: SID,
        leave_request_id: ids[i].id,
        level: c.level,
        approver_role: c.role,
        approver_id: c.approver,
        status: c.status,
        decided_by: c.decidedBy ?? null,
        decided_at: c.decidedAt ?? null,
        note: c.note ?? null,
        created_at: r.created,
      });
    }
  });
  await insertRows('leave_request_approvals', approvals);
  const by = (st) => plan.filter((r) => r.status === st).length;
  console.log(`✓ ${plan.length} requests (${by('approved')} approved, ${by('rejected')} rejected, ${by('pending')} pending, ${by('cancelled')} withdrawn), ${approvals.length} approval rows`);
}

/* -------------------------------------------------------------------------- */
/* Balances                                                                    */
/* -------------------------------------------------------------------------- */

async function seedBalances(principal, plan) {
  banner('leave balances');
  // Taken, per person, type and leave year — from the requests as written.
  const taken = new Map();
  for (const r of plan) {
    if (r.status !== 'approved' || !(TYPE[r.code].counts_toward_balance ?? true)) continue;
    const k = `${r.s.id}|${TYPE[r.code].id}|${r.y}`;
    taken.set(k, (taken.get(k) ?? 0) + r.total);
  }
  const credited = new Map();
  for (const e of COMP_OFF) for (const n of e.names) {
    const k = `${who(n).id}|${TYPE.CO.id}|${leaveYearOf(e.worked_on)}`;
    credited.set(k, (credited.get(k) ?? 0) + e.days);
  }
  // Earned leave carried in from before the school used this system.
  const RO = rng(`${SCHOOL_CODE}-el-opening`);
  const opening = new Map();
  for (const s of staff) {
    if (s.date_of_joining > '2024-03-31') continue;
    const years = 2025 - Number(s.date_of_joining.slice(0, 4));
    const el = NON_TEACHING_DEPTS.includes(s.department) ? Math.min(30, RO.int(3, 6 + years * 2)) : Math.min(12, RO.int(0, 3 + years));
    opening.set(`${s.id}|${TYPE.EL.id}|${PAST}`, el);
  }

  for (const y of [PAST, CURR]) {
    const n = await call(`generate_leave_balances ${y}`, () => principal.rpc('generate_leave_balances', { p_year: y }));
    const rows = await selectAll('balances', () =>
      db.from('staff_leave_balances').select('id, staff_id, leave_type_id, carried_forward, availed, adjusted').eq('school_id', SID).eq('leave_year', y).order('id'),
    );
    let patched = 0;
    for (const b of rows) {
      const k = `${b.staff_id}|${b.leave_type_id}|${y}`;
      const patch = {};
      const av = taken.get(k) ?? 0;
      const adj = credited.get(k) ?? 0;
      if (Number(b.availed) !== av) patch.availed = av;
      if (Number(b.adjusted) !== adj) patch.adjusted = adj;
      if (y === PAST && opening.has(k) && Number(b.carried_forward) !== opening.get(k)) patch.carried_forward = opening.get(k);
      if (!Object.keys(patch).length) continue;
      await call('balance', () => db.from('staff_leave_balances').update(patch).eq('id', b.id).eq('school_id', SID));
      patched++;
    }
    // A type with no balance row yet that somebody took (should not happen: every type has a grant).
    const seen = new Set(rows.map((b) => `${b.staff_id}|${b.leave_type_id}|${y}`));
    const missing = [...taken.keys(), ...credited.keys()].filter((k) => k.endsWith(`|${y}`) && !seen.has(k));
    if (missing.length) console.log(`  ! ${missing.length} taken/credited keys without a generated balance row`);
    // The ledger was opened when the year was (the generator stamps today).
    await call('balance dates', () =>
      db.from('staff_leave_balances').update({ created_at: `${y}-04-02T05:30:00Z` }).eq('school_id', SID).eq('leave_year', y).gt('created_at', AS_OF_END),
    );
    console.log(`✓ ${y}: generator wrote ${n} rows; ${patched} charged with availed / comp-off / opening`);
  }

  // 2025-26 is finished: close it, as the office did after the April balance roll-over.
  await call('close 2025-26', () => db.from('leave_calendars').update({ is_closed: true, closed_by: PROFILE.principal }).eq('id', CAL[PAST]).eq('school_id', SID));
  await call('closed_at', () => db.from('leave_calendars').update({ closed_at: '2026-04-10T06:30:00Z' }).eq('id', CAL[PAST]).eq('school_id', SID));
  console.log('· 2025-26 leave calendar closed (10 Apr 2026)');
}

/* -------------------------------------------------------------------------- */
/* Attendance                                                                  */
/* -------------------------------------------------------------------------- */

/** Unauthorised absences — the office marks them; payroll turns each into a day's loss of pay. */
const ABSENT_PEOPLE = [
  ['Raju Basavaiah', 2], ['Shivakumar Nayak', 2], ['Nagamma Hanumaiah', 2], ['Ramappa Lamani', 1], ['Gowramma Kempaiah', 1],
  ['Lalitha Mahadev', 1], ['Karthik Reddy', 1], ['Pavithra Shenoy', 1], ['Vinod Kumar', 1], ['Mohammed Rafiq', 1],
];
const LATE_PRONE = new Map([
  ['Karthik Reddy', 0.16], ['Raju Basavaiah', 0.13], ['Shivakumar Nayak', 0.11], ['Sneha Agarwal', 0.09], ['Farhan Ahmed', 0.07], ['Gowramma Kempaiah', 0.07],
]);

function buildAttendance(plan) {
  const R = rng(`${SCHOOL_CODE}-hr-attendance-v1`);
  const leaveOn = new Map(); // staffId|date → request
  for (const r of plan) {
    if (r.status !== 'approved') continue;
    for (const d of workingBetween(r.start, r.end)) leaveOn.set(`${r.s.id}|${d}`, r);
  }
  // Absences only in the running year (the past year's register has no LOP that payroll did not see).
  const absent = new Map();
  for (const [n, k] of ABSENT_PEOPLE) {
    const s = who(n);
    const days = ctx.current.days.filter((d) => d >= s.date_of_joining && d <= addDays(AS_OF, -1) && !leaveOn.has(`${s.id}|${d}`) && !eventDays.has(d));
    for (let i = 0; i < k; i++) {
      const d = R.pick(days);
      absent.set(`${s.id}|${d}`, R.pick(['Absent — no intimation', 'Absent — informed by phone, no leave applied', 'Did not report for duty']));
    }
  }

  const rows = [];
  const lates = new Map(); // staffId|month → count
  const inVacation = (d) => summerVacation.some(([a, b]) => d >= a && d <= b);
  for (const yk of ['past', 'current']) {
    const y = YEARS[yk];
    const end = y.end < AS_OF ? y.end : AS_OF;
    for (const s of staff) {
      const from = s.date_of_joining > y.start ? s.date_of_joining : y.start;
      const sh = shiftOf(s);
      const lateP = LATE_PRONE.get(nameOf(s)) ?? 0.025;
      const senior = s.id === PRINCIPAL.id || s.id === VP.id || s.designation === 'Office Manager' || s.designation === 'Accountant';
      for (const d of eachDay(from, end)) {
        const key = `${s.id}|${d}`;
        let mode = null;
        if (isWorking(d)) mode = 'work';
        else if (compOffWorked.has(key)) mode = 'duty';
        else if (weekday(d) !== 0 && inVacation(d) && isVacationDuty(s)) {
          // The office runs admissions through the vacation, and shuts for a fortnight in May.
          const md = d.slice(5);
          const shut = md >= '05-11' && md <= '05-23';
          if (!shut && (s.id !== PRINCIPAL.id || [1, 3, 5].includes(weekday(d)))) mode = 'vacation';
        }
        if (!mode) continue;

        const base = { school_id: SID, staff_id: s.id, date: d };
        const lv = mode === 'work' ? leaveOn.get(key) : null;
        if (lv && !lv.half) {
          rows.push({ ...base, status: 'leave', punches: 0, remark: `${TYPE[lv.code].name} (approved leave)`, created_at: at(d, 9 * 60 + 5), updated_at: at(d, 9 * 60 + 5) });
          continue;
        }
        if (mode === 'work' && absent.has(key)) {
          rows.push({ ...base, status: 'absent', punches: 0, remark: absent.get(key), marked_by: PROFILE.frontdesk, created_at: at(d, 11 * 60 + 10), updated_at: at(d, 11 * 60 + 10) });
          continue;
        }
        const sIn = toMin(sh.starts_at);
        const sOut = toMin(sh.ends_at);
        let inM;
        let outM;
        let late = false;
        if (mode === 'duty') {
          const e = compOffWorked.get(key);
          inM = toMin(e.hours[0]) + R.int(-10, 12);
          outM = toMin(e.hours[1]) + R.int(-10, 25);
        } else if (lv && lv.half) {
          if (lv.session === 'first_half') {
            inM = 11 * 60 + 45 + R.int(0, 25);
            outM = sOut + R.int(0, 30);
          } else {
            inM = sIn - R.int(3, 25);
            outM = 11 * 60 + 40 + R.int(0, 20);
          }
        } else {
          const x = R();
          inM = senior ? sIn - R.int(10, 30) : sIn - R.int(-9, 28);
          outM = senior ? sOut + R.int(20, 100) : sOut + R.int(0, 40);
          if (mode === 'vacation') {
            // Summer office hours, 08:00–14:30: inside the grace, and a full day's work.
            inM = 8 * 60 + R.int(0, 20);
            outM = 14 * 60 + 25 + R.int(0, 50);
          } else if (x < lateP) {
            inM = sIn + R.int(11, 48);
            late = true;
          } else if (x < lateP + 0.003) {
            inM = sIn + R.int(126, 170); // came in after a morning appointment — half day by the late rule
            late = true;
          } else if (x < lateP + 0.007) {
            outM = 12 * 60 + 30 + R.int(0, 45); // left early, unwell
          }
          if (inM > sIn + sh.grace_in_minutes) late = true;
        }
        if (late && mode === 'work') {
          const k = `${s.id}|${d.slice(0, 7)}`;
          lates.set(k, (lates.get(k) ?? 0) + 1);
        }
        rows.push({
          ...base,
          status: 'present',
          first_in: at(d, inM),
          last_out: at(d, outM),
          punches: 2,
          remark: mode === 'duty' ? compOffWorked.get(key).note : mode === 'vacation' ? 'Office duty during vacation' : null,
          created_at: at(d, Math.max(outM, 18 * 60) + 5),
          updated_at: at(d, Math.max(outM, 18 * 60) + 5),
        });
      }
    }
  }
  return { rows, lates, absent };
}

async function seedAttendance(att) {
  banner('staff attendance days');
  const byMonth = new Map();
  for (const r of att.rows) {
    const m = r.date.slice(0, 7);
    if (!byMonth.has(m)) byMonth.set(m, []);
    byMonth.get(m).push(r);
  }
  const skipped = [];
  let written = 0;
  let kept = 0;
  for (const [m, rows] of [...byMonth.entries()].sort()) {
    const from = `${m}-01`;
    const to = monthEnd(from);
    const have = await count('staff_attendance_days', (q) => q.gte('date', from).lte('date', to));
    if (have === rows.length) {
      kept += have;
      continue;
    }
    if (have > 0) {
      console.log(`  ${m}: ${have}/${rows.length} rows from an earlier run — rewriting the month`);
      await call(`clear ${m}`, () => db.from('staff_attendance_days').delete().eq('school_id', SID).gte('date', from).lte('date', to));
    }
    const probe = await db.from('staff_attendance_days').insert(rows.slice(0, 1));
    if (probe.error) {
      if (/no partition/i.test(probe.error.message)) {
        skipped.push(m);
        continue;
      }
      throw new Error(`attendance ${m}: ${probe.error.message}`);
    }
    await insertRows('staff_attendance_days', rows.slice(1), { chunk: 400 });
    written += rows.length;
    console.log(`✓ ${m}: ${rows.length} days`);
  }
  console.log(`· ${written} written, ${kept} already present`);
  if (skipped.length) {
    console.log(`! ${skipped.length} months have no partition of staff_attendance_days (${skipped[0]} … ${skipped.at(-1)}) — skipped.`);
    console.log('  Creating partitions is DDL, which this stage does not do; re-run once they exist.');
  }
  return skipped;
}

/* -------------------------------------------------------------------------- */
/* Payroll                                                                     */
/* -------------------------------------------------------------------------- */

const DA_PCT = 12;
const HRA_PCT = 25;
const CONV = 1600;
const grossOf = (basic) => Math.round(basic) + Math.round((basic * DA_PCT) / 100) + Math.round((basic * HRA_PCT) / 100) + CONV;
const pastBasic = (b) => Math.round(b / 1.06 / 100) * 100;

/** New regime (FY 2025-26 slabs, 87A rebate to ₹12 lakh, marginal relief), standard deduction ₹75,000. */
function tdsMonthly(basic) {
  const taxable = grossOf(basic) * 12 - 75000;
  if (taxable <= 1200000) return 0;
  const slabs = [[400000, 0], [800000, 0.05], [1200000, 0.1], [1600000, 0.15], [2000000, 0.2], [2400000, 0.25], [Infinity, 0.3]];
  let tax = 0;
  let prev = 0;
  for (const [upto, rate] of slabs) {
    if (taxable > prev) tax += (Math.min(taxable, upto) - prev) * rate;
    prev = upto;
  }
  tax = Math.min(tax, taxable - 1200000);
  return Math.round((tax * 1.04) / 12 / 10) * 10;
}

const COMPONENTS = [
  { code: 'BASIC', name: 'Basic Pay', kind: 'earning', calc: 'percent_of_basic', value: 100, prorate: true, in_gross: true, taxable: true, sort_order: 10, in_encashment_base: true },
  { code: 'DA', name: 'Dearness Allowance', kind: 'earning', calc: 'percent_of_basic', value: DA_PCT, prorate: true, in_gross: true, taxable: true, sort_order: 20, in_encashment_base: true },
  { code: 'HRA', name: 'House Rent Allowance', kind: 'earning', calc: 'percent_of_basic', value: HRA_PCT, prorate: true, in_gross: true, taxable: true, sort_order: 30 },
  { code: 'CONV', name: 'Conveyance Allowance', kind: 'earning', calc: 'fixed', value: CONV, prorate: true, in_gross: true, taxable: false, sort_order: 40 },
  { code: 'PF', name: 'Provident Fund (Employee 12%)', kind: 'deduction', calc: 'percent_of_basic', value: 12, prorate: true, in_gross: false, taxable: false, sort_order: 110,
    description: '12% of basic, on wages capped at ₹15,000 (₹1,800 a month).' },
  { code: 'ESI', name: 'ESI (Employee 0.75%)', kind: 'deduction', calc: 'fixed', value: 0, prorate: true, in_gross: false, taxable: false, sort_order: 120,
    description: '0.75% of gross for employees earning up to ₹21,000 a month. Set per salary structure.' },
  { code: 'PT', name: 'Professional Tax', kind: 'deduction', calc: 'slab', value: 0, prorate: false, in_gross: false, taxable: false, sort_order: 130,
    description: 'Karnataka: ₹200 a month on gross of ₹25,000 and above.' },
  { code: 'TDS', name: 'Income Tax (TDS)', kind: 'deduction', calc: 'fixed', value: 0, prorate: false, in_gross: false, taxable: false, sort_order: 140,
    description: 'Monthly TDS on projected annual salary (new regime). Set per salary structure.' },
  { code: 'LOAN', name: 'Loan / Advance Recovery', kind: 'deduction', calc: 'fixed', value: 0, prorate: false, in_gross: false, taxable: false, sort_order: 150 },
  { code: 'LOP', name: 'Loss of Pay (late marks)', kind: 'deduction', calc: 'fixed', value: 0, prorate: false, in_gross: false, taxable: false, sort_order: 160,
    description: 'Half a day for every three late marks in the month. Absences and unpaid leave reduce earnings directly (payable days).' },
];
const COMP = {};

async function seedPayrollMasters() {
  banner('payroll — settings, components, structures');
  await call('payroll settings', () =>
    db.from('payroll_settings').upsert(
      {
        school_id: SID,
        lop_mode: 'proportionate',
        lop_percent: 100,
        period_basis: 'calendar',
        rounding: 'nearest',
        round_to: 1,
        pay_day: 1,
        encashment_days_basis: 30,
        gratuity_enabled: true,
        gratuity_min_years: 5,
        gratuity_days_basis: 26,
        created_at: '2025-03-18T06:00:00Z',
      },
      { onConflict: 'school_id' },
    ),
  );
  const existing = must('components', await db.from('payroll_components').select('id, code').eq('school_id', SID));
  for (const c of COMPONENTS) {
    const row = { school_id: SID, description: null, is_active: true, in_encashment_base: false, ...c };
    const hit = existing.find((e) => e.code.toLowerCase() === c.code.toLowerCase());
    if (hit) {
      await call(`component ${c.code}`, () => db.from('payroll_components').update(row).eq('id', hit.id).eq('school_id', SID));
      COMP[c.code] = hit.id;
    } else {
      COMP[c.code] = (await insertRows('payroll_components', [{ ...row, created_at: '2025-03-18T06:00:00Z' }], { select: 'id' }))[0].id;
    }
  }
  const slabs = must('slabs', await db.from('payroll_component_slabs').select('id').eq('school_id', SID).eq('component_id', COMP.PT));
  if (!slabs.length) {
    await insertRows('payroll_component_slabs', [
      { school_id: SID, component_id: COMP.PT, from_amount: 0, upto_amount: 25000, amount: 0, created_at: '2025-03-18T06:00:00Z' },
      { school_id: SID, component_id: COMP.PT, from_amount: 25000, upto_amount: null, amount: 200, created_at: '2025-03-18T06:00:00Z' },
    ]);
  }
  await call('slab dates', () =>
    db.from('payroll_component_slabs').update({ created_at: '2025-03-18T06:00:00Z' }).eq('school_id', SID).gt('created_at', AS_OF_END),
  );
  console.log(`· ${COMPONENTS.length} components, PT slabs (Karnataka)`);

  // Structures: last year's pay, and this year's after a 6% increment.
  const have = must('structures', await db.from('salary_structures').select('id, staff_id, effective_from').eq('school_id', SID));
  const toInsert = [];
  const specs = [];
  for (const s of staff) {
    const B = Number(s.details?.basic_salary ?? 0);
    if (!B) continue;
    const periods = [];
    if (s.date_of_joining < YEARS.current.start) {
      const from = s.date_of_joining > YEARS.past.start ? s.date_of_joining : YEARS.past.start;
      periods.push({ from, to: YEARS.past.end, basic: pastBasic(B), note: 'Pay for 2025-26', created: '2025-03-26T05:45:00Z' });
      periods.push({ from: YEARS.current.start, to: null, basic: B, note: 'Annual increment of 6% w.e.f. 1 April 2026', created: '2026-03-27T05:45:00Z' });
    } else {
      periods.push({ from: s.date_of_joining, to: null, basic: B, note: 'On joining (probation)', created: `${addDays(s.date_of_joining, -4)}T05:45:00Z` });
    }
    for (const p of periods) {
      const hit = have.find((h) => h.staff_id === s.id && h.effective_from === p.from);
      specs.push({ s, p, hit });
      if (!hit) {
        toInsert.push({ school_id: SID, staff_id: s.id, effective_from: p.from, effective_to: p.to, basic: p.basic, note: p.note, created_by: PROFILE.principal, created_at: p.created, updated_at: p.created });
      }
    }
  }
  // Closed periods first, so the one-open-structure index never sees two open rows.
  toInsert.sort((a, b) => (a.effective_to === null) - (b.effective_to === null));
  const ins = toInsert.length ? await insertRows('salary_structures', toInsert, { select: 'id, staff_id, effective_from' }) : [];
  const idOf = (sid, from) => (have.find((h) => h.staff_id === sid && h.effective_from === from) ?? ins.find((h) => h.staff_id === sid && h.effective_from === from)).id;

  const lines = [];
  for (const { s, p } of specs) {
    const structure_id = idOf(s.id, p.from);
    const gross = grossOf(p.basic);
    const line = (code, extra = {}) =>
      lines.push({ school_id: SID, structure_id, component_id: COMP[code], amount: null, percent: null, created_at: p.created, updated_at: p.created, ...extra });
    line('BASIC');
    line('DA');
    line('HRA');
    line('CONV');
    line('PF', p.basic * 0.12 > 1800 ? { amount: 1800 } : {});
    if (gross <= 21000) line('ESI', { amount: Math.ceil(gross * 0.0075) });
    line('PT');
    const tds = tdsMonthly(p.basic);
    if (tds > 0) line('TDS', { amount: tds });
  }
  for (let i = 0; i < lines.length; i += 500) {
    await call('structure lines', () => db.from('salary_structure_lines').upsert(lines.slice(i, i + 500), { onConflict: 'structure_id,component_id' }));
  }
  console.log(`· ${specs.length} salary structures (${ins.length} new), ${lines.length} lines`);
}

const LOANS = [
  { name: 'Lalitha Mahadev', kind: 'advance', principal: 5000, instalment: 2500, start: '2025-11-01', reason: 'Festival advance (Deepavali)', granted: '2025-10-14T06:10:00Z' },
  { name: 'Basavaraj Hosamani', kind: 'loan', principal: 36000, instalment: 3000, start: '2026-01-01', reason: "Daughter's engineering college admission fees", granted: '2025-12-05T07:20:00Z' },
];

async function seedLoans(principal) {
  banner('staff loans');
  const have = must('loans', await db.from('staff_loans').select('id, staff_id, reason').eq('school_id', SID));
  for (const l of LOANS) {
    const s = who(l.name);
    let loan = have.find((h) => h.staff_id === s.id && h.reason === l.reason);
    if (!loan) {
      loan = await call(`grant loan ${l.name}`, () =>
        principal.rpc('grant_staff_loan', { p_staff: s.id, p_principal: l.principal, p_instalment: l.instalment, p_start_month: l.start, p_kind: l.kind, p_reason: l.reason }),
      );
      await call('loan date', () => db.from('staff_loans').update({ created_at: l.granted }).eq('id', loan.id).eq('school_id', SID));
      await call('instalment dates', () => db.from('staff_loan_instalments').update({ created_at: l.granted }).eq('loan_id', loan.id).eq('school_id', SID));
      console.log(`✓ ${l.kind} ₹${l.principal} to ${l.name}, ₹${l.instalment}/month from ${l.start.slice(0, 7)}`);
    } else console.log(`· ${l.kind} for ${l.name} already granted`);
  }
}

async function runPayroll(principal, att) {
  banner('payroll cycles');
  const months = [];
  // Every month that has ended by AS_OF's next day: 31 Oct runs October, 2 Dec runs November.
  const lastRun = addMonths(monthStart(addDays(AS_OF, 1)), -1);
  for (let m = YEARS.past.start; m <= lastRun; m = addMonths(m, 1)) months.push(m);
  const cycles = must('cycles', await db.from('payroll_cycles').select('id, month, status').eq('school_id', SID));
  const lalitha = who('Lalitha Mahadev');
  const waiveMonth = [...att.absent.keys()].find((k) => k.startsWith(`${lalitha.id}|`))?.split('|')[1]?.slice(0, 7);

  for (const m of months) {
    const label = new Date(`${m}T00:00:00Z`).toLocaleString('en-IN', { month: 'long', year: 'numeric', timeZone: 'UTC' });
    const last = monthEnd(m);
    let runDay = last;
    while (weekday(runDay) === 0) runDay = addDays(runDay, -1);
    const generatedAt = at(runDay, 11 * 60 + 15);
    const lockedAt = at(runDay, 16 * 60 + 40);
    const paidAt = at(addDays(last, 1), 10 * 60 + 30);
    // The last month run is locked until its salary day (the 1st) has passed, then paid.
    const final = m === lastRun && AS_OF < addMonths(m, 1) ? 'locked' : 'paid';

    let cyc = cycles.find((c) => c.month === m);
    const items = cyc ? await count('payroll_items', (q) => q.eq('cycle_id', cyc.id)) : 0;
    if (cyc && cyc.status !== 'draft' && items > 0) {
      if (cyc.status === 'locked' && final === 'paid') {
        await call(`pay ${m}`, () => principal.rpc('set_payroll_cycle_status', { p_cycle: cyc.id, p_status: 'paid' }));
        cyc.status = 'paid';
      }
      await backdateCycle(cyc.id, m, generatedAt, lockedAt, cyc.status === 'paid' ? paidAt : null);
      continue;
    }
    if (!cyc) {
      cyc = (
        await insertRows(
          'payroll_cycles',
          [{ school_id: SID, month: m, status: 'draft', note: `Salary for ${label}`, created_by: PROFILE.principal, created_at: at(addDays(m, 24), 10 * 60) }],
          { select: 'id, month, status' },
        )
      )[0];
    }
    const n = await call(`generate ${m}`, () => principal.rpc('generate_payroll_cycle', { p_cycle: cyc.id }));

    // Late marks: half a day's pay for every three in the month (attendance exists for the running year).
    const itemRows = must('items', await db.from('payroll_items').select('id, staff_id, gross, working_days').eq('cycle_id', cyc.id).eq('school_id', SID));
    const manual = [];
    for (const it of itemRows) {
      const lates = att.lates.get(`${it.staff_id}|${m.slice(0, 7)}`) ?? 0;
      const units = Math.floor(lates / 3);
      if (!units) continue;
      const amount = Math.round((Number(it.gross) / Number(it.working_days || 30)) * 0.5 * units);
      if (amount <= 0) continue;
      manual.push({
        school_id: SID,
        item_id: it.id,
        component_id: COMP.LOP,
        code: 'LOP',
        label: `Loss of Pay — ${lates} late marks (${units * 0.5} day)`,
        kind: 'deduction',
        amount,
        in_gross: false,
        is_manual: true,
        sort_order: 160,
      });
    }
    if (manual.length) {
      await call(`late marks ${m}`, () => db.from('payroll_item_lines').upsert(manual, { onConflict: 'item_id,component_id' }));
      /*
       * Re-total the payslips the line landed on, exactly as the generator's last
       * step does (sum of earnings, sum of deductions). Not a second run: a second
       * run resets this cycle's loan recoveries to pending and only re-takes them
       * from loans still `active` — and the first run has just closed any loan
       * whose last instalment it took, so that instalment would be stranded.
       */
      for (const line of manual) {
        const ls = must('lines', await db.from('payroll_item_lines').select('kind, amount').eq('item_id', line.item_id).eq('school_id', SID));
        const gross = ls.filter((l) => l.kind === 'earning').reduce((a, l) => a + Number(l.amount), 0);
        const ded = ls.filter((l) => l.kind === 'deduction').reduce((a, l) => a + Number(l.amount), 0);
        await call('re-total', () => db.from('payroll_items').update({ gross, deductions: ded, net: gross - ded }).eq('id', line.item_id).eq('school_id', SID));
      }
    }

    // One absence forgiven: hospitalised, discharge summary produced after the fact.
    let waived = false;
    if (waiveMonth && m.slice(0, 7) === waiveMonth) {
      const it = itemRows.find((x) => x.staff_id === lalitha.id);
      if (it) {
        // `waive_payroll_lop` re-runs the cycle; give it back any loan this run closed (see above).
        const took = must('recovered', await db.from('staff_loan_instalments').select('loan_id').eq('cycle_id', cyc.id).eq('school_id', SID).eq('status', 'recovered'));
        if (took.length) {
          await call('reopen loans', () =>
            db.from('staff_loans').update({ status: 'active' }).in('id', [...new Set(took.map((t) => t.loan_id))]).eq('school_id', SID).eq('status', 'closed'),
          );
        }
        await call('waive LOP', () => principal.rpc('waive_payroll_lop', { p_item: it.id, p_days: 1 }));
        await call('waive note', () =>
          db.from('payroll_items').update({ note: 'One LOP day forgiven — admitted to hospital that day; discharge summary submitted.' }).eq('id', it.id).eq('school_id', SID),
        );
        waived = true;
      }
    }
    await call(`lock ${m}`, () => principal.rpc('set_payroll_cycle_status', { p_cycle: cyc.id, p_status: 'locked' }));
    if (final === 'paid') await call(`pay ${m}`, () => principal.rpc('set_payroll_cycle_status', { p_cycle: cyc.id, p_status: 'paid' }));
    await backdateCycle(cyc.id, m, generatedAt, lockedAt, final === 'paid' ? paidAt : null);
    console.log(`✓ ${label.padEnd(15)} ${String(n).padStart(2)} payslips${manual.length ? `, ${manual.length} late-mark deductions` : ''}${waived ? ', 1 LOP day waived' : ''} — ${final}`);
  }
}

async function backdateCycle(id, m, generatedAt, lockedAt, paidAt) {
  const patch = { generated_at: generatedAt, locked_at: lockedAt, created_at: at(addDays(m, 24), 10 * 60) };
  if (paidAt) patch.paid_at = paidAt;
  await call('backdate cycle', () => db.from('payroll_cycles').update(patch).eq('id', id).eq('school_id', SID));
  await call('backdate items', () => db.from('payroll_items').update({ created_at: generatedAt }).eq('cycle_id', id).eq('school_id', SID));
  const itemIds = must('item ids', await db.from('payroll_items').select('id').eq('cycle_id', id).eq('school_id', SID)).map((i) => i.id);
  if (itemIds.length) {
    await call('backdate lines', () => db.from('payroll_item_lines').update({ created_at: generatedAt }).in('item_id', itemIds).eq('school_id', SID).gt('created_at', AS_OF_END));
  }
  await call('backdate recoveries', () => db.from('staff_loan_instalments').update({ recovered_at: generatedAt }).eq('cycle_id', id).eq('school_id', SID).eq('status', 'recovered'));
}

/* -------------------------------------------------------------------------- */
/* Lifecycle: groups, remarks, an exit                                         */
/* -------------------------------------------------------------------------- */

async function seedGroups() {
  banner('staff groups');
  const classTeachers = [...new Set(ctx.current.sections.map((s) => s.class_teacher_id).filter(Boolean))];
  const houseHeads = must('houses', await db.from('houses').select('head_staff_id').eq('school_id', SID)).map((h) => h.head_staff_id).filter(Boolean);
  const GROUPS = [
    ['Class Teachers 2026-27', 'Every section class teacher this year — circulars, report cards and PTM duty.', classTeachers, '2026-06-03'],
    ['Examination Committee', 'Question papers, invigilation roster, evaluation and results.', ['Ramesh Hegde', 'Arvind Joshi', 'Suresh Pillai', 'Sunita Sharma', 'Gopal Desai', 'Anil Kamath'].map((n) => who(n).id), '2025-06-05'],
    ['House Masters', 'Heads of Ruby, Emerald, Sapphire and Topaz houses.', houseHeads.length ? houseHeads : ['Rohit Menon', 'Sunita Sharma', 'Suresh Pillai', 'Gopal Desai'].map((n) => who(n).id), '2025-06-05'],
    ['Transport Team', 'Drivers, attendants and the transport incharge.', staff.filter(isTransport).map((s) => s.id), '2025-04-02'],
    ['Discipline & Safety Committee', 'Student discipline, campus safety drills and POCSO compliance.', ['Ramesh Hegde', 'Prakash Naidu', 'Shruti Menon', 'Mary Joseph', 'Ramappa Lamani'].map((n) => who(n).id), '2025-07-01'],
  ];
  const have = must('groups', await db.from('staff_groups').select('id, group_name').eq('school_id', SID));
  let made = 0;
  for (const [name, description, members, since] of GROUPS) {
    let g = have.find((x) => x.group_name === name);
    if (!g) {
      g = (await insertRows('staff_groups', [{ school_id: SID, group_name: name, description, is_active: true, created_at: `${since}T06:00:00Z`, updated_at: `${since}T06:00:00Z` }], { select: 'id' }))[0];
      made++;
    }
    const cur = new Set(must('members', await db.from('staff_group_members').select('staff_id').eq('group_id', g.id).eq('school_id', SID)).map((x) => x.staff_id));
    const add = [...new Set(members)].filter((id) => !cur.has(id)).map((staff_id) => ({ school_id: SID, group_id: g.id, staff_id, created_at: `${since}T06:05:00Z` }));
    if (add.length) await insertRows('staff_group_members', add);
  }
  console.log(`· ${GROUPS.length} groups (${made} new)`);
}

async function seedRemarks() {
  banner('staff remarks');
  const CATS = [
    ['Appreciation', 'Recognition for work beyond the routine'],
    ['Punctuality', 'Attendance and time-keeping'],
    ['Conduct', 'Professional conduct and discipline'],
    ['Event Contribution', 'Organising or leading school events'],
    ['Professional Development', 'Training, workshops and initiatives'],
  ];
  const have = must('cats', await db.from('staff_remark_categories').select('id, name').eq('school_id', SID));
  const missing = CATS.filter(([n]) => !have.some((h) => h.name === n));
  if (missing.length) {
    have.push(
      ...(await insertRows(
        'staff_remark_categories',
        missing.map(([name, description]) => ({ school_id: SID, name, description, status: 'active', created_by: PROFILE.principal, created_at: '2025-06-02T06:00:00Z' })),
        { select: 'id, name' },
      )),
    );
  }
  const cat = (n) => have.find((h) => h.name === n).id;
  if ((await count('staff_remarks')) > 0) {
    console.log('· remarks already present — kept');
    return;
  }
  const REMARKS = [
    ['Prakash Naidu', 'appreciation', 'Event Contribution', 5, 'Annual Sports Day organisation', '2025-12-15', 'Planned and ran the Annual Sports Day end to end — heats, house points and the march past finished on time.', ['Vinod Kumar']],
    ['Radha Srinivasan', 'appreciation', 'Event Contribution', 5, 'Annual Day choir and orchestra', '2026-02-02', 'The Annual Day choir was the highlight of the evening; parents wrote in to appreciate it.', ['Joseph Fernandes']],
    ['Srinivas Murthy', 'appreciation', 'Appreciation', 5, 'Clean fee audit for FY 2025-26', '2026-05-15', 'Statutory audit closed with no observations on fee collection or payroll.', ['Pavithra Shenoy']],
    ['Arvind Joshi', 'appreciation', 'Appreciation', 5, 'Grade 10 Mathematics results', '2026-05-22', 'All Grade 10 students passed Mathematics in the board examination; 11 scored above 90.', []],
    ['Karthik Reddy', 'warning', 'Punctuality', 2, 'Repeated late arrival', '2026-07-31', 'Late on several mornings in June and July, missing the first period. Asked to report by 08:15; LOP for late marks applied as per policy.', []],
    ['Raju Basavaiah', 'warning', 'Conduct', 2, 'Absence without intimation', '2026-09-23', 'Did not report for duty and did not inform the office. Reminded that leave must be applied for in advance.', []],
    ['Mary Joseph', 'appreciation', 'Appreciation', 5, 'Prompt response to a medical emergency', '2026-08-20', 'Gave first aid to a Grade 3 child with a severe allergic reaction and accompanied her to hospital.', []],
    ['Shruti Menon', 'general', 'Professional Development', 4, 'Exam-stress workshop for parents', '2026-09-10', 'Conducted a well-attended workshop for Grade 9 and 10 parents ahead of the half-yearly examinations.', []],
  ];
  const rows = REMARKS.map(([n, type, c, score, subject, date, description]) => ({
    school_id: SID,
    staff_id: who(n).id,
    remark_type: type,
    category: c,
    category_id: cat(c),
    score,
    subject: subject.slice(0, 40),
    event_date: date,
    description,
    academic_year: date >= YEARS.current.start ? YEARS.current.name : YEARS.past.name,
    created_by: PROFILE.principal,
    created_at: at(nextWorking(date), 12 * 60 + 15),
    updated_at: at(nextWorking(date), 12 * 60 + 15),
  }));
  const ins = await insertRows('staff_remarks', rows, { select: 'id' });
  const tags = [];
  REMARKS.forEach((r, i) => r[7].forEach((n) => tags.push({ school_id: SID, remark_id: ins[i].id, staff_id: who(n).id, created_at: rows[i].created_at })));
  if (tags.length) await insertRows('staff_remark_tags', tags);
  console.log(`✓ ${rows.length} remarks, ${tags.length} tags, ${CATS.length} categories`);
}

async function seedExit() {
  banner('staff exit');
  const s = who('Mahesh Patil');
  const have = must('exits', await db.from('staff_exits').select('id').eq('school_id', SID).eq('staff_id', s.id));
  if (have.length) {
    console.log('· resignation already on file — kept');
    return;
  }
  await insertRows('staff_exits', [
    {
      school_id: SID,
      staff_id: s.id,
      last_working_day: near('2026-11-30'),
      reason: 'Resigned — joining a pharmaceutical quality-control laboratory',
      destination: 'Pharmaceutical QC laboratory, Peenya, Bengaluru',
      status: 'approved',
      certificate_fields: {},
      requested_by: PROFILE.principal,
      requested_at: `${near('2026-10-26')}T05:40:00Z`,
      decided_by: PROFILE.principal,
      decided_at: `${near('2026-10-28')}T09:15:00Z`,
      decision_note: 'Accepted. One month notice to be served; hand over the lab inventory and chemical register to Suresh Pillai.',
      created_at: `${near('2026-10-26')}T05:40:00Z`,
    },
  ]);
  console.log(`✓ Mahesh Patil (Lab Assistant) — resignation approved, last working day ${near('2026-11-30')} (still active)`);
}

/* -------------------------------------------------------------------------- */
/* Verification                                                                */
/* -------------------------------------------------------------------------- */

async function verify(skippedMonths) {
  banner('verification');
  const split = async (table, col, extra = (q) => q) => {
    const p = await count(table, (q) => extra(q).lt(col, YEARS.current.start));
    const c = await count(table, (q) => extra(q).gte(col, YEARS.current.start));
    return `${String(p).padStart(5)} | ${String(c).padStart(5)}`;
  };
  console.log('table                              2025-26 | 2026-27');
  const lines = [
    ['staff_attendance_days', await split('staff_attendance_days', 'date')],
    ['leave_requests (by start)', await split('leave_requests', 'start_date')],
    ['comp_off_credits (worked on)', await split('comp_off_credits', 'worked_on')],
    ['payroll_cycles (month)', await split('payroll_cycles', 'month')],
    ['salary_structures (from)', await split('salary_structures', 'effective_from')],
  ];
  for (const [t, v] of lines) console.log(`${t.padEnd(34)} ${v}`);
  const balP = await count('staff_leave_balances', (q) => q.eq('leave_year', PAST));
  const balC = await count('staff_leave_balances', (q) => q.eq('leave_year', CURR));
  console.log(`${'staff_leave_balances (leave_year)'.padEnd(34)} ${String(balP).padStart(5)} | ${String(balC).padStart(5)}`);
  for (const t of ['staff_shifts', 'staff_shift_assignments', 'leave_types', 'leave_calendars', 'leave_grants', 'leave_settings', 'leave_approval_levels', 'leave_policies',
    'leave_policy_entitlements', 'leave_policy_assignments', 'leave_request_approvals', 'comp_off_department_settings', 'payroll_settings', 'payroll_components',
    'payroll_component_slabs', 'salary_structure_lines', 'payroll_items', 'payroll_item_lines', 'staff_loans', 'staff_loan_instalments', 'staff_groups',
    'staff_group_members', 'staff_remark_categories', 'staff_remarks', 'staff_remark_tags', 'staff_exits', 'staff_attendance_punches', 'message_outbox', 'notifications']) {
    console.log(`${t.padEnd(34)} ${String(await count(t)).padStart(5)}`);
  }

  // Leave balances through the view the app reads.
  const vw = await selectAll('vw', () => db.from('vw_staff_leave_balances').select('staff_id, leave_type_code, leave_year, entitled, carried_forward, adjusted, availed, available').eq('school_id', SID).order('id'));
  const neg = vw.filter((v) => Number(v.available) < 0);
  console.log(`\nvw_staff_leave_balances: ${vw.length} rows, ${neg.length} negative`);
  for (const y of [PAST, CURR]) {
    const agg = {};
    for (const v of vw.filter((x) => x.leave_year === y)) {
      const a = (agg[v.leave_type_code] ??= { ent: 0, cf: 0, adj: 0, av: 0 });
      a.ent += Number(v.entitled);
      a.cf += Number(v.carried_forward);
      a.adj += Number(v.adjusted);
      a.av += Number(v.availed);
    }
    console.log(`  ${y}: ${Object.entries(agg).map(([k, a]) => `${k} ent ${round1(a.ent)} cf ${round1(a.cf)} adj ${round1(a.adj)} taken ${round1(a.av)}`).join(' · ')}`);
  }

  // Attendance by status, running year.
  const att = await selectAll('att', () => db.from('staff_attendance_days').select('status, late_minutes, day_value').eq('school_id', SID).order('id'));
  const st = {};
  let late = 0;
  let halfDays = 0;
  for (const a of att) {
    st[a.status] = (st[a.status] ?? 0) + 1;
    if ((a.late_minutes ?? 0) > 0) late++;
    if (a.status === 'present' && a.day_value !== null && Number(a.day_value) < 1) halfDays++;
  }
  console.log(`attendance: ${JSON.stringify(st)}, late ${late}, part days ${halfDays}`);

  // Payroll per month.
  const cycles = must('cycles', await db.from('payroll_cycles').select('id, month, status').eq('school_id', SID).order('month'));
  const items = await selectAll('items', () => db.from('payroll_items').select('cycle_id, gross, deductions, net, lop_days, lop_waived').eq('school_id', SID).order('id'));
  console.log('\nmonth    status  slips      gross   deductions          net  LOP');
  for (const c of cycles) {
    const its = items.filter((i) => i.cycle_id === c.id);
    const sum = (k) => its.reduce((a, i) => a + Number(i[k]), 0);
    console.log(`${c.month.slice(0, 7)}  ${c.status.padEnd(6)} ${String(its.length).padStart(5)} ${sum('gross').toLocaleString('en-IN').padStart(11)} ${sum('deductions').toLocaleString('en-IN').padStart(11)} ${sum('net').toLocaleString('en-IN').padStart(12)}  ${sum('lop_days')}${sum('lop_waived') ? ` (+${sum('lop_waived')} waived)` : ''}`);
  }
  const loans = must('loans', await db.from('vw_staff_loan_outstanding').select('kind, principal, recovered, outstanding, status').eq('school_id', SID));
  console.log(`loans: ${loans.map((l) => `${l.kind} ₹${l.principal} recovered ₹${l.recovered} outstanding ₹${l.outstanding} (${l.status})`).join('; ')}`);
  if (skippedMonths.length) console.log(`\n! staff_attendance_days: ${skippedMonths.length} months skipped for want of a partition (${skippedMonths[0]}..${skippedMonths.at(-1)})`);
}

/* -------------------------------------------------------------------------- */
/* Run                                                                         */
/* -------------------------------------------------------------------------- */

console.log(`Stage 40 — HR & payroll for ${ctx.school.code} (${ctx.school.name}), as of ${AS_OF}`);

if (PLAN_ONLY) {
  for (const t of TYPES) TYPE[t.code] = { ...t, id: t.code };
  const plan = buildPlan();
  for (const r of plan) console.log(`${r.created.slice(0, 16)} ${r.status.padEnd(9)} ${nameOf(r.s).padEnd(20)} ${r.code.padEnd(3)} ${r.start}..${r.end} ${String(r.total).padStart(5)}  ${r.reason}`);
  const att = buildAttendance(plan);
  console.log(`\n${plan.length} requests; ${att.rows.length} attendance rows (${att.rows.filter((r) => r.date >= YEARS.current.start).length} in 2026-27); ${att.absent.size} absences`);
  process.exit(0);
}

await seedOrg();
await seedShifts();
await seedLeaveMasters();
await seedCompOff();
const plan = buildPlan();
await seedLeaveRequests(plan);
const principal = await signedIn('principal');
await seedBalances(principal, plan);
const att = buildAttendance(plan);
const skippedMonths = await seedAttendance(att);
await seedPayrollMasters();
await seedLoans(principal);
await runPayroll(principal, att);
await seedGroups();
await seedRemarks();
await seedExit();
await verify(skippedMonths);
console.log('\nDone.');
