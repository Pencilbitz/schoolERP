/**
 * Stage 10 — student attendance and student leave, across both years.
 *
 *   working_days              Monday to Saturday, the pattern the calendar assumes.
 *   student_leave_requests    ~60 requests the way the parent portal and the
 *                             office file them: mostly approved, some refused,
 *                             a couple withdrawn, a few still waiting in Oct 2026.
 *   attendance                one row per child per working day, from the day
 *                             they joined to their last day (inactive_from).
 *                             Spells of illness rather than coin flips, monsoon
 *                             fevers, a few section-level outbreaks, dips either
 *                             side of long breaks, exams that nobody skips, a
 *                             dozen chronic absentees and a handful of perfect
 *                             records. Approved leave is written as `leave`,
 *                             exactly as `decide_student_leave` writes it.
 *   biometric (2026-27)       a gate terminal for Grades 6-10 from August 2026:
 *                             enrolments, the terminal, and every punch — the
 *                             punch trigger (roll_student_attendance_day) fills
 *                             first_in / last_out / punches on the register, the
 *                             way a live terminal does.
 *   attendance_day_rollup     rebuilt with the product's own
 *                             refresh_attendance_rollup() rather than by hand.
 *
 * Nothing here sends anything: attendance and leave have no insert triggers
 * that enqueue messages (the absence/late alerts and the leave-decision alerts
 * are fired by the server actions, not by the tables), and the cron alert
 * finders only run for schools with enabled `communication_alert_rules`.
 * The script prints the outbox/notification counts before and after to prove it.
 *
 * `attendance` is partitioned by month (0421). A month with no partition
 * REJECTS the insert, and partitions are only made forward from when 0421 ran,
 * so 2025-2026 needs its months created first (DDL, as the database owner):
 *
 *   select part.ensure_month_partitions('attendance', '2025-04-01', '2026-03-31');
 *
 * Until then that year is skipped with a message; re-run this file afterwards
 * and it fills in only what is missing.
 *
 *   node scripts/seed-running-school/10-attendance.mjs          (DRY=1 to only print the plan)
 */
import {
  AS_OF,
  SCHOOL_CODE,
  addDays,
  banner,
  countFor,
  db,
  istTimestamp,
  loadContext,
  must,
  rng,
  selectAll,
  signedIn,
  weekday,
  near,
} from './lib.mjs';

const DRY = Boolean(process.env.DRY);

/** The gate terminal goes live for the senior classes on this date. */
const BIO_FROM = '2026-08-03';
const BIO_CLASSES = new Set(['Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10']);
const BIO_SERIAL = `${SCHOOL_CODE}-GATE-01`;

/* -------------------------------------------------------------------------- */
/* Plumbing                                                                    */
/* -------------------------------------------------------------------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const transient = (msg = '') => /timeout|timed out|fetch failed|ECONNRESET|socket|502|503|504|57014|canceling statement/i.test(msg);

/** One write with a single retry on a timeout — the instance is shared. */
async function write(label, run) {
  for (let attempt = 1; ; attempt++) {
    let res;
    try {
      res = await run();
    } catch (error) {
      res = { error: { message: error.message ?? String(error) } };
    }
    if (!res.error) return res.data;
    if (attempt < 2 && transient(res.error.message)) {
      console.log(`  … ${label}: ${res.error.message} — retrying once`);
      await sleep(3000);
      continue;
    }
    return must(label, res);
  }
}

async function insertChunks(table, rows, { chunk = 500, ignoreDuplicates = false, onConflict, progress = true } = {}) {
  const started = Date.now();
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    await write(`insert ${table} [${i}..${i + part.length}]`, () =>
      ignoreDuplicates ? db.from(table).upsert(part, { onConflict, ignoreDuplicates: true }) : db.from(table).insert(part),
    );
    if (progress && ((i / chunk) % 20 === 19 || i + chunk >= rows.length)) {
      console.log(`  ${table}: ${Math.min(i + chunk, rows.length)}/${rows.length} (${Math.round((Date.now() - started) / 1000)}s)`);
    }
  }
}

const dayDiff = (a, b) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
const hhmm = (minutes) => `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
/** An IST wall-clock time with seconds, as an absolute timestamp. */
const istAt = (date, minutes, seconds = 0) =>
  new Date(Date.parse(istTimestamp(date, hhmm(Math.floor(minutes)))) + seconds * 1000).toISOString();
const plusMinutes = (ts, m) => new Date(Date.parse(ts) + m * 60000).toISOString();

function gaussian(R) {
  const u = Math.max(R(), 1e-9);
  const v = R();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
const pickWeighted = (R, pairs) => {
  const total = pairs.reduce((s, [, w]) => s + w, 0);
  let x = R() * total;
  for (const [value, w] of pairs) if ((x -= w) < 0) return value;
  return pairs.at(-1)[0];
};

/* -------------------------------------------------------------------------- */
/* The shape of a school year                                                  */
/* -------------------------------------------------------------------------- */

const MONTH = { '04': 0.9, '05': 1.0, '06': 1.15, '07': 1.35, '08': 1.4, '09': 1.05, '10': 1.0, '11': 0.95, '12': 1.05, '01': 1.15, '02': 0.9, '03': 0.9 };
const LEVEL_BASE = { pre: 0.064, primary: 0.047, middle: 0.041, secondary: 0.036 };
const levelOf = (className) => {
  if (['Nursery', 'LKG', 'UKG'].includes(className)) return 'pre';
  const n = Number(className.replace('Grade ', ''));
  return n <= 5 ? 'primary' : n <= 8 ? 'middle' : 'secondary';
};

/** Bengaluru cloudbursts: waterlogged roads, late buses, half-empty rooms. */
const RAIN_DAYS = new Set(['2025-08-19', '2025-10-15', '2025-10-16', '2026-06-15', '2026-08-24', '2026-10-12']);

/** Illness that went round one room (or a few) for a fortnight. */
const OUTBREAKS = {
  past: [
    { sections: ['Nursery A', 'LKG A', 'UKG A', 'UKG B'], from: '2025-07-21', to: '2025-08-08', rate: 0.035, len: [2, 4], remark: 'Viral fever' },
    { sections: ['Grade 2 B'], from: '2025-08-04', to: '2025-08-14', rate: 0.07, len: [3, 5], remark: 'Conjunctivitis (eye flu)' },
    { sections: ['Grade 6 A', 'Grade 6 B'], from: '2026-01-12', to: '2026-01-23', rate: 0.03, len: [2, 4], remark: 'Flu' },
    { sections: ['Grade 3 A'], from: '2026-02-09', to: '2026-02-27', rate: 0.022, len: [5, 7], remark: 'Chickenpox' },
  ],
  current: [
    { sections: ['Grade 1 A', 'Grade 1 B'], from: '2026-07-27', to: '2026-08-07', rate: 0.065, len: [3, 5], remark: 'Conjunctivitis (Madras eye)' },
    { sections: ['Grade 5 A'], from: '2026-08-17', to: '2026-08-28', rate: 0.05, len: [2, 4], remark: 'Viral fever' },
    { sections: ['UKG A', 'UKG B'], from: '2026-09-01', to: '2026-09-11', rate: 0.04, len: [4, 6], remark: 'Hand-foot-mouth disease' },
    { sections: ['Grade 7 B', 'Grade 8 A'], from: '2026-10-05', to: '2026-10-16', rate: 0.014, len: [4, 6], remark: 'Dengue' },
  ],
};

const ABSENT_REMARKS = ['Parent informed', 'Not well', 'Fever', 'Informed by phone', 'Out of station', 'Cold and cough', 'Stomach upset', 'Family function', 'Doctor visit', 'No information'];
const LATE_REMARKS = ['Bus late', 'Traffic on Outer Ring Road', 'Came at 9:10', 'Came with parent', 'Doctor appointment in the morning', 'Van broke down', 'Came at 9:20'];
const RAIN_LATE = ['Rain', 'Waterlogging on the way', 'Heavy rain — bus delayed'];

/**
 * Everything about one working day that moves the whole school: the month, the
 * weekday, exams (nobody skips those), and the days either side of a long
 * break (families stretch holidays at both ends).
 */
function dayModel(year) {
  const exams = year.holidays.filter((h) => h.holiday_type === 'exam');
  const events = new Map();
  for (const h of year.holidays) if (!h.closes_school && h.holiday_type !== 'exam') events.set(h.start_date, h.holiday_type);
  const inExam = (d) => exams.some((h) => d >= h.start_date && d <= h.end_date);
  const annualExamEnd = exams.filter((h) => /Annual/.test(h.name)).map((h) => h.end_date)[0];
  const results = year.holidays.find((h) => /Results/.test(h.name))?.start_date;

  const days = year.days;
  const model = new Map();
  let sinceLongBreak = 99;
  for (let i = 0; i < days.length; i++) {
    const d = days[i];
    const prevGap = i > 0 ? dayDiff(days[i - 1], d) : 1;
    const nextGap = i < days.length - 1 ? dayDiff(d, days[i + 1]) : 1;
    sinceLongBreak = prevGap >= 7 ? 0 : sinceLongBreak + 1;

    let abs = MONTH[d.slice(5, 7)];
    let late = 1;
    const dow = weekday(d);
    if (dow === 1) { abs *= 1.08; late *= 1.3; }
    if (dow === 6) abs *= 1.2;
    const exam = inExam(d);
    if (exam) { abs *= 0.4; late *= 0.6; }
    if (nextGap >= 7) abs *= 1.9;
    else if (nextGap >= 3) abs *= 1.35;
    if (sinceLongBreak === 0) { abs *= 1.8; late *= 1.5; }
    else if (sinceLongBreak === 1) abs *= 1.45;
    else if (sinceLongBreak === 2) abs *= 1.2;
    else if (prevGap >= 3) abs *= 1.3;
    if (RAIN_DAYS.has(d)) { abs *= 1.6; late *= 4; }
    const ev = events.get(d);
    if (ev === 'cultural') abs *= 0.8;
    if (ev === 'sports') abs *= 0.85;
    // The fortnight between the last annual paper and results day is a wind-down.
    if (annualExamEnd && results && d > annualExamEnd && d < results) abs *= 1.6;
    if (i > 0 && events.get(days[i - 1]) === 'cultural' && weekday(days[i - 1]) === 6) abs *= 1.3;
    model.set(d, { abs, late, exam, rain: RAIN_DAYS.has(d), month: d.slice(5, 7) });
  }
  return model;
}

/* -------------------------------------------------------------------------- */
/* Who each child is, across both years                                        */
/* -------------------------------------------------------------------------- */

/** Stable per child (admission number), so a habit carries into the next year. */
function persona(student) {
  const R = rng(`${SCHOOL_CODE}-kid-${student.admission_no}`);
  const f = Math.min(3, Math.max(0.3, Math.exp(0.42 * gaussian(R)) / 1.092));
  const habitualLate = R() < 0.05;
  const lateBase = habitualLate ? 0.06 + R() * 0.06 : 0.004 + R() * 0.016;
  return { f, lateBase, habitualLate, chronicScore: R(), perfectScore: R(), improves: R() < 0.3, longAway: R() < 0.3 };
}

function enrolment(student, year) {
  const from = [student.date_of_admission, year.start].filter(Boolean).sort().at(-1);
  const to = student.inactive_from ?? '9999-12-31';
  return year.days.filter((d) => d >= from && d <= to);
}

/** A dozen chronic absentees and a handful of perfect records per year. */
function chooseCohorts(ctx) {
  const cohorts = {};
  let pastChronic = new Set();
  let pastPerfect = [];
  for (const key of ['past', 'current']) {
    const year = ctx[key];
    const roster = year.students.map((s) => ({ s, p: persona(s), n: enrolment(s, year).length }));
    const fullYear = Math.max(...roster.map((r) => r.n));
    const chronic = new Set();
    if (key === 'current') {
      for (const r of roster) if (pastChronic.has(r.s.admission_no) && !r.p.improves && chronic.size < 9) chronic.add(r.s.id);
    }
    for (const r of [...roster].sort((a, b) => a.p.chronicScore - b.p.chronicScore)) {
      if (chronic.size >= 12) break;
      if (r.n < fullYear * 0.55) continue;
      chronic.add(r.s.id);
    }
    const perfect = new Set();
    if (key === 'current') {
      const carried = roster.find((r) => pastPerfect.includes(r.s.admission_no) && !chronic.has(r.s.id));
      if (carried) perfect.add(carried.s.id);
    }
    for (const r of [...roster].sort((a, b) => a.p.perfectScore - b.p.perfectScore)) {
      if (perfect.size >= (key === 'past' ? 5 : 6)) break;
      if (chronic.has(r.s.id) || r.n < fullYear || levelOf(r.s.class_name) === 'pre' || r.p.f > 0.9) continue;
      perfect.add(r.s.id);
    }
    cohorts[key] = { chronic, perfect };
    pastChronic = new Set(roster.filter((r) => chronic.has(r.s.id)).map((r) => r.s.admission_no));
    pastPerfect = roster.filter((r) => perfect.has(r.s.id)).map((r) => r.s.admission_no);
  }
  return cohorts;
}

/* -------------------------------------------------------------------------- */
/* working_days                                                                */
/* -------------------------------------------------------------------------- */

async function ensureWorkingDays(sid) {
  banner('working days');
  const have = await countFor('working_days', sid);
  if (have >= 7) {
    console.log(`· ${have} weekday rows already set — kept`);
    return;
  }
  const rows = [0, 1, 2, 3, 4, 5, 6].map((d) => ({
    school_id: sid,
    weekday: d,
    is_working: d !== 0,
    is_half_day: false,
    note: d === 0 ? 'Weekly off' : null,
  }));
  if (!DRY) await write('working_days', () => db.from('working_days').upsert(rows, { onConflict: 'school_id,weekday', ignoreDuplicates: true }));
  console.log('✓ Monday–Saturday working, Sunday off');
}

/* -------------------------------------------------------------------------- */
/* Student leave                                                               */
/* -------------------------------------------------------------------------- */

const REASONS = {
  'Sick Leave': [
    "Viral fever. The doctor has advised two days' rest.",
    'Stomach infection — on medication.',
    'Severe cold and cough.',
    "Fever and throat infection. Paediatrician's note attached.",
    'Running temperature since last night.',
    'Ear infection; doctor advised rest.',
    'Sprained ankle during football practice.',
    'Down with fever after the vaccination.',
  ],
  'Family Function': [
    "Cousin's wedding in Mysuru.",
    "Grandfather's 80th birthday function in Udupi.",
    "Cousin's upanayanam in Shivamogga.",
    'Family wedding in Hubballi.',
    'Gruhapravesha at our native place in Mandya.',
    'Family pooja at Dharmasthala.',
  ],
  'Personal Leave': [
    'Passport appointment at PSK Lalbagh.',
    'Dental procedure scheduled in the morning.',
    'Grandmother unwell; travelling to Davangere.',
    'Visa appointment in Chennai.',
  ],
  Vacation: [
    'Family trip to Coorg.',
    'Visiting grandparents in Kerala.',
    'Travelling to Varanasi with grandparents.',
    'Family trip to Goa.',
  ],
  Other: [
    'Selected for the district athletics meet at Kanteerava Stadium.',
    'Inter-school chess tournament in Jayanagar.',
    'Bharatanatyam arangetram rehearsals.',
    'Zonal kabaddi selection trials.',
  ],
};
const APPROVE_NOTES = [
  'Approved. Please send the medical certificate on rejoining.',
  'Approved — get well soon.',
  'Approved. Collect the class notes from a classmate.',
  'Approved.',
  null,
  null,
];
const REJECT_NOTES = {
  exam: 'These dates fall in the examination week — please plan around them.',
  late: 'The request came in after the dates; marked absent as per school policy.',
  many: 'Too many leaves this term already. Please meet the class teacher.',
  event: 'Rehearsals are compulsory that week.',
};

/**
 * The plan for one year: [status, type, timing] per request. Dates are found
 * per child; `when` steers where in the year a request lands.
 */
const LEAVE_PLAN = {
  past: [
    ...Array(13).fill(['approved', 'Sick Leave']),
    ...Array(5).fill(['approved', 'Family Function']),
    ...Array(3).fill(['approved', 'Personal Leave']),
    ...Array(2).fill(['approved', 'Vacation', 'before-break']),
    ...Array(2).fill(['approved', 'Other']),
    ['rejected', 'Family Function', 'exam'],
    ['rejected', 'Vacation', 'exam'],
    ['rejected', 'Personal Leave', 'exam'],
    ['rejected', 'Sick Leave', 'late'],
    ['rejected', 'Family Function', 'many'],
    ['cancelled', 'Family Function'],
    ['cancelled', 'Vacation', 'before-break'],
  ],
  current: [
    ...Array(9).fill(['approved', 'Sick Leave']),
    ...Array(4).fill(['approved', 'Family Function']),
    ['approved', 'Personal Leave'],
    ['approved', 'Personal Leave', 'deepa'],
    ['approved', 'Sick Leave', 'deepa'],
    ['approved', 'Vacation', 'before-break'],
    ['approved', 'Family Function', 'future'],
    ['rejected', 'Family Function', 'exam'],
    ['rejected', 'Other', 'exam'],
    ['rejected', 'Personal Leave', 'many'],
    ['rejected', 'Vacation', 'exam'],
    ['cancelled', 'Family Function'],
    ['cancelled', 'Personal Leave'],
    ['pending', 'Sick Leave', 'pending-past'],
    ['pending', 'Family Function', 'pending-future'],
    ['pending', 'Personal Leave', 'pending-future'],
    ['pending', 'Other', 'pending-future-deepa'],
  ],
};

function buildLeaveRequests(ctx, key, cohorts, staffIds) {
  const year = ctx[key];
  const R = rng(`${SCHOOL_CODE}-student-leave-${year.name}`);
  const model = dayModel(year);
  const sectionOf = new Map(year.sections.map((s) => [s.id, s]));
  const deepaSections = new Set(year.sections.filter((s) => s.class_teacher_id === staffIds.deepa).map((s) => s.id));
  const exams = year.holidays.filter((h) => h.holiday_type === 'exam');
  const examDay = (d) => exams.some((h) => d >= h.start_date && d <= h.end_date);
  const workingSet = new Set(year.days);
  // Next school days after AS_OF, for requests that are still in the future.
  const futureDays = [];
  for (let d = addDays(AS_OF, 1); futureDays.length < 12; d = addDays(d, 1)) {
    const closed = year.holidays.some((h) => h.closes_school && d >= h.start_date && d <= h.end_date);
    if (weekday(d) !== 0 && !closed) futureDays.push(d);
  }

  const used = new Map(); // student id -> [[start, end]]
  const candidates = year.students.filter(
    (s) => !cohorts.chronic.has(s.id) && !cohorts.perfect.has(s.id) && s.status === 'active' && enrolment(s, year).length > 40,
  );
  const requests = [];

  for (const [status, type, when] of LEAVE_PLAN[key]) {
    for (let attempt = 0; attempt < 400; attempt++) {
      const pool = when?.includes('deepa') ? candidates.filter((s) => deepaSections.has(s.section_id)) : candidates;
      const student = R.pick(pool);
      const days = enrolment(student, year);
      const length =
        type === 'Vacation' ? R.int(3, 5) : type === 'Sick Leave' ? pickWeighted(R, [[1, 4], [2, 4], [3, 2]]) : type === 'Personal Leave' ? 1 : R.int(1, 2);

      let range = null;
      if (when?.startsWith('pending-future') || when === 'future') {
        const start = when === 'future' ? futureDays.indexOf(near('2026-11-05')) : R.int(0, 4);
        const span = futureDays.slice(start, start + length);
        if (span.length === length && dayDiff(span[0], span.at(-1)) === length - 1) range = span;
      } else if (when === 'pending-past') {
        range = days.filter((d) => d >= near('2026-10-29') && d <= near('2026-10-30'));
      } else {
        // Anywhere in the child's year; sick leave leans into the monsoon.
        const pool2 = days.filter((d) => {
          if (key === 'current' && d > addDays(AS_OF, -4)) return false;
          if (when === 'exam') return examDay(d);
          if (examDay(d) && R() < 0.85) return false;
          return true;
        });
        const startPick =
          type === 'Sick Leave'
            ? pickWeighted(R, pool2.map((d) => [d, model.get(d).abs]))
            : when === 'before-break'
              ? R.pick(pool2.filter((d, i) => { const j = days.indexOf(d) + length - 1; return days[j] && days[j + 1] && dayDiff(days[j], days[j + 1]) >= 7; }))
              : R.pick(pool2);
        if (!startPick) continue;
        const i = days.indexOf(startPick);
        const span = days.slice(i, i + length);
        // Consecutive calendar days only — never across a Sunday or a holiday,
        // so the register's `leave` rows and the request agree day for day.
        if (span.length === length && dayDiff(span[0], span.at(-1)) === length - 1) range = span;
      }
      if (!range || range.length === 0) continue;
      const [start, end] = [range[0], range.at(-1)];
      if (!range.every((d) => workingSet.has(d) || d > AS_OF)) continue;
      const mine = used.get(student.id) ?? [];
      if (mine.some(([a, b]) => !(end < addDays(a, -3) || start > addDays(b, 3)))) continue;
      used.set(student.id, [...mine, [start, end]]);

      const section = sectionOf.get(student.section_id);
      const classTeacher = section?.class_teacher_id ?? null;
      // Decided by the class teacher where they have a login, else the principal.
      const decider = classTeacher && staffIds.withLogin.has(classTeacher) ? classTeacher : staffIds.principal;

      // When the family asked.
      let created;
      if (when === 'pending-past') created = istAt(near('2026-10-29'), 6 * 60 + 40 + R.int(0, 60), R.int(0, 59));
      else if (when?.startsWith('pending-future')) created = istAt(addDays(AS_OF, -R.int(0, 3)), 17 * 60 + R.int(0, 240), R.int(0, 59));
      else if (type === 'Sick Leave') {
        const mode = when === 'late' ? 'after' : pickWeighted(R, [['morning', 6], ['evening', 2.5], ['after', 1.5]]);
        if (mode === 'morning') created = istAt(start, 6 * 60 + 30 + R.int(0, 105), R.int(0, 59));
        else if (mode === 'evening') created = istAt(addDays(start, -1), 19 * 60 + R.int(0, 180), R.int(0, 59));
        else created = istAt(addDays(end, R.int(1, 2)), 7 * 60 + R.int(0, 120), R.int(0, 59));
      } else {
        const ahead = when === 'late' ? -2 : R.int(2, 10);
        created = istAt(addDays(start, -ahead), 9 * 60 + R.int(0, 13 * 60), R.int(0, 59));
      }
      if (key === 'current' && created > istTimestamp(AS_OF, '21:00')) created = istAt(AS_OF, 16 * 60 + R.int(0, 120));
      if (when === 'future') created = istAt(near('2026-10-28'), 20 * 60 + R.int(0, 50), R.int(0, 59));

      let decidedAt = null;
      if (status === 'approved' || status === 'rejected') {
        const createdIstHour = (new Date(created).getUTCHours() + 5.5) % 24;
        // Overnight requests are read the next morning, the rest within a day.
        decidedAt =
          createdIstHour >= 18 || createdIstHour < 7
            ? istAt(createdIstHour >= 18 ? addDays(new Date(Date.parse(created) + 19800000).toISOString().slice(0, 10), 1) : start, 8 * 60 + R.int(0, 120), R.int(0, 59))
            : plusMinutes(created, R.int(90, 26 * 60));
        if (when !== 'late' && type !== 'Sick Leave' && decidedAt > istTimestamp(start, '08:30')) decidedAt = plusMinutes(created, R.int(30, 180));
        if (key === 'current' && decidedAt > istTimestamp(AS_OF, '18:00')) decidedAt = istAt(AS_OF, 15 * 60 + R.int(0, 120));
        if (when === 'future') decidedAt = istAt(near('2026-10-29'), 8 * 60 + 35 + R.int(0, 20), R.int(0, 59));
        // Never a Sunday-morning decision for a teacher; push to Monday.
        if (weekday(new Date(Date.parse(decidedAt) + 19800000).toISOString().slice(0, 10)) === 0) decidedAt = plusMinutes(decidedAt, 24 * 60);
      }
      if (decidedAt && decidedAt <= created) decidedAt = plusMinutes(created, R.int(20, 90));
      const updated = decidedAt ?? (status === 'cancelled' ? plusMinutes(created, R.int(120, 36 * 60)) : created);

      requests.push({
        school_id: ctx.schoolId,
        student_id: student.id,
        class_teacher_id: classTeacher,
        leave_type: type,
        start_date: start,
        end_date: end,
        days: dayDiff(start, end) + 1,
        reason: R.pick(REASONS[type]),
        status,
        decided_by: decidedAt ? decider : null,
        decided_at: decidedAt,
        decision_note:
          status === 'approved' ? R.pick(APPROVE_NOTES) : status === 'rejected' ? REJECT_NOTES[when] ?? REJECT_NOTES.many : null,
        created_at: created,
        updated_at: updated > created ? updated : created,
      });
      break;
    }
  }
  return requests;
}

async function ensureLeaveRequests(ctx, cohorts, staffIds) {
  banner('student leave requests');
  const yearOf = new Map();
  for (const key of ['past', 'current']) for (const s of ctx[key].students) yearOf.set(s.id, key);
  const existing = await selectAll('leave', () =>
    db.from('student_leave_requests').select('*').eq('school_id', ctx.schoolId).order('created_at'),
  );
  const out = { past: [], current: [] };
  for (const row of existing) if (yearOf.has(row.student_id)) out[yearOf.get(row.student_id)].push(row);

  for (const key of ['past', 'current']) {
    if (out[key].length > 0) {
      console.log(`· ${ctx[key].name}: ${out[key].length} requests already on file — kept`);
      continue;
    }
    const rows = buildLeaveRequests(ctx, key, cohorts[key], staffIds);
    if (!DRY) {
      out[key] = await write(`leave ${ctx[key].name}`, () => db.from('student_leave_requests').insert(rows).select('*'));
    } else out[key] = rows;
    const by = rows.reduce((m, r) => ((m[r.status] = (m[r.status] ?? 0) + 1), m), {});
    console.log(`✓ ${ctx[key].name}: ${rows.length} requests ${JSON.stringify(by)}`);
  }
  return out;
}

/* -------------------------------------------------------------------------- */
/* The register                                                                */
/* -------------------------------------------------------------------------- */

const LEN_NORMAL = [[1, 0.62], [2, 0.22], [3, 0.1], [4, 0.04], [5, 0.02]];
const LEN_MONSOON = [[1, 0.45], [2, 0.28], [3, 0.17], [4, 0.07], [5, 0.03]];
const LEN_CHRONIC = [[1, 0.3], [2, 0.25], [3, 0.2], [4, 0.15], [5, 0.06], [6, 0.04]];
const meanOf = (dist) => dist.reduce((s, [n, w]) => s + n * w, 0);

/**
 * One child's year as a list of { date, status, remark }. Absence comes in
 * spells (a fever is three days, not three independent coin flips), and the
 * spell's reason is written once, on its first day, the way a teacher would.
 */
function simulateChild(student, year, model, cohort, R, outbreaks, leaveDays) {
  const p = persona(student);
  const level = levelOf(student.class_name);
  const days = enrolment(student, year);
  const chronic = cohort.chronic.has(student.id);
  const perfect = cohort.perfect.has(student.id);
  const sectionKey = `${student.class_name} ${student.section}`;
  const myOutbreaks = outbreaks.filter((o) => o.sections.includes(sectionKey));
  const leavingSoon = student.inactive_from && student.inactive_from < year.end;

  let base = LEVEL_BASE[level] * p.f;
  if (chronic) base = 0.24 + R() * 0.1;
  const marks = [];
  let spell = 0;
  let spellRemark = null;
  // A few chronic absentees vanish to their native place for two or three weeks.
  let awayFrom = null;
  if (chronic && p.longAway && days.length > 80) awayFrom = days[R.int(20, days.length - 40)];

  for (const d of days) {
    const m = model.get(d);
    const leave = leaveDays.get(d);
    if (leave) {
      marks.push({ date: d, status: leave.status, remark: leave.remark ?? null, leave: leave.request, fixed: true });
      continue;
    }
    if (perfect) {
      marks.push({ date: d, status: R() < p.lateBase * m.late * 0.5 ? 'late' : 'present', remark: null });
      continue;
    }
    if (awayFrom && d === awayFrom) {
      spell = R.int(8, 14);
      spellRemark = 'Gone to native place — parent not reachable';
    }
    if (spell === 0) {
      let rate = base * m.abs * (leavingSoon && dayDiff(d, student.inactive_from) < 20 ? 1.8 : 1);
      if (chronic) rate = base * Math.sqrt(m.abs);
      const dist = chronic ? LEN_CHRONIC : m.month === '07' || m.month === '08' ? LEN_MONSOON : LEN_NORMAL;
      const ob = myOutbreaks.find((o) => d >= o.from && d <= o.to);
      if (ob && R() < ob.rate * (m.exam ? 0.5 : 1)) {
        spell = R.int(ob.len[0], ob.len[1]);
        spellRemark = R() < 0.7 ? ob.remark : null;
      } else if (R() < rate / meanOf(dist)) {
        spell = pickWeighted(R, dist);
        spellRemark = spell >= 3 && R() < 0.4 ? R.pick(['Fever', 'Viral fever', 'Not well — parent informed']) : R() < 0.12 ? R.pick(ABSENT_REMARKS) : null;
      }
    }
    if (spell > 0) {
      marks.push({ date: d, status: 'absent', remark: spellRemark });
      spellRemark = null;
      spell -= 1;
      continue;
    }
    const lateP = p.lateBase * m.late * (level === 'pre' ? 1.3 : 1);
    if (R() < lateP) {
      marks.push({ date: d, status: 'late', remark: R() < 0.35 ? R.pick(m.rain ? RAIN_LATE : LATE_REMARKS) : null });
    } else marks.push({ date: d, status: 'present', remark: null });
  }

  // Land each child where their cohort says: chronic under 75 %, everybody
  // else comfortably above it, so the shortage list is the dozen it should be.
  const pct = () => {
    const work = marks.filter((x) => x.status !== 'holiday');
    return work.length ? (100 * work.filter((x) => x.status === 'present' || x.status === 'late').length) / work.length : 100;
  };
  const free = (status) => marks.filter((x) => x.status === status && !x.fixed && !model.get(x.date)?.exam);
  if (chronic) {
    for (let guard = 0; pct() >= 73 && guard < 400; guard++) {
      const pool = free('present');
      if (!pool.length) break;
      const x = R.pick(pool);
      x.status = 'absent';
      x.remark = null;
    }
    for (let guard = 0; pct() < 56 && guard < 400; guard++) {
      const x = R.pick(free('absent'));
      x.status = 'present';
      x.remark = null;
    }
  } else if (days.length >= 20) {
    for (let guard = 0; pct() < 78 && guard < 400; guard++) {
      const pool = free('absent');
      if (!pool.length) break;
      const x = R.pick(pool);
      x.status = 'present';
      x.remark = null;
    }
  }
  // An unbroken record is an achievement, not an accident of low odds: most
  // children who happen to have none still lose one day to something.
  if (!perfect && days.length >= 60 && marks.every((x) => x.status === 'present' || x.status === 'late') && R() < 0.75) {
    const x = R.pick(free('present'));
    if (x) {
      x.status = 'absent';
      x.remark = R() < 0.3 ? R.pick(ABSENT_REMARKS) : null;
    }
  }
  return marks;
}

/**
 * Which approved / pending / refused request covers which day, and what the
 * register says on it as a result.
 */
function leaveDayMaps(requests, profileOf, R) {
  const byStudent = new Map();
  for (const req of requests) {
    const map = byStudent.get(req.student_id) ?? new Map();
    byStudent.set(req.student_id, map);
    for (let d = req.start_date; d <= req.end_date; d = addDays(d, 1)) {
      if (req.status === 'approved') map.set(d, { status: 'leave', request: req, markedBy: profileOf(req.decided_by) });
      else if (req.status === 'pending' && d <= AS_OF) map.set(d, { status: 'absent', remark: 'Leave applied — awaiting approval' });
      else if (req.status === 'rejected' && d <= AS_OF && (req.decision_note === REJECT_NOTES.late || R() < 0.3)) map.set(d, { status: 'absent', remark: req.decision_note === REJECT_NOTES.late ? null : 'Absent — leave was not approved' });
      else if ((req.status === 'rejected' || req.status === 'cancelled') && d <= AS_OF && !map.has(d)) map.set(d, { status: 'present' });
    }
  }
  return byStudent;
}

/**
 * The full register for a year: attendance rows (and, for the gate-terminal
 * classes, the punches that go with them).
 */
function buildRegister(ctx, key, cohort, requests, staffIds, profileOfStaff) {
  const year = ctx[key];
  const R = rng(`${SCHOOL_CODE}-attendance-${year.name}`);
  const Rt = rng(`${SCHOOL_CODE}-attendance-times-${year.name}`);
  const model = dayModel(year);
  const sectionOf = new Map(year.sections.map((s) => [s.id, s]));
  const leaves = leaveDayMaps(requests, profileOfStaff, rng(`${SCHOOL_CODE}-leave-days-${year.name}`));

  // When each section's register was taken, and by whom.
  const markTime = new Map();
  const markerOf = (sectionId) => {
    const ct = sectionOf.get(sectionId)?.class_teacher_id;
    return (ct && profileOfStaff(ct)) || ctx.logins.principal;
  };
  const markedAt = (sectionId, d) => {
    const k = `${sectionId}|${d}`;
    if (!markTime.has(k)) {
      const late = Rt() < 0.04;
      markTime.set(k, istAt(d, late ? 10 * 60 + 30 + Rt.int(0, 180) : 8 * 60 + 48 + Rt.int(0, 32), Rt.int(0, 59)));
    }
    return markTime.get(k);
  };
  const closeTime = new Map();
  const closedAt = (sectionId, d) => {
    const k = `${sectionId}|${d}`;
    if (!closeTime.has(k)) closeTime.set(k, istAt(d, 10 * 60 + 5 + Rt.int(0, 90), Rt.int(0, 59)));
    return closeTime.get(k);
  };

  const rows = [];
  const devicePlan = []; // { student, date, status } for gate-terminal rows
  for (const student of [...year.students].sort((a, b) => a.admission_no.localeCompare(b.admission_no))) {
    const marks = simulateChild(student, year, model, cohort, R, OUTBREAKS[key], leaves.get(student.id) ?? new Map());
    // An approved request can reach past AS_OF (the RPC writes the register on
    // approval), so those days are added even though no register was taken.
    const extra = [...(leaves.get(student.id) ?? new Map()).entries()]
      .filter(([d, v]) => d > AS_OF && v.status === 'leave' && key === 'current')
      .map(([d, v]) => ({ date: d, status: 'leave', leave: v.request }));
    for (const mk of [...marks, ...extra]) {
      const device = key === 'current' && BIO_CLASSES.has(student.class_name) && mk.date >= BIO_FROM && mk.date <= AS_OF;
      const base = {
        school_id: ctx.schoolId,
        academic_session_id: year.session.id,
        student_id: student.id,
        class_name: student.class_name,
        section: student.section,
        class_id: student.class_id,
        section_id: student.section_id,
        date: mk.date,
        status: mk.status,
        remark: mk.remark ?? null,
        source: 'manual',
      };
      if (mk.status === 'leave') {
        const decided = mk.leave.decided_at;
        const marked = mk.date <= AS_OF ? markedAt(student.section_id, mk.date) : decided;
        // decide_student_leave upserts on approval. Approved ahead of the day,
        // it creates the row and the teacher's save that morning re-stamps it
        // (the register defaults the child to leave). Approved after the
        // teacher marked the day, it corrects the absence in place.
        const approvedFirst = decided <= marked;
        rows.push({
          ...base,
          marked_by: approvedFirst && mk.date <= AS_OF ? markerOf(student.section_id) : profileOfStaff(mk.leave.decided_by) ?? ctx.logins.principal,
          created_at: approvedFirst ? decided : marked,
          updated_at: approvedFirst ? marked : decided,
        });
        continue;
      }
      if (device && (mk.status === 'present' || mk.status === 'late')) {
        devicePlan.push({ student, date: mk.date, status: mk.status, exam: model.get(mk.date).exam, rain: model.get(mk.date).rain });
        const plan = devicePlan.at(-1);
        // The first punch decides when the row was born.
        const inMinute = mk.status === 'late' ? 8 * 60 + 47 + Rt.int(0, 38) : pickWeighted(Rt, [[7 * 60 + 55, 1], [8 * 60 + 8, 3], [8 * 60 + 20, 4], [8 * 60 + 32, 2]]) + Rt.int(0, 11);
        plan.inAt = istAt(mk.date, inMinute, Rt.int(0, 59));
        plan.outAt = Rt() < 0.05 ? null : istAt(mk.date, (plan.exam ? 12 * 60 + 15 : 14 * 60 + 22) + Rt.int(0, 30), Rt.int(0, 59));
        plan.dupIn = Rt() < 0.015;
        plan.verify = Rt() < 0.04 ? 'card' : 'fingerprint';
        rows.push({
          ...base,
          source: 'device',
          // A terminal row has no person behind it; a late mark is a teacher's correction.
          marked_by: mk.status === 'late' ? markerOf(student.section_id) : null,
          created_at: plan.inAt,
          updated_at: mk.status === 'late' ? plusMinutes(markedAt(student.section_id, mk.date), 25) : plan.inAt,
        });
        continue;
      }
      const at = device && mk.status === 'absent' ? closedAt(student.section_id, mk.date) : markedAt(student.section_id, mk.date);
      rows.push({ ...base, marked_by: markerOf(student.section_id), created_at: at, updated_at: at });
    }
  }
  rows.sort((a, b) => (a.date === b.date ? a.student_id.localeCompare(b.student_id) : a.date < b.date ? -1 : 1));
  return { rows, devicePlan };
}

function summarise(label, rows, year, cohort) {
  const st = {};
  for (const r of rows) st[r.status] = (st[r.status] ?? 0) + 1;
  const total = rows.filter((r) => r.date <= AS_OF).length;
  const presentLike = (st.present ?? 0) + (st.late ?? 0);
  const per = new Map();
  for (const r of rows) {
    if (r.date > AS_OF) continue;
    const t = per.get(r.student_id) ?? { p: 0, n: 0 };
    t.n += 1;
    if (r.status === 'present' || r.status === 'late') t.p += 1;
    per.set(r.student_id, t);
  }
  const pcts = [...per.values()].map((t) => (100 * t.p) / t.n);
  const byMonth = {};
  for (const r of rows) {
    const m = r.date.slice(0, 7);
    byMonth[m] ??= [0, 0];
    byMonth[m][1] += 1;
    if (r.status === 'present' || r.status === 'late') byMonth[m][0] += 1;
  }
  console.log(
    `  ${label}: ${rows.length} rows ${JSON.stringify(st)} — present-like ${((100 * presentLike) / total).toFixed(1)}%, ` +
      `late ${((100 * (st.late ?? 0)) / total).toFixed(1)}%, below 75%: ${pcts.filter((p) => p < 75).length}, ` +
      `100%: ${pcts.filter((p) => p === 100).length} (cohorts: ${cohort.chronic.size} chronic, ${cohort.perfect.size} perfect)`,
  );
  console.log(`  by month: ${Object.entries(byMonth).map(([m, [p, n]]) => `${m} ${((100 * p) / n).toFixed(1)}%`).join(' · ')}`);
}

async function partitionsExist(ctx, key) {
  // A zero-row probe cannot tell; a one-row insert that is removed again can.
  const year = ctx[key];
  const student = year.students[0];
  const { data, error } = await db
    .from('attendance')
    .insert({
      school_id: ctx.schoolId,
      academic_session_id: year.session.id,
      student_id: student.id,
      class_name: student.class_name,
      section: student.section,
      date: year.days[0],
      status: 'present',
      remark: '__partition_probe__',
    })
    .select('id, date');
  if (error) {
    if (/no partition/i.test(error.message)) return false;
    if (/duplicate key/i.test(error.message)) return true; // the day is already there
    throw new Error(`partition probe: ${error.message}`);
  }
  must('remove probe', await db.from('attendance').delete().eq('school_id', ctx.schoolId).eq('id', data[0].id).eq('date', data[0].date));
  return true;
}

async function ensureAttendance(ctx, key, plan) {
  const year = ctx[key];
  banner(`attendance ${year.name}`);
  const { rows } = plan;
  const have = await countFor('attendance', ctx.schoolId, (q) => q.eq('academic_session_id', year.session.id));
  if (have >= rows.length) {
    console.log(`· ${have} register rows already present — kept`);
    return 'kept';
  }
  if (DRY) {
    console.log(`· DRY: would write ${rows.length - have} rows`);
    return 'dry';
  }
  if (!(await partitionsExist(ctx, key))) {
    console.log(
      `✗ SKIPPED: public.attendance has no monthly partitions for ${year.start}..${year.end} (0421 only made them\n` +
        `  forward from its own run). Creating them is DDL; as the database owner run\n` +
        `    select part.ensure_month_partitions('attendance', '${year.start}', '${year.end}');\n` +
        `  and then re-run this script — it fills only what is missing.`,
    );
    return 'no-partitions';
  }
  // A resumed run ignores the days that made it last time.
  await insertChunks('attendance', rows, have > 0 ? { ignoreDuplicates: true, onConflict: 'student_id,date' } : {});
  console.log(`✓ ${rows.length} register rows`);
  return 'written';
}

/* -------------------------------------------------------------------------- */
/* The gate terminal (2026-2027, Grades 6-10, from BIO_FROM)                   */
/* -------------------------------------------------------------------------- */

async function ensureBiometric(ctx, devicePlan) {
  banner('gate terminal + punches (2026-2027, Grades 6-10)');
  const sid = ctx.schoolId;
  const year = ctx.current;
  const students = year.students
    .filter((s) => BIO_CLASSES.has(s.class_name) && s.status === 'active')
    .sort((a, b) => a.class_name.localeCompare(b.class_name, 'en', { numeric: true }) || a.section.localeCompare(b.section) || (a.roll_no ?? 0) - (b.roll_no ?? 0));
  if (DRY) {
    console.log(`· DRY: ${students.length} enrolments, ${devicePlan.length} device days`);
    return;
  }

  // 1. Enrolments first, while no terminal exists — the enrolment trigger
  //    pushes to every ACTIVE terminal, and there is none yet to push to.
  const enrolled = must('enrolments', await db.from('biometric_enrolments').select('id, student_id, device_pin').eq('school_id', sid).not('student_id', 'is', null));
  const pinOf = new Map(enrolled.map((e) => [e.student_id, e.device_pin]));
  const fresh = [];
  let nextPin = 2001 + enrolled.length;
  for (const s of students) {
    if (pinOf.has(s.id)) continue;
    const pin = String(nextPin++);
    pinOf.set(s.id, pin);
    const when = s.date_of_admission && s.date_of_admission > '2026-07-29' ? s.date_of_admission : '2026-07-29';
    fresh.push({ school_id: sid, student_id: s.id, device_pin: pin, created_at: istTimestamp(when, '11:30') });
  }
  if (fresh.length) await insertChunks('biometric_enrolments', fresh, { chunk: 200, progress: false });
  console.log(fresh.length ? `✓ ${fresh.length} children enrolled (PINs 2001…)` : '· enrolments already present — kept');

  // 2. The terminal. Its insert trigger hands it the whole roll as push_user
  //    commands; the device "took" them the day it was installed.
  let device = must('device', await db.from('biometric_devices').select('*').eq('school_id', sid).eq('serial_no', BIO_SERIAL).maybeSingle());
  if (!device) {
    device = must(
      'device insert',
      await db
        .from('biometric_devices')
        .insert({
          school_id: sid,
          serial_no: BIO_SERIAL,
          label: 'Main Gate — Senior Block',
          device_name: 'MB460 Gate',
          firmware: 'Ver 8.0.4.2-20250312',
          is_active: true,
          poll_seconds: 10,
          realtime: true,
          created_at: istTimestamp('2026-07-31', '15:10'),
        })
        .select('*')
        .single(),
    );
    console.log(`✓ terminal ${BIO_SERIAL} registered`);
  } else console.log(`· terminal ${BIO_SERIAL} already registered — kept`);

  const pendingCmds = must('cmds', await db.from('biometric_commands').select('id').eq('school_id', sid).eq('device_id', device.id).eq('status', 'pending').limit(1000));
  if (pendingCmds.length) {
    for (let i = 0; i < pendingCmds.length; i += 200) {
      const ids = pendingCmds.slice(i, i + 200).map((c) => c.id);
      await write('commands done', () =>
        db.from('biometric_commands').update({ status: 'done', attempts: 1, sent_at: istTimestamp('2026-07-31', '15:12'), replied_at: istTimestamp('2026-07-31', '15:13'), return_code: 0, created_at: istTimestamp('2026-07-31', '15:10') }).eq('school_id', sid).in('id', ids),
      );
    }
    await write('device users confirmed', () =>
      db.from('biometric_device_users').update({ confirmed_at: istTimestamp('2026-07-31', '15:13'), pushed_at: istTimestamp('2026-07-31', '15:10'), fingerprints: 2, created_at: istTimestamp('2026-07-31', '15:10') }).eq('school_id', sid).eq('device_id', device.id).is('confirmed_at', null),
    );
    console.log(`✓ ${pendingCmds.length} user pushes acknowledged by the terminal`);
  }

  // 3. Punches. The insert trigger rolls each into the register row written
  //    above (first_in / last_out / punches), exactly as a live terminal does.
  const punches = [];
  for (const p of devicePlan) {
    const pin = pinOf.get(p.student.id);
    if (!pin) continue;
    const mk = (at, type, note = null) => {
      const received = new Date(Date.parse(at) + (1 + ((Date.parse(at) / 1000) % 4)) * 1000).toISOString();
      return {
        school_id: sid,
        student_id: p.student.id,
        punched_at: at,
        received_at: received,
        clock_skew_seconds: 0,
        punch_type: type,
        verify_mode: p.verify,
        device_id: device.id,
        device_serial: BIO_SERIAL,
        device_pin: pin,
        source: 'device',
        note,
        created_at: received,
      };
    };
    punches.push(mk(p.inAt, 'in'));
    if (p.dupIn) punches.push(mk(new Date(Date.parse(p.inAt) + 23000).toISOString(), 'in'));
    if (p.outAt) punches.push(mk(p.outAt, 'out'));
  }
  punches.sort((a, b) => (a.punched_at < b.punched_at ? -1 : 1));

  const have = await countFor('student_attendance_punches', sid);
  let todo = punches;
  if (have >= punches.length) {
    console.log(`· ${have} punches already present — kept`);
    todo = [];
  } else if (have > 0) {
    const seen = await selectAll('punches', () =>
      db.from('student_attendance_punches').select('student_id, punched_at').eq('school_id', sid).order('punched_at').order('id'),
    );
    const key = (r) => `${r.student_id}|${new Date(r.punched_at).toISOString()}`;
    const done = new Set(seen.map(key));
    todo = punches.filter((p) => !done.has(key(p)));
    console.log(`· resuming: ${done.size} punches present, ${todo.length} to go`);
  }
  if (todo.length) {
    await insertChunks('student_attendance_punches', todo, { chunk: 400 });
    console.log(`✓ ${todo.length} punches rolled into the register`);
  }

  // 4. What the terminal reports about itself.
  const total = await countFor('student_attendance_punches', sid, (q) => q.eq('device_id', device.id));
  const users = await countFor('biometric_device_users', sid, (q) => q.eq('device_id', device.id));
  await write('device stats', () =>
    db
      .from('biometric_devices')
      .update({
        punch_count: total,
        last_punch_at: punches.at(-1)?.punched_at ?? null,
        last_seen_at: istTimestamp(AS_OF, '17:59'),
        last_sync_at: istTimestamp(AS_OF, '06:00'),
        user_count: users,
        fingerprint_count: users * 2,
        face_count: 0,
        timezone_offset: 5.5,
      })
      .eq('school_id', sid)
      .eq('id', device.id),
  );
  // The heartbeat trigger opened a connection session at last_seen_at; the
  // terminal has in fact been up since it was installed.
  await write('device session', () =>
    db
      .from('biometric_device_connections')
      .update({ online_at: istTimestamp('2026-07-31', '15:10') })
      .eq('school_id', sid)
      .eq('device_id', device.id)
      .is('offline_at', null)
      .gt('online_at', istTimestamp('2026-07-31', '15:10')),
  );
  console.log(`✓ terminal: ${total} punches, ${users} users on the device`);
}

/* -------------------------------------------------------------------------- */
/* Rollup + verification                                                       */
/* -------------------------------------------------------------------------- */

async function refreshRollup(ctx) {
  banner('attendance_day_rollup');
  if (DRY) return;
  // The product's own refresh (pg_cron runs it nightly for 45 days); here it is
  // asked for every day back to the start of 2025-2026.
  const days = dayDiff(ctx.past.start, new Date().toISOString().slice(0, 10)) + 5;
  const n = await write('refresh_attendance_rollup', () => db.rpc('refresh_attendance_rollup', { p_school: ctx.schoolId, p_days: days }));
  const rows = await countFor('attendance_day_rollup', ctx.schoolId);
  console.log(`✓ refresh_attendance_rollup(${days} days) upserted ${n}; ${rows} rollup rows for the school`);
}

async function outboxCounts(sid) {
  const out = {};
  for (const t of ['message_outbox', 'notifications', 'communication_alert_log', 'message_log']) out[t] = await countFor(t, sid);
  out.alert_rules_enabled = await countFor('communication_alert_rules', sid, (q) => q.eq('is_enabled', true));
  return out;
}

async function verify(ctx) {
  banner('verify through the report RPCs (signed in as the principal)');
  const client = await signedIn('principal');
  for (const key of ['past', 'current']) {
    const year = ctx[key];
    const to = year.end < AS_OF ? year.end : AS_OF;
    const facts = must('attendance_month_facts', await client.rpc('attendance_month_facts', { p_from: year.start, p_to: to, p_session_id: year.session.id }));
    const per = new Map();
    let pl = 0;
    let all = 0;
    for (const r of facts.by_student) {
      const t = per.get(r.student_id) ?? { p: 0, n: 0 };
      t.n += r.n;
      all += r.n;
      if (r.status === 'present' || r.status === 'late') { t.p += r.n; pl += r.n; }
      per.set(r.student_id, t);
    }
    if (!all) {
      console.log(`  ${year.name}: no register rows`);
      continue;
    }
    const pcts = [...per.values()].map((t) => (100 * t.p) / t.n);
    const runs = must('consecutive', await client.rpc('attendance_consecutive_absences', { p_from: year.start, p_to: to, p_min_days: 3, p_session_id: year.session.id }));
    const src = Object.fromEntries((facts.by_source ?? []).map((s) => [s.source, s.n]));
    console.log(
      `  ${year.name}: ${all} marks, ${per.size} children, present-like ${((100 * pl) / all).toFixed(1)}%, ` +
        `below 75%: ${pcts.filter((p) => p < 75).length}, 100%: ${pcts.filter((p) => p === 100).length}, ` +
        `3+ day absence runs: ${runs.length}, sources ${JSON.stringify(src)}, class-sections ${facts.class_days.length}`,
    );
  }
  const dash = must('attendance_dashboard', await client.rpc('attendance_dashboard', { p_session_id: ctx.current.session.id }));
  const trend = dash.present_rate ?? dash.trend ?? null;
  console.log(`  attendance_dashboard keys: ${Object.keys(dash).join(', ')}${Array.isArray(trend) ? ` — trend points ${trend.length}` : ''}`);
}

/* -------------------------------------------------------------------------- */
/* Main                                                                        */
/* -------------------------------------------------------------------------- */

async function main() {
  const ctx = await loadContext();
  const sid = ctx.schoolId;
  console.log(`Attendance for ${ctx.school.code} (${ctx.school.name}), up to ${AS_OF}${DRY ? ' — DRY RUN' : ''}`);
  const before = await outboxCounts(sid);
  console.log(`  deliveries before: ${JSON.stringify(before)}`);

  const principalStaff = ctx.staff.find((s) => s.profile_id === ctx.logins.principal);
  const deepa = ctx.staff.find((s) => s.profile_id === ctx.logins.teacher);
  const staffIds = {
    principal: principalStaff.id,
    deepa: deepa.id,
    withLogin: new Set(ctx.staff.filter((s) => s.profile_id).map((s) => s.id)),
  };
  const profileByStaff = new Map(ctx.staff.map((s) => [s.id, s.profile_id]));
  const profileOfStaff = (id) => (id ? profileByStaff.get(id) ?? null : null);

  await ensureWorkingDays(sid);
  const cohorts = chooseCohorts(ctx);
  const leaves = await ensureLeaveRequests(ctx, cohorts, staffIds);

  const plans = {};
  banner('register plan');
  for (const key of ['current', 'past']) {
    plans[key] = buildRegister(ctx, key, cohorts[key], leaves[key], staffIds, profileOfStaff);
    summarise(ctx[key].name, plans[key].rows, ctx[key], cohorts[key]);
  }

  const outcome = {};
  outcome.current = await ensureAttendance(ctx, 'current', plans.current);
  if (outcome.current !== 'no-partitions') await ensureBiometric(ctx, plans.current.devicePlan);
  outcome.past = await ensureAttendance(ctx, 'past', plans.past);

  await refreshRollup(ctx);
  if (!DRY) await verify(ctx);

  banner('done');
  const after = await outboxCounts(sid);
  console.log(`  deliveries after:  ${JSON.stringify(after)}`);
  for (const key of ['past', 'current']) {
    const n = await countFor('attendance', sid, (q) => q.eq('academic_session_id', ctx[key].session.id));
    console.log(`  ${ctx[key].name}: ${n} attendance rows (${outcome[key]})`);
  }
  if (outcome.past === 'no-partitions') {
    console.log("  2025-2026 register NOT written — create its partitions (see above) and re-run.");
  }
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
