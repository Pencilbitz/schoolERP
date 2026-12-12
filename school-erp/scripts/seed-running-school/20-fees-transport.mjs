/**
 * Stage 20 — fees and transport, both academic years.
 *
 *   2025-2026  fee setup keyed in by hand (ledgers, heads, categories,
 *              concessions, fines, numbering, settings, a quarterly plan and a
 *              price list per class and category), a full year collected, a
 *              handful of families leaving dues behind.
 *   2026-2027  the setup carried forward with the product's own rollover RPC
 *              (`carry_fee_setup_forward`, 0405), an ~8% fee hike, and the year
 *              collected up to AS_OF — arrears from last year settled the way
 *              0275 settles them (a current-year receipt whose lines name the
 *              closed year), the third quarter still open for some families.
 *
 * Transport: three buses with their drivers and attendants, three routes of
 * eight stops a year, stop fares priced per quarter through
 * `stop_installment_pricing` against the ONE transport head (0558), about a
 * third of the roll on a bus, fuel and service books, compliance papers and
 * October's trips with boarding scans.
 *
 * Nothing here sends anything. Every money row is written directly, the way
 * the app's own actions write them, but without the `notifyAlert` calls those
 * actions make — so no receipt SMS, no bounce alert, no reminder.
 *
 * Re-runnable. Setup is found by name, student allocations by their natural
 * keys, and money by receipt number — a second run inserts only what the first
 * did not get to. Fee money rows cannot be deleted (0126), so the plan is
 * computed in full and checked in memory before the first receipt is written.
 *
 *   node scripts/seed-running-school/20-fees-transport.mjs
 *   DRY_RUN=1 …      plan the money and print it, write no money rows
 */
import { AS_OF, SCHOOL_CODE, addDays, banner, db, eachDay, istTimestamp, loadContext, must, near, rng, selectAll, signedIn, weekday } from './lib.mjs';

const DRY = process.env.DRY_RUN === '1';

/* -------------------------------------------------------------------------- */
/* Plumbing                                                                    */
/* -------------------------------------------------------------------------- */

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const TRANSIENT = /timeout|canceling statement|fetch failed|ECONNRESET|socket hang up|502|503|504|network|terminated/i;

/** One PostgREST call, retried once if the instance was merely busy. */
async function q(label, build) {
  let res = await build();
  if (res.error && TRANSIENT.test(res.error.message ?? '')) {
    await sleep(2500);
    res = await build();
  }
  return must(label, res);
}

/**
 * Insert in chunks. `verify(part)` is asked after a transient failure before
 * retrying, and returns the rows if the timed-out insert landed after all — a
 * money row inserted twice cannot be deleted again.
 */
async function insertRows(table, rows, { chunk = 400, select = 'id', verify = null } = {}) {
  const out = [];
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const run = () => (select ? db.from(table).insert(part).select(select) : db.from(table).insert(part));
    let res = await run();
    if (res.error && TRANSIENT.test(res.error.message ?? '')) {
      await sleep(3000);
      const landed = verify ? await verify(part) : null;
      if (landed) {
        out.push(...landed);
        continue;
      }
      res = await run();
    }
    out.push(...(must(`insert ${table} [${i}..${i + part.length}]`, res) ?? []));
  }
  return out;
}

async function all(label, build) {
  return selectAll(label, build);
}

/** `select … where col in (ids)` in slices, so the URL stays short. */
async function allIn(label, ids, build, size = 120) {
  const out = [];
  for (let i = 0; i < ids.length; i += size) out.push(...(await selectAll(label, () => build(ids.slice(i, i + size)))));
  return out;
}

const round2 = (n) => Math.round(n * 100) / 100;
const round100 = (n) => Math.round(n / 100) * 100;
const pad = (n, w) => String(n).padStart(w, '0');
const inr = (n) => `₹${Math.round(n).toLocaleString('en-IN')}`;
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
const minDate = (a, b) => (a < b ? a : b);
const maxDate = (a, b) => (a > b ? a : b);

/* -------------------------------------------------------------------------- */
/* The school's fee book                                                       */
/* -------------------------------------------------------------------------- */

const CLASS_ORDER = ['Nursery', 'LKG', 'UKG', 'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'];
const cIdx = (name) => CLASS_ORDER.indexOf(name);
const levelOf = (name) => (cIdx(name) <= 2 ? 'pre' : cIdx(name) <= 7 ? 'primary' : cIdx(name) <= 10 ? 'middle' : 'secondary');

const LEDGERS = [
  ['TUI', 'Tuition Income', '4101', 'Quarterly tuition across all classes'],
  ['DEV', 'Annual & Development Charges', '4102', 'Annual charge towards infrastructure and upkeep'],
  ['EXM', 'Examination Fees', '4103', 'Term and annual examinations'],
  ['ACT', 'Activity, Lab & Club Fees', '4104', 'Computer lab, activities, clubs and field trips'],
  ['TRN', 'Transport Income', '4105', 'School bus fares'],
  ['ADM', 'Admission Fees', '4106', 'One-time admission charge'],
  ['MSC', 'Miscellaneous Income', '4109', 'Replacements, damages and sundry charges'],
];

// code, name, nature, colour, ledger, sort, recurring, description, max_amount
const HEADS = [
  ['TUI', 'Tuition Fee', 'mandatory', 'sky', 'TUI', 1, true, 'Quarterly tuition'],
  ['DEV', 'Annual & Development Fee', 'mandatory', 'amber', 'DEV', 2, false, 'Charged once a year with the first quarter'],
  ['EXM', 'Examination Fee', 'mandatory', 'violet', 'EXM', 3, false, 'Half-yearly and annual examinations'],
  ['LAB', 'Computer & Lab Fee', 'mandatory', 'lime', 'ACT', 4, false, 'Computer lab and science lab consumables, Grade 1 upwards'],
  ['ACT', 'Activity Fee', 'mandatory', 'emerald', 'ACT', 5, false, 'Sports, clubs, celebrations and the annual day'],
  ['TRN', 'Transport Fee', 'optional', 'emerald', 'TRN', 6, true, 'School bus — fare depends on the stop'],
  ['ROB', 'Robotics & Coding Club', 'optional', 'rose', 'ACT', 7, false, 'Optional after-school club, Grades 4–9'],
  ['ADM', 'Admission Fee', 'adhoc', 'amber', 'ADM', 8, false, 'One-time, charged to new admissions', 30000],
  ['IDC', 'ID Card & Diary Replacement', 'adhoc', 'sky', 'MSC', 9, false, 'Lost or damaged ID card, diary or almanac', 1000],
  ['DMG', 'Damage & Breakage', 'adhoc', 'rose', 'MSC', 10, false, 'Recovery for damaged school property', 5000],
  ['TRP', 'Educational Field Trip', 'adhoc', 'lime', 'ACT', 11, false, 'Day trips and excursions', 5000],
];
const HEAD_NAME = Object.fromEntries(HEADS.map((h) => [h[0], h[1]]));

const CATEGORIES = [
  ['GEN', 'General', 'sky', false, 'Regular fee-paying students'],
  ['SIB', 'Sibling', 'lime', false, 'Second and later children of a family already in the school'],
  ['STW', 'Staff Ward', 'amber', false, 'Children of school staff'],
  ['RTE', 'RTE', 'rose', true, 'Admitted under RTE Act section 12(1)(c) — tuition reimbursed by the State'],
];

// code, name, kind, type, value, description
const CONCESSIONS = [
  ['SIBC', 'Sibling Concession', 'sibling', 'percent', 10, '10% off tuition for the second and later child'],
  ['STWC', 'Staff Ward Concession', 'staff', 'percent', 50, '50% off tuition for children of staff'],
  ['MRT', 'Merit Scholarship', 'general', 'percent', 25, 'Top performers of the previous year — 25% off tuition'],
  ['SPS', 'Single Parent Support', 'general', 'amount', 2000, '₹2,000 off every tuition instalment'],
];

// tuition per quarter, annual & development (Q1), exam per half (Q2, Q4), lab per half (Q1, Q3), activity (Q1)
const PAST_PRICE = {
  Nursery: [10500, 6000, 500, 0, 3000],
  LKG: [11200, 6000, 500, 0, 3000],
  UKG: [11700, 6000, 500, 0, 3000],
  'Grade 1': [12600, 8000, 1200, 1500, 4000],
  'Grade 2': [13200, 8000, 1200, 1500, 4000],
  'Grade 3': [13800, 8000, 1200, 1500, 4000],
  'Grade 4': [14400, 8000, 1200, 1500, 4000],
  'Grade 5': [15000, 8000, 1200, 1500, 4000],
  'Grade 6': [16200, 10000, 1500, 2400, 4500],
  'Grade 7': [16800, 10000, 1500, 2400, 4500],
  'Grade 8': [17700, 10000, 1500, 2400, 4500],
  'Grade 9': [19200, 12000, 1800, 2400, 5000],
  'Grade 10': [20400, 12000, 2000, 2400, 5000],
};
const ROBOTICS = { past: 3000, current: 3200 };
const ROBOTICS_CLASSES = ['Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9'];

/** The ~8% the 2026-27 fee committee approved, rounded the way a price list is. */
function priceFor(yearKey, className) {
  const [t, d, e, l, a] = PAST_PRICE[className];
  if (yearKey === 'past') return { TUI: t, DEV: d, EXM: e, LAB: l, ACT: a };
  return { TUI: round100(t * 1.08), DEV: round100(d * 1.1), EXM: e, LAB: round100(l * 1.08), ACT: a + 500 };
}

/** Which quarters each head is priced on. */
const HEAD_QUARTERS = { TUI: [1, 2, 3, 4], DEV: [1], EXM: [2, 4], LAB: [1, 3], ACT: [1], ROB: [1, 3] };

const ADMISSION_FEE = {
  past: { pre: 15000, primary: 20000, middle: 25000, secondary: 25000 },
  current: { pre: 16000, primary: 22000, middle: 27000, secondary: 27000 },
};

/* Late fee: ten days' grace, then a slab by how late. */
const LATE_SLABS = [
  [1, 15, 100],
  [16, 30, 250],
  [31, null, 500],
];
const GRACE = 10;
function lateFine(dueOn, paidOn) {
  const days = daysBetween(dueOn, paidOn) - GRACE;
  if (days < 1) return 0;
  return LATE_SLABS.find(([from, to]) => days >= from && (to === null || days <= to))[2];
}

/* -------------------------------------------------------------------------- */
/* Transport                                                                   */
/* -------------------------------------------------------------------------- */

const FARE = { A: [3600, 3900], B: [4200, 4500], C: [4800, 5200], D: [5400, 5800], E: [6000, 6500] };
const band = (km) => (km <= 4 ? 'A' : km <= 8 ? 'B' : km <= 12 ? 'C' : km <= 16 ? 'D' : 'E');
const RIDE_P = { A: 0.12, B: 0.27, C: 0.38, D: 0.46, E: 0.62 };

const VEHICLES = [
  { key: 'R1', registration_no: 'KA-05-AJ-4417', name: 'Bus 1', make_model: 'Tata Starbus Ultra Skool', model: '2019', capacity: 56, category: 'owned', is_ac: false, gps_enabled: true, gps_imei: '861585042317745', speed_limit: 40, bought: '2019-05-20', km0: 182400 },
  { key: 'R2', registration_no: 'KA-05-AK-2286', name: 'Bus 2', make_model: 'Eicher Skyline Pro 3011', model: '2021', capacity: 52, category: 'owned', is_ac: false, gps_enabled: true, gps_imei: '861585042319028', speed_limit: 40, bought: '2021-06-02', km0: 118650 },
  { key: 'R3', registration_no: 'KA-51-AB-7712', name: 'Bus 3', make_model: 'Tata Cityride Skool 36', model: '2023', capacity: 40, category: 'owned', is_ac: false, gps_enabled: true, gps_imei: '861585042320541', speed_limit: 40, bought: '2023-05-29', km0: 46200 },
];

// locality, landmark, km from school, pickup, drop, lat, lng
const ROUTES = [
  {
    code: 'R1', name: 'Route 1 · Basavanagudi – Banashankari', driver: ['Basavaraj', 'Hosamani'], attendant: ['Lalitha', 'Mahadev'], km: 31.5,
    stops: [
      ['Wilson Garden', 'Wilson Garden 10th Cross bus stop', 14.6, '07:00', '15:50', 12.9489, 77.5968],
      ['Basavanagudi', 'Bull Temple Road – Ramakrishna Ashram circle', 13.1, '07:08', '15:42', 12.9417, 77.5681],
      ['Jayanagar 4th Block', 'Jayanagar 4th Block bus stand', 10.7, '07:17', '15:33', 12.9293, 77.5824],
      ['Padmanabhanagar', 'Padmanabhanagar – Devegowda petrol bunk', 9.0, '07:25', '15:25', 12.9183, 77.5599],
      ['Banashankari 2nd Stage', 'BDA complex, Banashankari', 8.4, '07:31', '15:19', 12.9254, 77.5468],
      ['Girinagar', 'Girinagar 4th Phase circle', 9.6, '07:38', '15:12', 12.9409, 77.539],
      ['Kumaraswamy Layout', 'ISRO Layout junction', 6.2, '07:47', '15:03', 12.9081, 77.5562],
      ['Uttarahalli', 'Uttarahalli main road – Poornaprajna Layout', 7.3, '07:55', '14:55', 12.9055, 77.5452],
    ],
  },
  {
    code: 'R2', name: 'Route 2 · Koramangala – BTM – Arekere', driver: ['Mohammed', 'Rafiq'], attendant: ['Gowramma', 'Kempaiah'], km: 27.8,
    stops: [
      ['Koramangala 5th Block', 'Forum Mall signal, Hosur Road', 12.9, '07:00', '15:50', 12.9346, 77.6115],
      ['HSR Layout Sector 2', 'HSR BDA complex', 12.2, '07:09', '15:41', 12.9116, 77.6389],
      ['BTM Layout 2nd Stage', 'Udupi Garden signal', 8.8, '07:19', '15:31', 12.9166, 77.6101],
      ['Bilekahalli', 'Bilekahalli – IIM-B rear gate', 6.4, '07:27', '15:23', 12.8987, 77.6062],
      ['Arekere', 'Arekere gate, Bannerghatta Road', 5.3, '07:34', '15:16', 12.8853, 77.602],
      ['Bannerghatta Road', 'Meenakshi Mall bus stop', 3.6, '07:40', '15:10', 12.877, 77.598],
      ['JP Nagar 2nd Phase', 'Sarakki signal, JP Nagar 2nd Phase', 5.1, '07:48', '15:02', 12.9115, 77.5858],
      ['Puttenahalli', 'Puttenahalli lake, JP Nagar 7th Phase', 1.9, '07:56', '14:54', 12.8935, 77.585],
    ],
  },
  {
    code: 'R3', name: 'Route 3 · Electronic City – Begur – Konanakunte', driver: ['Shivakumar', 'Nayak'], attendant: ['Naveen', 'Shetty'], km: 34.2,
    stops: [
      ['Electronic City Phase 1', 'Infosys gate, Hosur Road', 17.4, '06:50', '15:58', 12.8456, 77.6603],
      ['Hosa Road Junction', 'Hosa Road signal, Hosur Road', 14.1, '07:00', '15:48', 12.877, 77.646],
      ['Begur', 'Begur lake bus stop', 11.5, '07:10', '15:38', 12.8778, 77.6271],
      ['Hulimavu', 'Hulimavu gate, Bannerghatta Road', 5.8, '07:22', '15:26', 12.8781, 77.6033],
      ['Gottigere', 'Gottigere bus stop', 6.9, '07:30', '15:18', 12.8566, 77.5876],
      ['Konanakunte', 'Konanakunte Cross metro station', 4.5, '07:41', '15:07', 12.8826, 77.5635],
      ['Doddakallasandra', 'Doddakallasandra metro station', 5.9, '07:47', '15:01', 12.884, 77.5527],
      ['Vajarahalli', 'Vajarahalli metro station', 7.2, '07:53', '14:56', 12.8763, 77.5447],
    ],
  },
];
const ROUTE_OF_LOCALITY = new Map(ROUTES.flatMap((r) => r.stops.map((s) => [s[0], r.code])));

/* -------------------------------------------------------------------------- */
/* Context                                                                     */
/* -------------------------------------------------------------------------- */

banner('context');
const ctx = await loadContext();
const SID = ctx.schoolId;
const YK = ['past', 'current'];
const Y = { past: ctx.past, current: ctx.current };
for (const k of YK) {
  Y[k].key = k;
  Y[k].sid = Y[k].session.id;
  Y[k].short = k === 'past' ? '25-26' : '26-27';
  Y[k].classByName = new Map(Y[k].classes.map((c) => [c.name, c]));
  Y[k].classById = new Map(Y[k].classes.map((c) => [c.id, c]));
  Y[k].sectionById = new Map(Y[k].sections.map((s) => [s.id, s]));
}
const PROFILE = { accounts: ctx.logins.accounts, principal: ctx.logins.principal, frontdesk: ctx.logins.frontdesk };
const staffNamed = (first, last) => {
  const row = ctx.staff.find((s) => s.first_name === first && s.last_name === last);
  if (!row) throw new Error(`staff ${first} ${last} missing`);
  return row;
};

// The locality each child lives in, for the bus.
const detailRows = await all('student details', () =>
  db.from('students').select('id, locality:details->>addr_line2').eq('school_id', SID).order('id'),
);
const localityOf = new Map(detailRows.map((r) => [r.id, r.locality]));
const studentById = new Map();
for (const k of YK) {
  Y[k].students.sort((a, b) => a.admission_no.localeCompare(b.admission_no));
  for (const st of Y[k].students) {
    st.yk = k;
    st.locality = localityOf.get(st.id) ?? null;
    st.name = [st.first_name, st.last_name].filter(Boolean).join(' ');
    st.family = st.guardian_phone || st.phone || st.id;
    studentById.set(st.id, st);
  }
}
console.log(`· ${ctx.school.code}: ${Y.past.students.length} rows in ${Y.past.session.name}, ${Y.current.students.length} in ${Y.current.session.name}`);

/** Office days: Monday to Saturday, shut on holidays except the summer break. */
function officeDaysFor(k) {
  const closed = new Set();
  for (const h of Y[k].holidays) {
    if (h.closes_school === false || /summer/i.test(h.name)) continue;
    for (const d of eachDay(h.start_date, h.end_date)) closed.add(d);
  }
  const from = k === 'past' ? '2025-03-01' : '2026-03-01';
  const to = k === 'past' ? '2026-03-31' : AS_OF;
  return eachDay(from, to).filter((d) => weekday(d) !== 0 && !closed.has(d));
}
const OFFICE = new Set([...officeDaysFor('past'), ...officeDaysFor('current')]);
/** The first office day on or after `d` (or before, when `back`). */
function officeDay(d, back = false) {
  for (let i = 0; i < 40; i++) {
    const x = addDays(d, back ? -i : i);
    if (OFFICE.has(x)) return x;
  }
  return d;
}

/* -------------------------------------------------------------------------- */
/* 1. School-wide: bank accounts, the gateway, numbering series                */
/* -------------------------------------------------------------------------- */

banner('bank accounts, gateway, numbering');

const BANKS = [
  { key: 'canara', name: 'Canara Bank — School Current A/c', account_number: '110420100451', ifsc: 'CNRB0001104', branch: 'JP Nagar 6th Phase, Bengaluru', is_default: true },
  { key: 'hdfc', name: 'HDFC Bank — Online Collections A/c', account_number: '50200061847733', ifsc: 'HDFC0001735', branch: 'Bannerghatta Road, Bengaluru', is_default: false },
  { key: 'sbi', name: 'SBI — Transport & Deposits A/c', account_number: '40118826154', ifsc: 'SBIN0040266', branch: 'Puttenahalli, Bengaluru', is_default: false },
];
const bank = {};
{
  const have = await q('banks', () => db.from('bank_accounts').select('*').eq('school_id', SID));
  const missing = BANKS.filter((b) => !have.some((h) => h.name === b.name));
  if (missing.length) {
    await insertRows('bank_accounts', missing.map(({ key, ...b }) => ({ ...b, school_id: SID, created_at: '2025-02-17T05:00:00Z' })));
  }
  const rows = await q('banks', () => db.from('bank_accounts').select('*').eq('school_id', SID));
  for (const b of BANKS) bank[b.key] = rows.find((r) => r.name === b.name);
  console.log(`· ${rows.length} bank accounts`);
}

/*
 * A gateway row so the online-payment register has something to name. TEST
 * mode, a placeholder key and NO secret: the app refuses to raise an order
 * against a gateway without a key secret, so this can never take real money.
 */
let gateway;
{
  const name = 'Razorpay (test mode placeholder)';
  gateway = (await q('gateway', () => db.from('payment_gateways').select('*').eq('school_id', SID).eq('name', name)))[0];
  if (!gateway) {
    [gateway] = await insertRows(
      'payment_gateways',
      [{
        school_id: SID,
        name,
        provider: 'razorpay',
        mode: 'test',
        config: { key_id: `rzp_test_${SCHOOL_CODE}PLACEHOLDER`, note: 'Seeded demo data — not a real account' },
        secrets: {},
        bank_account_id: bank.hdfc.id,
        is_active: false,
        sort_order: 0,
        created_at: '2025-06-20T06:00:00Z',
        updated_at: '2025-06-20T06:00:00Z',
      }],
      { select: '*' },
    );
  }
  console.log(`· gateway ${gateway.name} (${gateway.mode}, active=${gateway.is_active})`);
}

/* Numbering for the fee documents the numbering module issues (0089). */
{
  const SERIES = [
    ['challan', 'Fee challans', 'CHL/', 5],
    ['refund', 'Refund vouchers', 'RFV/', 4],
    ['cancellation', 'Cancellation notes', 'CAN/', 4],
    ['wallet_deposit', 'Wallet deposits', 'WAL/', 4],
  ];
  const have = await q('series', () => db.from('number_series').select('doc_type, name').eq('school_id', SID));
  const missing = SERIES.filter(([doc]) => !have.some((h) => h.doc_type === doc));
  if (missing.length) {
    await insertRows(
      'number_series',
      // `name` null: the school-wide default run for the document type (0094).
      missing.map(([doc_type, , prefix, padding], i) => ({
        school_id: SID, doc_type, name: null, prefix, suffix: '', padding, start_number: 1, reset_period: 'never', sort_order: i,
        updated_at: '2025-02-18T06:00:00Z',
      })),
      { select: null },
    );
  }
  console.log(`· number series: ${SERIES.map((s) => s[2]).join(' ')}`);
}

/* -------------------------------------------------------------------------- */
/* 2. Fee setup for 2025-2026, by hand                                         */
/* -------------------------------------------------------------------------- */

banner(`fee setup ${Y.past.session.name}`);

async function ensureNamed(table, sessionId, rows, label = table) {
  const have = await q(label, () => db.from(table).select('name').eq('school_id', SID).eq('academic_session_id', sessionId));
  const missing = rows.filter((r) => !have.some((h) => h.name === r.name));
  if (missing.length) await insertRows(table, missing, { select: null });
  return q(label, () => db.from(table).select('*').eq('school_id', SID).eq('academic_session_id', sessionId));
}

const SETUP_AT = '2025-02-18T05:30:00Z';
const P = Y.past.sid;
const C = Y.current.sid;

const pastLedgers = await ensureNamed(
  'fee_ledgers',
  P,
  LEDGERS.map(([, name, code, description], i) => ({ school_id: SID, academic_session_id: P, name, code, ledger_group: 'income', description, sort_order: i + 1, created_at: SETUP_AT })),
);
const ledgerByCode = (rows) => Object.fromEntries(LEDGERS.map(([key, name]) => [key, rows.find((r) => r.name === name)]));
await ensureNamed(
  'fee_types',
  P,
  HEADS.map(([code, name, nature, colour, ledger, sort, recurring, description, max]) => ({
    school_id: SID, academic_session_id: P, name, code, label: name, nature, colour, sort_order: sort, is_recurring: recurring, description,
    ledger_id: ledgerByCode(pastLedgers)[ledger].id, max_amount: max ?? null, payable_online: code !== 'DMG', created_at: SETUP_AT,
  })),
);
await ensureNamed(
  'student_fee_categories',
  P,
  CATEGORIES.map(([code, name, colour, is_rte, description]) => ({ school_id: SID, academic_session_id: P, name, code, colour, is_rte, description, created_at: SETUP_AT })),
);
await ensureNamed(
  'fee_concessions',
  P,
  CONCESSIONS.map(([code, name, kind, concession_type, value, description]) => ({
    school_id: SID, academic_session_id: P, name, code, kind, concession_type, value, description, applies_to: 'fee_type', is_active: true, created_at: SETUP_AT,
  })),
);
{
  const fines = await ensureNamed('fee_fines', P, [
    { school_id: SID, academic_session_id: P, name: 'Late Payment Fine', fine_type: 'slab', value: 0, grace_days: GRACE, max_amount: 500, mapping_mode: 'fee_type', fine_kind: 'late', slab_mode: 'applicable', effective_from: Y.past.start, is_active: true, created_at: SETUP_AT },
    { school_id: SID, academic_session_id: P, name: 'Cheque Bounce Charge', fine_type: 'fixed', value: 500, grace_days: 0, mapping_mode: 'fee_type', fine_kind: 'cheque_bounce', slab_mode: 'applicable', is_active: true, created_at: SETUP_AT },
  ]);
  const late = fines.find((f) => f.name === 'Late Payment Fine');
  const slabs = await q('slabs', () => db.from('fee_fine_slabs').select('id').eq('fine_id', late.id));
  if (!slabs.length) {
    await insertRows('fee_fine_slabs', LATE_SLABS.map(([from_day, to_day, value]) => ({ school_id: SID, fine_id: late.id, from_day, to_day, slab_type: 'fixed', value })), { select: null });
  }
  const tuition = (await q('tui', () => db.from('fee_types').select('id').eq('school_id', SID).eq('academic_session_id', P).eq('name', 'Tuition Fee')))[0];
  const heads = await q('fine heads', () => db.from('fee_fine_heads').select('id').eq('fine_id', late.id));
  if (!heads.length) await insertRows('fee_fine_heads', [{ school_id: SID, fine_id: late.id, fee_type_id: tuition.id }], { select: null });
}
await ensureNamed('fee_number_sequences', P, [
  { school_id: SID, academic_session_id: P, name: 'Fee Receipts', prefix: `DS1/${Y.past.short}/`, next_number: 1, padding: 4, is_default: true, created_at: SETUP_AT, updated_at: SETUP_AT },
]);

const FEE_OPTIONS = {
  global: { consume: 'fee_first', pro_rata: 'period', parent_choice: 'due_only', gateway_enabled: true, refund_approval: true, parent_order_lock: true },
  approvals: { four_eyes: true, cancel_queue: false, cancel_approval: false, refund_approval: true, waiver_approval: true, concession_approval: true, adhoc_concession_approval: true },
  collection: { modes: ['cash', 'cheque', 'dd', 'challan', 'online', 'card', 'qr', 'other'], require_bank: false, allow_inactive: true, require_reference: true, require_allocation: true, block_on_arrears: false, lock_collected_pricing: true },
  general: { signatory_name: 'Srinivas Murthy', signatory_role: 'Accountant', lock_collection: false, lock_reason: '', validate_reference: true, show_address_on_receipt: true, admission_no_padding: 4 },
  fine: { charge_on: 'fee_type', skip_before_joining: true, stop_when_partly_paid: false, student_cap: 2000 },
  wallet: { enabled: false, max_balance: 0 },
  concession_rules: { max_count: 0 },
};
{
  const have = await q('settings', () => db.from('fee_settings').select('id').eq('school_id', SID).eq('academic_session_id', P));
  if (!have.length) {
    await insertRows('fee_settings', [{ school_id: SID, academic_session_id: P, tax: { enabled: false }, numbering: {}, options: FEE_OPTIONS, updated_at: SETUP_AT }], { select: null });
  }
}
console.log('· ledgers, heads, categories, concessions, fines, numbering, settings');

/* -------------------------------------------------------------------------- */
/* 3. Carry it into 2026-2027 with the product's rollover                      */
/* -------------------------------------------------------------------------- */

banner(`carry forward → ${Y.current.session.name}`);
{
  const before = await q('cur heads', () => db.from('fee_types').select('id').eq('school_id', SID).eq('academic_session_id', C));
  const principal = await signedIn('principal');
  const { data, error } = await principal.rpc('carry_fee_setup_forward', { p_from_session: P, p_to_session: C });
  if (error) throw new Error(`carry_fee_setup_forward: ${error.message}`);
  console.log(`· carry_fee_setup_forward → ${JSON.stringify(data)}${before.length ? ' (top-up run)' : ''}`);

  // What the rollover cannot know: the new year's receipt book prefix, and
  // that the closed year's book is no longer the default. `next_fee_receipt_no`
  // takes ANY default series (0132 predates 0405), so two defaults would let
  // the counter number a 2026-27 receipt off the 2025-26 book.
  await q('cur seq', () =>
    db.from('fee_number_sequences').update({ prefix: `DS1/${Y.current.short}/` }).eq('school_id', SID).eq('academic_session_id', C).eq('prefix', `DS1/${Y.past.short}/`),
  );
  await q('past seq', () => db.from('fee_number_sequences').update({ is_default: false }).eq('school_id', SID).eq('academic_session_id', P).eq('is_default', true));

  // The rollover ran today; in the story it ran on a February afternoon.
  const CARRIED_AT = '2026-02-24T09:40:00Z';
  for (const table of ['fee_ledgers', 'fee_types', 'student_fee_categories', 'fee_concessions', 'fee_fines', 'fee_number_sequences']) {
    await q(`backdate ${table}`, () => db.from(table).update({ created_at: CARRIED_AT }).eq('school_id', SID).eq('academic_session_id', C).gt('created_at', AS_OF));
  }
  await q('settings at', () => db.from('fee_settings').update({ updated_at: CARRIED_AT }).eq('school_id', SID).eq('academic_session_id', C).gt('updated_at', AS_OF));
}

/* -------------------------------------------------------------------------- */
/* 4. Per year: plan, class maps, price lists, concession targets              */
/* -------------------------------------------------------------------------- */

const setup = {};
async function loadSetup(k) {
  const sid = Y[k].sid;
  const heads = await q('heads', () => db.from('fee_types').select('*').eq('school_id', SID).eq('academic_session_id', sid));
  const categories = await q('cats', () => db.from('student_fee_categories').select('*').eq('school_id', SID).eq('academic_session_id', sid));
  const concessions = await q('conc', () => db.from('fee_concessions').select('*').eq('school_id', SID).eq('academic_session_id', sid));
  const fines = await q('fines', () => db.from('fee_fines').select('*').eq('school_id', SID).eq('academic_session_id', sid));
  const ledgers = await q('ledgers', () => db.from('fee_ledgers').select('*').eq('school_id', SID).eq('academic_session_id', sid));
  const seqs = await q('seqs', () => db.from('fee_number_sequences').select('*').eq('school_id', SID).eq('academic_session_id', sid));
  const head = Object.fromEntries(HEADS.map(([code, name]) => [code, heads.find((h) => h.name === name)]));
  const cat = Object.fromEntries(CATEGORIES.map(([code, name]) => [code, categories.find((c) => c.name === name)]));
  const conc = Object.fromEntries(CONCESSIONS.map(([code, name]) => [code, concessions.find((c) => c.name === name)]));
  for (const [code, row] of Object.entries({ ...head, ...cat, ...conc })) if (!row) throw new Error(`${k}: setup row ${code} missing`);
  setup[k] = { head, cat, conc, heads, fines, ledgers, seq: seqs.find((s) => s.name === 'Fee Receipts'), headById: new Map(heads.map((h) => [h.id, h])) };
  setup[k].codeOfHead = new Map(Object.entries(head).map(([code, row]) => [row.id, code]));
  return setup[k];
}

async function ensureYearStructure(k) {
  const S = await loadSetup(k);
  const sid = Y[k].sid;
  const at = k === 'past' ? '2025-02-20T06:00:00Z' : '2026-02-26T06:30:00Z';
  const yStart = Y[k].start.slice(0, 4);
  const yNext = String(Number(yStart) + 1);
  const classes = CLASS_ORDER.map((n) => Y[k].classByName.get(n));

  // Class maps: which heads reach which class, which categories are offered.
  const typeClasses = [];
  for (const c of classes) {
    for (const code of ['TUI', 'DEV', 'EXM', 'ACT', 'TRN']) typeClasses.push([code, c]);
    if (cIdx(c.name) >= 3) typeClasses.push(['LAB', c]);
    if (ROBOTICS_CLASSES.includes(c.name)) typeClasses.push(['ROB', c]);
  }
  const haveTC = await q('ftc', () => db.from('fee_type_classes').select('fee_type_id, class_id').eq('school_id', SID).eq('academic_session_id', sid));
  const tcRows = typeClasses
    .filter(([code, c]) => !haveTC.some((h) => h.fee_type_id === S.head[code].id && h.class_id === c.id))
    .map(([code, c]) => ({ school_id: SID, fee_type_id: S.head[code].id, class_id: c.id, academic_session_id: sid, created_at: at }));
  if (tcRows.length) await insertRows('fee_type_classes', tcRows, { select: null });

  const haveCC = await q('fcc', () => db.from('fee_category_classes').select('category_id, class_id').eq('school_id', SID).eq('academic_session_id', sid));
  const ccRows = [];
  for (const c of classes) {
    for (const code of ['GEN', 'SIB', 'STW', 'RTE']) {
      if (code === 'RTE' && c.name === 'Nursery') continue;
      if (haveCC.some((h) => h.category_id === S.cat[code].id && h.class_id === c.id)) continue;
      ccRows.push({ school_id: SID, category_id: S.cat[code].id, class_id: c.id, academic_session_id: sid, created_at: at });
    }
  }
  if (ccRows.length) await insertRows('fee_category_classes', ccRows, { select: null });

  // The quarterly plan.
  const planName = `Quarterly Plan ${Y[k].short}`;
  let plan = (await q('plan', () => db.from('fee_schedules').select('*').eq('school_id', SID).eq('academic_session_id', sid).eq('name', planName)))[0];
  if (!plan) {
    [plan] = await insertRows('fee_schedules', [{ school_id: SID, academic_session_id: sid, name: planName, description: 'Four quarterly instalments: April, July, October and January', created_at: at }], { select: '*' });
  }
  // 2025-26 Q3 already carries the extension the office made for Dasara —
  // the history row saying so is written with the collection (fee_due_date_changes).
  const Q = [
    [1, 'Quarter 1', `${yStart}-04-01`, `${yStart}-04-15`, `${yStart}-04-01`, `${yStart}-06-30`],
    [2, 'Quarter 2', `${yStart}-07-01`, `${yStart}-07-15`, `${yStart}-07-01`, `${yStart}-09-30`],
    [3, 'Quarter 3', `${yStart}-10-01`, k === 'past' ? `${yStart}-10-25` : `${yStart}-10-15`, `${yStart}-10-01`, `${yStart}-12-31`],
    [4, 'Quarter 4', `${yNext}-01-01`, `${yNext}-01-15`, `${yNext}-01-01`, `${yNext}-03-31`],
  ];
  let inst = await q('inst', () => db.from('fee_schedule_installments').select('*').eq('schedule_id', plan.id).order('seq'));
  if (inst.length < 4) {
    await insertRows(
      'fee_schedule_installments',
      Q.filter(([seq]) => !inst.some((i) => i.seq === seq)).map(([seq, name, due_start_date, due_end_date, period_start_date, period_end_date]) => ({
        school_id: SID, schedule_id: plan.id, seq, name, due_start_date, due_end_date, period_start_date, period_end_date, created_at: at,
      })),
      { select: null },
    );
    inst = await q('inst', () => db.from('fee_schedule_installments').select('*').eq('schedule_id', plan.id).order('seq'));
  }
  const haveSC = await q('fsc', () => db.from('fee_schedule_classes').select('class_id').eq('schedule_id', plan.id));
  const scRows = classes.filter((c) => !haveSC.some((h) => h.class_id === c.id)).map((c) => ({ school_id: SID, schedule_id: plan.id, class_id: c.id, academic_session_id: sid, created_at: at }));
  if (scRows.length) await insertRows('fee_schedule_classes', scRows, { select: null });

  // Price lists: one per class and category, built the way `buildFeeStructures` builds them.
  const structures = await q('structures', () => db.from('fee_structures').select('*').eq('school_id', SID).eq('academic_session_id', sid));
  const wanted = [];
  for (const c of classes) {
    for (const code of ['GEN', 'SIB', 'STW', 'RTE']) {
      if (code === 'RTE' && c.name === 'Nursery') continue;
      if (!structures.some((s) => s.class_id === c.id && s.category_id === S.cat[code].id)) {
        wanted.push({ school_id: SID, academic_session_id: sid, class_id: c.id, category_id: S.cat[code].id, name: S.cat[code].name, created_at: at });
      }
    }
  }
  if (wanted.length) structures.push(...(await insertRows('fee_structures', wanted, { select: '*' })));

  const instBySeq = new Map(inst.map((i) => [i.seq, i]));
  const structIds = structures.map((s) => s.id);
  const items = await allIn('items', structIds, (ids) => db.from('fee_structure_items').select('*').eq('school_id', SID).in('structure_id', ids).order('id'));
  const itemRows = [];
  const pricePlan = [];
  for (const s of structures) {
    const c = Y[k].classById.get(s.class_id);
    const catCode = Object.entries(S.cat).find(([, row]) => row.id === s.category_id)[0];
    const price = priceFor(k, c.name);
    const heads = catCode === 'RTE' ? ['TUI'] : ['TUI', 'DEV', 'EXM', 'LAB', 'ACT', 'ROB'];
    heads.forEach((code, index) => {
      if (code === 'LAB' && !price.LAB) return;
      if (code === 'ROB' && !ROBOTICS_CLASSES.includes(c.name)) return;
      const per = catCode === 'RTE' ? 0 : code === 'ROB' ? ROBOTICS[k] : price[code];
      const quarters = HEAD_QUARTERS[code];
      if (items.some((i) => i.structure_id === s.id && i.fee_type_id === S.head[code].id)) return;
      itemRows.push({ school_id: SID, structure_id: s.id, fee_type_id: S.head[code].id, schedule_id: plan.id, amount: per * quarters.length, sort_order: index, is_active: true, created_at: at });
      pricePlan.push({ structure_id: s.id, fee_type_id: S.head[code].id, per, quarters });
    });
  }
  if (itemRows.length) {
    const made = await insertRows('fee_structure_items', itemRows, { select: 'id, structure_id, fee_type_id' });
    const prices = [];
    for (const p of pricePlan) {
      const item = made.find((m) => m.structure_id === p.structure_id && m.fee_type_id === p.fee_type_id);
      for (const qn of p.quarters) prices.push({ school_id: SID, item_id: item.id, installment_id: instBySeq.get(qn).id, amount: p.per, created_at: at });
    }
    await insertRows('fee_structure_item_installments', prices, { select: null, chunk: 500 });
    console.log(`· ${itemRows.length} price-list lines, ${prices.length} instalment prices`);
  }

  // Every concession reaches tuition, every instalment, in every class.
  const haveTargets = await q('targets', () => db.from('fee_concession_targets').select('concession_id, class_id').eq('school_id', SID).eq('academic_session_id', sid));
  const targetRows = [];
  for (const c of classes) {
    for (const code of Object.keys(S.conc)) {
      if (haveTargets.some((t) => t.concession_id === S.conc[code].id && t.class_id === c.id)) continue;
      targetRows.push({ school_id: SID, concession_id: S.conc[code].id, class_id: c.id, academic_session_id: sid, fee_type_id: S.head.TUI.id, installment_id: null, created_at: at });
    }
  }
  if (targetRows.length) await insertRows('fee_concession_targets', targetRows, { select: null });

  S.plan = plan;
  S.inst = inst;
  S.instBySeq = instBySeq;
  S.structures = structures;
  console.log(`· ${Y[k].session.name}: ${structures.length} price lists on ${plan.name}`);
  return S;
}

for (const k of YK) {
  banner(`price lists ${Y[k].session.name}`);
  await ensureYearStructure(k);
}

/* The price lists as the fee card reads them: structure → head → instalment → price. */
async function loadPriceBook(k) {
  const S = setup[k];
  const items = await allIn('items', S.structures.map((s) => s.id), (ids) => db.from('fee_structure_items').select('id, structure_id, fee_type_id, is_active').eq('school_id', SID).in('structure_id', ids).order('id'));
  const prices = await allIn('prices', items.map((i) => i.id), (ids) => db.from('fee_structure_item_installments').select('item_id, installment_id, amount').eq('school_id', SID).in('item_id', ids).order('id'));
  const priceByItem = new Map();
  for (const p of prices) {
    const m = priceByItem.get(p.item_id) ?? new Map();
    m.set(p.installment_id, Number(p.amount));
    priceByItem.set(p.item_id, m);
  }
  S.book = new Map();
  for (const s of S.structures) {
    S.book.set(`${s.class_id}|${s.category_id}`, items.filter((i) => i.structure_id === s.id && i.is_active).map((i) => ({ feeTypeId: i.fee_type_id, prices: priceByItem.get(i.id) ?? new Map() })));
  }
}
for (const k of YK) await loadPriceBook(k);

/* -------------------------------------------------------------------------- */
/* 5. Transport masters                                                        */
/* -------------------------------------------------------------------------- */

banner('transport: vehicles, crew, papers');

const vehicles = {};
{
  const have = await q('vehicles', () => db.from('transport_vehicles').select('*').eq('school_id', SID));
  const missing = VEHICLES.filter((v) => !have.some((h) => h.registration_no === v.registration_no));
  if (missing.length) {
    await insertRows(
      'transport_vehicles',
      missing.map(({ key, bought, km0, ...v }) => ({ ...v, school_id: SID, is_active: true, notes: `Purchased ${bought}. Fitted with speed governor and CCTV.`, created_at: '2025-02-14T06:00:00Z', updated_at: '2025-02-14T06:00:00Z' })),
      { select: null },
    );
  }
  const rows = await q('vehicles', () => db.from('transport_vehicles').select('*').eq('school_id', SID));
  for (const v of VEHICLES) vehicles[v.key] = { ...rows.find((r) => r.registration_no === v.registration_no), spec: v };
}

const crew = {};
{
  const people = [
    ['Basavaraj', 'Hosamani', false, 'KA05 20090012871', '2029-08-11', '+91 9886 412 307'],
    ['Mohammed', 'Rafiq', false, 'KA03 20120047216', '2027-02-26', '+91 9741 220 815'],
    ['Shivakumar', 'Nayak', false, 'KA51 20150031944', '2030-11-04', '+91 9008 316 452'],
    ['Lalitha', 'Mahadev', true, 'ATT-2019-014', null, '+91 9480 175 266'],
    ['Gowramma', 'Kempaiah', true, 'ATT-2020-022', null, '+91 9945 602 118'],
    ['Naveen', 'Shetty', true, 'KA05 20110021178', '2031-05-17', '+91 9845 300 923'],
  ];
  const have = await q('drivers', () => db.from('transport_drivers').select('*').eq('school_id', SID));
  const rows = [];
  for (const [first, last, is_attendant, licence_no, licence_expiry, emergency_contact] of people) {
    const staff = staffNamed(first, last);
    if (have.some((h) => h.staff_id === staff.id)) continue;
    rows.push({ school_id: SID, staff_id: staff.id, licence_no, licence_expiry, is_attendant, emergency_contact, is_active: true, created_at: '2025-02-14T06:30:00Z', updated_at: '2025-02-14T06:30:00Z' });
  }
  if (rows.length) await insertRows('transport_drivers', rows, { select: null });
  const all_ = await q('drivers', () => db.from('transport_drivers').select('*').eq('school_id', SID));
  for (const [first, last] of people) crew[`${first} ${last}`] = all_.find((d) => d.staff_id === staffNamed(first, last).id);
}

/* Papers: one bus's insurance runs out this month — the one the dashboard flags. */
{
  const have = await q('docs', () => db.from('transport_compliance_documents').select('id').eq('school_id', SID));
  if (!have.length) {
    const docs = [];
    const status = (expiry, notice = 30) => (expiry < AS_OF ? 'expired' : addDays(expiry, -notice) <= AS_OF ? 'expiring_soon' : 'valid');
    const vehiclePapers = {
      R1: { rc: ['KA05AJ4417', '2019-05-20', '2034-05-19'], insurance: ['3001/239188452/00/000', '2026-06-01', '2027-05-31'], fitness: ['FC/KA05/2026/18823', '2026-05-12', '2027-05-11'], pollution: ['KA05-PUC-778120', '2026-08-08', '2027-02-07'], route_permit: ['KA05/EIB/2024/0412', '2024-06-01', '2029-05-31'], road_tax: ['RT/KA05/26/44170', '2026-04-01', '2027-03-31'] },
      R2: { rc: ['KA05AK2286', '2021-06-02', '2036-06-01'], insurance: ['OG-26-1901-1803-00004112', '2026-06-15', '2027-06-14'], fitness: ['FC/KA05/2026/19410', '2026-06-04', '2027-06-03'], pollution: ['KA05-PUC-781455', '2026-09-02', '2027-03-01'], route_permit: ['KA05/EIB/2021/0388', '2021-06-10', '2026-06-09'], road_tax: ['RT/KA05/26/22861', '2026-04-01', '2027-03-31'] },
      R3: { rc: ['KA51AB7712', '2023-05-29', '2038-05-28'], insurance: ['2311/71422863/00/B00', near('2025-11-21'), near('2026-11-20')], fitness: ['FC/KA51/2025/07766', near('2025-12-03'), near('2026-12-02')], pollution: ['KA51-PUC-220943', '2026-07-19', '2027-01-18'], route_permit: ['KA51/EIB/2023/0155', '2023-06-05', '2028-06-04'], road_tax: ['RT/KA51/26/77120', '2026-04-01', '2027-03-31'] },
    };
    // Route 2's permit lapsed in June 2026 and was renewed — the new one is on file.
    vehiclePapers.R2.route_permit = ['KA05/EIB/2026/0502', '2026-06-08', '2031-06-07'];
    for (const [key, papers] of Object.entries(vehiclePapers)) {
      for (const [document_type, [document_number, issue_date, expiry_date]] of Object.entries(papers)) {
        const notice = document_type === 'insurance' ? 30 : document_type === 'pollution' ? 15 : 30;
        docs.push({ school_id: SID, owner_type: 'vehicle', owner_id: vehicles[key].id, document_type, document_number, issue_date, expiry_date, status: status(expiry_date, notice), reminder_days: notice, created_at: `${minDate(issue_date, AS_OF)}T06:00:00Z`, updated_at: `${minDate(issue_date, AS_OF)}T06:00:00Z` });
      }
    }
    const driverPapers = [
      ['Basavaraj Hosamani', [['driving_license', 'KA05 20090012871', '2024-08-12', '2029-08-11'], ['police_verification', 'PV/BLR-S/2025/31877', '2025-03-10', '2027-03-09'], ['medical_fitness', 'MF/2026/0412', '2026-04-04', '2027-04-03']]],
      ['Mohammed Rafiq', [['driving_license', 'KA03 20120047216', '2022-02-27', '2027-02-26'], ['police_verification', 'PV/BLR-S/2025/31880', '2025-03-10', '2027-03-09'], ['medical_fitness', 'MF/2026/0413', '2026-04-04', '2027-04-03']]],
      ['Shivakumar Nayak', [['driving_license', 'KA51 20150031944', '2025-11-05', '2030-11-04'], ['police_verification', 'PV/BLR-S/2025/31892', '2025-03-11', '2027-03-10'], ['medical_fitness', 'MF/2026/0414', '2026-04-04', '2027-04-03']]],
    ];
    for (const [who, papers] of driverPapers) {
      for (const [document_type, document_number, issue_date, expiry_date] of papers) {
        docs.push({ school_id: SID, owner_type: 'driver', owner_id: crew[who].id, document_type, document_number, issue_date, expiry_date, status: status(expiry_date), reminder_days: 30, created_at: `${minDate(issue_date, AS_OF)}T06:00:00Z`, updated_at: `${minDate(issue_date, AS_OF)}T06:00:00Z` });
      }
    }
    await insertRows('transport_compliance_documents', docs, { select: null });
    // The vehicle row carries the same four dates the papers do.
    for (const [key, papers] of Object.entries(vehiclePapers)) {
      await q('vehicle dates', () =>
        db.from('transport_vehicles').update({ insurance_expiry: papers.insurance[2], fitness_expiry: papers.fitness[2], permit_expiry: papers.route_permit[2], pollution_expiry: papers.pollution[2] }).eq('id', vehicles[key].id),
      );
    }
    console.log(`· ${docs.length} compliance documents (Bus 3 insurance expires ${near('2026-11-20')})`);
  }
}

/* Routes and stops, one set per year — 2026-27 is the 2025-26 set copied forward. */
const routes = { past: {}, current: {} };
async function ensureRoutes(k) {
  const sid = Y[k].sid;
  const at = k === 'past' ? '2025-03-05T06:00:00Z' : '2026-03-09T06:00:00Z';
  const head = setup[k].head.TRN;
  let have = await q('routes', () => db.from('transport_routes').select('*').eq('school_id', SID).eq('academic_session_id', sid));
  const missing = ROUTES.filter((r) => !have.some((h) => h.code === r.code));
  if (missing.length) {
    await insertRows(
      'transport_routes',
      missing.map((r) => ({
        school_id: SID, academic_session_id: sid, code: r.code, name: r.name, direction: 'both', is_active: true, total_distance_km: r.km,
        vehicle_id: vehicles[r.code].id, driver_id: crew[r.driver.join(' ')].id, attendant_id: crew[r.attendant.join(' ')].id,
        notes: `${vehicles[r.code].registration_no} · school 08:45, last stop pickup ≈ 07:55`, created_at: at, updated_at: at,
      })),
      { select: null },
    );
    have = await q('routes', () => db.from('transport_routes').select('*').eq('school_id', SID).eq('academic_session_id', sid));
  }
  for (const r of ROUTES) {
    const row = have.find((h) => h.code === r.code);
    let stops = await q('stops', () => db.from('transport_stops').select('*').eq('route_id', row.id).order('sequence_no'));
    if (!stops.length) {
      await insertRows(
        'transport_stops',
        r.stops.map(([name, landmark, distance_km, pickup_time, drop_time, latitude, longitude], i) => ({
          school_id: SID, route_id: row.id, name, landmark, sequence_no: i + 1, pickup_time, drop_time, distance_km, latitude, longitude, buffer_minutes: 2, fee_type_id: head.id, is_active: true, created_at: at, updated_at: at,
        })),
        { select: null },
      );
      stops = await q('stops', () => db.from('transport_stops').select('*').eq('route_id', row.id).order('sequence_no'));
    }
    routes[k][r.code] = { row, spec: r, stops: stops.map((s) => ({ ...s, band: band(Number(s.distance_km)) })) };
  }
}
for (const k of YK) await ensureRoutes(k);
const stopById = new Map();
for (const k of YK) for (const r of Object.values(routes[k])) for (const s of r.stops) stopById.set(s.id, { ...s, route: r.spec.code, yk: k });

/* Trips (services): a morning pickup and an afternoon drop per route per year. */
const services = { past: {}, current: {} };
{
  const DAYS6 = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday'];
  for (const k of YK) {
    const sid = Y[k].sid;
    const from = Y[k].start;
    let have = await q('services', () => db.from('transport_services').select('*').eq('school_id', SID).eq('academic_session_id', sid));
    const rows = [];
    for (const r of ROUTES) {
      for (const [shift, label, code] of [['morning', 'Morning Pickup', 'AM'], ['afternoon', 'Afternoon Drop', 'PM']]) {
        const name = `${r.code} ${label}`;
        if (have.some((h) => h.name === name)) continue;
        rows.push({ school_id: SID, academic_session_id: sid, route_id: routes[k][r.code].row.id, name, code: `${r.code}-${code}`, shift, applicable_days: DAYS6, is_active: true, created_at: `${addDays(from, -20)}T06:00:00Z`, updated_at: `${addDays(from, -20)}T06:00:00Z` });
      }
    }
    if (rows.length) {
      const made = await insertRows('transport_services', rows, { select: '*' });
      const stopRows = [];
      const assignRows = [];
      for (const svc of made) {
        const r = ROUTES.find((x) => svc.name.startsWith(x.code));
        const stops = routes[k][r.code].stops;
        stops.forEach((s, i) => stopRows.push({ school_id: SID, service_id: svc.id, stop_id: s.id, sequence_no: i + 1, pickup_time: svc.shift === 'morning' ? s.pickup_time : null, drop_time: svc.shift === 'afternoon' ? s.drop_time : null }));
        assignRows.push({ school_id: SID, service_id: svc.id, vehicle_id: vehicles[r.code].id, driver_id: crew[r.driver.join(' ')].id, attendant_id: crew[r.attendant.join(' ')].id, effective_from: from, is_substitution: false, created_at: `${addDays(from, -20)}T06:00:00Z`, updated_at: `${addDays(from, -20)}T06:00:00Z` });
      }
      await insertRows('transport_service_stops', stopRows, { select: null });
      await insertRows('transport_service_assignments', assignRows, { select: null });
      have = await q('services', () => db.from('transport_services').select('*').eq('school_id', SID).eq('academic_session_id', sid));
    }
    for (const svc of have) services[k][svc.name] = svc;
  }
  console.log('· routes, stops, trips and crew assignments for both years');
}

/* Staff who ride the bus — not billed, but they take seats. */
{
  const have = await q('staff rides', () => db.from('transport_staff_assignments').select('id').eq('school_id', SID));
  if (!have.length) {
    const ride = (first, last, k, code, seq, starts_on, ends_on) => ({
      school_id: SID, staff_id: staffNamed(first, last).id, stop_id: routes[k][code].stops[seq - 1].id, direction: 'both', starts_on, ends_on,
      notes: 'Travels with the children; doubles as bus escort', created_by: PROFILE.accounts, created_at: `${starts_on}T05:00:00Z`, updated_at: `${starts_on}T05:00:00Z`,
    });
    await insertRows('transport_staff_assignments', [
      ride('Kavya', 'Murthy', 'past', 'R1', 3, '2025-06-02', '2026-03-31'),
      ride('Divya', 'Prasad', 'past', 'R2', 3, '2025-06-02', '2026-03-31'),
      ride('Kavya', 'Murthy', 'current', 'R1', 3, '2026-06-08', null),
      ride('Divya', 'Prasad', 'current', 'R2', 3, '2026-06-08', null),
      ride('Sneha', 'Agarwal', 'current', 'R3', 1, '2026-06-08', null),
    ], { select: null });
  }
}

/* Transport fee settings and the stop price grid, in the school's settings blob. */
async function ensureTransportPricing() {
  const pricing = {};
  const mappings = {};
  for (const k of YK) {
    const S = setup[k];
    const instIds = S.inst.map((i) => i.id);
    for (const c of Y[k].classes) mappings[c.id] = { [S.plan.id]: instIds };
    for (const r of Object.values(routes[k])) {
      for (const s of r.stops) {
        const fare = FARE[s.band][k === 'past' ? 0 : 1];
        pricing[s.id] = Object.fromEntries(Y[k].classes.map((c) => [c.id, Object.fromEntries(instIds.map((id) => [id, fare]))]));
      }
    }
  }
  const row = (await q('settings', () => db.from('school_settings').select('features').eq('school_id', SID)))[0];
  const features = row?.features ?? {};
  const settingsBlock = {
    feeName: 'Transport Fee', displayName: 'Transport Fee', feeCode: 'TRN', isActive: true, enableFeeDues: true, enableDifferentialFee: true, enableCategoryFilter: false,
    showInParentLogin: true, allowParentPayment: true, pickupDropLogic: 'maximum', oneWayFeePercentage: 60, class_schedule_mappings: mappings,
  };
  // jsonb does not keep key order, so compare canonically.
  const canon = (v) => (v && typeof v === 'object' ? `{${Object.keys(v).sort().map((k) => `${k}:${canon(v[k])}`).join(',')}}` : JSON.stringify(v));
  const same = canon(features.stop_installment_pricing ?? null) === canon(pricing) && canon(features.transport_fee_settings ?? null) === canon(settingsBlock);
  if (!same) {
    // Re-read immediately before writing and merge only our two keys: other
    // stages keep their own switches in the same blob.
    const fresh = (await q('settings', () => db.from('school_settings').select('features').eq('school_id', SID)))[0]?.features ?? {};
    await q('features', () => db.from('school_settings').update({ features: { ...fresh, transport_fee_settings: settingsBlock, stop_installment_pricing: pricing } }).eq('school_id', SID));
  }
  // One legacy slab per year against the transport head, as `saveStopPricing` keeps it.
  for (const k of YK) {
    const head = setup[k].head.TRN;
    const have = await q('slabs', () => db.from('transport_fee_slabs').select('id').eq('school_id', SID).eq('academic_year_id', Y[k].sid));
    if (!have.length) {
      await insertRows('transport_fee_slabs', [{ school_id: SID, fee_type_id: head.id, route_id: null, academic_year_id: Y[k].sid, amount: FARE.A[k === 'past' ? 0 : 1] * 4, effective_from: Y[k].start, installment_type: 'term', registration_fee: 0, created_at: `${addDays(Y[k].start, -25)}T06:00:00Z`, updated_at: `${addDays(Y[k].start, -25)}T06:00:00Z` }], { select: null });
    }
  }
  return pricing;
}
const stopPricing = await ensureTransportPricing();
console.log(`· stop fares: ${Object.keys(stopPricing).length} stops priced per class and quarter`);

/* -------------------------------------------------------------------------- */
/* 6. Who is what: categories, concessions, clubs, buses                       */
/* -------------------------------------------------------------------------- */

banner('students: categories, concessions, clubs, buses');

/** Families of one year, eldest child first. */
function familiesOf(k) {
  const fam = new Map();
  for (const st of Y[k].students) fam.set(st.family, [...(fam.get(st.family) ?? []), st]);
  for (const list of fam.values()) list.sort((a, b) => cIdx(b.class_name) - cIdx(a.class_name) || a.admission_no.localeCompare(b.admission_no));
  return fam;
}
const FAM = { past: familiesOf('past'), current: familiesOf('current') };
const pastRowOf = new Map(Y.current.students.filter((s) => s.promoted_from_id).map((s) => [s.id, studentById.get(s.promoted_from_id)]));
const currentRowOf = new Map([...pastRowOf.entries()].map(([cur, past]) => [past?.id, studentById.get(cur)]));

const R = rng('fees-transport-roles');
const role = { past: new Map(), current: new Map() }; // student id → { cat, conc: [] }

// Staff ward: a parent's name matches a member of staff.
const staffNames = new Set(ctx.staff.map((s) => `${s.first_name} ${s.last_name}`));
const staffFamilies = [...FAM.past.entries()].filter(([, kids]) => kids.some((s) => staffNames.has(s.mother_name) || staffNames.has(s.father_name))).map(([f]) => f);
const pastFamilies = [...FAM.past.keys()].sort();
const pickFamilies = (n, pred, R_) => R_.shuffle(pastFamilies.filter(pred)).slice(0, n);
const passingOut = (f) => (FAM.past.get(f) ?? []).some((s) => s.class_name === 'Grade 10' || s.status !== 'active');
const STAFF_FAMILIES = staffFamilies.length >= 3 ? staffFamilies.slice(0, 3) : [...staffFamilies, ...pickFamilies(3 - staffFamilies.length, (f) => !passingOut(f) && FAM.past.get(f).length <= 2, R)];
const RTE_STUDENTS = new Set();
for (const cls of ['LKG', 'UKG', 'Grade 1', 'Grade 2', 'Grade 3']) {
  const pool = R.shuffle(Y.past.students.filter((s) => s.class_name === cls && s.status === 'active' && FAM.past.get(s.family).length === 1 && !STAFF_FAMILIES.includes(s.family)));
  for (const s of pool.slice(0, 2)) RTE_STUDENTS.add(s.id);
}
const SPS_FAMILIES = pickFamilies(2, (f) => FAM.past.get(f).length === 1 && !STAFF_FAMILIES.includes(f) && !FAM.past.get(f).some((s) => RTE_STUDENTS.has(s.id)) && !passingOut(f), R);

function assignRoles(k) {
  const S = setup[k];
  const out = role[k];
  const meritPool = [];
  for (const [family, kids] of FAM[k]) {
    kids.forEach((st, i) => {
      const lineageRTE = k === 'past' ? RTE_STUDENTS.has(st.id) : RTE_STUDENTS.has(st.promoted_from_id);
      let cat = 'GEN';
      const conc = [];
      if (STAFF_FAMILIES.includes(family)) {
        cat = 'STW';
        conc.push('STWC');
      } else if (lineageRTE) {
        cat = 'RTE';
      } else if (i > 0) {
        cat = 'SIB';
        conc.push('SIBC');
      }
      if (SPS_FAMILIES.includes(family) && cat === 'GEN') conc.push('SPS');
      if (cat === 'GEN' && !conc.length && cIdx(st.class_name) >= (k === 'past' ? 8 : 9) && st.status === 'active') meritPool.push(st);
      out.set(st.id, { cat, conc });
    });
  }
  // New RTE seats in 2026-27: two of the new LKG/Grade 1 admissions.
  if (k === 'current') {
    const fresh = Y.current.students.filter((s) => !s.promoted_from_id && ['LKG', 'Grade 1'].includes(s.class_name) && FAM.current.get(s.family).length === 1);
    for (const s of fresh.slice(0, 2)) out.set(s.id, { cat: 'RTE', conc: [] });
  }
  const Rm = rng(`merit-${k}`);
  for (const st of Rm.shuffle(meritPool).slice(0, 5)) out.get(st.id).conc.push('MRT');
  for (const st of Y[k].students) {
    const r = out.get(st.id);
    r.catId = S.cat[r.cat].id;
    r.concIds = r.conc.map((c) => S.conc[c].id);
  }
}
for (const k of YK) assignRoles(k);

/*
 * Once money has been taken, a child's category and concessions are what the
 * ledger was priced on — not what today's family links would make of them.
 * Other stages re-link families (staff-ward parents, sibling matching), and
 * re-deriving roles afterwards would re-price children behind their receipts.
 */
const { count: ledgerCount } = await db.from('fee_receipts').select('id', { count: 'exact', head: true }).eq('school_id', SID).like('receipt_no', 'DS1/%');
if (ledgerCount > 0) {
  for (const k of YK) {
    const S = setup[k];
    const catOf = new Map((await all('stored categories', () => db.from('students').select('id, fee_category_id').eq('school_id', SID).eq('academic_session_id', Y[k].sid).order('id'))).map((r) => [r.id, r.fee_category_id]));
    const original = new Map(Object.entries(S.conc).map(([code, c]) => [c.id, code]));
    const grants = await allIn('stored grants', Y[k].students.map((s) => s.id), (ids) => db.from('student_fee_concessions').select('student_id, concession_id').in('student_id', ids).eq('status', 'approved').order('id'));
    for (const st of Y[k].students) {
      const catId = catOf.get(st.id) ?? S.cat.GEN.id;
      const concIds = grants.filter((g) => g.student_id === st.id && original.has(g.concession_id)).map((g) => g.concession_id);
      role[k].set(st.id, { cat: Object.entries(S.cat).find(([, c]) => c.id === catId)?.[0] ?? 'GEN', conc: concIds.map((id) => original.get(id)), catId, concIds });
    }
  }
}

// students.fee_category_id — the one column of `students` this stage writes.
for (const k of YK) {
  const current = new Map(
    (await all('fee categories', () => db.from('students').select('id, fee_category_id').eq('school_id', SID).eq('academic_session_id', Y[k].sid).order('id'))).map((r) => [r.id, r.fee_category_id]),
  );
  for (const code of ['GEN', 'SIB', 'STW', 'RTE']) {
    const catId = setup[k].cat[code].id;
    const ids = Y[k].students.filter((s) => role[k].get(s.id).cat === code && current.get(s.id) !== catId).map((s) => s.id);
    for (let i = 0; i < ids.length; i += 150) {
      await q('category', () => db.from('students').update({ fee_category_id: catId }).eq('school_id', SID).eq('academic_session_id', Y[k].sid).in('id', ids.slice(i, i + 150)));
    }
  }
  const counts = {};
  for (const r of role[k].values()) counts[r.cat] = (counts[r.cat] ?? 0) + 1;
  console.log(`· ${Y[k].session.name} categories ${JSON.stringify(counts)}`);
}

// Concession grants, approved at the start of the year (or at admission).
for (const k of YK) {
  const have = await allIn('grants', Y[k].students.map((s) => s.id), (ids) => db.from('student_fee_concessions').select('student_id, concession_id').eq('school_id', SID).in('student_id', ids).order('id'));
  const rows = [];
  for (const st of Y[k].students) {
    for (const concId of role[k].get(st.id).concIds) {
      if (have.some((h) => h.student_id === st.id && h.concession_id === concId)) continue;
      const on = maxDate(addDays(Y[k].start, 3), st.date_of_admission ?? Y[k].start);
      const name = Object.values(setup[k].conc).find((c) => c.id === concId).name;
      rows.push({
        school_id: SID, student_id: st.id, concession_id: concId, fee_type_id: setup[k].head.TUI.id, status: 'approved',
        remark: name === 'Merit Scholarship' ? `Rank holder, ${k === 'past' ? '2024-25' : '2025-26'} annual examinations` : name === 'Single Parent Support' ? 'Single-parent household — documents verified' : null,
        requested_by: PROFILE.accounts, approved_by: PROFILE.principal, approved_at: `${on}T06:30:00Z`, decided_note: 'Approved as per fee policy', created_at: `${addDays(on, -1)}T07:00:00Z`,
      });
    }
  }
  if (rows.length) await insertRows('student_fee_concessions', rows, { select: null });
}

// Robotics club take-up: Grades 4–9, about one child in six.
const takeup = { past: new Map(), current: new Map() };
for (const k of YK) {
  const Rr = rng(`robotics-${k}`);
  const head = setup[k].head.ROB;
  const have = await q('optional', () => db.from('student_optional_fees').select('*').eq('school_id', SID).eq('academic_session_id', Y[k].sid));
  if (!have.length) {
    const rows = [];
    for (const st of Y[k].students) {
      if (!ROBOTICS_CLASSES.includes(st.class_name) || role[k].get(st.id).cat === 'RTE') continue;
      if (st.admission_no === 'ADM0155') continue; // leaves in August with a refund; kept simple
      const prev = k === 'current' && st.promoted_from_id && takeup.past.has(st.promoted_from_id);
      if (!(prev ? Rr.chance(0.7) : Rr.chance(0.16))) continue;
      const starts = maxDate(Y[k].start, st.date_of_admission ?? Y[k].start);
      let ends = st.status === 'inactive' && st.inactive_from && st.inactive_from < Y[k].end ? st.inactive_from : null;
      if (!ends && Rr.chance(0.1)) ends = `${Y[k].start.slice(0, 4)}-09-30`; // dropped out of the club after Q2
      rows.push({ school_id: SID, academic_session_id: Y[k].sid, fee_type_id: head.id, student_id: st.id, starts_on: starts, ends_on: ends, notes: ends && !st.inactive_from ? 'Stopped attending after the first term' : null, created_by: PROFILE.accounts, created_at: `${addDays(starts, -2)}T06:00:00Z`, updated_at: `${addDays(starts, -2)}T06:00:00Z` });
    }
    if (rows.length) await insertRows('student_optional_fees', rows, { select: null });
  }
  for (const r of await q('optional', () => db.from('student_optional_fees').select('*').eq('school_id', SID).eq('academic_session_id', Y[k].sid))) {
    takeup[k].set(r.student_id, [...(takeup[k].get(r.student_id) ?? []), r]);
  }
  console.log(`· ${Y[k].session.name}: ${takeup[k].size} robotics club members`);
}

// Buses: about a third of the roll, decided family by family.
const rides = { past: new Map(), current: new Map() };
{
  for (const k of YK) {
    const have = await allIn('assignments', Y[k].students.map((s) => s.id), (ids) => db.from('transport_assignments').select('*').eq('school_id', SID).in('student_id', ids).order('id'));
    if (!have.length) {
      const Rt = rng(`bus-${k}`);
      const load = { R1: 0, R2: 0, R3: 0 };
      const cap = { R1: VEHICLES[0].capacity - 3, R2: VEHICLES[1].capacity - 3, R3: VEHICLES[2].capacity - 2 };
      const rows = [];
      const families = [...FAM[k].entries()].sort((a, b) => a[0].localeCompare(b[0]));
      for (const [, kids] of families) {
        const lead = kids[0];
        const routeCode = ROUTE_OF_LOCALITY.get(lead.locality);
        if (!routeCode) continue;
        const stop = routes[k][routeCode].stops.find((s) => s.name === lead.locality);
        const rodeBefore = k === 'current' && kids.some((s) => s.promoted_from_id && rides.past.has(s.promoted_from_id));
        const p = k === 'current' ? (rodeBefore ? 0.9 : RIDE_P[stop.band] * (kids.every((s) => !s.promoted_from_id) ? 1 : 0.3)) : RIDE_P[stop.band];
        if (!Rt.chance(p)) continue;
        const riders = kids.filter((s) => s.admission_no !== 'ADM0155');
        if (load[routeCode] + riders.length > cap[routeCode]) continue;
        load[routeCode] += riders.length;
        // A few join the bus after the year has begun; a few give it up.
        const joinLate = Rt.chance(0.06) ? (Rt.chance(0.5) ? `${Y[k].start.slice(0, 4)}-07-06` : `${Y[k].start.slice(0, 4)}-08-03`) : null;
        const giveUp = !joinLate && Rt.chance(0.04) ? `${Y[k].start.slice(0, 4)}-09-30` : null;
        for (const st of riders) {
          let starts = maxDate(Y[k].start, st.date_of_admission ?? Y[k].start);
          if (joinLate && joinLate > starts) starts = joinLate;
          let ends = st.status === 'inactive' && st.inactive_from && st.inactive_from < Y[k].end ? st.inactive_from : null;
          if (!ends && giveUp) ends = giveUp;
          if (k === 'current' && starts > AS_OF) continue;
          // Start-of-year riders were put on the bus when the routes were set up in March.
          const madeOn = starts === Y[k].start ? maxDate(addDays(Y[k].start, -24), st.date_of_admission ?? '') : addDays(starts, -3);
          rows.push({
            school_id: SID, student_id: st.id, stop_id: stop.id, direction: 'both', starts_on: starts, ends_on: ends,
            notes: ends && giveUp && !st.inactive_from ? 'Parents now drop the child themselves' : joinLate ? 'Started on the bus mid-year' : null,
            change_reason: ends && giveUp && !st.inactive_from ? 'Family stopped the bus service' : null,
            created_by: PROFILE.accounts, created_at: `${madeOn}T06:00:00Z`, updated_at: `${(ends ? addDays(ends, -2) : madeOn)}T06:00:00Z`,
          });
        }
      }
      await insertRows('transport_assignments', rows, { select: null });
      console.log(`· ${Y[k].session.name}: ${rows.length} riders (R1 ${load.R1}, R2 ${load.R2}, R3 ${load.R3})`);
    }
    const now = await allIn('assignments', Y[k].students.map((s) => s.id), (ids) => db.from('transport_assignments').select('*').eq('school_id', SID).in('student_id', ids).order('id'));
    for (const a of now) rides[k].set(a.student_id, [...(rides[k].get(a.student_id) ?? []), a]);
  }
}

/* -------------------------------------------------------------------------- */
/* 7. Adhoc charges and waivers — what the bill is made of besides the list    */
/* -------------------------------------------------------------------------- */

banner('adhoc charges, waivers');

const LEAVERS_PAST = Y.past.students.filter((s) => s.status === 'inactive' && s.inactive_from && s.inactive_from < '2026-03-31');
const LEAVER_CURRENT = Y.current.students.find((s) => s.admission_no === 'ADM0155');

async function ensureAdhoc() {
  const have = await all('adhoc', () => db.from('fee_adhoc_charges').select('*').eq('school_id', SID).order('id'));
  if (have.length) return have;
  const rows = [];
  for (const k of YK) {
    const S = setup[k];
    const Ra = rng(`adhoc-${k}`);
    const yStart = Y[k].start.slice(0, 4);
    const fromDate = `${yStart}-03-01`;
    const toDate = `${yStart}-07-31`;
    // Admission fee: every child admitted for this year, except RTE seats.
    for (const st of Y[k].students) {
      if (!st.date_of_admission || st.date_of_admission < fromDate || st.date_of_admission > toDate) continue;
      if (role[k].get(st.id).cat === 'RTE') continue;
      const amount = ADMISSION_FEE[k][levelOf(st.class_name)];
      rows.push({ school_id: SID, academic_session_id: Y[k].sid, fee_type_id: S.head.ADM.id, student_id: st.id, amount, charged_on: st.date_of_admission, due_on: st.date_of_admission, reason: `Admission fee — ${st.class_name}, ${Y[k].session.name}`, created_by: PROFILE.accounts, created_at: `${st.date_of_admission}T05:15:00Z`, updated_at: `${st.date_of_admission}T05:15:00Z` });
    }
    // ID card / diary replacements through the year.
    const active = Y[k].students.filter((s) => s.status === 'active');
    for (const st of Ra.shuffle(active).slice(0, 7)) {
      const on = officeDay(k === 'past' ? addDays('2025-06-16', Ra.int(0, 240)) : addDays('2026-06-15', Ra.int(0, 120)));
      if (k === 'current' && on > AS_OF) continue;
      const lost = Ra.chance(0.6);
      rows.push({ school_id: SID, academic_session_id: Y[k].sid, fee_type_id: S.head.IDC.id, student_id: st.id, amount: lost ? 250 : 180, charged_on: on, due_on: addDays(on, 7), reason: lost ? 'Lost ID card — replacement with lanyard' : 'Replacement school diary', created_by: PROFILE.accounts, created_at: `${on}T06:20:00Z`, updated_at: `${on}T06:20:00Z` });
    }
    // Damage recoveries.
    const dmg = k === 'past'
      ? [['Grade 9', '2025-11-12', 1200, 'Broken burette and pipette set — chemistry practical'], ['Grade 6', '2026-01-21', 650, 'Library book "Wings of Fire" lost — replacement cost']]
      : [['Grade 8', '2026-08-19', 900, 'Damaged desk-top laminate in Grade 8 B'], ['Grade 5', '2026-09-30', 450, 'Library book damaged beyond repair — replacement cost']];
    for (const [cls, on, amount, reason] of dmg) {
      const st = Ra.pick(active.filter((s) => s.class_name === cls));
      rows.push({ school_id: SID, academic_session_id: Y[k].sid, fee_type_id: S.head.DMG.id, student_id: st.id, amount, charged_on: on, due_on: addDays(on, 10), reason, created_by: PROFILE.accounts, created_at: `${on}T07:10:00Z`, updated_at: `${on}T07:10:00Z` });
    }
    // Field trips.
    const trip = k === 'past'
      ? { classes: ['Grade 8'], on: '2025-11-03', due: '2025-11-15', amount: 1800, reason: 'Educational trip — Mysuru Palace & Srirangapatna, 21 Nov 2025' }
      : { classes: ['Grade 6', 'Grade 7'], on: '2026-08-03', due: '2026-08-14', amount: 950, reason: 'Visit to Visvesvaraya Industrial & Technological Museum + planetarium, 21 Aug 2026' };
    for (const st of active.filter((s) => trip.classes.includes(s.class_name))) {
      if (!Ra.chance(0.82) || role[k].get(st.id).cat === 'RTE') continue;
      if (st.inactive_from && st.inactive_from < trip.on) continue;
      rows.push({ school_id: SID, academic_session_id: Y[k].sid, fee_type_id: S.head.TRP.id, student_id: st.id, amount: trip.amount, charged_on: trip.on, due_on: trip.due, reason: trip.reason, created_by: PROFILE.accounts, created_at: `${trip.on}T06:00:00Z`, updated_at: `${trip.on}T06:00:00Z` });
    }
  }
  await insertRows('fee_adhoc_charges', rows, { select: null });
  return all('adhoc', () => db.from('fee_adhoc_charges').select('*').eq('school_id', SID).order('id'));
}
const adhoc = await ensureAdhoc();
console.log(`· ${adhoc.length} adhoc charges`);

/* -------------------------------------------------------------------------- */
/* 8. The bill, the way the fee card computes it                               */
/* -------------------------------------------------------------------------- */

const adhocByStudent = new Map();
for (const a of adhoc) adhocByStudent.set(a.student_id, [...(adhocByStudent.get(a.student_id) ?? []), a]);

function billLines(k, st) {
  const S = setup[k];
  const sess = Y[k].session;
  const r = role[k].get(st.id);
  const lines = [];
  const items = S.book.get(`${st.class_id}|${r.catId}`) ?? [];
  const joined = st.date_of_admission;
  const takes = takeup[k].get(st.id) ?? [];
  for (const item of items) {
    const head = S.headById.get(item.feeTypeId);
    const code = S.codeOfHead.get(head.id);
    if (head.nature === 'optional' && !takes.some((t) => t.fee_type_id === head.id)) continue;
    for (const inst of S.inst) {
      if (head.nature === 'optional') {
        const on = takes.some((t) => t.starts_on <= inst.period_end_date && (t.ends_on ?? '9999-12-31') >= inst.period_start_date);
        if (!on) continue;
      }
      const listed = item.prices.get(inst.id) ?? 0;
      // pro rata 'period': an instalment that closed before the child joined is not charged
      const prorated = joined && joined > sess.start_date && joined <= sess.end_date && inst.period_end_date < joined ? 0 : listed;
      if (prorated <= 0) continue;
      let discount = 0;
      const names = [];
      if (code === 'TUI') {
        const concs = r.concIds.map((id) => Object.values(S.conc).find((c) => c.id === id));
        let pct = 0;
        let flat = 0;
        for (const c of concs) {
          names.push(c.name);
          if (c.concession_type === 'percent') pct += Number(c.value);
          else flat += Number(c.value);
        }
        const net = Math.max(0, prorated - (prorated * Math.min(pct, 100)) / 100 - flat);
        discount = prorated - net;
      }
      lines.push({
        key: `${head.id}:${inst.id}`, yk: k, sid: Y[k].sid, feeTypeId: head.id, code, instId: inst.id, seq: inst.seq, adhocId: null,
        head: head.name, inst: inst.name, dueOn: inst.due_end_date, dueStart: inst.due_start_date, gross: prorated, discount, payable: prorated - discount,
        names: discount > 0 ? names : [], paid: 0, waived: 0,
      });
    }
  }
  // Transport, segment by segment (resolveTransportBilling).
  const assigns = (rides[k].get(st.id) ?? []).slice().sort((a, b) => a.starts_on.localeCompare(b.starts_on));
  for (const a of assigns) {
    const stop = stopById.get(a.stop_id);
    const prices = stopPricing[a.stop_id]?.[st.class_id] ?? {};
    const order = S.inst;
    let from = order.findIndex((i) => i.due_end_date >= a.starts_on);
    if (from < 0) from = order.length;
    let to = order.length - 1;
    if (a.ends_on) {
      to = -1;
      order.forEach((i, idx) => {
        if ((i.due_start_date ?? i.due_end_date) <= a.ends_on) to = idx;
      });
    }
    for (let idx = from; idx <= to; idx++) {
      const inst = order[idx];
      const fare = prices[inst.id] ?? 0;
      if (fare <= 0) continue;
      lines.push({
        key: `${S.head.TRN.id}:${inst.id}`, yk: k, sid: Y[k].sid, feeTypeId: S.head.TRN.id, code: 'TRN', instId: inst.id, seq: inst.seq, adhocId: null,
        head: `Transport Fee (${stop.name})`, inst: inst.name, dueOn: inst.due_end_date, dueStart: inst.due_start_date, gross: fare, discount: 0, payable: fare, names: [], paid: 0, waived: 0,
        // The fare is on the card only once the child has been put on the bus.
        availableFrom: a.created_at.slice(0, 10),
      });
    }
  }
  for (const a of adhocByStudent.get(st.id) ?? []) {
    if (a.academic_session_id !== Y[k].sid) continue;
    const head = S.headById.get(a.fee_type_id);
    lines.push({
      key: `${a.fee_type_id}:adhoc:${a.id}`, yk: k, sid: Y[k].sid, feeTypeId: a.fee_type_id, code: S.codeOfHead.get(a.fee_type_id), instId: null, seq: null, adhocId: a.id,
      head: head.name, inst: a.reason, dueOn: a.due_on ?? a.charged_on, dueStart: a.charged_on, gross: Number(a.amount), discount: 0, payable: Number(a.amount), names: [], paid: 0, waived: 0,
    });
  }
  return lines;
}

for (const k of YK) for (const st of Y[k].students) st.lines = billLines(k, st);
const due = (l) => round2(l.payable - l.paid - l.waived);

/* -------------------------------------------------------------------------- */
/* 9. Plan the money                                                            */
/* -------------------------------------------------------------------------- */

banner('planning collections');

const events = []; // one per receipt
const waivers = []; // fee_waivers rows (approved unless said otherwise)
const challans = [];
const failedOrders = [];
const bounces = [];
const refunds = [];
const extras = { dueDateChange: null };

const MODES_PAST = [['cash', 27], ['qr', 26], ['cheque', 14], ['gateway', 8], ['card', 10], ['online', 6], ['dd', 3], ['challan', 6]];
const MODES_CURRENT = [['cash', 21], ['qr', 30], ['cheque', 10], ['gateway', 15], ['card', 10], ['online', 5], ['dd', 3], ['challan', 6]];
const weighted = (R_, list) => {
  const total = list.reduce((s, [, w]) => s + w, 0);
  let x = R_() * total;
  for (const [v, w] of list) if ((x -= w) < 0) return v;
  return list[0][0];
};
const CHEQUE_BANKS = ['HDFC Bank', 'State Bank of India', 'ICICI Bank', 'Canara Bank', 'Axis Bank', 'Kotak Mahindra Bank', 'Bank of Baroda', 'Karnataka Bank'];

/** Family payment habits for a year. */
function habitsFor(k, family, kids) {
  const Rh = rng(`habit-${k}-${family}`);
  let profile = weighted(Rh, [['punctual', 58], ['late', 22], ['annual', 5], ['half', 10], ['split', 5]]);
  const mode = weighted(Rh, k === 'past' ? MODES_PAST : MODES_CURRENT);
  // A family paying ahead cannot pay a bus fare the child is not yet on.
  const lateBus = kids.some((s) => (rides[k].get(s.id) ?? []).some((a) => a.starts_on > maxDate(Y[k].start, s.date_of_admission ?? Y[k].start)));
  if (lateBus && ['annual', 'half'].includes(profile)) profile = 'punctual';
  if (kids.some((s) => s.status === 'inactive' && s.inactive_from && s.inactive_from < Y[k].end)) profile = 'punctual';
  if (k === 'current' && kids.some((s) => s.admission_no === 'ADM0155')) profile = 'annual';
  if (kids.every((s) => role[k].get(s.id).cat === 'RTE')) profile = 'punctual';
  return { profile, mode, R: Rh };
}

function slotDate(k, seq, profile, Rd) {
  const inst = setup[k].instBySeq.get(seq);
  const dueEnd = inst.due_end_date;
  if (profile === 'late' && Rd.chance(0.8)) return addDays(dueEnd, Rd.int(2, k === 'current' && seq === 3 ? 24 : 30));
  // Most pay in the fortnight before the due date closes; a few a little early.
  const span = daysBetween(inst.due_start_date, dueEnd);
  return addDays(inst.due_start_date, Rd.int(-8, span));
}

let seqCounter = 0;
function counterTime(Rt, date) {
  const sat = weekday(date) === 6;
  const h = Rt.int(9, sat ? 12 : 15);
  return `${pad(h, 2)}:${pad(Rt.int(0, 59), 2)}`;
}

/**
 * One receipt. `parts` are { line, amount, fine }. Returns the event, or null
 * when nothing is owed. Lines are marked paid as the plan goes, so later
 * receipts see what earlier ones settled — the counter's own view.
 */
function receipt(st, date, mode, parts, opts = {}) {
  parts = parts.filter((p) => p.amount > 0 || p.fine > 0);
  if (!parts.length) return null;
  const k = st.yk;
  if (k === 'current' && date > AS_OF) return null;
  const Rt = rng(`time-${st.id}-${date}-${seqCounter}`);
  const time = opts.time ?? (mode === 'gateway' || mode === 'online' ? `${pad(Rt.int(7, 22), 2)}:${pad(Rt.int(0, 59), 2)}` : counterTime(Rt, date));
  const ev = { id: ++seqCounter, st, k, date, time, mode, parts, ...opts };
  if (!opts.bounced && !opts.duplicate) for (const p of parts) p.line.paid = round2(p.line.paid + p.amount);
  events.push(ev);
  return ev;
}

/** Pay every open line of the given quarters (and any adhoc lines already raised). */
function payQuarters(st, date, mode, seqs, { fineChance = 0.65, withAdhoc = true, Rf, opts = {} } = {}) {
  const parts = [];
  for (const l of st.lines) {
    const open = due(l);
    if (open <= 0) continue;
    // This quarter's lines, and anything from an earlier quarter still open — the
    // counter offers the whole open card, oldest first.
    const isSlot = l.seq !== null && (seqs.includes(l.seq) || l.seq < Math.min(...seqs));
    const isAdhoc = withAdhoc && l.adhocId && l.dueStart <= date;
    if (!isSlot && !isAdhoc) continue;
    if (l.availableFrom && l.availableFrom > date) continue;
    let fine = 0;
    if (isSlot && l.code === 'TUI' && !['gateway', 'challan'].includes(mode) && (st.date_of_admission ?? '') <= l.dueOn) {
      const f = lateFine(l.dueOn, date);
      if (f && Rf && Rf.chance(fineChance)) fine = f;
    }
    parts.push({ line: l, amount: open, fine });
  }
  return receipt(st, date, mode, parts, opts);
}

/* ---- Who does not pay -------------------------------------------------- */

const eligibleDefaulter = (kids) => kids.every((s) => s.status === 'active' && s.class_name !== 'Grade 10' && ['GEN', 'SIB'].includes(role.past.get(s.id).cat) && currentRowOf.get(s.id));
const Rdef = rng('defaulters');
const defaultFamilies = Rdef.shuffle(
  [...FAM.past.entries()].filter(([f, kids]) => eligibleDefaulter(kids) && !['annual', 'half'].includes(habitsFor('past', f, kids).profile)).map(([f]) => f).sort(),
);
const D = {
  D1: defaultFamilies.find((f) => FAM.past.get(f).length === 2),
  D5: defaultFamilies.filter((f) => FAM.past.get(f).length === 2)[1],
};
{
  const singles = defaultFamilies.filter((f) => FAM.past.get(f).length === 1);
  [D.D2, D.D3, D.D4, D.D6] = singles;
}
const defaulterOf = new Map(Object.entries(D).map(([tag, f]) => [f, tag]));

/* ---- 2025-26: the whole year ------------------------------------------- */

function planYear(k) {
  const S = setup[k];
  const families = [...FAM[k].entries()].sort((a, b) => a[0].localeCompare(b[0]));
  const yStart = Y[k].start.slice(0, 4);
  const Rk = rng(`year-${k}`);
  const q3Skippers = new Set();
  const q2Skippers = new Set();
  const q3Partial = new Set();
  if (k === 'current') {
    const pool = Rk.shuffle(families.filter(([f, kids]) => !['annual', 'half'].includes(habitsFor(k, f, kids).profile) && kids.every((s) => s.status === 'active') && !defaulterOf.has(pastFamilyOf(kids))).map(([f]) => f));
    pool.slice(0, 8).forEach((f) => q3Skippers.add(f));
    pool.slice(0, 3).forEach((f) => q2Skippers.add(f));
    pool.slice(8, 12).forEach((f) => q3Partial.add(f));
    // The family that still owes last year's third and fourth quarters has not paid this one either.
    if (D.D2) q3Skippers.add(FAM.past.get(D.D2).map((s) => currentRowOf.get(s.id)?.family).find(Boolean));
  }

  // Adhoc charges: most paid within days of being raised, in cash or UPI. Done
  // first, so a quarter's receipt only sweeps up the ones that were not.
  const Ra = rng(`adhoc-pay-${k}`);
  for (const st of Y[k].students) {
    for (const l of st.lines) {
      if (!l.adhocId || due(l) <= 0 || l.code === 'ADM') continue;
      if (Ra.chance(l.code === 'TRP' ? 0.06 : 0.12)) continue; // left for the next instalment
      const date = officeDay(addDays(l.dueStart, Ra.int(0, l.code === 'TRP' ? 10 : 8)));
      if (k === 'current' && date > AS_OF) continue;
      receipt(st, date, Ra.chance(0.6) ? 'cash' : 'qr', [{ line: l, amount: due(l), fine: 0 }]);
    }
  }

  for (const [family, kids] of families) {
    const h = habitsFor(k, family, kids);
    const tag = k === 'past' ? defaulterOf.get(family) : null;
    const modeFor = (date) => {
      let m = h.R.chance(0.85) ? h.mode : weighted(h.R, k === 'past' ? MODES_PAST : MODES_CURRENT);
      if (m === 'gateway' && date < '2025-07-01') m = 'qr';
      if (m === 'challan') m = 'cash'; // challan families pay at the bank only against an issued challan (below)
      return m;
    };
    const challanFamily = h.mode === 'challan';

    // New admissions settle the admission fee, and the quarter they join in, on the day.
    for (const st of kids) {
      const adm = st.lines.find((l) => l.code === 'ADM');
      if (!adm) continue;
      const day = officeDay(st.date_of_admission);
      const firstSeq = S.inst.find((i) => i.due_end_date >= st.date_of_admission)?.seq ?? 1;
      const seqs = h.profile === 'annual' ? [1, 2, 3, 4] : h.profile === 'half' ? (firstSeq <= 2 ? [1, 2] : [3, 4]) : S.inst.filter((i) => i.seq <= firstSeq).map((i) => i.seq);
      let m = modeFor(day);
      if (m === 'gateway' || m === 'online') m = 'card'; // the parents are at the school on admission day
      payQuarters(st, day, m, seqs, { Rf: h.R });
    }

    const quarterPlan =
      h.profile === 'annual' ? [[1, [1, 2, 3, 4]]] : h.profile === 'half' ? [[1, [1, 2]], [3, [3, 4]]] : [[1, [1]], [2, [2]], [3, [3]], [4, [4]]];

    for (const [anchor, seqs] of quarterPlan) {
      let date = slotDate(k, anchor, h.profile, h.R);
      // Defaulters (2025-26) leave quarters open; 2026-27 has its own late payers.
      if (k === 'past' && tag) {
        if ((tag === 'D2' && anchor >= 3) || (['D1', 'D4', 'D5', 'D6'].includes(tag) && anchor === 4)) continue;
      }
      if (k === 'current') {
        if (anchor === 4) continue; // falls due in January 2027
        if (anchor === 3 && q3Skippers.has(family)) continue;
        if (anchor === 2 && q2Skippers.has(family)) continue;
      }
      // Challan families: Q4 2025-26 and Q3 2026-27 are paid at the bank against a challan.
      const challanQuarter = (k === 'past' && anchor === 4) || (k === 'current' && anchor === 3);
      let mode = modeFor(date);
      if (challanFamily && challanQuarter) {
        // Paid at the bank between the challan being issued and its last valid day.
        mode = 'challan';
        const issued = k === 'past' ? '2025-12-22' : '2026-09-28';
        const validTill = setup[k].instBySeq.get(anchor).due_end_date;
        date = addDays(issued, h.R.int(2, daysBetween(issued, validTill)));
        if (weekday(date) === 0) date = addDays(date, 1); // banks, not the school office
      }
      if (['cash', 'cheque', 'dd', 'card', 'qr'].includes(mode)) date = officeDay(date);
      if (k === 'current' && date > AS_OF) continue;

      for (const st of kids) {
        if (st.date_of_admission && st.date_of_admission > date) continue;
        // A child who left is not chased for the quarters after.
        const partial = (k === 'current' && anchor === 3 && q3Partial.has(family)) || (k === 'past' && tag === 'D3' && anchor === 4);
        if (h.profile === 'split' || partial) {
          // Tuition in two goes: about 60% now, the rest a few weeks later.
          const tuition = st.lines.find((l) => l.code === 'TUI' && seqs.includes(l.seq) && due(l) > 0);
          const first = [];
          for (const l of st.lines) {
            if (!(l.seq !== null && seqs.includes(l.seq) && due(l) > 0)) continue;
            first.push({ line: l, amount: l === tuition ? round100(due(l) * (partial ? 0.5 : 0.6)) : due(l), fine: 0 });
          }
          const ev = receipt(st, date, mode === 'challan' ? 'cash' : mode, first);
          if (ev && tuition && !partial) {
            const later = officeDay(addDays(date, h.R.int(12, 30)));
            const m2 = modeFor(later);
            receipt(st, later, m2 === 'gateway' ? 'qr' : m2, [{ line: tuition, amount: due(tuition), fine: 0 }]);
          }
          continue;
        }
        const ev = payQuarters(st, date, mode, seqs, { Rf: h.R, withAdhoc: mode !== 'challan' });
        if (ev && mode === 'challan') ev.challanFor = seqs;
      }
    }
  }
}
const pastFamilyOf = (kids) => kids.map((s) => s.promoted_from_id && studentById.get(s.promoted_from_id)?.family).find(Boolean);

/* ---- Leavers: the quarters after they left are written off -------------- */

function waiveAfterLeaving(st, k, leftOn, extraReason = '') {
  for (const l of st.lines) {
    if (l.seq === null) continue;
    const inst = setup[k].instBySeq.get(l.seq);
    if (inst.period_start_date <= leftOn) continue;
    const amount = round2(l.payable - l.paid - l.waived);
    if (amount <= 0 && !extraReason) continue;
    const waive = extraReason ? l.payable : amount;
    if (waive <= 0) continue;
    l.waived = round2(l.waived + waive);
    const on = officeDay(addDays(leftOn, 4));
    waivers.push({
      st, line: l, amount: waive, kind: 'fee', status: 'approved', on,
      reason: `Withdrawn on ${leftOn} (transfer certificate issued) — ${l.inst} not chargeable${extraReason}`,
      decision_remark: 'Approved — the student has left the school',
    });
  }
}
for (const st of LEAVERS_PAST) waiveAfterLeaving(st, 'past', st.inactive_from);

/* A hardship write-off, approved in December before the fourth quarter fell due. */
{
  const Rw = rng('hardship');
  const pool = Y.past.students.filter((s) => s.status === 'active' && s.class_name !== 'Grade 10' && role.past.get(s.id).cat === 'GEN' && !defaulterOf.has(s.family) && FAM.past.get(s.family).length === 1);
  for (const st of Rw.shuffle(pool).slice(0, 2)) {
    const l = st.lines.find((x) => x.code === 'TUI' && x.seq === 4);
    if (!l) continue;
    l.waived = 5000;
    waivers.push({ st, line: l, amount: 5000, kind: 'fee', status: 'approved', on: '2025-12-18', reason: "Father's employment lost in November — management approved part waiver of Quarter 4 tuition", decision_remark: 'Approved by the Principal with the Correspondent' });
  }
}

planYear('past');

/* ---- 2026-27: arrears first, then the year to date ---------------------- */

// Arrears carried in from 2025-26, settled the 0275 way: a 2026-27 receipt whose lines name 2025-26.
{
  const arrearPlan = { D1: ['2026-04-09', 'all'], D6: ['2026-04-13', 'all'], D3: ['2026-07-11', 'all'], D2: ['2026-05-19', 'q3'], D5: ['2026-06-12', 'first-child'] };
  const Ra = rng('arrears');
  for (const [tag, [date, scope]] of Object.entries(arrearPlan)) {
    const family = D[tag];
    if (!family) continue;
    FAM.past.get(family).forEach((past, i) => {
      if (scope === 'first-child' && i > 0) return;
      const cur = currentRowOf.get(past.id);
      const open = past.lines.filter((l) => due(l) > 0 && (scope !== 'q3' || l.seq === 3));
      if (!open.length) return;
      const parts = open.map((l) => ({ line: l, amount: due(l), fine: l.code === 'TUI' && l.seq !== null && tag !== 'D3' ? 500 : 0 }));
      // …and whatever of this year is open on that day, in the same receipt.
      const day = officeDay(date);
      for (const l of cur.lines) {
        if (l.availableFrom && l.availableFrom > day) continue;
        // Only the quarter that is current on the day; earlier ones were paid in their own time.
        if (l.seq !== null && l.dueStart <= addDays(day, 15) && l.dueStart >= addDays(day, -40) && due(l) > 0) parts.push({ line: l, amount: due(l), fine: 0 });
      }
      receipt(cur, day, Ra.chance(0.5) ? 'cash' : 'cheque', parts, { arrears: true });
    });
  }
}

planYear('current');

/* ---- Special cases ------------------------------------------------------ */

// Cheque bounces: one a year. The receipt is cancelled as bounced, a ₹500 charge
// is recorded, and the family pays again.
for (const k of YK) {
  const Rb = rng(`bounce-${k}`);
  const seq = k === 'past' ? 3 : 2;
  const from = k === 'past' ? '2025-10-01' : '2026-07-01';
  const pool = events.filter((e) => e.k === k && e.mode === 'cheque' && e.date >= from && !e.arrears && e.parts.some((p) => p.line.seq === seq && p.line.code === 'TUI') && !e.parts.some((p) => p.fine > 0 || p.line.adhocId));
  const ev = Rb.pick(pool);
  if (!ev) continue;
  ev.bounced = { on: officeDay(addDays(ev.date, 5)), reason: `Cheque ${'%REF%'} returned unpaid by the drawee bank — "Funds insufficient"` };
  for (const p of ev.parts) p.line.paid = round2(p.line.paid - p.amount);
  const again = officeDay(addDays(ev.bounced.on, Rb.int(3, 6)));
  const re = receipt(ev.st, again, k === 'past' ? 'dd' : 'cash', ev.parts.map((p) => ({ line: p.line, amount: p.amount, fine: 0 })), { replaces: ev });
  // `bounceReceipt` charges the allocation with the largest amount.
  const tuition = ev.parts.slice().sort((a, b) => b.amount - a.amount)[0].line;
  bounces.push({ ev, line: tuition, amount: 500, re });
  if (k === 'past') {
    // First instance — the Principal waived the charge.
    waivers.push({ st: ev.st, line: tuition, amount: 500, kind: 'fine', status: 'approved', on: addDays(again, 2), reason: 'Cheque bounce charge — first instance, waived on request', decision_remark: 'Waived once; family informed that a repeat will be charged' });
  }
}

// A receipt saved twice by mistake and struck off within minutes.
{
  const Rc = rng('duplicate');
  const pool = events.filter((e) => e.k === 'current' && e.mode === 'cash' && e.date >= '2026-07-01' && e.date <= '2026-07-20' && !e.bounced && !e.replaces);
  const ev = Rc.pick(pool);
  const [hh, mm] = ev.time.split(':').map(Number);
  const time = `${pad(hh, 2)}:${pad(Math.min(59, mm + 3), 2)}`;
  receipt(ev.st, ev.date, 'cash', ev.parts.map((p) => ({ ...p })), { duplicate: ev, time });
}

// Split payments: part cash, part UPI.
{
  const Rs = rng('split-tender');
  const pool = events.filter((e) => e.k === 'current' && e.mode === 'cash' && !e.duplicate && !e.replaces && e.parts.reduce((s, p) => s + p.amount + p.fine, 0) > 12000);
  for (const ev of Rs.shuffle(pool).slice(0, 4)) {
    const total = ev.parts.reduce((s, p) => s + p.amount + p.fine, 0);
    const cash = round100(total * Rs.int(20, 40) / 100);
    ev.mode = 'qr';
    ev.tenders = [['qr', total - cash], ['cash', cash]];
  }
}

// ADM0155 paid the whole year in April and left on 14 Aug 2026: Q3 and Q4 refunded and written off.
if (LEAVER_CURRENT) {
  const ev = events.find((e) => e.st === LEAVER_CURRENT && e.parts.some((p) => p.line.seq === 4));
  if (ev) {
    const lines = ev.parts.filter((p) => p.line.seq >= 3 && p.line.code !== 'TRN');
    refunds.push({ ev, lines, on: '2026-08-22', requested: '2026-08-18', reason: 'Withdrawn on 14 Aug 2026 (TC issued) — fees paid in advance for Quarters 3 and 4 returned to the parent' });
    for (const p of lines) {
      p.line.paid = round2(p.line.paid - p.amount);
      p.line.waived = round2(p.line.waived + p.line.payable);
      waivers.push({ st: LEAVER_CURRENT, line: p.line, amount: p.line.payable, kind: 'fee', status: 'approved', on: '2026-08-22', reason: `Withdrawn on 14 Aug 2026 (TC issued) — ${p.line.inst} not chargeable; advance refunded`, decision_remark: 'Approved — refund processed by NEFT' });
    }
  }
}

// 2026-27 write-offs of late fees, and a few requests still waiting or refused.
{
  const Rw = rng('waivers-current');
  const overdue = Y.current.students.filter((s) => s.lines.some((l) => l.code === 'TUI' && l.seq === 2 && due(l) > 0));
  for (const st of overdue.slice(0, 2)) {
    const l = st.lines.find((x) => x.code === 'TUI' && x.seq === 2);
    waivers.push({ st, line: l, amount: 500, kind: 'fine', status: 'approved', on: '2026-09-10', reason: 'Late fee waived — family paying the quarter in instalments by arrangement with the office', decision_remark: 'Approved; balance to be cleared before the half-yearly results' });
  }
  const q3 = Y.current.students.filter((s) => s.lines.some((l) => l.code === 'TUI' && l.seq === 3 && due(l) > 0) && !overdue.includes(s));
  const [pend1, pend2, rej] = Rw.shuffle(q3);
  for (const [st, status, reason, remark] of [
    [pend1, 'pending', 'Medical emergency in the family — request to waive part of Quarter 3 tuition', null],
    [pend2, 'pending', 'Request to waive the Quarter 3 late fee — salary credited late', null],
    [rej, 'rejected', 'Request for a 50% waiver of Quarter 3 tuition', 'Not covered by the fee policy — family offered a sibling concession review instead'],
  ]) {
    if (!st) continue;
    const l = st.lines.find((x) => x.code === 'TUI' && x.seq === 3);
    waivers.push({ st, line: l, amount: reason.includes('late fee') ? 100 : round100(l.payable * 0.5), kind: reason.includes('late fee') ? 'fine' : 'fee', status, on: near('2026-10-28'), reason, decision_remark: remark });
  }
}

/* ---- Challans ----------------------------------------------------------- */
{
  for (const ev of events.filter((e) => e.mode === 'challan')) {
    const issued = ev.k === 'past' ? '2025-12-22' : '2026-09-28';
    challans.push({ st: ev.st, k: ev.k, issued, validTill: setup[ev.k].instBySeq.get(ev.challanFor?.[0] ?? (ev.k === 'past' ? 4 : 3)).due_end_date, parts: ev.parts, status: 'paid', ev });
  }
  // Q3 2026-27 challans to families who have not paid yet — still issued.
  const Rc = rng('challans-open');
  const open = Rc.shuffle(Y.current.students.filter((s) => s.status === 'active' && s.lines.some((l) => l.seq === 3 && due(l) > 0 && l.code === 'TUI'))).slice(0, 12);
  for (const st of open) {
    const parts = st.lines.filter((l) => l.seq === 3 && due(l) > 0).map((l) => ({ line: l, amount: due(l), fine: 0 }));
    challans.push({ st, k: 'current', issued: '2026-09-28', validTill: setup.current.instBySeq.get(3).due_end_date, parts, status: 'issued' });
  }
  // Two printed and then withdrawn because the family paid at the counter.
  const counterPaid = Rc.shuffle(events.filter((e) => e.k === 'current' && e.mode === 'cash' && e.parts.some((p) => p.line.seq === 3) && !e.duplicate)).slice(0, 2);
  for (const ev of counterPaid) {
    challans.push({ st: ev.st, k: 'current', issued: '2026-09-28', validTill: setup.current.instBySeq.get(3).due_end_date, parts: ev.parts, status: 'cancelled', closedOn: ev.date, closeReason: 'Paid at the school counter instead — challan withdrawn' });
  }
}

/* ---- Online: orders for gateway receipts, failures and abandoned carts --- */
{
  const Ro = rng('orders');
  for (const ev of events.filter((e) => e.mode === 'gateway')) {
    ev.order = { orderId: `order_${Ro.int(1e6, 9e6).toString(36)}${Ro.int(1e6, 9e6).toString(36)}`.slice(0, 20), paymentId: `pay_${Ro.int(1e6, 9e6).toString(36)}${Ro.int(1e6, 9e6).toString(36)}`.slice(0, 18) };
    if (Ro.chance(0.07)) failedOrders.push({ ev, status: 'failed', minutesBefore: Ro.int(4, 25), reason: Ro.pick(['Payment failed — bank declined the transaction (BAD_REQUEST_ERROR)', 'UPI collect request expired before approval', 'Card authentication (3-D Secure) failed']) });
  }
  // Orders opened and never paid; the family paid at the counter a day or two later.
  for (const ev of Ro.shuffle(events.filter((e) => e.mode === 'cash' && e.date >= '2025-07-03')).slice(0, 14)) {
    failedOrders.push({ ev, status: 'expired', daysBefore: Ro.int(1, 3), reason: 'Checkout not completed — order expired' });
  }
}

/* -------------------------------------------------------------------------- */
/* 10. Check the plan before a single rupee is written                          */
/* -------------------------------------------------------------------------- */

const problems = [];
for (const k of YK) {
  for (const st of Y[k].students) {
    for (const l of st.lines) {
      if (l.paid < -0.001) problems.push(`${st.admission_no} ${l.key} paid ${l.paid}`);
      if (l.paid + l.waived > l.payable + 0.001) problems.push(`${st.admission_no} ${l.head} ${l.inst} over-settled ${l.paid}+${l.waived}>${l.payable}`);
    }
  }
}
for (const ev of events) {
  if (ev.k === 'current' && ev.date > AS_OF) problems.push(`receipt after AS_OF ${ev.date}`);
  for (const p of ev.parts) if (p.line.sid !== Y[ev.k].sid && !ev.arrears) problems.push(`cross-year line without arrears flag ${ev.st.admission_no}`);
}
if (problems.length) {
  console.error(problems.slice(0, 20).join('\n'));
  throw new Error(`plan has ${problems.length} problems`);
}

// Number the receipts in the order they were written, one book per year.
for (const k of YK) {
  const evs = events.filter((e) => e.k === k).sort((a, b) => `${a.date}T${a.time}`.localeCompare(`${b.date}T${b.time}`) || a.id - b.id);
  evs.forEach((e, i) => {
    e.no = `DS1/${Y[k].short}/${pad(i + 1, 4)}`;
    e.at = istTimestamp(e.date, e.time);
  });
}

// Reference numbers, deterministic per receipt.
{
  const Rr = rng('references');
  const usedRefs = new Set();
  for (const ev of events.sort((a, b) => a.id - b.id)) {
    const d = ev.date.replaceAll('-', '');
    const m = ev.mode;
    ev.bankId = null;
    ev.ref = null;
    ev.instDate = null;
    ev.instBank = null;
    if (m === 'qr') { ev.ref = `${Rr.int(3, 6)}${Rr.int(10000000000, 99999999999)}`.slice(0, 12); ev.bankId = bank.canara.id; }
    if (m === 'card') { ev.ref = `${Rr.int(100000, 999999)}`; ev.bankId = bank.canara.id; }
    if (m === 'online') { ev.ref = `${Rr.pick(['HDFCN', 'SBINR', 'ICICN', 'UTIBN', 'KKBKH'])}${d}${Rr.int(10000000, 99999999)}`; ev.bankId = bank.canara.id; }
    if (m === 'gateway') { ev.ref = ev.order.paymentId; ev.bankId = bank.hdfc.id; }
    if (m === 'cheque' || m === 'dd') { do ev.ref = `${Rr.int(100000, 999999)}`; while (usedRefs.has(ev.ref)); ev.instDate = addDays(ev.date, -Rr.int(0, 3)); ev.instBank = Rr.pick(CHEQUE_BANKS); ev.bankId = bank.canara.id; }
    if (m === 'challan') { ev.ref = `JRNL${d.slice(2)}${Rr.int(1000, 9999)}`; ev.bankId = bank.canara.id; }
    if (ev.tenders) ev.tenderRefs = ev.tenders.map(([mode]) => (mode === 'qr' ? `${Rr.int(3, 6)}${Rr.int(10000000000, 99999999999)}`.slice(0, 12) : null));
    if (ev.ref) usedRefs.add(ev.ref);
  }
  for (const b of bounces) b.ev.bounced.reason = b.ev.bounced.reason.replace('%REF%', b.ev.ref);
}

/* What the receipt says it was for — the counter's own wording (counter-workspace). */
const feeForOf = (ev) => {
  const cross = ev.parts.filter((p) => p.line.sid !== Y[ev.k].sid);
  const own = ev.parts.filter((p) => p.line.sid === Y[ev.k].sid);
  if (cross.length) return (own.length ? `${Y.past.session.name} arrears + ${own.length} current instalments` : `${Y.past.session.name} arrears`).slice(0, 120);
  if (ev.mode === 'gateway') return `Online fee payment — ${ev.st.name}`.slice(0, 120);
  if (own.length === 1) return `${own[0].line.head} — ${own[0].line.inst}`.slice(0, 120);
  const heads = [...new Set(own.map((p) => p.line.head))];
  const label = heads.length <= 2 ? heads.join(', ') : `${heads.slice(0, 2).join(', ')} +${heads.length - 2}`;
  return `${label} — ${own.length} instalments`.slice(0, 120);
};
/* The share of a line's concession a part payment carries (0542). Arrear lines carry none. */
const concessionOf = (p, ev) => {
  if (p.line.sid !== Y[ev.k].sid || p.line.discount <= 0 || p.line.payable <= 0) return 0;
  return Math.min(round2(p.amount * (p.line.discount / p.line.payable)), p.line.discount);
};

/* Totals, as the plan stands. */
function totals(k) {
  let billed = 0;
  let waived = 0;
  let paid = 0;
  let open = 0;
  let overdueStudents = 0;
  let overdue = 0;
  for (const st of Y[k].students) {
    let owes = false;
    for (const l of st.lines) {
      billed += l.payable;
      waived += l.waived;
      paid += l.paid;
      open += Math.max(0, l.payable - l.paid - l.waived);
      if (l.dueOn <= AS_OF) overdue += Math.max(0, due(l));
      if (k === 'current' && l.dueOn <= AS_OF && due(l) > 0) owes = true;
      if (k === 'past' && due(l) > 0) owes = true;
    }
    if (owes) overdueStudents++;
  }
  const evs = events.filter((e) => e.k === k);
  const live = evs.filter((e) => !e.bounced && !e.duplicate);
  const cash = live.reduce((s, e) => s + e.parts.reduce((x, p) => x + p.amount + p.fine, 0), 0);
  const fines = live.reduce((s, e) => s + e.parts.reduce((x, p) => x + p.fine, 0), 0);
  const modes = {};
  for (const e of live) modes[e.mode] = (modes[e.mode] ?? 0) + 1;
  return { billed, waived, paid, open, overdue, overdueStudents, receipts: evs.length, cash, fines, modes };
}
for (const k of YK) {
  const t = totals(k);
  console.log(`· ${Y[k].session.name}: billed ${inr(t.billed)}, waived ${inr(t.waived)}, settled ${inr(t.paid)}, open ${inr(t.open)} — overdue by ${AS_OF} ${inr(t.overdue)} (${t.overdueStudents} students) — ${t.receipts} receipts taking ${inr(t.cash)} incl. fines ${inr(t.fines)}`);
  console.log(`  modes ${JSON.stringify(t.modes)}`);
}
console.log(`· ${waivers.length} waivers, ${challans.length} challans, ${bounces.length} bounces, ${refunds.length} refund, ${failedOrders.length} unpaid orders`);

if (DRY) {
  if (process.env.DEBUG_REG) {
    // What `loadClassDues` (dues register, certificates) would say before any reconciliation.
    for (const k of YK) {
      const neg = { trn: 0, fine: 0, refund: 0, other: 0 };
      let n = 0;
      for (const st of Y[k].students) {
        const nonTrn = st.lines.filter((l) => l.code !== 'TRN').reduce((s, l) => s + l.payable - l.waived, 0);
        let received = 0;
        let fines = 0;
        for (const e of events) {
          if (e.bounced || e.duplicate) continue;
          for (const p of e.parts) {
            const ownRow = e.st === st;
            const ownYear = p.line.sid === Y[k].sid;
            const lineOwner = p.line.ownerId ?? null;
            if (ownRow && ownYear) { received += p.amount + p.fine; fines += p.fine; }
            else if (ownRow && !ownYear) { /* spent on another year: not counted */ }
            else if (!ownRow && ownYear && st.lines.includes(p.line)) { received += p.amount + p.fine; fines += p.fine; }
          }
        }
        const out = nonTrn - received;
        if (out < -0.001) {
          n++;
          const trnPaid = st.lines.filter((l) => l.code === 'TRN').reduce((s, l) => s + l.paid, 0);
          if (trnPaid > 0) neg.trn++; else if (fines > 0) neg.fine++; else if (refunds.some((r) => r.ev.st === st)) neg.refund++; else neg.other++;
          if (neg.other && !trnPaid && !fines) console.log('   other', st.admission_no, out);
        }
      }
      console.log(`  ${k}: ${n} students negative in the register — by cause ${JSON.stringify(neg)}`);
    }
  }
  if (process.env.DEBUG_DUES) {
    for (const k of YK) {
      const tally = {};
      for (const st of Y[k].students) {
        const open = st.lines.filter((l) => due(l) > 0 && (k === 'past' || l.dueOn <= AS_OF));
        if (!open.length) continue;
        const h = habitsFor(k, st.family, FAM[k].get(st.family));
        const why = `${h.profile}/${h.mode}:${[...new Set(open.map((l) => `${l.code}${l.seq ?? ''}`))].join(',')}`;
        tally[why] = (tally[why] ?? 0) + 1;
      }
      console.log(k, Object.entries(tally).sort((a, b) => b[1] - a[1]).map(([w, n]) => `${n}× ${w}`).join(' | '));
    }
    const show = (label, ev) => console.log(`  ${label}: ${ev.no} ${ev.st.admission_no} ${ev.date} ${ev.time} ${ev.mode} ₹${ev.parts.reduce((s, p) => s + p.amount + p.fine, 0)} [${ev.parts.map((p) => `${p.line.yk === 'past' ? '25-26:' : ''}${p.line.code}${p.line.seq ?? ''}=${p.amount}${p.fine ? `+${p.fine}` : ''}`).join(' ')}] ${feeForOf(ev)}`);
    for (const ev of events.filter((e) => e.arrears)) show('arrears', ev);
    for (const b of bounces) { show('bounced', b.ev); show('re-paid', b.re); }
    for (const ev of events.filter((e) => e.duplicate)) { show('original', ev.duplicate); show('duplicate', ev); }
    for (const ev of events.filter((e) => e.tenders)) show(`split ${JSON.stringify(ev.tenders)}`, ev);
    for (const r of refunds) show(`refund of ${r.lines.map((p) => `${p.line.code}${p.line.seq}`).join(',')}`, r.ev);
    console.log('  D families', JSON.stringify(Object.fromEntries(Object.entries(D).map(([t, f]) => [t, f && FAM.past.get(f).map((s) => `${s.admission_no}/${s.class_name}`)]))));
    for (const w of waivers) console.log(`  waiver ${w.st.admission_no} ${w.kind} ${w.status} ${w.line.code}${w.line.seq ?? ''} ₹${w.amount} ${w.on} — ${w.reason.slice(0, 60)}`);
  }
  console.log('\nDRY_RUN — no money written.');
  process.exit(0);
}

/* -------------------------------------------------------------------------- */
/* 11. Write the money                                                          */
/* -------------------------------------------------------------------------- */

banner('writing receipts');

const existingReceipts = new Map(
  (await all('receipts', () => db.from('fee_receipts').select('id, receipt_no, student_id, amount, deleted_at').eq('school_id', SID).like('receipt_no', 'DS1/%').order('id'))).map((r) => [r.receipt_no, r]),
);
/*
 * Money cannot be deleted, so a re-run only ever RESUMES a plan that matches
 * what is already written. Every receipt already on file must be the one the
 * plan has under that number — same child, same sum. If anything upstream has
 * moved (another stage re-linked families, a child's status changed) the plan
 * has drifted: the ledger on file is then the record, it is FROZEN, and no
 * money row below is written. The sections after the money read the ledger.
 */
let FROZEN = false;
{
  const drift = events.filter((e) => {
    const have = existingReceipts.get(e.no);
    if (!have) return false;
    const amount = round2(e.parts.reduce((s, p) => s + p.amount + p.fine, 0));
    return have.student_id !== e.st.id || Math.abs(Number(have.amount) - amount) > 0.001;
  });
  const unplanned = [...existingReceipts.keys()].filter((no) => !events.some((e) => e.no === no));
  if (drift.length || unplanned.length) {
    FROZEN = true;
    console.log(`· ledger on file (${existingReceipts.size} receipts) no longer matches a fresh plan — ${drift.length + unplanned.length} numbers differ; upstream data changed since it was written.`);
    console.log('  The ledger is kept as the record; no money rows are written this run.');
  }
  if (FROZEN && process.env.DEBUG_DRIFT) {
    const full = await all('receipts', () => db.from('fee_receipts').select('student_id, paid_on, amount').eq('school_id', SID).like('receipt_no', 'DS1/%').order('id'));
    const ledgerKeys = full.map((r) => `${studentById.get(r.student_id)?.admission_no}|${studentById.get(r.student_id)?.yk}|${r.paid_on}|${Number(r.amount)}`);
    const planKeys = events.map((e) => `${e.st.admission_no}|${e.k}|${e.date}|${round2(e.parts.reduce((s, p) => s + p.amount + p.fine, 0))}`);
    const count = (list) => list.reduce((m, x) => m.set(x, (m.get(x) ?? 0) + 1), new Map());
    const L = count(ledgerKeys);
    const Pm = count(planKeys);
    const onlyPlan = [...Pm].filter(([x, n]) => (L.get(x) ?? 0) < n).map(([x]) => x);
    const onlyLedger = [...L].filter(([x, n]) => (Pm.get(x) ?? 0) < n).map(([x]) => x);
    console.error(`  by content: ${onlyPlan.length} only in plan, ${onlyLedger.length} only in ledger`);
    console.error(`  plan:   ${onlyPlan.slice(0, 8).join('  ')}`);
    console.error(`  ledger: ${onlyLedger.slice(0, 8).join('  ')}`);
  }
}
const toInsert = FROZEN ? [] : events.filter((e) => !existingReceipts.has(e.no)).sort((a, b) => a.no.localeCompare(b.no));
const receiptRows = toInsert.map((ev) => {
  const amount = round2(ev.parts.reduce((s, p) => s + p.amount + p.fine, 0));
  const concession = round2(ev.parts.reduce((s, p) => s + concessionOf(p, ev), 0));
  const heads = new Set(ev.parts.map((p) => p.line.feeTypeId));
  const counterClerk = ev.mode === 'gateway' ? null : ev.mode === 'cash' && rng(`clerk-${ev.no}`).chance(0.12) ? PROFILE.frontdesk : PROFILE.accounts;
  return {
    school_id: SID,
    student_id: ev.st.id,
    academic_session_id: Y[ev.k].sid,
    class_id: ev.st.class_id,
    receipt_no: ev.no,
    fee_for: feeForOf(ev),
    amount,
    payment_mode: ev.mode === 'gateway' ? 'online' : ev.mode,
    reference_no: ev.ref,
    bank_account_id: ev.bankId,
    remark: ev.mode === 'gateway' ? 'Paid online via razorpay.' : ev.replaces ? `Re-paid after cheque on ${ev.replaces.no} was returned` : null,
    fine_amount: round2(ev.parts.reduce((s, p) => s + p.fine, 0)),
    concession_amount: concession,
    concession_names: [...new Set(ev.parts.filter((p) => concessionOf(p, ev) > 0).flatMap((p) => p.line.names))],
    primary_fee_type_id: heads.size === 1 ? [...heads][0] : null,
    paid_on: ev.date,
    instrument_date: ev.instDate,
    instrument_bank: ev.instBank,
    wallet_credit: 0,
    created_by: counterClerk,
    created_at: ev.at,
  };
});
const verifyReceipts = async (part) => {
  const rows = await q('verify receipts', () => db.from('fee_receipts').select('id, receipt_no').eq('school_id', SID).in('receipt_no', part.map((r) => r.receipt_no)));
  return rows.length === part.length ? rows : null;
};
const written = await insertRows('fee_receipts', receiptRows, { chunk: 300, select: 'id, receipt_no', verify: verifyReceipts });
for (const r of written) existingReceipts.set(r.receipt_no, r);
for (const ev of events) ev.receiptId = existingReceipts.get(ev.no)?.id;
console.log(`· ${written.length} receipts written (${events.length} planned)`);

// Allocations: for every receipt that has none yet.
if (!FROZEN) {
  const ids = events.map((e) => e.receiptId);
  const have = new Set();
  for (let i = 0; i < ids.length; i += 300) {
    const rows = await all('allocs', () => db.from('fee_receipt_allocations').select('receipt_id').in('receipt_id', ids.slice(i, i + 300)).order('id'));
    for (const r of rows) have.add(r.receipt_id);
  }
  const rows = [];
  for (const ev of events) {
    if (have.has(ev.receiptId)) continue;
    for (const p of ev.parts) {
      rows.push({
        school_id: SID, receipt_id: ev.receiptId, fee_type_id: p.line.feeTypeId, installment_id: p.line.instId, adhoc_charge_id: p.line.adhocId,
        academic_session_id: p.line.sid, amount: p.amount, fine_amount: p.fine, concession_amount: concessionOf(p, ev), created_at: ev.at,
      });
    }
  }
  // Grouped so one request never splits a receipt's lines.
  const byReceipt = new Map();
  for (const r of rows) byReceipt.set(r.receipt_id, [...(byReceipt.get(r.receipt_id) ?? []), r]);
  let batch = [];
  let count = 0;
  const flush = async () => {
    if (!batch.length) return;
    const part = batch;
    batch = [];
    await insertRows('fee_receipt_allocations', part, {
      chunk: 1000, select: null,
      verify: async (p) => {
        const got = await q('verify allocs', () => db.from('fee_receipt_allocations').select('id').in('receipt_id', [...new Set(p.map((x) => x.receipt_id))]));
        return got.length === p.length ? got : null;
      },
    });
    count += part.length;
  };
  for (const list of byReceipt.values()) {
    if (batch.length + list.length > 450) await flush();
    batch.push(...list);
  }
  await flush();
  console.log(`· ${count} allocation lines`);
}

// Split tenders.
if (!FROZEN) {
  const split = events.filter((e) => e.tenders);
  const have = await q('tenders', () => db.from('fee_receipt_tenders').select('receipt_id').in('receipt_id', split.map((e) => e.receiptId)));
  const rows = split.filter((e) => !have.some((h) => h.receipt_id === e.receiptId)).flatMap((e) =>
    e.tenders.map(([mode, amount], i) => ({ school_id: SID, receipt_id: e.receiptId, seq: i + 1, payment_mode: mode, amount, reference_no: e.tenderRefs[i], bank_account_id: mode === 'cash' ? null : bank.canara.id, created_at: e.at })),
  );
  if (rows.length) await insertRows('fee_receipt_tenders', rows, { select: null });
}

/* Online orders, their failures, and the gateway's settlements. */
banner('online orders, settlements');
if (!FROZEN) {
  const have = new Set((await all('orders', () => db.from('fee_payment_orders').select('provider_order_id').eq('school_id', SID).order('id'))).map((o) => o.provider_order_id));
  const rows = [];
  const Ro = rng('order-ids');
  const intentOf = (ev) => ev.parts.map((p) => ({ fee_type_id: p.line.feeTypeId, installment_id: p.line.instId, adhoc_charge_id: p.line.adhocId, amount: p.amount, concession_amount: concessionOf(p, ev), concession_names: concessionOf(p, ev) > 0 ? p.line.names : [] }));
  for (const ev of events.filter((e) => e.mode === 'gateway')) {
    const amount = round2(ev.parts.reduce((s, p) => s + p.amount, 0));
    const created = new Date(new Date(ev.at).getTime() - 3 * 60000).toISOString();
    if (!have.has(ev.order.orderId)) {
      rows.push({
        school_id: SID, student_id: ev.st.id, provider: 'razorpay', provider_order_id: ev.order.orderId, provider_payment_id: ev.order.paymentId, amount, intent: intentOf(ev),
        description: feeForOf(ev), status: 'paid', receipt_id: ev.receiptId, created_by: null, created_at: created, settled_at: ev.at, gateway_id: gateway.id, bank_account_id: bank.hdfc.id,
        checkout: { currency: 'INR', amount_paise: Math.round(amount * 100) }, last_event: { event: 'payment.captured', payment_id: ev.order.paymentId, method: Ro.pick(['upi', 'upi', 'upi', 'card', 'netbanking']) }, convenience_fee: 0,
      });
    }
  }
  for (const f of failedOrders) {
    const ev = f.ev;
    const orderId = `order_${(f.status === 'expired' ? 'x' : 'f')}${ev.no.replace(/\D/g, '')}${f.ev.id.toString(36)}`;
    if (have.has(orderId)) continue;
    const amount = round2(ev.parts.reduce((s, p) => s + p.amount, 0));
    const at = f.status === 'expired' ? istTimestamp(addDays(ev.date, -f.daysBefore), '20:15') : new Date(new Date(ev.at).getTime() - f.minutesBefore * 60000).toISOString();
    rows.push({
      school_id: SID, student_id: ev.st.id, provider: 'razorpay', provider_order_id: orderId, provider_payment_id: null, amount, intent: intentOf(ev), description: feeForOf(ev),
      status: f.status, receipt_id: null, failure_reason: f.reason, created_by: null, created_at: at, settled_at: null, gateway_id: gateway.id, bank_account_id: bank.hdfc.id,
      checkout: { currency: 'INR', amount_paise: Math.round(amount * 100) }, last_event: f.status === 'failed' ? { event: 'payment.failed' } : null, convenience_fee: 0,
    });
  }
  if (rows.length) await insertRows('fee_payment_orders', rows, { select: null });

  // Settlements: T+2, skipping Sundays; nothing dated after AS_OF.
  const haveSet = await q('settlements', () => db.from('gateway_settlements').select('id').eq('school_id', SID));
  if (!haveSet.length) {
    const byDay = new Map();
    for (const ev of events.filter((e) => e.mode === 'gateway')) {
      let on = addDays(ev.date, 2);
      if (weekday(on) === 0) on = addDays(on, 1);
      if (on > AS_OF) continue;
      byDay.set(on, [...(byDay.get(on) ?? []), ev]);
    }
    const setRows = [];
    const Rs = rng('settlements');
    for (const [on, evs] of [...byDay.entries()].sort()) {
      const gross = round2(evs.reduce((s, e) => s + e.parts.reduce((x, p) => x + p.amount, 0), 0));
      const fee = round2(gross * 0.009);
      const tax = round2(fee * 0.18);
      setRows.push({ school_id: SID, gateway_id: gateway.id, bank_account_id: bank.hdfc.id, provider_settlement_id: `setl_${on.replaceAll('-', '')}${Rs.int(1000, 9999)}`, utr: `HDFCR5${on.replaceAll('-', '').slice(2)}${Rs.int(100000, 999999)}`, gross_amount: gross, fee_amount: fee, tax_amount: tax, adjustment_amount: 0, net_amount: round2(gross - fee - tax), settled_on: on, status: 'processed', source: 'import', note: `${evs.length} payment${evs.length === 1 ? '' : 's'}`, created_by: PROFILE.accounts, created_at: istTimestamp(on, '11:30'), updated_at: istTimestamp(on, '11:30'), _evs: evs });
    }
    const made = await insertRows('gateway_settlements', setRows.map(({ _evs, ...r }) => r), { select: 'id, provider_settlement_id' });
    for (const s of setRows) {
      const id = made.find((m) => m.provider_settlement_id === s.provider_settlement_id).id;
      const orderIds = s._evs.map((e) => e.order.orderId);
      await q('link settlement', () => db.from('fee_payment_orders').update({ settlement_id: id }).eq('school_id', SID).in('provider_order_id', orderIds));
    }
    console.log(`· ${setRows.length} gateway settlements`);
  }
}

/* Challans — written after the receipts so a paid one can name its receipt. */
if (!FROZEN) {
  const have = await q('challans', () => db.from('fee_challans').select('student_id, created_at').eq('school_id', SID));
  const haveKey = new Set(have.map((h) => `${h.student_id}|${h.created_at.slice(0, 10)}`));
  {
    const rows = challans
      .filter((c) => !haveKey.has(`${c.st.id}|${istTimestamp(c.issued, '10:05').slice(0, 10)}`))
      .sort((a, b) => a.issued.localeCompare(b.issued) || a.st.admission_no.localeCompare(b.st.admission_no))
      .map((c) => ({
        school_id: SID, academic_session_id: Y[c.k].sid, student_id: c.st.id, class_id: c.st.class_id,
        amount: round2(c.parts.reduce((s, p) => s + p.amount, 0)), valid_till: c.validTill, bank_account_id: bank.canara.id,
        lines: c.parts.map((p) => ({ head: p.line.head, installment: p.line.inst, dueOn: p.line.dueOn, amount: p.amount, tax: 0, taxRate: 0, gross: p.line.gross, discount: p.line.discount, fine: 0 })),
        status: c.status, created_by: PROFILE.accounts, created_at: istTimestamp(c.issued, '10:05'),
        settled_receipt_id: c.status === 'paid' ? c.ev.receiptId : null, settled_at: c.status === 'paid' ? c.ev.at : null, settled_by: c.status === 'paid' ? PROFILE.accounts : null,
        closed_at: c.status === 'cancelled' ? istTimestamp(c.closedOn, '12:00') : null, closed_by: c.status === 'cancelled' ? PROFILE.accounts : null, close_reason: c.closeReason ?? null,
      }));
    // One by one in date order, so the numbering trigger hands out CHL numbers chronologically.
    for (let i = 0; i < rows.length; i += 25) await insertRows('fee_challans', rows.slice(i, i + 25), { select: null });
    console.log(`· ${rows.length} challans`);
  }
}

/* Bounces and the duplicate: cancelled after the fact, the way the register does it. */
if (!FROZEN) {
  for (const b of bounces) {
    const at = istTimestamp(b.ev.bounced.on, '11:20');
    await q('bounce', () =>
      db.from('fee_receipts').update({ deleted_at: at, deleted_by: PROFILE.accounts, bounced_at: at, remark: b.ev.bounced.reason }).eq('id', b.ev.receiptId).is('deleted_at', null),
    );
    const have = await q('bounce charge', () => db.from('fee_bounce_charges').select('id').eq('receipt_id', b.ev.receiptId));
    if (!have.length) {
      const fine = setup[b.ev.k].fines.find((f) => f.fine_kind === 'cheque_bounce');
      await insertRows('fee_bounce_charges', [{ school_id: SID, student_id: b.ev.st.id, academic_session_id: Y[b.ev.k].sid, receipt_id: b.ev.receiptId, fine_id: fine.id, fee_type_id: b.line.feeTypeId, installment_id: b.line.instId, amount: b.amount, reason: b.ev.bounced.reason, recorded_by: PROFILE.accounts, created_at: at }], { select: null });
    }
  }
  for (const ev of events.filter((e) => e.duplicate)) {
    const at = new Date(new Date(ev.at).getTime() + 17 * 60000).toISOString();
    await q('duplicate', () =>
      db.from('fee_receipts').update({ deleted_at: at, deleted_by: PROFILE.accounts, remark: `Duplicate — the same payment was saved twice; ${ev.duplicate.no} stands` }).eq('id', ev.receiptId).is('deleted_at', null),
    );
  }
  console.log(`· ${bounces.length} bounced cheques, ${events.filter((e) => e.duplicate).length} duplicate struck off`);
}

/* The refund. */
if (!FROZEN) {
  for (const r of refunds) {
    const have = await q('refund', () => db.from('fee_refunds').select('id').eq('receipt_id', r.ev.receiptId));
    if (have.length) continue;
    const amount = round2(r.lines.reduce((s, p) => s + p.amount, 0));
    const [row] = await insertRows('fee_refunds', [{
      school_id: SID, academic_session_id: Y.current.sid, student_id: r.ev.st.id, class_id: r.ev.st.class_id, receipt_id: r.ev.receiptId, amount, reason: r.reason,
      mode: 'online', reference_no: `CNRBR52026082200${rng('refund').int(100000, 999999)}`, bank_account_id: bank.canara.id, status: 'approved',
      requested_by: PROFILE.accounts, requested_at: istTimestamp(r.requested, '11:00'), decided_by: PROFILE.principal, decided_at: istTimestamp(r.on, '15:30'), decision_note: 'Approved — refund by NEFT to the father’s account on file', created_at: istTimestamp(r.requested, '11:00'),
    }], { select: 'id, refund_no' });
    await insertRows('fee_refund_allocations', r.lines.map((p) => ({ school_id: SID, refund_id: row.id, fee_type_id: p.line.feeTypeId, installment_id: p.line.instId, adhoc_charge_id: null, academic_session_id: Y.current.sid, amount: p.amount, fine_amount: 0, created_at: istTimestamp(r.on, '15:30') })), { select: null });
    console.log(`· refund ${row.refund_no} ${inr(amount)}`);
  }
}

/* Waivers. */
if (!FROZEN) {
  const have = await all('waivers', () => db.from('fee_waivers').select('student_id, fee_type_id, installment_id, kind, reason').eq('school_id', SID).order('id'));
  const rows = waivers
    .filter((w) => !have.some((h) => h.student_id === w.st.id && h.fee_type_id === w.line.feeTypeId && h.installment_id === w.line.instId && h.kind === w.kind && h.reason === w.reason))
    .map((w) => ({
      school_id: SID, student_id: w.st.id, academic_session_id: w.line.sid, fee_type_id: w.line.feeTypeId, installment_id: w.line.instId, amount: w.amount, reason: w.reason, kind: w.kind, status: w.status,
      requested_by: PROFILE.accounts, requested_at: istTimestamp(addDays(w.on, -1), '12:10'),
      decided_by: w.status === 'pending' ? null : PROFILE.principal, decided_at: w.status === 'pending' ? null : istTimestamp(w.on, '16:05'), decision_remark: w.decision_remark ?? null,
      created_at: istTimestamp(addDays(w.on, -1), '12:10'),
    }));
  if (rows.length) await insertRows('fee_waivers', rows, { select: null });
  console.log(`· ${rows.length} waivers`);
}

/* The Dasara extension of 2025-26's third quarter, as the history records it. */
if (!FROZEN) {
  const inst = setup.past.instBySeq.get(3);
  const have = await q('due changes', () => db.from('fee_due_date_changes').select('id').eq('installment_id', inst.id));
  if (!have.length) {
    const before = events.filter((e) => e.k === 'past' && e.date < '2025-09-24' && !e.bounced && !e.duplicate && e.parts.some((p) => p.line.instId === inst.id));
    await insertRows('fee_due_date_changes', [{
      school_id: SID, schedule_id: setup.past.plan.id, installment_id: inst.id, installment_name: inst.name, installment_seq: inst.seq,
      previous_due_start_date: '2025-10-01', previous_due_end_date: '2025-10-15', due_start_date: '2025-10-01', due_end_date: '2025-10-25',
      collected_amount: round2(before.reduce((s, e) => s + e.parts.filter((p) => p.line.instId === inst.id).reduce((x, p) => x + p.amount, 0), 0)), collected_receipts: before.length,
      reason: 'Dasara vacation 27 Sep – 5 Oct: Quarter 3 due date extended to 25 Oct', changed_by: PROFILE.principal, changed_by_name: 'Lakshmi Narayan', changed_by_role: 'Administrator', changed_at: istTimestamp('2025-09-24', '10:30'),
    }], { select: null });
  }
}

/* The receipt books continue after the last number used. */
if (!FROZEN) for (const k of YK) {
  const used = events.filter((e) => e.k === k).length;
  await q('seq next', () => db.from('fee_number_sequences').update({ next_number: used + 1 }).eq('id', setup[k].seq.id).lt('next_number', used + 1));
}

/*
 * From here on, what each line has been paid and written off is read back from
 * the ledger rather than taken from the plan — the plan is only a plan, and on
 * a frozen ledger it is not even that.
 */
{
  const receipts = await all('ledger receipts', () => db.from('fee_receipts').select('id, student_id, academic_session_id, deleted_at').eq('school_id', SID).not('student_id', 'is', null).order('id'));
  const live = new Map(receipts.filter((r) => !r.deleted_at).map((r) => [r.id, r]));
  const allocs = await all('ledger allocations', () => db.from('fee_receipt_allocations').select('receipt_id, fee_type_id, installment_id, adhoc_charge_id, academic_session_id, amount').eq('school_id', SID).order('id'));
  const refundRows = await q('ledger refunds', () => db.from('fee_refunds').select('id, receipt_id').eq('school_id', SID).eq('status', 'approved'));
  const refundAllocs = refundRows.length ? await q('ledger refund lines', () => db.from('fee_refund_allocations').select('refund_id, fee_type_id, installment_id, adhoc_charge_id, academic_session_id, amount').in('refund_id', refundRows.map((r) => r.id))) : [];
  const waiverRows = await all('ledger waivers', () => db.from('fee_waivers').select('student_id, fee_type_id, installment_id, amount, kind').eq('school_id', SID).eq('status', 'approved').eq('kind', 'fee').order('id'));
  /** The `students` row of the year a line belongs to, for a receipt on any row of the child. */
  const ownerOf = (studentId, sessionId) => {
    const st = studentById.get(studentId);
    if (!st) return null;
    if (Y[st.yk].sid === sessionId) return st.id;
    return (st.yk === 'current' ? pastRowOf.get(st.id) : currentRowOf.get(st.id))?.id ?? null;
  };
  const key = (owner, a) => `${owner}|${a.fee_type_id}|${a.adhoc_charge_id ? `adhoc:${a.adhoc_charge_id}` : a.installment_id ?? 'year'}`;
  const paid = new Map();
  for (const a of allocs) {
    const r = live.get(a.receipt_id);
    if (!r) continue;
    const owner = ownerOf(r.student_id, a.academic_session_id ?? r.academic_session_id);
    paid.set(key(owner, a), (paid.get(key(owner, a)) ?? 0) + Number(a.amount));
  }
  for (const a of refundAllocs) {
    const r = live.get(refundRows.find((x) => x.id === a.refund_id)?.receipt_id);
    if (!r) continue;
    const owner = ownerOf(r.student_id, a.academic_session_id ?? r.academic_session_id);
    paid.set(key(owner, a), (paid.get(key(owner, a)) ?? 0) - Number(a.amount));
  }
  const waived = new Map();
  for (const w of waiverRows) waived.set(key(w.student_id, w), (waived.get(key(w.student_id, w)) ?? 0) + Number(w.amount));
  for (const k of YK) {
    for (const st of Y[k].students) {
      for (const l of st.lines) {
        const kk = key(st.id, { fee_type_id: l.feeTypeId, adhoc_charge_id: l.adhocId, installment_id: l.instId });
        l.paid = round2(paid.get(kk) ?? 0);
        l.waived = round2(waived.get(kk) ?? 0);
      }
    }
  }
}

/* -------------------------------------------------------------------------- */
/* 11b. Reconcile with the dues register                                        */
/*                                                                              */
/* `loadClassDues` — the dues register, defaulters and /fees/certificates —     */
/* counts a receipt's whole amount as received, so a late fine collected on     */
/* `fine_amount` was received against nothing and left "outstanding" negative.  */
/* Each collected fine becomes a "Late Payment Fine" adhoc charge settled by    */
/* the same receipt: the allocation's fine moves onto the charge line, and the  */
/* receipt's own fine_amount goes to zero so the print does not add it twice.   */
/*                                                                              */
/* Transport needs nothing here. The register bills bus fares from the stop    */
/* grid, per stop and per instalment, exactly as the fee card does — so the     */
/* transport head stays OFF the price lists (both screens skip it there).       */
/* -------------------------------------------------------------------------- */

banner('reconcile: fines as charges');
let reconciled = 0;
{
  await ensureNamed('fee_types', P, [{
    school_id: SID, academic_session_id: P, name: 'Late Payment Fine', code: 'LPF', label: 'Late Payment Fine', nature: 'adhoc', colour: 'rose', sort_order: 12, is_recurring: false,
    description: 'Late fee, raised as a charge when it is collected', ledger_id: ledgerByCode(pastLedgers).MSC.id, max_amount: 1000, payable_online: true, created_at: SETUP_AT,
  }]);
  const principal2 = await signedIn('principal');
  const { data: carried, error: carryErr } = await principal2.rpc('carry_fee_setup_forward', { p_from_session: P, p_to_session: C });
  if (carryErr) throw new Error(`carry_fee_setup_forward: ${carryErr.message}`);
  if (carried?.heads || carried?.concessions) console.log(`· carried forward: ${JSON.stringify({ heads: carried.heads, concessions: carried.concessions })}`);
  for (const table of ['fee_types', 'fee_concessions']) {
    await q('backdate', () => db.from(table).update({ created_at: '2026-02-24T09:40:00Z' }).eq('school_id', SID).eq('academic_session_id', C).gt('created_at', AS_OF));
  }
  // Fines collected on `fine_amount` → "Late Payment Fine" charges settled by the same receipt.
  const lpf = {};
  for (const k of YK) lpf[k] = (await q('lpf', () => db.from('fee_types').select('id').eq('school_id', SID).eq('academic_session_id', Y[k].sid).eq('name', 'Late Payment Fine')))[0];
  const receiptsById = new Map(
    (await all('receipts', () => db.from('fee_receipts').select('id, receipt_no, student_id, academic_session_id, paid_on, created_at, fine_amount, deleted_at').eq('school_id', SID).like('receipt_no', 'DS1/%').order('id'))).map((r) => [r.id, r]),
  );
  const byNo = new Map([...receiptsById.values()].map((r) => [r.receipt_no, r]));
  const fineAllocs = (await all('fine allocs', () => db.from('fee_receipt_allocations').select('id, receipt_id, fee_type_id, installment_id, academic_session_id, fine_amount').eq('school_id', SID).gt('fine_amount', 0).order('id')))
    .filter((a) => receiptsById.has(a.receipt_id) && !receiptsById.get(a.receipt_id).deleted_at);
  const reasonOf = (a, r) => {
    const k = a.academic_session_id === P ? 'past' : 'current';
    const inst = setup[k].inst.find((i) => i.id === a.installment_id);
    const head = setup[k].headById.get(a.fee_type_id);
    return `Late fee on ${head?.name ?? 'fee'} — ${inst?.name ?? 'instalment'}, paid ${daysBetween(inst?.due_end_date ?? r.paid_on, r.paid_on)} days after the due date (receipt ${r.receipt_no})`;
  };
  const existingCharges = await all('lpf charges', () => db.from('fee_adhoc_charges').select('id, student_id, reason, amount, academic_session_id').eq('school_id', SID).in('fee_type_id', YK.map((k) => lpf[k].id)).order('id'));
  const chargeRows = [];
  for (const a of fineAllocs) {
    const r = receiptsById.get(a.receipt_id);
    const reason = reasonOf(a, r);
    if (existingCharges.some((c) => c.reason === reason)) continue;
    const k = a.academic_session_id === P ? 'past' : 'current';
    const owner = a.academic_session_id === r.academic_session_id ? r.student_id : pastRowOf.get(r.student_id)?.id;
    if (!owner) throw new Error(`no ${k} row behind receipt ${r.receipt_no}`);
    chargeRows.push({ school_id: SID, academic_session_id: a.academic_session_id, fee_type_id: lpf[k].id, student_id: owner, amount: Number(a.fine_amount), charged_on: r.paid_on, due_on: r.paid_on, reason, created_by: PROFILE.accounts, created_at: r.created_at, updated_at: r.created_at });
  }
  if (chargeRows.length) existingCharges.push(...(await insertRows('fee_adhoc_charges', chargeRows, { select: 'id, student_id, reason, amount, academic_session_id' })));
  if (fineAllocs.length) {
    await q('fine off line', () => db.from('fee_receipt_allocations').update({ fine_amount: 0 }).in('id', fineAllocs.map((a) => a.id)));
  }
  // Every fine charge settled by its receipt (also picks up a run that stopped half-way).
  const settled = new Set((await allIn('lpf allocs', existingCharges.map((c) => c.id), (ids) => db.from('fee_receipt_allocations').select('adhoc_charge_id').in('adhoc_charge_id', ids).order('id'))).map((a) => a.adhoc_charge_id));
  const allocRows = existingCharges.filter((c) => !settled.has(c.id)).map((c) => {
    const r = byNo.get(c.reason.match(/receipt (DS1\/[^)]+)\)/)[1]);
    const k = c.academic_session_id === P ? 'past' : 'current';
    return { school_id: SID, receipt_id: r.id, fee_type_id: lpf[k].id, installment_id: null, adhoc_charge_id: c.id, academic_session_id: c.academic_session_id, amount: Number(c.amount), fine_amount: 0, concession_amount: 0, created_at: r.created_at };
  });
  if (allocRows.length) await insertRows('fee_receipt_allocations', allocRows, { select: null });
  const fineReceipts = [...new Set(existingCharges.map((c) => byNo.get(c.reason.match(/receipt (DS1\/[^)]+)\)/)[1]).id))].filter((id) => Number(receiptsById.get(id).fine_amount) > 0);
  for (let i = 0; i < fineReceipts.length; i += 120) {
    await q('receipt fine', () => db.from('fee_receipts').update({ fine_amount: 0 }).in('id', fineReceipts.slice(i, i + 120)));
  }
  reconciled += chargeRows.length + allocRows.length + fineReceipts.length;
  console.log(`· ${chargeRows.length} collected fines raised as Late Payment Fine charges (${allocRows.length} allocations moved, ${fineReceipts.length} receipts)`);
}

/* -------------------------------------------------------------------------- */
/* 11c. Fee certificates — issued through the product's own numbering RPC       */
/* -------------------------------------------------------------------------- */

banner('fee certificates');
{
  const KINDS = ['fee_paid_certificate', 'fee_due_certificate'];
  const templates = await q('cert templates', () => db.from('document_templates').select('id, name, kind').eq('school_id', SID).in('kind', KINDS).eq('is_active', true));
  const have = await q('issued', () => db.from('issued_documents').select('student_id, kind').eq('school_id', SID).in('kind', KINDS));
  const Rc = rng('certificates');
  const plan = [];
  const pick = (days) => Rc.pick(days);
  const officeBetween = (a, b) => [...OFFICE].filter((d) => d >= a && d <= b).sort();
  // 2025-26 tuition certificates for income-tax claims, asked for from April to July 2026.
  const taxSeason = officeBetween('2026-04-06', '2026-07-31');
  const pastPaid = Rc.shuffle(Y.past.students.filter((s) => s.lines.some((l) => l.code === 'TUI' && l.paid > 0) && s.lines.every((l) => due(l) <= 0)));
  for (const st of pastPaid.slice(0, 40)) plan.push({ st, kind: 'fee_paid_certificate', on: pick(taxSeason) });
  // 2026-27: employer reimbursement, visa and scholarship paperwork.
  const lateYear = officeBetween('2026-08-03', AS_OF);
  const curPaid = Rc.shuffle(Y.current.students.filter((s) => s.status === 'active' && s.lines.some((l) => l.code === 'TUI' && l.paid > 0)));
  for (const st of curPaid.slice(0, 15)) plan.push({ st, kind: 'fee_paid_certificate', on: pick(lateYear) });
  // Fee due certificates — education loans and a sponsor wanting to know what is owed.
  const owing = Rc.shuffle(Y.current.students.filter((s) => s.lines.some((l) => l.dueOn <= AS_OF && due(l) > 0)));
  for (const st of owing.slice(0, 4)) plan.push({ st, kind: 'fee_due_certificate', on: pick(officeBetween('2026-10-05', AS_OF)) });
  const pastOwing = Y.past.students.filter((s) => s.lines.some((l) => due(l) > 0 && l.code === 'TUI'));
  for (const st of pastOwing.slice(0, 2)) plan.push({ st, kind: 'fee_due_certificate', on: pick(officeBetween('2026-06-01', '2026-06-30')) });

  const todo = plan.filter((p) => !have.some((h) => h.student_id === p.st.id && h.kind === p.kind)).sort((a, b) => a.on.localeCompare(b.on));
  if (todo.length) {
    const clerk = await signedIn('accounts');
    for (const p of todo) {
      const tpl = templates.find((t) => t.kind === p.kind);
      const { data: no, error } = await clerk.rpc('issue_fee_certificate_no', { p_student_id: p.st.id, p_kind: p.kind, p_template_id: tpl?.id ?? null, p_template_name: tpl?.name ?? null });
      if (error) throw new Error(`issue_fee_certificate_no: ${error.message}`);
      const at = istTimestamp(p.on, `${pad(Rc.int(10, 15), 2)}:${pad(Rc.int(0, 59), 2)}`);
      await q('backdate certificate', () => db.from('issued_documents').update({ issued_at: at }).eq('school_id', SID).eq('document_no', no).eq('student_id', p.st.id));
    }
  }
  console.log(`· ${todo.length} certificates issued (${plan.filter((p) => p.kind === 'fee_paid_certificate').length} paid, ${plan.filter((p) => p.kind === 'fee_due_certificate').length} due planned)`);
}

/* The dashboard reads a nightly rollup with a 400-day window; ours goes back further. */
{
  const { count: early } = await db.from('fee_collection_rollup').select('receipt_date', { count: 'exact', head: true }).eq('school_id', SID).lt('receipt_date', '2025-06-01');
  if (written.length > 0 || reconciled > 0 || !early) {
    const { data, error } = await db.rpc('refresh_fee_rollup', { p_school: SID, p_days: 800 });
    console.log(error ? `! refresh_fee_rollup: ${error.message}` : `· fee_collection_rollup refreshed (${data} buckets)`);
  }
}

/* -------------------------------------------------------------------------- */
/* 12. Transport operations: fuel, servicing, October's trips                   */
/* -------------------------------------------------------------------------- */

banner('transport: fuel, service, trips');
{
  const have = await q('fuel', () => db.from('transport_fuel_logs').select('id').eq('school_id', SID).limit(1));
  if (!have.length) {
    const Rf = rng('fuel');
    const rows = [];
    const service = [];
    const days = [...OFFICE].filter((d) => d >= '2025-04-01' && d <= AS_OF && !Y.past.holidays.concat(Y.current.holidays).some((h) => /summer/i.test(h.name) && d >= h.start_date && d <= h.end_date)).sort();
    const stations = ['Indian Oil — Sri Sai Fuels, JP Nagar 6th Phase', 'HP — Bannerghatta Road (Arekere)', 'Bharat Petroleum — Kanakapura Road, Konanakunte'];
    for (const v of VEHICLES) {
      let km = v.km0;
      let sinceFill = 0;
      let sinceService = 0;
      let serviceNo = 0;
      const daily = v.key === 'R3' ? 74 : v.key === 'R1' ? 68 : 62;
      for (const d of days) {
        km += daily + Rf.int(-6, 9);
        sinceFill++;
        sinceService += daily;
        if (sinceFill >= Rf.int(5, 6)) {
          const litres = round2((daily * sinceFill) / (v.key === 'R3' ? 6.1 : 4.9) + Rf.int(-4, 6));
          const price = d < '2026-04-01' ? 88.95 : 90.62;
          const lost = Rf.chance(0.03);
          rows.push({ school_id: SID, vehicle_id: vehicles[v.key].id, fuel_quantity: litres, fuel_cost: round2(litres * price), fueling_date: d, refill_station: stations[VEHICLES.indexOf(v)], odometer_reading: km, bill_no: lost ? null : `${['IOC', 'HPC', 'BPC'][VEHICLES.indexOf(v)]}/${d.replaceAll('-', '').slice(2)}/${Rf.int(1000, 9999)}`, not_documented: lost, created_at: istTimestamp(d, '17:10'), updated_at: istTimestamp(d, '17:10') });
          sinceFill = 0;
        }
        if (sinceService > 5200) {
          serviceNo++;
          const kind = Rf.pick([
            ['Periodic service — engine oil, oil filter, air filter', 9800, 14500],
            ['Periodic service — engine oil, filters, greasing', 9200, 13800],
            ['Brake liners replaced (front and rear)', 6400, 9800],
            ['Two rear tyres replaced (Apollo 10.00 R20)', 32000, 38500],
            ['Battery replaced (Exide 150Ah)', 11800, 13400],
            ['Clutch plate and pressure plate replaced', 18500, 24800],
            ['AC/blower and wiring check, CCTV DVR repaired', 3200, 5600],
          ]);
          const station = v.key === 'R1' ? 'Prerana Motors (Tata), Kanakapura Road' : v.key === 'R2' ? 'Sree Ganesh Motors (Eicher), Hosur Road' : 'Prerana Motors (Tata), Kanakapura Road';
          service.push({ school_id: SID, vehicle_id: vehicles[v.key].id, log_no: `SVC/${v.key}/${pad(serviceNo, 3)}`, service_date: d, odometer_reading: km, service_type: kind[0].split(' — ')[0].split(' (')[0], cost: Rf.int(kind[1], kind[2]), service_station: station, description: kind[0], created_at: istTimestamp(d, '18:00'), updated_at: istTimestamp(d, '18:00') });
          sinceService = 0;
        }
      }
    }
    await insertRows('transport_fuel_logs', rows, { select: null });
    await insertRows('transport_service_logs', service, { select: null });
    console.log(`· ${rows.length} fuel fills, ${service.length} service visits`);
  }

  // Daily runs and boarding scans: October 2026, and a February 2026 fortnight for 2025-26.
  await seedTrips('current', near('2026-10-05'), AS_OF, 'trips');
  await seedTrips('past', '2026-02-02', '2026-02-14', 'trips-2025-26');
}

async function seedTrips(k, from, to, seed) {
  const svcIds = Object.values(services[k]).map((s) => s.id);
  const haveTrips = await q('trips', () => db.from('transport_trips').select('id').eq('school_id', SID).in('service_id', svcIds).gte('trip_date', from).lte('trip_date', to).limit(1));
  if (!haveTrips.length) {
    const tripDays = Y[k].days.filter((d) => d >= from && d <= to);
    const riders = new Map(); // route code → [{ student, stop, a }]
    for (const st of Y[k].students) {
      for (const a of rides[k].get(st.id) ?? []) {
        const stop = stopById.get(a.stop_id);
        riders.set(stop.route, [...(riders.get(stop.route) ?? []), { st, stop, a }]);
      }
    }
    // Who was actually in school, where the attendance stage has marked it.
    const absent = new Set();
    const att = await all('attendance', () => db.from('attendance').select('student_id, date, status').eq('school_id', SID).gte('date', from).lte('date', to).in('status', ['absent', 'leave']).order('id'));
    for (const a of att) absent.add(`${a.student_id}|${a.date}`);
    const Rt = rng(seed);
    const tripRows = [];
    for (const d of tripDays) {
      for (const r of ROUTES) {
        for (const [svcName, shift] of [[`${r.code} Morning Pickup`, 'morning'], [`${r.code} Afternoon Drop`, 'afternoon']]) {
          const svc = services[k][svcName];
          const first = r.stops[0][3];
          const start = shift === 'morning' ? istTimestamp(d, first) : istTimestamp(d, weekday(d) === 6 ? '12:40' : '14:35');
          const end = shift === 'morning' ? istTimestamp(d, `08:${pad(Rt.int(10, 22), 2)}`) : istTimestamp(d, weekday(d) === 6 ? '14:05' : r.stops[0][4]);
          tripRows.push({ school_id: SID, service_id: svc.id, vehicle_id: vehicles[r.code].id, driver_id: crew[r.driver.join(' ')].id, trip_date: d, start_time: start, end_time: end, status: 'completed', created_at: start, updated_at: end, _r: r.code, _shift: shift });
        }
      }
    }
    const made = await insertRows('transport_trips', tripRows.map(({ _r, _shift, ...t }) => t), { select: 'id, service_id, trip_date' });
    const attRows = [];
    for (const t of tripRows) {
      const id = made.find((m) => m.service_id === t.service_id && m.trip_date === t.trip_date).id;
      for (const { st, stop, a } of riders.get(t._r) ?? []) {
        if (a.starts_on > t.trip_date || (a.ends_on && a.ends_on < t.trip_date)) continue;
        const key = `${st.id}|${t.trip_date}`;
        if (absent.has(key) || (!att.length && Rt.chance(0.05))) continue;
        if (t._shift === 'afternoon' && Rt.chance(0.03)) continue; // picked up early by a parent
        const scan = Rt.chance(0.75) ? 'rfid' : 'app';
        const atStop = istTimestamp(t.trip_date, (t._shift === 'morning' ? stop.pickup_time : stop.drop_time).slice(0, 5));
        const atSchool = t._shift === 'morning' ? t.end_time : t.start_time;
        const plus = (ts, m) => new Date(new Date(ts).getTime() + m * 60000).toISOString();
        if (t._shift === 'morning') {
          attRows.push({ school_id: SID, trip_id: id, student_id: st.id, stop_id: stop.id, event_type: 'board', scan_method: scan, scanned_at: plus(atStop, Rt.int(0, 3)), created_at: plus(atStop, Rt.int(0, 3)) });
          attRows.push({ school_id: SID, trip_id: id, student_id: st.id, stop_id: stop.id, event_type: 'deboard', scan_method: scan, scanned_at: plus(atSchool, Rt.int(0, 4)), created_at: plus(atSchool, Rt.int(0, 4)) });
        } else {
          attRows.push({ school_id: SID, trip_id: id, student_id: st.id, stop_id: stop.id, event_type: 'board', scan_method: scan, scanned_at: plus(atSchool, Rt.int(-6, 2)), created_at: plus(atSchool, Rt.int(-6, 2)) });
          attRows.push({ school_id: SID, trip_id: id, student_id: st.id, stop_id: stop.id, event_type: 'deboard', scan_method: scan, scanned_at: plus(atStop, Rt.int(0, 5)), created_at: plus(atStop, Rt.int(0, 5)) });
        }
      }
    }
    await insertRows('transport_attendance', attRows, { select: null, chunk: 500 });
    console.log(`· ${Y[k].session.name}: ${made.length} trips (${tripDays[0]} – ${tripDays.at(-1)}), ${attRows.length} boarding scans${att.length ? ' aligned to attendance' : ''}`);
  }
}

banner('done');
for (const t of ['message_outbox', 'notifications']) {
  const { count } = await db.from(t).select('id', { count: 'exact', head: true }).eq('school_id', SID);
  console.log(`· ${t} rows for ${ctx.school.code}: ${count ?? '?'}`);
}
