/**
 * Stage 50 — the admissions funnel, the front office, student welfare and the
 * student record, for a school that has been running for two years.
 *
 *   admissions   2026-2027 intake: ~120 enquiries from December 2025 to October
 *                2026. The 34 children core admitted as new students arrive as
 *                confirmed enquiries linked to their rows (`student_id`), each
 *                with its stage history, papers, fees, marks and follow-ups; the
 *                rest are spread over the four stages, lost, declined,
 *                waitlisted and in progress. Settings, age criteria, the
 *                entrance-test setup, application fees (collected as applicant
 *                receipts) and sibling / staff-parent flags come with it.
 *   frontoffice  visitors and visit logs (both years, busier lately), gate
 *                passes with approvals, call / counter / courier enquiries, the
 *                blacklist.
 *   discipline   incident types, 25 incidents with students and actions, three
 *                counselling cases with sessions and follow-ups.
 *   health       medicine stock, ~150 nurse visits with medicines given, the
 *                annual check-up for both years, immunisations (pre-primary).
 *   records      document checklists and documents, letters/certificates
 *                issued through the register, notes, conduct incidents,
 *                external siblings.
 *   family       sibling and staff-parent matching run the app's way
 *                (`recheck_student_family` as the principal), then decisions.
 *
 * Nothing here sends anything: every write is a plain table write or a
 * database RPC, none of which queue a message. The app's own notifiers are
 * server actions and are never called.
 *
 * Re-runnable. Admissions resumes per enquiry (each carries a seed key); every
 * other section skips once its rows exist. `RESET=frontoffice,discipline,...`
 * deletes that section's own rows in this school first. `ONLY=admissions,...`
 * runs a subset.
 *
 *   node scripts/seed-running-school/50-admissions-frontoffice.mjs
 */
import {
  AS_OF,
  SCHOOL_CODE,
  addDays,
  banner,
  db,
  eachDay,
  istTimestamp,
  loadContext,
  rng,
  selectAll,
  signOutHere,
  signedIn,
  weekday,
  near,
} from './lib.mjs';

const SEED = 'rs50';
/** Anything a trigger stamped with `now()` is newer than every date this seed writes. */
const FRESH = `${addDays(AS_OF, 1)}T00:00:00Z`;
const list = (v) => (v ?? '').split(',').map((s) => s.trim()).filter(Boolean);
const ONLY = list(process.env.ONLY);
const RESET = list(process.env.RESET);
const STOP_AFTER = Number(process.env.STOP_AFTER ?? 0);
const wanted = (k) => !ONLY.length || ONLY.includes(k);

/* -------------------------------------------------------------------------- */
/* Plumbing                                                                    */
/* -------------------------------------------------------------------------- */

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** One PostgREST call, retried once on a timeout or a dropped connection. */
async function run(label, build) {
  for (let attempt = 0; ; attempt++) {
    let res;
    try {
      res = await build();
    } catch (e) {
      res = { error: { message: String(e?.message ?? e) } };
    }
    if (!res.error) return res.data;
    const msg = res.error.message ?? '';
    if (attempt === 0 && /timeout|canceling statement|fetch failed|ECONNRESET|socket|50[234]|gateway/i.test(msg)) {
      await sleep(2500);
      continue;
    }
    throw new Error(`✗ ${label}: ${msg}${res.error.details ? ` — ${res.error.details}` : ''}${res.error.hint ? ` (${res.error.hint})` : ''}`);
  }
}

async function insertRows(label, table, rows, { chunk = 400, select = null } = {}) {
  const out = [];
  for (let i = 0; i < rows.length; i += chunk) {
    const part = rows.slice(i, i + chunk);
    const data = await run(`${label} [${i}..${i + part.length}]`, () => {
      const q = db.from(table).insert(part);
      return select ? q.select(select) : q;
    });
    if (data) out.push(...data);
  }
  return out;
}

async function count(table, sid, extra = (q) => q) {
  const r = await extra(db.from(table).select('*', { count: 'exact', head: true }).eq('school_id', sid));
  if (r.error) throw new Error(`count ${table}: ${r.error.message}`);
  return r.count ?? 0;
}

const pad = (n, w) => String(n).padStart(w, '0');
const ts = (d, hhmm) => istTimestamp(d, hhmm);
const clock = (R, from, to) => `${pad(R.int(from, to), 2)}:${pad(R.int(0, 11) * 5, 2)}`;
const addMin = (iso, m) => new Date(new Date(iso).getTime() + m * 60000).toISOString();
const istDate = (iso) => new Date(new Date(iso).getTime() + 330 * 60000).toISOString().slice(0, 10);
const daysBetween = (a, b) => Math.round((new Date(`${b}T00:00:00Z`) - new Date(`${a}T00:00:00Z`)) / 86400000);
const fmtDate = (d) => new Date(`${d}T00:00:00Z`).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' });
const ageOn = (dob, d) => daysBetween(dob, d) / 365.25;

function weighted(R, pairs) {
  const total = pairs.reduce((a, [, w]) => a + w, 0);
  let x = R() * total;
  for (const [v, w] of pairs) {
    x -= w;
    if (x < 0) return v;
  }
  return pairs[pairs.length - 1][0];
}

const CLASSES = ['Nursery', 'LKG', 'UKG', 'Grade 1', 'Grade 2', 'Grade 3', 'Grade 4', 'Grade 5', 'Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10'];
const PRE = ['Nursery', 'LKG', 'UKG'];
const GRADES = CLASSES.slice(3);
const classIdx = (n) => CLASSES.indexOf(n);
const STAGES = ['enquiry', 'application', 'evaluation', 'confirmation'];

/* -------------------------------------------------------------------------- */
/* Context                                                                     */
/* -------------------------------------------------------------------------- */

async function context() {
  const ctx = await loadContext();
  const sid = ctx.schoolId;

  // The parts of each student row the stage needs beyond what core exposes.
  const extra = await selectAll('student details', () =>
    db.from('students').select('id, details, blood_group, religion').eq('school_id', sid).order('id'),
  );
  const byId = new Map(extra.map((x) => [x.id, x]));
  for (const y of [ctx.past, ctx.current]) {
    for (const s of y.students) Object.assign(s, byId.get(s.id) ?? {}, { year: y });
  }
  ctx.allStudents = [...ctx.past.students, ...ctx.current.students];
  ctx.studentById = new Map(ctx.allStudents.map((s) => [s.id, s]));

  ctx.staffBy = (first, last) => ctx.staff.find((s) => s.first_name === first && s.last_name === last);
  ctx.nurse = ctx.staffBy('Mary', 'Joseph');
  ctx.counsellor = ctx.staffBy('Shruti', 'Menon');
  ctx.departments = await run('departments', () => db.from('departments').select('id, name').eq('school_id', sid));
  ctx.deptId = (n) => ctx.departments.find((d) => d.name === n)?.id ?? null;

  // The office opens Monday to Saturday, vacations included (admissions run
  // through the summer); it shuts on public holidays.
  const closed = new Set();
  for (const h of [...ctx.past.holidays, ...ctx.current.holidays]) {
    if (h.holiday_type !== 'holiday') continue;
    for (const d of eachDay(h.start_date, h.end_date)) closed.add(d);
  }
  closed.add('2025-12-25');
  ctx.officeOpen = (d) => weekday(d) !== 0 && !closed.has(d);
  ctx.officeDay = (d) => {
    let x = d;
    while (!ctx.officeOpen(x)) x = addDays(x, 1);
    return x;
  };
  ctx.officeDayBack = (d) => {
    let x = d;
    while (!ctx.officeOpen(x)) x = addDays(x, -1);
    return x;
  };
  ctx.yearOf = (d) => (d <= ctx.past.end ? ctx.past : ctx.current);
  ctx.presentOn = (s, d) =>
    (!s.date_of_admission || s.date_of_admission <= d) &&
    (!s.inactive_from || d <= s.inactive_from) &&
    d >= s.year.start &&
    d <= s.year.end;
  ctx.rollOn = (d) => ctx.yearOf(d).students.filter((s) => ctx.presentOn(s, d));
  ctx.sectionTeacher = (s) => {
    const sec = s.year.sections.find((x) => x.id === s.section_id);
    return sec?.class_teacher_id ? ctx.staff.find((t) => t.id === sec.class_teacher_id) : null;
  };
  return ctx;
}

const fullName = (s) => `${s.first_name} ${s.last_name}`;
const staffName = (s) => (s ? `${s.first_name} ${s.last_name}` : null);

/* -------------------------------------------------------------------------- */
/* People for the applicants who never became students                         */
/* -------------------------------------------------------------------------- */

const COMMUNITY = [
  {
    w: 0.8,
    religion: 'Hindu',
    surnames: ['Gowda', 'Hegde', 'Shetty', 'Bhat', 'Kamath', 'Rao', 'Murthy', 'Kulkarni', 'Shenoy', 'Prasad', 'Naik', 'Patil', 'Reddy', 'Naidu', 'Iyer', 'Krishnan', 'Nair', 'Menon', 'Sharma', 'Gupta', 'Verma', 'Agarwal', 'Mishra', 'Desai', 'Joshi', 'Banerjee', 'Patel', 'Mehta', 'Hiremath', 'Srinivasan'],
    tongues: ['Kannada', 'Kannada', 'Kannada', 'Telugu', 'Tamil', 'Malayalam', 'Hindi', 'Hindi', 'Marathi', 'Gujarati'],
    boys: ['Aarav', 'Vihaan', 'Advait', 'Kabir', 'Rohan', 'Aditya', 'Arnav', 'Dhruv', 'Reyansh', 'Shaurya', 'Atharv', 'Ishaan', 'Arjun', 'Vivaan', 'Rudra', 'Yash', 'Pranav', 'Siddharth', 'Nikhil', 'Varun', 'Tejas', 'Manav', 'Aryan', 'Samarth', 'Vedant', 'Rishi', 'Darshan', 'Anirudh', 'Shreyas', 'Yuvan', 'Hrishikesh', 'Neil'],
    girls: ['Diya', 'Ananya', 'Ishita', 'Meera', 'Saanvi', 'Riya', 'Tara', 'Kiara', 'Navya', 'Anvi', 'Aadhya', 'Aarohi', 'Avni', 'Bhavya', 'Charvi', 'Esha', 'Gauri', 'Harini', 'Ira', 'Kavya', 'Nandini', 'Prisha', 'Rhea', 'Sanjana', 'Shreya', 'Tanvi', 'Aditi', 'Amrutha', 'Disha', 'Keerthi', 'Nisha', 'Pallavi', 'Sahana', 'Vibha', 'Ishani', 'Mahika'],
    fathers: ['Rajesh', 'Suresh', 'Mahesh', 'Venkatesh', 'Prakash', 'Anil', 'Sunil', 'Vijay', 'Sanjay', 'Deepak', 'Ravi', 'Srinivas', 'Naveen', 'Harish', 'Girish', 'Sandeep', 'Arun', 'Kiran', 'Praveen', 'Satish', 'Rakesh', 'Mohan', 'Murali', 'Raghavendra', 'Nagaraj', 'Sudhir', 'Ajay', 'Vikram', 'Pradeep', 'Abhishek', 'Chetan', 'Manjunath'],
    mothers: ['Lakshmi', 'Priya', 'Anitha', 'Kavitha', 'Shilpa', 'Swathi', 'Vidya', 'Divya', 'Shobha', 'Asha', 'Geetha', 'Sowmya', 'Bhavana', 'Pooja', 'Archana', 'Smitha', 'Jyothi', 'Rashmi', 'Veena', 'Deepika', 'Sushma', 'Ranjitha', 'Megha'],
  },
  {
    w: 0.12,
    religion: 'Muslim',
    surnames: ['Khan', 'Sheikh', 'Ahmed', 'Siddiqui', 'Pasha', 'Syed', 'Ansari', 'Qureshi'],
    tongues: ['Urdu', 'Urdu', 'Hindi'],
    boys: ['Ayaan', 'Zaid', 'Rayyan', 'Faizan', 'Arham', 'Rehan', 'Sameer', 'Aman', 'Adnan', 'Huzaifa'],
    girls: ['Zara', 'Inaya', 'Sana', 'Fatima', 'Alina', 'Mariam', 'Hiba', 'Nida', 'Zoya', 'Iqra'],
    fathers: ['Imran', 'Salim', 'Javed', 'Asif', 'Irfan', 'Rizwan', 'Shakeel', 'Nadeem', 'Arif', 'Mushtaq'],
    mothers: ['Ayesha', 'Farah', 'Nazia', 'Shabana', 'Rukhsar', 'Sameena', 'Heena', 'Tabassum'],
  },
  {
    w: 0.08,
    religion: 'Christian',
    surnames: ["D'Souza", 'Fernandes', 'Pereira', 'Mathew', 'Rodrigues', 'Lobo', 'Pinto', 'Thomas'],
    tongues: ['Konkani', 'Malayalam', 'English', 'Tamil'],
    boys: ['Aaron', 'Joel', 'Ryan', 'Ethan', 'Jason', 'Daniel', 'Kevin', 'Samuel', 'Nathan'],
    girls: ['Angel', 'Sarah', 'Grace', 'Rachel', 'Diana', 'Joanna', 'Hannah', 'Christina'],
    fathers: ['Joseph', 'Anthony', 'Francis', 'George', 'Wilson', 'Peter', 'Stephen'],
    mothers: ['Mary', 'Anita', 'Grace', 'Jessica', 'Priscilla', 'Sheela', 'Gloria'],
  },
];

const LOCALITIES = [
  ['Jayanagar 4th Block', '560041'], ['JP Nagar 6th Phase', '560078'], ['BTM Layout 1st Stage', '560068'],
  ['HSR Layout Sector 6', '560102'], ['Koramangala 3rd Block', '560034'], ['Banashankari 3rd Stage', '560085'],
  ['Basavanagudi', '560004'], ['Kumaraswamy Layout', '560078'], ['Uttarahalli', '560061'], ['Bannerghatta Road', '560076'],
  ['Arekere', '560076'], ['Hulimavu', '560076'], ['Puttenahalli', '560078'], ['Padmanabhanagar', '560070'],
  ['Konanakunte', '560062'], ['Electronic City Phase 1', '560100'], ['Begur', '560068'], ['Gottigere', '560083'],
  ['Kanakapura Road', '560062'], ['Bommanahalli', '560068'],
];
const PRESCHOOLS = ['Kidzee, JP Nagar', 'EuroKids, Banashankari', 'Little Elly, HSR Layout', 'Podar Jumbo Kids, BTM Layout', 'Bachpan Play School, Uttarahalli', 'Firstcry Intellitots, Arekere', 'Tiny Tots Montessori, Jayanagar', 'Shemrock Kinder, Begur'];
const SCHOOLS = ['Sri Vidya Mandir, Mysuru', 'Green Valley Public School, Hubballi', "St. Mary's Convent School, Chennai", 'Sunrise International School, Pune', 'Vidya Bharathi School, Hyderabad', 'Kendriya Vidyalaya, Malleswaram', 'National English School, Mangaluru', 'Sri Krishna Vidyalaya, Tumakuru', 'Delhi Public School, Ghaziabad', 'Carmel Convent, Kochi', 'Little Flower Public School, Bengaluru', 'Indian Public School, Dubai'];

const TONGUE_OF = {
  Gowda: 'Kannada', Hegde: 'Kannada', Shetty: 'Tulu', Bhat: 'Kannada', Kamath: 'Konkani', Rao: 'Kannada', Murthy: 'Kannada', Kulkarni: 'Kannada',
  Shenoy: 'Konkani', Prasad: 'Kannada', Naik: 'Kannada', Patil: 'Kannada', Hiremath: 'Kannada', Reddy: 'Telugu', Naidu: 'Telugu', Iyer: 'Tamil',
  Krishnan: 'Tamil', Srinivasan: 'Tamil', Nair: 'Malayalam', Menon: 'Malayalam', Sharma: 'Hindi', Gupta: 'Hindi', Verma: 'Hindi', Agarwal: 'Hindi',
  Mishra: 'Hindi', Desai: 'Marathi', Joshi: 'Marathi', Banerjee: 'Bengali', Patel: 'Gujarati', Mehta: 'Gujarati',
};
const ordinal = (n) => `${n}${n % 100 >= 11 && n % 100 <= 13 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th'}`;

/**
 * Families who enquired and never joined. Their phones, emails and parent
 * names must not collide with a family already here, or the sibling matcher
 * would (rightly) call them siblings of somebody.
 */
function makeApplicants(R, ctx) {
  const usedPhones = new Set();
  const usedEmails = new Set();
  const usedNames = new Set();
  for (const s of ctx.allStudents) {
    const d = s.details ?? {};
    for (const p of [s.phone, s.guardian_phone, d.father_mobile, d.mother_mobile]) if (p) usedPhones.add(p);
    for (const e of [s.email, d.father_email, d.mother_email]) if (e) usedEmails.add(e.toLowerCase());
    for (const n of [s.father_name, s.mother_name, s.guardian_name]) if (n) usedNames.add(n.toLowerCase());
  }
  for (const s of ctx.staff) {
    if (s.phone) usedPhones.add(s.phone);
    if (s.email) usedEmails.add(s.email.toLowerCase());
    usedNames.add(`${s.first_name} ${s.last_name}`.toLowerCase());
  }
  const fresh = (set, make) => {
    for (;;) {
      const v = make();
      if (!set.has(v.toLowerCase())) {
        set.add(v.toLowerCase());
        return v;
      }
    }
  };
  const phone = () => fresh(usedPhones, () => `+91 ${R.pick(['98', '99', '97', '96', '94', '90', '88', '81', '70', '63'])}${R.int(10000000, 99999999)}`);
  const slug = (n) => n.toLowerCase().replace(/[^a-z ]/g, '').replace(' ', '.');
  return (gender) => {
    const c = weighted(R, COMMUNITY.map((x) => [x, x.w]));
    const surname = R.pick(c.surnames);
    const father = fresh(usedNames, () => `${R.pick(c.fathers)} ${surname}`);
    const mother = fresh(usedNames, () => `${R.pick(c.mothers)} ${surname}`);
    const [locality, pincode] = R.pick(LOCALITIES);
    return {
      first: R.pick(gender === 'M' ? c.boys : c.girls),
      last: surname,
      religion: c.religion,
      tongue: c.religion === 'Hindu' ? TONGUE_OF[surname] ?? 'Kannada' : R.pick(c.tongues),
      father,
      mother,
      fatherPhone: phone(),
      motherPhone: phone(),
      fatherEmail: fresh(usedEmails, () => `${slug(father)}${R.int(1, 98)}@gmail.com`),
      motherEmail: R.chance(0.6) ? fresh(usedEmails, () => `${slug(mother)}${R.int(1, 98)}@gmail.com`) : null,
      address: `#${R.int(3, 460)}, ${ordinal(R.int(1, 18))} Cross, ${ordinal(R.int(1, 12))} Main, ${locality}, Bengaluru ${pincode}`,
      locality,
      pincode,
      phone,
    };
  };
}

/* ========================================================================== */
/* 1. ADMISSIONS                                                               */
/* ========================================================================== */

const ADMISSION_DOCS = [
  ['Birth Certificate', true, []],
  ['Aadhaar Card (Child)', true, []],
  ['Passport-size Photographs', true, []],
  ["Parents' Aadhaar / ID Proof", true, []],
  ['Address Proof', true, []],
  ['Transfer Certificate', true, GRADES],
  ['Previous Report Card', true, GRADES],
  ['Immunization Card', false, PRE],
  ['Caste / Category Certificate', false, []],
];
const STUDENT_DOC_TYPES = [
  ['Medical Fitness Certificate', false, []],
  ['Transport Consent Form', false, []],
  ['Photo & Media Consent', true, []],
  ['Code of Conduct Undertaking', false, ['Grade 6', 'Grade 7', 'Grade 8', 'Grade 9', 'Grade 10']],
];

const PAPERS = (cls) => {
  const k = classIdx(cls);
  if (k <= 4) return [['English', 25, 10, '30 min'], ['Mathematics', 25, 10, '30 min'], ['Oral & General Awareness', 25, 10, '15 min']];
  if (k <= 7) return [['English', 40, 14, '45 min'], ['Mathematics', 40, 14, '45 min'], ['EVS', 20, 7, '30 min']];
  return [['English', 50, 18, '60 min'], ['Mathematics', 50, 18, '60 min'], ['Science', 50, 18, '60 min']];
};
const TESTED = GRADES.filter((c) => c !== 'Grade 10');
const APP_FEES = [
  { name: 'Application Form & Prospectus', amount: 750, stage: 'application', classes: null },
  { name: 'Entrance Assessment Fee', amount: 500, stage: 'evaluation', classes: TESTED },
];

const SOURCES = [['walk-in', 34], ['website', 20], ['referral', 15], ['phone', 15], ['social-media', 10], ['advertisement', 6]];

async function admissionSetup(ctx) {
  const sid = ctx.schoolId;
  const cur = ctx.current;
  banner('admissions — settings and setup');

  // Settings: touch only what this stage owns. The counters on this row
  // (receipt_next in particular) may already be in use by the fee module.
  const existing = await run('admission settings', () => db.from('admission_settings').select('school_id, options').eq('school_id', sid).maybeSingle());
  const patch = {
    portal_enabled: false,
    skipped_stages: [],
    validations: {},
    entry_stages: ['enquiry', 'application'],
    direct_entry_enabled: true,
    options: { ...(existing?.options ?? {}), age_mode: 'dob', age_criteria: true, enable_siblings: true, enable_staff_children: true },
  };
  if (!existing) {
    const r = await db.from('admission_settings').insert({ school_id: sid, ...patch });
    if (r.error && r.error.code !== '23505') throw new Error(`✗ admission settings: ${r.error.message}`);
  }
  await run('admission settings', () => db.from('admission_settings').update(patch).eq('school_id', sid));

  // Age criteria, by date of birth, for the entry classes.
  const age = [];
  for (const name of ['Nursery', 'LKG', 'UKG', 'Grade 1']) {
    const k = classIdx(name);
    const c = cur.classes.find((x) => x.name === name);
    age.push({ school_id: sid, class_id: c.id, dob_from: `${2022 - k}-06-01`, dob_to: `${2023 - k}-08-31`, created_at: '2025-11-20T05:30:00Z' });
  }
  await run('age criteria', () => db.from('admission_age_criteria').upsert(age, { onConflict: 'school_id,class_id' }));

  // The papers the office collects, and the student-file-only list beside it.
  await run('admission documents', () =>
    db.from('admission_documents').upsert(
      ADMISSION_DOCS.map(([name, req, cls], i) => ({ school_id: sid, name, is_required: req, class_names: cls, sort_order: i + 1, created_at: '2025-11-20T05:40:00Z' })),
      { onConflict: 'school_id,name' },
    ),
  );
  await run('student document types', () =>
    db.from('student_document_types').upsert(
      STUDENT_DOC_TYPES.map(([name, req, cls], i) => ({ school_id: sid, name, is_required: req, class_names: cls, sort_order: i + 1, created_at: '2025-11-20T05:45:00Z' })),
      { onConflict: 'school_id,name' },
    ),
  );

  // Entrance assessment: papers and pass rules for every class that tests.
  const subjects = [];
  for (const cls of TESTED) {
    const c = cur.classes.find((x) => x.name === cls);
    PAPERS(cls).forEach(([name, max, passM, dur], i) =>
      subjects.push({ school_id: sid, class_name: cls, class_id: c.id, subject_name: name, max_marks: max, pass_marks: passM, duration: dur, sort_order: i + 1, created_at: '2025-11-22T06:00:00Z' }),
    );
  }
  await run('exam subjects', () => db.from('admission_exam_subjects').upsert(subjects, { onConflict: 'school_id,class_name,subject_name' }));
  const rules = await run('exam rules', () => db.from('admission_exam_rules').select('class_name').eq('school_id', sid));
  const missingRules = TESTED.filter((c) => !rules.some((r) => r.class_name === c)).map((cls) => ({
    school_id: sid,
    class_name: cls,
    pass_percent: 40,
    require_each_subject: classIdx(cls) >= 8,
  }));
  if (missingRules.length) await insertRows('exam rules', 'admission_exam_rules', missingRules);

  // Application fees, the classes they apply to, the receipt that prints them.
  const fees = await run('application fees', () => db.from('application_fees').select('id, name, amount, collect_at_stage').eq('school_id', sid).eq('academic_session_id', cur.session.id));
  for (const f of APP_FEES) {
    if (fees.some((x) => x.name === f.name)) continue;
    const [row] = await insertRows('application fee', 'application_fees', [
      { school_id: sid, academic_session_id: cur.session.id, name: f.name, amount: f.amount, collect_at_stage: f.stage, payment_mode: 'offline', created_at: '2025-11-22T06:30:00Z' },
    ], { select: 'id, name, amount, collect_at_stage' });
    fees.push(row);
  }
  for (const f of APP_FEES) {
    const fee = fees.find((x) => x.name === f.name);
    f.id = fee.id;
    if (f.classes) {
      await run('fee classes', () =>
        db.from('application_fee_classes').upsert(
          f.classes.map((cls) => ({ school_id: sid, application_fee_id: fee.id, class_id: cur.classes.find((c) => c.name === cls).id, academic_session_id: cur.session.id })),
          { onConflict: 'application_fee_id,class_id' },
        ),
      );
    }
  }
  const receipt = await run('receipt design', () => db.from('document_templates').select('id, name').eq('school_id', sid).eq('kind', 'admission_receipt').eq('is_active', true).order('name').limit(1));
  if (receipt.length) {
    const linked = await run('receipt links', () => db.from('document_template_application_fees').select('application_fee_id').eq('school_id', sid).eq('template_id', receipt[0].id));
    const rows = APP_FEES.filter((f) => !linked.some((l) => l.application_fee_id === f.id)).map((f) => ({ school_id: sid, template_id: receipt[0].id, application_fee_id: f.id }));
    if (rows.length) await insertRows('receipt links', 'document_template_application_fees', rows);
  }
  console.log(`· settings, age criteria (4), ${ADMISSION_DOCS.length} admission documents, ${subjects.length} test papers for ${TESTED.length} classes, ${APP_FEES.length} application fees`);
}

/* ---- the plan ---------------------------------------------------------------- */

const GENDER_WORD = { M: 'Male', F: 'Female' };
const ENQUIRY_CHATTER = [
  'Called the father; shared the fee structure and prospectus on WhatsApp.',
  'Parents visited for a campus tour with the front office.',
  'Mother asked about the bus route from {loc}; route and stop confirmed.',
  'Father wanted to know about the CBSE curriculum and class strength. Explained.',
  'Spoke to the mother. They are visiting two more schools this week.',
  'Sent the school brochure and the admission timeline by email.',
  'Grandfather came in to collect the prospectus.',
  'Parents asked about the day-care facility after school hours.',
];
const LOST_ENQUIRY = [
  'Parents chose a school closer to home. Closing the enquiry.',
  'Fee structure above their budget; family not proceeding.',
  'No response after three calls and a WhatsApp message. Closing.',
  'Family relocating to Chennai in June; admission not required.',
  'Opted for an ICSE school near their office.',
  'Needed school transport from Kanakapura Road beyond our last stop. Not proceeding.',
  'Child will continue in the current school this year.',
  'Parents wanted a residential school. Referred elsewhere.',
];
const LOST_APPLICATION = [
  'Form submitted but documents never came in. Three reminders sent. Closing.',
  'Parents withdrew the application — admission confirmed at another school.',
  'Father transferred to Hyderabad; application withdrawn.',
  'Did not pay the application fee despite reminders. Closing.',
];
const DECLINED = [
  'Offer made; parents declined — they joined a school nearer home.',
  'Offer lapsed: admission fee not paid by the deadline.',
  'Parents declined the seat after the fee discussion.',
  'Family decided to stay in Mysuru for one more year. Seat released.',
];
const WAITLIST = [
  'Placed on the waitlist; parents informed. Will call if a seat opens in the section.',
  'Waitlisted pending the transfer certificate from the current school.',
  'Waitlisted — transport not yet available to their layout; family deciding.',
  'Cleared the assessment; waitlisted as the preferred section is at its limit.',
];
const EVAL_REMARK_PASS = [
  'Reads fluently; comfortable with number work.',
  'Good conceptual understanding; handwriting needs work.',
  'Confident in the oral round; recommended.',
  'Strong in Mathematics; English writing average.',
  'Answered most questions independently. Suitable for the class.',
];
const EVAL_REMARK_FAIL = [
  'Struggled with grade-level reading. Not recommended this year.',
  'Below the pass mark in Mathematics and English.',
  'Could not complete the paper; foundational gaps observed.',
];

function chain(ctx, R, start, gaps) {
  // Office dates from `start`, each at least the given gap after the last.
  const out = [ctx.officeDay(start)];
  for (const g of gaps) out.push(ctx.officeDay(addDays(out[out.length - 1], g)));
  return out;
}

/**
 * Every enquiry as a timeline of steps. Dates first; timestamps come later,
 * strictly increasing within an enquiry.
 */
function planAdmissions(ctx) {
  const R = rng(`${SCHOOL_CODE}-${SEED}-admissions`);
  const cur = ctx.current;
  const fresh = cur.students.filter((s) => !s.promoted_from_id).sort((a, b) => a.admission_no.localeCompare(b.admission_no));
  const applicant = makeApplicants(R, ctx);
  const items = [];

  const docsFor = (cls, category) =>
    ADMISSION_DOCS.filter(([name, , classes]) => (!classes.length || classes.includes(cls)) && (name !== 'Caste / Category Certificate' || (category && category !== 'General'))).map(([n]) => n);

  /* ---- the 34 who became students ---- */
  for (const [i, s] of fresh.entries()) {
    const k = classIdx(s.class_name);
    const pre = k <= 2;
    const d = s.details ?? {};
    const older = cur.students.filter((o) => o.id !== s.id && o.phone === s.phone && o.promoted_from_id);
    const olderPast = ctx.past.students.filter((o) => o.phone === s.phone);
    const siblingRows = older.length ? older : olderPast.slice(0, 1);
    const doa = s.date_of_admission;
    const conf = ctx.officeDayBack(addDays(doa, -R.int(2, 9)));
    const evalD = ctx.officeDayBack(addDays(conf, -R.int(2, 8)));
    const app = ctx.officeDayBack(addDays(evalD, -R.int(pre ? 6 : 4, pre ? 26 : 15)));
    let created = ctx.officeDayBack(addDays(app, -R.int(1, pre ? 32 : 20)));
    if (created < '2025-12-01') created = ctx.officeDay('2025-12-01');
    const testD = TESTED.includes(s.class_name) ? (daysBetween(evalD, conf) >= 2 ? ctx.officeDay(addDays(evalD, 1)) : evalD) : null;
    const it = {
      key: `C${pad(i + 1, 2)}`,
      student: s,
      cls: s.class_name,
      first: s.first_name,
      last: s.last_name,
      gender: GENDER_WORD[s.gender] ?? null,
      dob: s.dob,
      father: s.father_name,
      mother: s.mother_name,
      phone: d.father_mobile ?? s.phone,
      email: d.father_email ?? s.email,
      address: [d.addr_line1, d.addr_line2, d.city, d.pincode].filter(Boolean).join(', '),
      details: {
        first_name: s.first_name, last_name: s.last_name, father_name: d.father_name, mother_name: d.mother_name,
        father_mobile: d.father_mobile, mother_mobile: d.mother_mobile, father_email: d.father_email, mother_email: d.mother_email,
        father_occupation: d.father_occupation, mother_occupation: d.mother_occupation, religion: s.religion, mother_tongue: d.mother_tongue,
        category: d.category, nationality: d.nationality ?? 'Indian', blood_group: s.blood_group, birth_place: d.birth_place,
      },
      previous: pre ? (k === 0 ? null : R.pick(PRESCHOOLS)) : R.pick(SCHOOLS),
      source: siblingRows.length ? 'walk-in' : weighted(R, SOURCES),
      notes: siblingRows.length ? `Younger sibling of ${fullName(siblingRows[0])} (${siblingRows[0].class_name}${siblingRows[0].section ? ` ${siblingRows[0].section}` : ''}).` : null,
      steps: [],
      siblings: siblingRows,
      docs: docsFor(s.class_name, d.category).map((name) => ({
        name,
        status: name === 'Transfer Certificate' && R.chance(0.25) ? 'soft_copy' : name === 'Immunization Card' && R.chance(0.2) ? 'pending' : name === 'Address Proof' && R.chance(0.08) ? 'pending' : 'collected',
      })),
      marks: testD ? { pass: true } : null,
      remark: testD ? R.pick(EVAL_REMARK_PASS) : pre ? 'Interaction with the child and parents. Settled well; recommended.' : null,
    };
    const loc = d.addr_line2 ?? 'their area';
    it.steps.push({ kind: 'create', date: created, stage: 'enquiry' });
    const f1 = ctx.officeDay(addDays(created, R.int(1, 3)));
    it.steps.push({ kind: 'followup', date: f1 < app ? f1 : created, stage: 'enquiry', remark: R.pick(ENQUIRY_CHATTER).replace('{loc}', loc), next: app });
    it.steps.push({ kind: 'stage', date: app, to: 'application' });
    if (it.siblings.length) it.steps.push({ kind: 'link', date: app });
    it.steps.push({ kind: 'docs', date: app });
    it.steps.push({ kind: 'fee', date: app, fee: 0 });
    it.steps.push({ kind: 'followup', date: app, stage: 'application', remark: it.docs.some((x) => x.status !== 'collected') ? 'Application received. Remaining documents promised by the parents.' : 'Application and all documents received at the counter.', next: evalD });
    it.steps.push({ kind: 'stage', date: evalD, to: 'evaluation' });
    if (testD) {
      it.steps.push({ kind: 'fee', date: evalD, fee: 1 });
      it.steps.push({ kind: 'followup', date: evalD, stage: 'evaluation', remark: `Entrance assessment fixed for ${fmtDate(testD)}, 9:30 AM. Father informed by phone.`, next: testD });
      it.steps.push({ kind: 'marks', date: testD });
    } else {
      it.steps.push({ kind: 'followup', date: evalD, stage: 'evaluation', remark: 'Interaction with the Principal held; child and parents met the class teacher.', next: conf });
      it.steps.push({ kind: 'remark', date: evalD });
    }
    it.steps.push({ kind: 'stage', date: conf, to: 'confirmation', outcome: 'shortlist' });
    it.steps.push({ kind: 'followup', date: conf, stage: 'confirmation', remark: `Offer letter shared. Admission fee to be paid by ${fmtDate(addDays(conf, 7))}.`, next: doa });
    it.steps.push({ kind: 'convert', date: doa });
    items.push(it);
  }

  /* ---- the rest of the funnel ---- */
  const MONTHS = [['2025-12', 13], ['2026-01', 16], ['2026-02', 13], ['2026-03', 9], ['2026-04', 6], ['2026-05', 6], ['2026-06', 7], ['2026-07', 5], ['2026-08', 4], ['2026-09', 3], ['2026-10', 4]];
  const dates = [];
  for (const [m, n] of MONTHS) {
    for (let j = 0; j < n; j++) {
      const last = m === '2026-10' ? 30 : 28;
      dates.push(ctx.officeDay(`${m}-${pad(R.int(1, last), 2)}`));
    }
  }
  dates.sort();
  const older = dates.filter((d) => d < '2026-05-01');
  const recent = dates.filter((d) => d >= '2026-05-01');
  const olderStates = R.shuffle([
    ...Array(20).fill('enq_lost'), ...Array(8).fill('app_lost'), ...Array(2).fill('eval_noshow'),
    ...Array(9).fill('rej_failed'), ...Array(11).fill('rej_declined'), ...Array(7).fill('waitlist'),
  ]);
  // Recent records: the ones that went cold first, then the live pipeline,
  // deepest stage earliest so each has time to have got there by AS_OF.
  const recentStates = [
    ...R.shuffle([...Array(6).fill('enq_lost'), ...Array(2).fill('app_lost')]),
    ...Array(3).fill('shortlist'), ...Array(6).fill('eval_active'), ...Array(4).fill('app_active'), ...Array(8).fill('enq_active'),
  ];
  const slots = [...older.map((d, i) => ({ date: d, state: olderStates[i] })), ...recent.map((d, i) => ({ date: d, state: recentStates[i] }))];

  // Special families: two staff wards, two younger siblings, one namesake.
  const vivek = ctx.staffBy('Vivek', 'Acharya');
  const karthik = ctx.staffBy('Karthik', 'Reddy');
  const sibPool = R.shuffle(cur.students.filter((s) => s.promoted_from_id && s.status === 'active' && classIdx(s.class_name) >= 4 && classIdx(s.class_name) <= 9));
  const special = {};
  const take = (pred) => slots.find((x) => !x.special && pred(x));
  const mark = (slot, tag) => {
    if (slot) {
      slot.special = tag;
      special[tag] = slot;
    }
  };
  mark(take((x) => x.state === 'shortlist'), 'staff_vivek');
  {
    const s = take((x) => x.state === 'eval_active');
    if (s) s.date = ctx.officeDay('2026-09-07');
    mark(s, 'staff_karthik');
  }
  mark(take((x) => x.state === 'rej_declined' && x.date >= '2026-01-15'), 'sibling_declined');
  mark(take((x) => x.state === 'eval_active'), 'sibling_active');
  mark(take((x) => x.state === 'waitlist'), 'namesake');
  slots.sort((a, b) => a.date.localeCompare(b.date));

  const classWeights = (date, state) => {
    const tested = ['rej_failed', 'eval_noshow'].includes(state);
    const early = date < '2026-04-01';
    return CLASSES.map((c, k) => {
      if (tested && k < 3) return [c, 0];
      if (c === 'Grade 10' && state !== 'enq_lost') return [c, 0];
      const w = early ? [34, 12, 5, 15, 5, 5, 4, 4, 5, 3, 3, 3, 1][k] : [8, 6, 4, 8, 6, 8, 8, 8, 10, 8, 8, 8, 2][k];
      return [c, w];
    });
  };

  slots.forEach((slot, i) => {
    let cls = weighted(R, classWeights(slot.date, slot.state));
    let gender = R.chance(0.5) ? 'M' : 'F';
    let fam = applicant(gender);
    let source = weighted(R, SOURCES);
    let notes = null;
    const links = [];
    const tag = slot.special;
    if (tag === 'staff_vivek' && vivek) {
      cls = 'Grade 4';
      gender = 'M';
      fam = { ...fam, first: 'Advait', last: 'Acharya', father: staffName(vivek), fatherPhone: vivek.phone, fatherEmail: vivek.email, religion: 'Hindu', tongue: 'Kannada' };
      slot.date = ctx.officeDay('2026-05-20');
      source = 'referral';
      notes = 'Staff ward — father joins the Science department in June.';
      links.push({ kind: 'staff_child', staff: vivek, relation: 'father', matched_on: ['mobile', 'father'], note: 'Father is our Science teacher (joined June 2026).' });
    } else if (tag === 'staff_karthik' && karthik) {
      cls = 'Nursery';
      gender = 'F';
      fam = { ...fam, first: 'Ishani', last: 'Reddy', father: staffName(karthik), fatherPhone: karthik.phone, fatherEmail: karthik.email, religion: 'Hindu', tongue: 'Telugu' };
      source = 'referral';
      notes = 'Staff ward. Daughter turned three in August; joining Nursery mid-year.';
      links.push({ kind: 'staff_child', staff: karthik, relation: 'father', matched_on: ['mobile', 'father'], note: 'Father teaches Mathematics (primary).' });
    } else if ((tag === 'sibling_declined' || tag === 'sibling_active') && sibPool.length) {
      const elder = sibPool.shift();
      const d = elder.details ?? {};
      cls = tag === 'sibling_declined' ? 'LKG' : 'Grade 5';
      fam = {
        ...fam,
        last: elder.last_name,
        first: R.pick(COMMUNITY[0][gender === 'M' ? 'boys' : 'girls']),
        father: elder.father_name,
        mother: elder.mother_name,
        fatherPhone: d.father_mobile ?? elder.phone,
        motherPhone: d.mother_mobile ?? null,
        fatherEmail: d.father_email ?? elder.email,
        motherEmail: d.mother_email ?? null,
        religion: elder.religion,
        tongue: d.mother_tongue ?? fam.tongue,
        address: [d.addr_line1, d.addr_line2, d.city, d.pincode].filter(Boolean).join(', '),
      };
      if (tag === 'sibling_active') fam.first = gender === 'M' ? 'Hrishikesh' : 'Mahika';
      source = 'walk-in';
      notes = `Elder sibling ${fullName(elder)} studies in ${elder.class_name} ${elder.section ?? ''}.`.replace(' .', '.');
      links.push({ kind: 'sibling', student: elder, matched_on: ['mobile', 'email', 'father', 'mother'], note: `Elder sibling in ${elder.class_name}.` });
    } else if (tag === 'namesake') {
      // Same father's name as a child already here, different family.
      const other = R.pick(cur.students.filter((s) => s.promoted_from_id && s.status === 'active' && COMMUNITY[0].surnames.includes(s.last_name)));
      fam = { ...fam, last: other.last_name, father: other.father_name, first: R.pick(COMMUNITY[0][gender === 'M' ? 'boys' : 'girls']) };
      cls = 'Grade 1';
      links.push({ kind: 'sibling', student: other, matched_on: ['father'], note: 'Different family — same father\'s name. Checked with the parent.', decision: 'rejected' });
    }

    const k = classIdx(cls);
    const pre = k <= 2;
    const tested = TESTED.includes(cls);
    const dob = addDays(`${2022 - k}-09-01`, R.int(0, 364));
    const it = {
      key: `O${pad(i + 1, 3)}`,
      cls,
      first: fam.first,
      last: fam.last,
      gender: GENDER_WORD[gender],
      dob: tag === 'staff_karthik' ? '2023-08-14' : dob,
      father: fam.father,
      mother: fam.mother,
      phone: fam.fatherPhone,
      email: fam.fatherEmail,
      address: fam.address,
      details: {
        first_name: fam.first, last_name: fam.last, father_name: fam.father, mother_name: fam.mother,
        father_mobile: fam.fatherPhone, mother_mobile: fam.motherPhone, father_email: fam.fatherEmail, mother_email: fam.motherEmail,
        religion: fam.religion, mother_tongue: fam.tongue, nationality: 'Indian',
      },
      previous: pre ? (k === 0 ? null : R.pick(PRESCHOOLS)) : R.pick(SCHOOLS),
      source,
      notes,
      steps: [],
      links,
      docs: docsFor(cls, null).map((name) => ({ name, status: 'collected' })),
      marks: null,
      remark: null,
      state: slot.state,
    };
    if (cls === 'Grade 10') it.notes = 'Mid-way Class X admission asked for.';
    const loc = fam.locality ?? 'their layout';
    const c = slot.date;
    const S = it.steps;
    const chatter = () => R.pick(ENQUIRY_CHATTER).replace('{loc}', loc);
    S.push({ kind: 'create', date: c, stage: 'enquiry' });
    const st = slot.state;

    if (st === 'enq_lost' || st === 'enq_active') {
      const f1 = ctx.officeDay(addDays(c, R.int(1, 3)));
      if (st === 'enq_active') {
        const nxt = f1 > AS_OF ? AS_OF : f1;
        S.push({ kind: 'followup', date: nxt, stage: 'enquiry', remark: chatter(), next: ctx.officeDayBack(addDays(nxt, R.int(3, 8)) > AS_OF ? AS_OF : addDays(nxt, R.int(3, 8))) });
        it.followUpDate = S[S.length - 1].next;
      } else {
        S.push({ kind: 'followup', date: f1, stage: 'enquiry', remark: chatter(), next: addDays(f1, R.int(4, 9)) });
        if (R.chance(0.5)) S.push({ kind: 'followup', date: ctx.officeDay(addDays(f1, R.int(5, 10))), stage: 'enquiry', remark: R.pick(['Called again; father busy, asked to call next week.', 'WhatsApp reminder sent about the application window.', 'Mother said they are still deciding.']), next: null });
        const lastD = S[S.length - 1].date;
        S.push({ kind: 'followup', date: ctx.officeDay(addDays(lastD, R.int(6, 18))), stage: 'enquiry', remark: cls === 'Grade 10' ? 'CBSE registration for Class X is closed; advised to continue in the current school.' : R.pick(LOST_ENQUIRY), next: null });
      }
    } else {
      const [, app, evalD, testD, conf, after] = chain(ctx, R, c, [R.int(2, 15), R.int(3, 12), R.int(1, 6), R.int(2, 7), R.int(6, 18)]);
      // Pull recent records back so the stage they are meant to be at is
      // reached by AS_OF.
      const needed = { app_lost: app, app_active: app, eval_noshow: evalD, eval_active: evalD, shortlist: conf, waitlist: conf, rej_failed: conf, rej_declined: after }[st];
      let shift = needed > AS_OF ? daysBetween(AS_OF, needed) + R.int(1, 4) : 0;
      const sh = (d) => (shift ? ctx.officeDayBack(addDays(d, -shift)) : d);
      if (shift) S[0].date = sh(c);
      const A = sh(app);
      const E = sh(evalD);
      const T = sh(testD);
      const C = sh(conf);
      const X = sh(after);
      S.push({ kind: 'followup', date: ctx.officeDayBack(addDays(A, -1)) > S[0].date ? ctx.officeDayBack(addDays(A, -1)) : S[0].date, stage: 'enquiry', remark: chatter(), next: A });
      S.push({ kind: 'stage', date: A, to: 'application' });
      if (links.length) S.push({ kind: 'link', date: A });
      const lostApp = st === 'app_lost';
      const activeApp = st === 'app_active';
      it.docs = it.docs.map((d0) => ({
        ...d0,
        status: lostApp ? (R.chance(0.4) ? 'collected' : 'pending') : activeApp ? (R.chance(0.6) ? 'collected' : R.chance(0.5) ? 'soft_copy' : 'pending') : R.chance(0.9) ? 'collected' : 'soft_copy',
      }));
      S.push({ kind: 'docs', date: A });
      if (!(lostApp && R.chance(0.4)) && !(activeApp && R.chance(0.25))) S.push({ kind: 'fee', date: A, fee: 0 });
      if (lostApp) {
        S.push({ kind: 'followup', date: ctx.officeDay(addDays(A, R.int(4, 9))), stage: 'application', remark: 'Reminder: Aadhaar copy and address proof still pending.', next: addDays(A, 14) });
        S.push({ kind: 'followup', date: ctx.officeDay(addDays(A, R.int(15, 30))), stage: 'application', remark: R.pick(LOST_APPLICATION), next: null });
      } else if (activeApp) {
        const f = ctx.officeDay(addDays(A, R.int(1, 5)));
        const fd = f > AS_OF ? AS_OF : f;
        S.push({ kind: 'followup', date: fd, stage: 'application', remark: it.docs.some((x) => x.status !== 'collected') ? 'Asked the parents to bring the pending documents.' : 'Documents verified. Assessment date to be fixed.', next: fd });
        it.followUpDate = fd;
      } else {
        S.push({ kind: 'stage', date: E, to: 'evaluation' });
        if (tested) S.push({ kind: 'fee', date: E, fee: 1 });
        if (st === 'eval_noshow') {
          S.push({ kind: 'followup', date: E, stage: 'evaluation', remark: `Assessment fixed for ${fmtDate(T)}.`, next: T });
          S.push({ kind: 'followup', date: ctx.officeDay(addDays(T, 1)), stage: 'evaluation', remark: 'Did not turn up for the assessment; two calls unanswered. Closing.', next: null });
        } else if (st === 'eval_active') {
          const done = T <= AS_OF && R.chance(0.6);
          S.push({ kind: 'followup', date: E, stage: 'evaluation', remark: tested ? `Assessment fixed for ${fmtDate(T > AS_OF ? AS_OF : T)}, 9:30 AM.` : 'Interaction with the Principal to be scheduled.', next: T > AS_OF ? AS_OF : T });
          it.followUpDate = T > AS_OF ? AS_OF : T;
          if (tested && done) {
            it.marks = { pass: R.chance(0.75), partial: R.chance(0.3) };
            S.push({ kind: 'marks', date: T });
          } else if (!tested && T <= AS_OF) {
            it.remark = 'Interaction held; awaiting the Principal\'s decision.';
            S.push({ kind: 'remark', date: T });
          }
        } else {
          if (tested) {
            it.marks = { pass: st !== 'rej_failed' };
            S.push({ kind: 'followup', date: E, stage: 'evaluation', remark: `Assessment fixed for ${fmtDate(T)}, 9:30 AM. Informed by phone.`, next: T });
            S.push({ kind: 'marks', date: T });
          } else {
            it.remark = st === 'rej_failed' ? null : 'Interaction held with the child and parents.';
            if (it.remark) S.push({ kind: 'remark', date: T });
          }
          if (st === 'rej_failed') {
            S.push({ kind: 'stage', date: C, to: 'confirmation', outcome: 'rejected' });
            S.push({ kind: 'followup', date: C, stage: 'confirmation', remark: 'Did not clear the entrance assessment. Parents counselled; may reapply next year.', next: null });
          } else if (st === 'waitlist') {
            S.push({ kind: 'stage', date: C, to: 'confirmation', outcome: 'waitlist' });
            S.push({ kind: 'followup', date: C, stage: 'confirmation', remark: R.pick(WAITLIST), next: null });
          } else if (st === 'shortlist') {
            S.push({ kind: 'stage', date: C, to: 'confirmation', outcome: 'shortlist' });
            const f = ctx.officeDay(addDays(C, R.int(2, 6)));
            const fd = f > AS_OF ? AS_OF : f;
            S.push({ kind: 'followup', date: fd, stage: 'confirmation', remark: tag === 'staff_vivek' ? 'Offer issued with the staff-ward concession. Waiting for the TC from the previous school in Udupi.' : 'Offer letter shared; parents to pay the admission fee.', next: fd });
            it.followUpDate = fd;
          } else if (st === 'rej_declined') {
            S.push({ kind: 'stage', date: C, to: 'confirmation', outcome: 'shortlist' });
            S.push({ kind: 'followup', date: C, stage: 'confirmation', remark: `Offer letter shared. Admission fee due by ${fmtDate(addDays(C, 7))}.`, next: addDays(C, 7) });
            S.push({ kind: 'outcome', date: X, outcome: 'rejected' });
            S.push({ kind: 'followup', date: X, stage: 'confirmation', remark: tag === 'sibling_declined' ? 'Parents decided to keep the child at the current preschool for one more year. Seat released.' : R.pick(DECLINED), next: null });
          }
        }
      }
    }
    if (it.marks && !it.remark) it.remark = it.marks.pass ? R.pick(EVAL_REMARK_PASS) : R.pick(EVAL_REMARK_FAIL);
    items.push(it);
  });
  return items;
}

/* ---- running the plan ------------------------------------------------------ */

async function admissions(ctx) {
  const sid = ctx.schoolId;
  const cur = ctx.current;
  const L = ctx.logins;
  const items = planAdmissions(ctx);
  if (process.env.PLAN_ONLY) {
    const fin = {};
    const bad = [];
    for (const it of items) {
      const stages = it.steps.filter((s) => s.kind === 'stage');
      const last = stages.at(-1);
      const outcome = it.steps.some((s) => s.kind === 'convert') ? 'confirmed' : it.steps.filter((s) => s.outcome).at(-1)?.outcome ?? '-';
      const k = `${last?.to ?? 'enquiry'}/${outcome}`;
      fin[k] = (fin[k] ?? 0) + 1;
      for (const s of it.steps) {
        if (s.date > AS_OF || s.date < '2025-12-01' || (s.next && s.next > AS_OF)) bad.push(`${it.key} ${s.kind} ${s.date} ${s.next ?? ''}`);
      }
      const ds = it.steps.filter((s) => s.kind !== 'followup').map((s) => s.date);
      if (ds.some((d, i) => i && d < ds[i - 1])) bad.push(`${it.key} out of order ${ds.join(' ')}`);
    }
    console.log(items.length, fin, bad.slice(0, 20), bad.length);
    console.log(items.filter((i) => i.links?.length || i.siblings?.length).map((i) => `${i.key} ${i.first} ${i.last} ${i.cls} ${i.state ?? 'conv'} links:${(i.links ?? i.siblings).length}`));
    const byMonth = {};
    for (const it of items) byMonth[it.steps[0].date.slice(0, 7)] = (byMonth[it.steps[0].date.slice(0, 7)] ?? 0) + 1;
    console.log(byMonth);
    process.exit(0);
  }
  await admissionSetup(ctx);
  banner('admissions — enquiries');
  const R = rng(`${SCHOOL_CODE}-${SEED}-admission-times`);

  // Timestamps: office hours, strictly increasing within an enquiry.
  for (const it of items) {
    let prev = null;
    for (const [n, s] of it.steps.entries()) {
      let at = ts(s.date, n === 0 ? clock(R, 9, 15) : clock(R, 10, 16));
      if (prev && at <= prev) at = addMin(prev, R.int(15, 50));
      s.at = at;
      s.seq = n;
      prev = at;
    }
    it.createdAt = it.steps[0].at;
  }

  const subjects = await run('exam subjects', () => db.from('admission_exam_subjects').select('id, class_name, subject_name, max_marks, pass_marks').eq('school_id', sid));
  const docMaster = await run('docs master', () => db.from('admission_documents').select('id, name').eq('school_id', sid));
  const fees = APP_FEES;
  const feeRows = await run('fees', () => db.from('application_fees').select('id, name').eq('school_id', sid).eq('academic_session_id', cur.session.id));
  for (const f of fees) f.id = feeRows.find((x) => x.name === f.name)?.id;

  // What a previous run already did.
  const existing = await selectAll('my enquiries', () =>
    db.from('admission_enquiries').select('id, status, outcome, student_id, details').eq('school_id', sid).eq('academic_session_id', cur.session.id).order('created_at'),
  );
  const byKey = new Map(existing.filter((e) => e.details?.seed === SEED).map((e) => [e.details.seed_key, e]));
  const ids = [...byKey.values()].map((e) => e.id);
  const have = async (table, cols) => (ids.length ? await selectAll(table, () => db.from(table).select(cols).eq('school_id', sid).order('id')) : []);
  const haveDocs = new Set((await have('admission_enquiry_documents', 'id, enquiry_id')).map((r) => r.enquiry_id));
  const haveMarks = new Set((await have('admission_exam_marks', 'id, enquiry_id')).map((r) => r.enquiry_id));
  const haveLinks = new Set((await have('admission_family_links', 'id, enquiry_id, target_id')).map((r) => `${r.enquiry_id}:${r.target_id}`));
  const receipts = ids.length
    ? await selectAll('receipts', () => db.from('fee_receipts').select('id, enquiry_id, application_fee_id, receipt_no').eq('school_id', sid).not('enquiry_id', 'is', null).order('id'))
    : [];
  const haveFee = new Set(receipts.map((r) => `${r.enquiry_id}:${r.application_fee_id}`));
  let receiptSeq = Math.max(0, ...receipts.map((r) => Number(String(r.receipt_no ?? '').match(/APF-2026-27-(\d+)/)?.[1] ?? 0)));

  const events = items.flatMap((it) => it.steps.map((s) => ({ it, s }))).sort((a, b) => a.s.at.localeCompare(b.s.at) || a.s.seq - b.s.seq);

  const stamp = async (enquiryId, at, actor) =>
    run('stamp history', () => db.from('admission_enquiry_history').update({ created_at: at, actor }).eq('enquiry_id', enquiryId).gt('created_at', FRESH));

  let done = 0;
  let checkedClock = false;
  for (const { it, s } of events) {
    if (STOP_AFTER && done >= STOP_AFTER) break;
    const row = byKey.get(it.key);
    if (s.kind !== 'create' && !row) continue; // creation failed earlier; nothing to attach to
    switch (s.kind) {
      case 'create': {
        if (row) break;
        const ins = await run(`enquiry ${it.key}`, () =>
          db
            .from('admission_enquiries')
            .insert({
              school_id: sid,
              academic_session_id: cur.session.id,
              student_name: `${it.first} ${it.last}`,
              parent_name: it.father,
              phone: it.phone,
              email: it.email,
              class_applied: it.cls,
              source: it.source,
              status: s.stage,
              dob: it.dob,
              gender: it.gender,
              address: it.address || null,
              previous_school: it.previous,
              follow_up_date: it.followUpDate ?? null,
              notes: it.notes,
              details: { ...it.details, seed: SEED, seed_key: it.key },
              created_at: s.at,
            })
            .select('id, status, outcome, student_id, details, enquiry_no')
            .single(),
        );
        byKey.set(it.key, ins);
        if (!checkedClock) {
          const h = await run('history clock', () => db.from('admission_enquiry_history').select('created_at').eq('enquiry_id', ins.id));
          if (!h.length || h.some((x) => x.created_at <= FRESH)) throw new Error('History rows are not newer than FRESH — the backdating filter would miss them.');
          checkedClock = true;
        }
        await stamp(ins.id, s.at, L.frontdesk);
        break;
      }
      case 'stage': {
        if (STAGES.indexOf(row.status) >= STAGES.indexOf(s.to)) break;
        const patch = { status: s.to };
        if (s.outcome) patch.outcome = s.outcome;
        const upd = await run(`stage ${it.key} → ${s.to}`, () => db.from('admission_enquiries').update(patch).eq('id', row.id).select('status, outcome').single());
        Object.assign(row, upd);
        await stamp(row.id, s.at, s.to === 'confirmation' ? L.principal : L.frontdesk);
        break;
      }
      case 'outcome': {
        if (row.outcome === s.outcome) break;
        await run(`outcome ${it.key}`, () => db.from('admission_enquiries').update({ outcome: s.outcome }).eq('id', row.id));
        row.outcome = s.outcome;
        await stamp(row.id, s.at, L.principal);
        break;
      }
      case 'docs': {
        if (haveDocs.has(row.id)) break;
        const rows = it.docs.map((d) => ({
          school_id: sid,
          enquiry_id: row.id,
          document_id: docMaster.find((m) => m.name === d.name)?.id ?? null,
          name: d.name,
          status: d.status,
          updated_at: s.at,
        }));
        await insertRows(`docs ${it.key}`, 'admission_enquiry_documents', rows);
        haveDocs.add(row.id);
        await stamp(row.id, s.at, L.frontdesk);
        break;
      }
      case 'fee': {
        const fee = fees[s.fee];
        if (!fee?.id || haveFee.has(`${row.id}:${fee.id}`)) break;
        const mode = weighted(R, [['cash', 48], ['online', 36], ['card', 12], ['qr', 4]]);
        const at = addMin(s.at, R.int(5, 40));
        await insertRows(`fee ${it.key}`, 'fee_receipts', [
          {
            school_id: sid,
            enquiry_id: row.id,
            academic_session_id: cur.session.id,
            class_id: cur.classes.find((c) => c.name === it.cls)?.id ?? null,
            application_fee_id: fee.id,
            fee_for: fee.name,
            amount: fee.amount,
            payment_mode: mode,
            reference_no: mode === 'online' ? `UPI ${R.int(400000, 699999)}${R.int(100000, 999999)}` : mode === 'card' ? `POS ${R.int(100000, 999999)}` : null,
            receipt_no: `APF-2026-27-${pad(++receiptSeq, 4)}`,
            paid_on: istDate(at),
            created_at: at,
            created_by: L.frontdesk,
          },
        ]);
        haveFee.add(`${row.id}:${fee.id}`);
        await stamp(row.id, at, L.frontdesk);
        break;
      }
      case 'link': {
        for (const l of it.links ?? (it.siblings ?? []).map((sb) => ({ kind: 'sibling', student: sb, matched_on: ['mobile', 'email', 'father', 'mother'], note: `Elder sibling in ${sb.class_name}.` }))) {
          const target = l.kind === 'sibling' ? l.student.id : l.staff.id;
          if (haveLinks.has(`${row.id}:${target}`)) continue;
          await insertRows(`family link ${it.key}`, 'admission_family_links', [
            {
              school_id: sid,
              enquiry_id: row.id,
              kind: l.kind,
              student_id: l.kind === 'sibling' ? target : null,
              staff_id: l.kind === 'staff_child' ? target : null,
              relation: l.relation ?? null,
              decision: l.decision ?? 'confirmed',
              matched_on: l.matched_on,
              note: l.note,
              decided_by: L.frontdesk,
              decided_at: s.at,
            },
          ]);
          haveLinks.add(`${row.id}:${target}`);
        }
        break;
      }
      case 'marks': {
        if (haveMarks.has(row.id)) break;
        const papers = subjects.filter((p) => p.class_name === it.cls);
        const rows = [];
        papers.forEach((p, n) => {
          if (it.marks.partial && n === papers.length - 1) return;
          const pct = it.marks.pass ? 0.55 + R() * 0.38 : 0.18 + R() * 0.2;
          rows.push({
            school_id: sid,
            enquiry_id: row.id,
            subject_id: p.id,
            marks_obtained: Math.min(Number(p.max_marks), Math.round(Number(p.max_marks) * pct * 2) / 2),
            is_absent: false,
            max_marks: p.max_marks,
            entered_by: L.principal,
            entered_at: s.at,
            updated_at: s.at,
          });
        });
        if (rows.length) await insertRows(`marks ${it.key}`, 'admission_exam_marks', rows);
        haveMarks.add(row.id);
      }
      // falls through: the evaluation remark is saved with the marks
      case 'remark': {
        if (!it.remark || row.details?.evaluation) break;
        const details = { ...row.details, evaluation: { remark: it.remark } };
        await run(`remark ${it.key}`, () => db.from('admission_enquiries').update({ details }).eq('id', row.id));
        row.details = details;
        await stamp(row.id, s.at, L.principal);
        break;
      }
      case 'convert': {
        if (row.student_id) break;
        const st = it.student;
        await run(`convert ${it.key}`, () =>
          db
            .from('admission_enquiries')
            .update({
              student_id: st.id,
              outcome: 'confirmed',
              admission_no: st.admission_no,
              section: st.section,
              date_of_admission: st.date_of_admission,
              notes: [it.notes, 'Admitted. Student record created and documents carried across.'].filter(Boolean).join(' '),
            })
            .eq('id', row.id),
        );
        row.student_id = st.id;
        row.outcome = 'confirmed';
        await stamp(row.id, s.at, L.principal);
        // What confirm_admission does with the papers: every row, as it stands.
        const docs = await run('enquiry docs', () => db.from('admission_enquiry_documents').select('document_id, name, status, file_url').eq('enquiry_id', row.id));
        if (docs.length) {
          await run(`carry docs ${it.key}`, () =>
            db.from('student_documents').upsert(
              docs.map((d) => ({ school_id: sid, student_id: st.id, document_id: d.document_id, name: d.name, status: d.status, file_url: d.file_url, created_at: s.at, updated_at: s.at })),
              { onConflict: 'student_id,name', ignoreDuplicates: true },
            ),
          );
        }
        // The sibling link the registrar confirmed became a student_siblings row.
        await run('date sibling links', () => db.from('student_siblings').update({ created_at: s.at }).eq('student_id', st.id).gt('created_at', FRESH));
        await run('date sibling links', () => db.from('student_siblings').update({ created_at: s.at }).eq('sibling_id', st.id).gt('created_at', FRESH));
        break;
      }
      default:
        break;
    }
    done++;
    if (done % 100 === 0) console.log(`  … ${done} / ${events.length} events`);
  }

  // Follow-ups: plain rows, no triggers — written in one go.
  const fuHave = new Set((await selectAll('followups', () => db.from('admission_enquiry_followups').select('id, enquiry_id').eq('school_id', sid).order('id'))).map((r) => r.enquiry_id));
  const fu = [];
  for (const it of items) {
    const row = byKey.get(it.key);
    if (!row || fuHave.has(row.id)) continue;
    for (const s of it.steps.filter((x) => x.kind === 'followup')) {
      fu.push({
        school_id: sid,
        enquiry_id: row.id,
        stage: s.stage,
        followed_on: s.date,
        next_followup_date: s.next && s.next <= AS_OF ? s.next : null,
        remark: s.remark,
        created_by: L.frontdesk,
        created_at: s.at,
      });
    }
  }
  if (fu.length && !STOP_AFTER) await insertRows('follow-ups', 'admission_enquiry_followups', fu);

  // The matchers stamp `matched_at` with today; the match was made when the record was.
  if (!STOP_AFTER) {
    for (const it of items) {
      const row = byKey.get(it.key);
      if (!row) continue;
      for (const t of ['admission_enquiry_siblings', 'admission_enquiry_staff_parents']) {
        await run(`date ${t}`, () => db.from(t).update({ matched_at: it.createdAt }).eq('enquiry_id', row.id).gt('matched_at', FRESH));
      }
    }
  }
  console.log(`✓ ${byKey.size} enquiries, ${done} events applied, ${fu.length} follow-ups, ${receiptSeq} application-fee receipts`);
}

/* ========================================================================== */
/* 2. FRONT OFFICE                                                             */
/* ========================================================================== */

const VENDORS = [
  ['Manjunath K', 'Sri Lakshmi Stationers', 'Stationery delivery', 'Administration'],
  ['Ravi Kumar', 'Eureka Forbes service', 'RO water purifier service', 'Support Services'],
  ['Imran Pasha', 'Pest control contractor', 'Quarterly pest control', 'Support Services'],
  ['Suresh B', 'BESCOM', 'Electricity meter reading', 'Administration'],
  ['Naveen R', 'Sapna Book House', 'Textbook and notebook supply', 'Administration'],
  ['Girish H', 'Bengaluru Uniforms', 'Uniform fitting and delivery', 'Administration'],
  ['Venkatesh M', 'Fire & safety services', 'Fire extinguisher refilling', 'Support Services'],
  ['Syed Akbar', 'DTDC Courier', 'Courier delivery', 'Administration'],
  ['Lokesh N', 'Blue Dart', 'Courier delivery', 'Administration'],
  ['Dr Meera Rao', 'School medical officer', 'Health check-up camp', 'Health & Wellness'],
  ['Anand Murthy', 'CBSE city coordinator', 'Board exam centre inspection', 'Academics'],
  ['Rekha S', 'Reading volunteer', 'Library reading programme', 'Library'],
  ['Prashanth Rao', 'Bus contractor', 'Bus fitness certificates and contract', 'Transport'],
  ['Mohammed Ghouse', 'Canteen vendor', 'Canteen supplies', 'Support Services'],
  ['Kiran Shetty', 'IT vendor', 'Computer lab maintenance', 'Academics'],
  ['Sunitha Ramesh', 'Candidate', 'Interview — Primary Teacher', 'Academics'],
  ['Nikhil Jain', 'Candidate', 'Interview — Computer Science Teacher', 'Academics'],
  ['Harini Prasad', 'Candidate', 'Interview — Counsellor (part-time)', 'Health & Wellness'],
  ['Basavaraj P', 'Plumber', 'Plumbing repair — Block B toilets', 'Support Services'],
  ['Shankar Electricals', 'Electrician', 'Generator and wiring check', 'Support Services'],
  ['Inspector R. Kumar', 'Traffic police', 'Road safety awareness talk', 'Academics'],
  ['Arvind Nayak', 'Photographer', 'Annual photo day', 'Academics'],
];

async function frontOffice(ctx) {
  const sid = ctx.schoolId;
  const L = ctx.logins;
  banner('front office');
  if (RESET.includes('frontoffice')) {
    for (const t of ['front_office_gate_pass_approvals', 'front_office_gate_passes', 'front_office_blacklist', 'front_office_visitor_logs', 'front_office_visitors', 'front_office_enquiries', 'front_office_number_seq']) {
      await run(`reset ${t}`, () => db.from(t).delete().eq('school_id', sid));
    }
  }
  if ((await count('front_office_visitor_logs', sid)) > 0) {
    console.log('· visitor logs already present — kept');
    return;
  }
  const R = rng(`${SCHOOL_CODE}-${SEED}-frontoffice`);

  await run('front office settings', () =>
    db.from('front_office_settings').upsert(
      {
        school_id: sid,
        gate_pass_types: ['student', 'staff', 'visitor'],
        gate_pass_workflow: { student: ['admin'], staff: ['admin'], visitor: ['admin'] },
        emergency_override_roles: ['admin', 'principal'],
        require_qr: true,
        visitor_required_fields: ['name', 'contact', 'purpose', 'host'],
        visitor_badge_fields: ['photo', 'name', 'host', 'check_in_time'],
        expected_visit_duration_minutes: 45,
        overdue_threshold_minutes: 60,
        blacklist_match_fields: ['name', 'id_proof_no'],
        block_on_blacklist_match: true,
        blacklist_alert_admin: true,
        blacklist_alert_security: true,
        enquiry_types: ['admission', 'general', 'complaint', 'courier', 'other'],
        default_sla_hours: 48,
      },
      { onConflict: 'school_id' },
    ),
  );

  /* ---- visitors and their visits ---- */
  const visitors = new Map(); // contact -> row
  const visitor = (name, contact, kind) => {
    if (!visitors.has(contact)) {
      const isParent = kind === 'parent';
      visitors.set(contact, {
        school_id: sid,
        name,
        contact,
        id_proof_type: isParent ? (R.chance(0.85) ? 'aadhaar' : 'driving_license') : R.pick(['aadhaar', 'driving_license', 'voter_id']),
        id_proof_no: null,
        vehicle_number: R.chance(isParent ? 0.35 : 0.6) ? `KA-${pad(R.pick([1, 2, 3, 4, 5, 41, 51, 53, 59]), 2)}-${String.fromCharCode(65 + R.int(0, 25))}${String.fromCharCode(65 + R.int(0, 25))}-${R.int(1000, 9999)}` : null,
        logs: [],
      });
      const v = visitors.get(contact);
      v.id_proof_no = v.id_proof_type === 'aadhaar' ? `XXXX XXXX ${R.int(1000, 9999)}` : v.id_proof_type === 'driving_license' ? `KA05 ${R.int(2008, 2022)} 00${R.int(10000, 99999)}` : `KAR${R.int(1000000, 9999999)}`;
    }
    return visitors.get(contact);
  };
  const parentOf = (s) => {
    const d = s.details ?? {};
    return R.chance(0.6) ? [s.father_name, d.father_mobile ?? s.phone] : [s.mother_name, d.mother_mobile ?? s.phone];
  };
  const enquiries = await selectAll('enquiries', () =>
    db.from('admission_enquiries').select('parent_name, phone, source, created_at').eq('school_id', sid).eq('source', 'walk-in').order('created_at'),
  );
  const ptm = new Set(['2025-07-26', '2026-07-25', '2026-10-10']);
  const days = [...ctx.past.days, ...ctx.current.days];
  const logs = [];
  const gatePlan = [];
  for (const d of days) {
    const recent = d >= '2026-04-01';
    let n = Math.floor(R() * (recent ? 4.4 : 1.9));
    if (d.slice(8) <= '10' && d.slice(8) >= '05') n += R.int(0, 2); // fee week
    if (ptm.has(d)) n = recent ? R.int(36, 44) : R.int(20, 26);
    const roll = ctx.rollOn(d);
    for (let j = 0; j < n; j++) {
      const isPtm = ptm.has(d);
      const kind = isPtm ? 'parent' : weighted(R, [['parent', 62], ['vendor', 30], ['prospect', 8]]);
      let v;
      let purpose;
      let host = null;
      let dept = null;
      let dur = R.int(10, 40);
      if (kind === 'parent') {
        const s = R.pick(roll);
        const [name, phone] = parentOf(s);
        v = visitor(name, phone, 'parent');
        const ct = ctx.sectionTeacher(s);
        purpose = isPtm ? `Parent-teacher meeting — ${s.class_name} ${s.section ?? ''}`.trim() : weighted(R, [['Fee payment', 30], ['Meet class teacher', 20], ['Meet the Principal', 8], ['Submit documents', 10], ['Drop off forgotten lunch box', 10], ['Collect child early', 16], ['Uniform and book purchase', 8], ['Transport enquiry', 6]]);
        if (purpose === 'Meet class teacher' && ct) purpose = `Meet class teacher (${staffName(ct)})`;
        if (purpose.startsWith('Fee')) {
          host = L.accounts;
          dept = ctx.deptId('Accounts');
        } else if (purpose.includes('Principal')) {
          host = L.principal;
          dept = ctx.deptId('Academics');
          dur = R.int(20, 50);
        } else if (purpose.startsWith('Meet class teacher') || isPtm) {
          host = ct?.profile_id ?? null;
          dept = ctx.deptId('Academics');
          dur = isPtm ? R.int(15, 35) : R.int(15, 30);
        } else if (purpose === 'Transport enquiry') {
          dept = ctx.deptId('Transport');
        } else {
          host = L.frontdesk;
          dept = ctx.deptId('Administration');
          dur = R.int(5, 20);
        }
        if (purpose === 'Collect child early') gatePlan.push({ date: d, student: s, parent: name });
      } else if (kind === 'vendor') {
        const [name, company, why, deptName] = R.pick(VENDORS);
        v = visitor(name, `+91 ${9000000000 + (VENDORS.findIndex((x) => x[0] === name) + 1) * 7368113}`.slice(0, 14), 'vendor');
        purpose = `${why} (${company})`;
        dept = ctx.deptId(deptName);
        host = deptName === 'Academics' && why.startsWith('Interview') ? L.principal : deptName === 'Administration' ? L.frontdesk : null;
        dur = why.startsWith('Interview') ? R.int(45, 90) : why.includes('Courier') ? R.int(3, 8) : R.int(20, 75);
      } else {
        const e = enquiries.length ? R.pick(enquiries) : null;
        if (!e) continue;
        v = visitor(e.parent_name ?? 'Parent', e.phone, 'parent');
        purpose = 'Admission enquiry and campus tour';
        host = L.frontdesk;
        dept = ctx.deptId('Administration');
        dur = R.int(25, 50);
      }
      const inAt = ts(d, isPtm ? clock(R, 9, 12) : clock(R, 8, 14));
      const late = R.chance(0.04);
      const outAt = addMin(inAt, dur + (late ? R.int(60, 120) : 0));
      v.logs.push({ inAt, outAt, purpose, host, dept, dur });
      logs.push(v);
    }
  }
  // A visitor who left without signing out, on the last working day.
  const last = [...visitors.values()].find((v) => v.logs.some((l) => istDate(l.inAt) === ctx.current.days.at(-1)));
  if (last) last.logs.find((l) => istDate(l.inAt) === ctx.current.days.at(-1)).open = true;

  const vRows = [...visitors.values()];
  for (const v of vRows) v.first = v.logs.map((l) => l.inAt).sort()[0];
  const inserted = await insertRows(
    'visitors',
    'front_office_visitors',
    vRows.map((v) => ({ school_id: sid, name: v.name, contact: v.contact, id_proof_type: v.id_proof_type, id_proof_no: v.id_proof_no, vehicle_number: v.vehicle_number, created_at: v.first, updated_at: v.first })),
    { select: 'id, contact' },
  );
  for (const r of inserted) visitors.get(r.contact).id = r.id;

  const flat = vRows.flatMap((v) => v.logs.map((l) => ({ v, l }))).sort((a, b) => a.l.inAt.localeCompare(b.l.inAt));
  const badgeSeq = {};
  const logRows = flat.map(({ v, l }) => {
    const y = istDate(l.inAt).slice(0, 4);
    badgeSeq[y] = (badgeSeq[y] ?? 0) + 1;
    return {
      school_id: sid,
      visitor_id: v.id,
      host_id: l.host,
      department_id: l.dept,
      purpose: l.purpose,
      expected_duration_minutes: Math.max(15, Math.round(l.dur / 15) * 15),
      badge_no: `VB-${y}-${pad(badgeSeq[y], 5)}`,
      check_in_at: l.inAt,
      check_out_at: l.open ? null : l.outAt,
      status: l.open ? 'on_campus' : 'checked_out',
      created_by: L.frontdesk,
      created_at: l.inAt,
    };
  });
  await insertRows('visitor logs', 'front_office_visitor_logs', logRows);

  /* ---- gate passes ---- */
  const passes = [];
  const passSeq = {};
  const nextPass = (d) => {
    const y = d.slice(0, 4);
    passSeq[y] = (passSeq[y] ?? 0) + 1;
    return `GP-${y}-${pad(passSeq[y], 5)}`;
  };
  const REASONS = ['Doctor appointment', 'Family function in Mysuru', 'Dental appointment', 'Passport office appointment', 'Grandparent unwell — family travelling', 'Feeling unwell; parent collecting', 'Religious ceremony at home', 'Visa interview at the consulate'];
  const pickedGate = R.shuffle(gatePlan).slice(0, 52).sort((a, b) => a.date.localeCompare(b.date));
  for (const g of pickedGate) {
    const from = ts(g.date, clock(R, 10, 13));
    const status = weighted(R, [['used', 88], ['rejected', 4], ['expired', 4], ['approved', 0]]);
    passes.push({ kind: 'student', date: g.date, person: g.student.id, reason: `${R.pick(REASONS)} — collected by ${g.parent}`, from, to: addMin(from, 120), status });
  }
  // Emergencies the nurse raised: the principal overrides the queue.
  for (const d of ['2025-09-11', '2026-02-17', '2026-08-26']) {
    const day = ctx.officeDay(d);
    const s = R.pick(ctx.rollOn(day).filter((x) => classIdx(x.class_name) <= 6));
    const from = ts(day, clock(R, 10, 12));
    passes.push({ kind: 'student', date: day, person: s.id, reason: 'High fever — sent home on the nurse\'s advice', from, to: addMin(from, 90), status: 'used', emergency: 'Child unwell with 102°F fever; parent waiting at the gate.' });
  }
  const staffPool = ctx.staff.filter((s) => s.designation !== 'Principal');
  for (let i = 0; i < 10; i++) {
    const d = R.pick(i < 4 ? ctx.past.days.slice(40) : ctx.current.days.slice(30));
    const s = R.pick(staffPool);
    const from = ts(d, clock(R, 11, 13));
    passes.push({ kind: 'staff', date: d, person: s.id, reason: R.pick(['Bank work — home loan documents', 'Child unwell at home', 'Hospital appointment', 'Vehicle registration at RTO', 'Parent-teacher meeting at own child\'s school']), from, to: addMin(from, 150), status: R.chance(0.9) ? 'used' : 'rejected' });
  }
  const vendorVisitors = vRows.filter((v) => v.logs.length && VENDORS.some((x) => x[0] === v.name && ['IT vendor', 'Canteen vendor'].includes(x[1])));
  for (const v of vendorVisitors.slice(0, 2)) {
    const l = v.logs[v.logs.length - 1];
    passes.push({ kind: 'visitor', date: istDate(l.inAt), person: v.id, reason: v.name === 'Kiran Shetty' ? 'Material out-pass: two lab monitors taken for repair' : 'Material out-pass: empty gas cylinders returned', from: addMin(l.inAt, 5), to: addMin(l.inAt, 120), status: 'used' });
  }
  passes.sort((a, b) => a.from.localeCompare(b.from));
  const gpRows = passes.map((p) => {
    const requested = addMin(p.from, -R.int(10, 40));
    return {
      school_id: sid,
      pass_no: nextPass(istDate(p.from)),
      person_type: p.kind,
      person_id: p.person,
      reason: p.reason,
      valid_from: p.from,
      valid_to: p.to,
      status: p.status,
      is_emergency: !!p.emergency,
      emergency_reason: p.emergency ?? null,
      requested_by: L.frontdesk,
      exit_verified_by: p.status === 'used' ? L.frontdesk : null,
      exit_at: p.status === 'used' ? addMin(p.from, R.int(5, 45)) : null,
      created_at: requested,
      updated_at: p.status === 'used' ? addMin(p.from, 45) : requested,
    };
  });
  const gps = await insertRows('gate passes', 'front_office_gate_passes', gpRows, { select: 'id, pass_no, status, is_emergency, created_at, valid_from' });
  const approvals = gps.map((g) => ({
    school_id: sid,
    gate_pass_id: g.id,
    step_no: 1,
    approver_role: g.is_emergency ? 'emergency_override' : 'admin',
    approver_id: L.principal,
    decision: g.status === 'rejected' ? 'rejected' : 'approved',
    decided_at: addMin(g.created_at, R.int(3, 15)),
    reason: g.is_emergency ? 'Child unwell with 102°F fever; parent waiting at the gate.' : g.status === 'rejected' ? R.pick(['Person collecting is not on the authorised pickup list.', 'Unit test in progress; please collect at dispersal.']) : null,
    created_at: g.created_at,
  }));
  await insertRows('approvals', 'front_office_gate_pass_approvals', approvals);

  /* ---- counter and call enquiries ---- */
  const TYPES = [
    ['general', 34, ['Bus route and timings for {loc}', 'Holiday list for Dasara vacation', 'Uniform shop timings', 'Is the school open on Saturday for fee payment?', 'Lost and found — water bottle', 'Day-care timings after school', 'Summer camp dates']],
    ['admission', 22, ['Admission availability for Grade {g}', 'Nursery admission age criteria', 'Fee structure for Grade {g}', 'Entrance test syllabus for Grade {g}', 'Mid-year admission possible for Grade {g}?']],
    ['complaint', 14, ['School bus arrived 25 minutes late on route 4', 'Drinking water cooler on 2nd floor not working', 'Canteen food too oily — parent feedback', 'Child\'s notebook not returned after correction', 'Traffic jam at the gate during dispersal']],
    ['courier', 18, ['CBSE circular', 'Textbooks parcel', 'Cheque book from the bank', 'Sports equipment', 'Exam answer booklets', 'Medical reports']],
    ['other', 8, ['Resume submitted for a teaching post', 'NGO requesting a donation drive', 'Request for the school auditorium on a Sunday']],
  ];
  const ADDRESSEES = ['Principal', 'Accounts office', 'Lakshmi Narayan', 'Prakash Naidu (PE)', 'Anita Joshi', 'Geetha Raman (Library)', 'Exam cell'];
  const allDays = [...ctx.past.days.filter((d) => d >= '2025-06-02'), ...ctx.current.days];
  const enqDays = [...R.shuffle(allDays.filter((d) => d < '2026-04-01')).slice(0, 34), ...R.shuffle(allDays.filter((d) => d >= '2026-04-01')).slice(0, 44)].sort();
  const enqSeq = {};
  const foRows = enqDays.map((d, i) => {
    const [type, , subjects] = weighted(R, TYPES.map((t) => [t, t[1]]));
    const s = R.pick(ctx.rollOn(d));
    const [pname, pphone] = parentOf(s);
    const at = ts(d, clock(R, 8, 15));
    const y = d.slice(0, 4);
    enqSeq[y] = (enqSeq[y] ?? 0) + 1;
    const recentOpen = d >= near('2026-10-20') && type !== 'courier';
    const status = recentOpen ? (R.chance(0.5) ? 'new' : 'in_progress') : type === 'courier' ? 'resolved' : weighted(R, [['closed', 70], ['resolved', 30]]);
    const subject = R.pick(subjects).replace('{loc}', s.details?.addr_line2 ?? 'JP Nagar').replace('{g}', String(R.int(1, 9)));
    const base = {
      school_id: sid,
      enquiry_no: `ENQ-${y}-${pad(enqSeq[y], 5)}`,
      type,
      enquirer_name: type === 'courier' ? R.pick(['DTDC Courier', 'Blue Dart', 'India Post (Speed Post)', 'Professional Couriers']) : type === 'other' ? R.pick(['Sunitha Ramesh', 'Helping Hands Foundation', 'Ravi Shankar']) : type === 'admission' && R.chance(0.6) ? `${R.pick(COMMUNITY[0].fathers)} ${R.pick(COMMUNITY[0].surnames)}` : pname,
      contact: type === 'courier' ? null : type === 'admission' ? `+91 9${R.int(100000000, 899999999)}` : pphone,
      details: type === 'courier' ? `${subject} received at the front desk.` : type === 'complaint' ? `${subject}. Parent of ${fullName(s)} (${s.class_name}).` : subject,
      assigned_to: type === 'complaint' ? L.principal : type === 'admission' ? L.frontdesk : type === 'courier' ? L.frontdesk : R.pick([L.frontdesk, L.accounts]),
      status,
      // Nothing is dated past AS_OF, and an SLA already behind us can never
      // trip the callback alert.
      sla_due_at: addMin(at, 48 * 60) < ts(AS_OF, '18:00') ? addMin(at, 48 * 60) : ts(AS_OF, '18:00'),
      created_by: L.frontdesk,
      created_at: at,
      updated_at: status === 'new' ? at : addMin(at, R.int(60, 2 * 24 * 60)),
    };
    if (type === 'courier') {
      Object.assign(base, {
        courier_item: subject,
        courier_received_from: base.enquirer_name,
        courier_addressed_to: R.pick(ADDRESSEES),
        courier_collected_by: R.pick(['Anita Joshi', 'Raju Basavaiah', 'Srinivas Murthy', 'Geetha Raman']),
        courier_collected_at: addMin(at, R.int(30, 300)),
      });
    }
    return base;
  });
  await insertRows('front office enquiries', 'front_office_enquiries', foRows);

  /* ---- the blacklist ---- */
  const bl1 = visitor('Unknown — "Rahul"', '+91 7090011223', 'vendor');
  const bl2 = visitor('Prasad Enterprises (agent)', '+91 8050044556', 'vendor');
  const blRows = [];
  for (const [v, when, reason, removed] of [
    [bl1, '2025-11-06', 'Posed as a photographer from a magazine and tried to photograph students at dispersal. Police complaint filed at JP Nagar station.', null],
    [bl2, '2026-02-12', 'Repeatedly entered campus to sell coaching-class memberships to parents without permission.', '2026-06-15'],
  ]) {
    const [row] = await insertRows('blacklisted visitor', 'front_office_visitors', [{ school_id: sid, name: v.name, contact: v.contact, id_proof_type: v.id_proof_type, id_proof_no: v.id_proof_no, created_at: ts(when, '09:40') }], { select: 'id' });
    blRows.push({ school_id: sid, name: v.name, id_proof_no: v.id_proof_no, reason, visitor_id: row.id, added_by: L.principal, added_at: ts(when, '11:15'), removed_by: removed ? L.principal : null, removed_at: removed ? ts(removed, '10:00') : null });
  }
  await insertRows('blacklist', 'front_office_blacklist', blRows);

  // The app numbers through `next_front_office_number`, which a service-role
  // caller cannot reach; the counters are set past what was issued here.
  const seq = [];
  for (const [doc, counts] of [['visitor_badge', badgeSeq], ['gate_pass', passSeq], ['enquiry', enqSeq]]) {
    for (const [y, n] of Object.entries(counts)) seq.push({ school_id: sid, doc_type: doc, year_label: y, next_number: n + 1 });
  }
  await run('front office counters', () => db.from('front_office_number_seq').upsert(seq, { onConflict: 'school_id,doc_type,year_label' }));
  const byYear = (rows, f) => rows.reduce((a, r) => ((a[f(r)] = (a[f(r)] ?? 0) + 1), a), {});
  console.log(`✓ ${vRows.length + 2} visitors, ${logRows.length} visits ${JSON.stringify(byYear(logRows, (r) => (istDate(r.check_in_at) <= '2026-03-31' ? '25-26' : '26-27')))}, ${gpRows.length} gate passes, ${foRows.length} enquiries, ${blRows.length} blacklist entries`);
}

/* ========================================================================== */
/* 3. DISCIPLINE                                                               */
/* ========================================================================== */

const INCIDENT_TYPES = [
  ['Bullying', 'Verbal, physical or online bullying of another student.'],
  ['Disruption', 'Disrupting a class, assembly or activity.'],
  ['Academic Dishonesty', 'Copying, using notes or devices during a test.'],
  ['Property Damage', 'Damage to school or another person\'s property.'],
  ['Fighting', 'Physical altercation between students.'],
  ['Attendance/Punctuality', 'Repeated late-coming or unexplained absence.'],
  ['Mobile Phone Misuse', 'Phone or smart device on campus against school policy.'],
  ['Uniform & Grooming', 'Repeated non-compliance with the uniform code.'],
];

// [date, type, class, nStudents, severity, description, location, actions, finalStatus, extras]
const INCIDENTS = [
  ['2025-07-08', 'Fighting', 'Grade 8', 2, 'moderate', 'Scuffle during the lunch break over a football game; one student had a scratched elbow.', 'Playground', ['parent_meeting', 'parent_meeting'], 'closed'],
  ['2025-07-17', 'Academic Dishonesty', 'Grade 9', 1, 'moderate', 'Found with written notes inside the calculator cover during Unit Test 1 (Science).', 'Room 121', ['written_warning'], 'closed'],
  ['2025-08-05', 'Disruption', 'Grade 6', 3, 'minor', 'Repeatedly talking and throwing paper balls during the Hindi period after being asked to stop.', 'Room 116', ['verbal_warning', 'verbal_warning', 'verbal_warning'], 'closed'],
  ['2025-08-19', 'Bullying', 'Grade 7', 2, 'moderate', 'Name-calling and excluding a classmate in the class WhatsApp group; reported by the classmate\'s mother.', 'Online (class group)', ['parent_meeting', 'written_warning'], 'closed'],
  ['2025-09-02', 'Property Damage', 'Grade 5', 1, 'minor', 'Broke a corridor window pane while playing cricket during the short break. Parents agreed to bear the cost.', 'First-floor corridor', ['parent_meeting'], 'closed'],
  ['2025-10-14', 'Mobile Phone Misuse', 'Grade 10', 1, 'minor', 'Phone found in the school bag during the zero period; confiscated and handed over to the father.', 'Room 123', ['written_warning'], 'closed'],
  ['2025-11-18', 'Attendance/Punctuality', 'Grade 9', 1, 'minor', 'Late to school seven times in November without a note from home.', 'Main gate', ['detention', 'parent_meeting'], 'closed'],
  ['2025-11-25', 'Fighting', 'Grade 10', 2, 'major', 'Physical fight near the school gate after dispersal; one student had a bleeding lip and was seen by the nurse.', 'Main gate', ['suspension', 'parent_meeting'], 'closed'],
  ['2025-12-09', 'Academic Dishonesty', 'Grade 8', 2, 'moderate', 'Identical answers, including the same mistakes, in the Unit Test 2 Mathematics paper.', 'Room 119', ['written_warning', 'written_warning'], 'closed'],
  ['2026-01-20', 'Disruption', 'Grade 7', 1, 'moderate', 'Played music on a speaker during the Annual Day rehearsal and refused to stop when asked.', 'Auditorium', ['detention'], 'closed'],
  ['2026-02-10', 'Bullying', 'Grade 6', 1, 'moderate', 'Took a Grade 3 child\'s snack box on the school bus on several days; reported by the bus attendant.', 'School bus — route 3', ['parent_meeting', 'written_warning'], 'closed'],
  ['2026-03-05', 'Academic Dishonesty', 'Grade 9', 1, 'major', 'Smartwatch with saved notes found during the Annual Examination (Social Science).', 'Exam hall — Room 122', ['written_warning', 'parent_meeting'], 'closed'],
  ['2026-06-16', 'Uniform & Grooming', 'Grade 9', 2, 'minor', 'Not in the prescribed uniform for the third day running in the first week of term.', 'Assembly', ['verbal_warning', 'verbal_warning'], 'closed'],
  ['2026-06-30', 'Disruption', 'Grade 8', 1, 'moderate', 'Talked back to the teacher and walked out of the class without permission.', 'Room 119', ['parent_meeting'], 'closed', { repeat: 1 }],
  ['2026-07-14', 'Academic Dishonesty', 'Grade 10', 1, 'moderate', 'Copied from a neighbour\'s answer sheet in the Unit Test 1 Mathematics paper.', 'Room 123', ['written_warning'], 'closed'],
  ['2026-07-28', 'Disruption', 'Grade 8', 1, 'moderate', 'Disrupted the science practical by tampering with another group\'s apparatus.', 'Science lab', ['written_warning'], 'closed', { repeat: 2 }],
  ['2026-08-04', 'Bullying', 'Grade 7', 2, 'moderate', 'Repeated teasing of a classmate about his accent; the classmate had stopped coming to the lunch area.', 'Lunch area', ['parent_meeting', 'written_warning'], 'closed', { counselling: true }],
  ['2026-08-20', 'Property Damage', 'Grade 6', 3, 'minor', 'Scribbled on the freshly painted staircase wall. Cleaning duty given.', 'Staircase B', ['detention', 'detention', 'detention'], 'closed'],
  ['2026-09-01', 'Disruption', 'Grade 8', 1, 'moderate', 'Threw a duster across the class during a substitution period.', 'Room 119', ['suspension', 'parent_meeting'], 'closed', { repeat: 3, escalate: true }],
  ['2026-09-22', 'Academic Dishonesty', 'Grade 9', 1, 'moderate', 'Chits found in the pencil box during the Half-Yearly Mathematics paper.', 'Exam hall — Room 121', ['written_warning'], 'action_recorded'],
  ['2026-10-13', 'Mobile Phone Misuse', 'Grade 9', 1, 'minor', 'Recording a video of the teacher on a phone during class.', 'Room 122', ['verbal_warning'], 'action_recorded'],
  [near('2026-10-06'), 'Fighting', 'Grade 10', 2, 'major', 'Pushing and punching in the corridor between periods; both students separated by the PE teacher.', 'Second-floor corridor', ['suspension', 'parent_meeting'], 'pending_approval'],
  [near('2026-10-27'), 'Attendance/Punctuality', 'Grade 7', 1, 'minor', 'Missed the bus and came late four times this month; parents to be contacted.', 'Main gate', [], 'under_review'],
  [near('2026-10-29'), 'Bullying', 'Grade 5', 2, 'moderate', 'Two students hid a classmate\'s bag and mocked her in front of others; class teacher reported it.', 'Room 109', [], 'under_review', { recommend: true }],
  [near('2026-10-30'), 'Disruption', 'Grade 6', 1, 'minor', 'Kept interrupting the library period and tore a magazine page.', 'Library', [], 'submitted'],
];

async function discipline(ctx) {
  const sid = ctx.schoolId;
  const L = ctx.logins;
  banner('discipline');
  if (RESET.includes('discipline')) {
    for (const t of ['discipline_counseling_access_logs', 'discipline_counseling_followups', 'discipline_counseling_sessions']) await run(`reset ${t}`, () => db.from(t).delete().eq('school_id', sid));
    await run('unlink cases', () => db.from('discipline_incidents').update({ counseling_case_id: null }).eq('school_id', sid));
    for (const t of ['discipline_counseling_cases', 'discipline_incident_actions', 'discipline_incident_students', 'discipline_incidents', 'discipline_number_seq']) await run(`reset ${t}`, () => db.from(t).delete().eq('school_id', sid));
  }
  if ((await count('discipline_incidents', sid)) > 0) {
    console.log('· incidents already present — kept');
    return;
  }
  const R = rng(`${SCHOOL_CODE}-${SEED}-discipline`);
  await run('discipline settings', () =>
    db.from('discipline_settings').upsert(
      {
        school_id: sid,
        escalation_rules: [{ count: 3, severity: 'moderate', window: 'term', escalate_to: 'principal_review' }],
        principal_review_role_id: ctx.roleId('Administrator'),
        parent_counseling_visibility: false,
        notify_reporter_on_status_change: true,
        notify_on_escalation: true,
      },
      { onConflict: 'school_id' },
    ),
  );
  const types = await run('incident types', () => db.from('discipline_incident_types').select('id, name').eq('school_id', sid));
  const newTypes = INCIDENT_TYPES.filter(([n]) => !types.some((t) => t.name.toLowerCase() === n.toLowerCase())).map(([name, description]) => ({ school_id: sid, name, description, sort_order: INCIDENT_TYPES.findIndex((x) => x[0] === name) + 1, created_at: '2025-06-02T05:00:00Z', updated_at: '2025-06-02T05:00:00Z' }));
  if (newTypes.length) types.push(...(await insertRows('incident types', 'discipline_incident_types', newTypes, { select: 'id, name' })));
  const typeId = (n) => types.find((t) => t.name.toLowerCase() === n.toLowerCase()).id;

  const teachers = ctx.staff.filter((s) => s.department === 'Academics' && s.designation !== 'Principal');
  let repeat = null;
  const used = new Set();
  const seq = {};
  const incidents = [];
  for (const [date, type, cls, n, severity, description, location, actions, status, extra = {}] of INCIDENTS) {
    const d = ctx.officeDay(date);
    const roll = ctx.rollOn(d).filter((s) => s.class_name === cls && !used.has(`${s.id}:${date}`));
    let kids;
    if (extra.repeat) {
      repeat ??= R.pick(roll);
      kids = [repeat, ...R.shuffle(roll.filter((s) => s.id !== repeat.id)).slice(0, n - 1)];
    } else {
      kids = R.shuffle(roll).slice(0, n);
    }
    const reporter = R.pick(teachers);
    const y = d.slice(0, 4);
    seq[y] = (seq[y] ?? 0) + 1;
    const occurred = ts(d, clock(R, 9, 14));
    const created = addMin(occurred, R.int(30, 180));
    const reviewed = status === 'submitted' ? null : addMin(created, R.int(60 * 18, 60 * 30));
    const decided = reviewed ? addMin(reviewed, R.int(60 * 3, 60 * 48)) : null;
    const closed = status === 'closed' ? addMin(decided, R.int(60 * 20, 60 * 24 * 6)) : null;
    incidents.push({
      kids,
      actions,
      status,
      extra,
      severity,
      created,
      reviewed,
      decided,
      closed,
      reporter,
      row: {
        school_id: sid,
        incident_no: `INC-${y}-${pad(seq[y], 5)}`,
        incident_type_id: typeId(type),
        severity,
        status,
        description,
        location,
        occurred_at: occurred,
        reported_by: reporter.profile_id ?? L.teacher,
        witnesses: [{ name: staffName(reporter), role: reporter.designation, statement: 'Saw the incident and separated the students.' }].slice(0, R.chance(0.7) ? 1 : 0),
        attachments: [],
        counseling_recommended: !!(extra.counselling || extra.recommend),
        counseling_recommended_by: extra.counselling || extra.recommend ? L.principal : null,
        counseling_recommended_note: extra.counselling ? 'Both students to meet the counsellor; the affected child to be checked in on as well.' : extra.recommend ? 'Recommend a session with the counsellor for the two students.' : null,
        escalation_triggered: !!extra.escalate,
        escalation_rule_label: extra.escalate ? '3rd moderate incident in the term' : null,
        reviewed_by: reviewed ? L.principal : null,
        reviewed_at: reviewed,
        closed_at: closed,
        created_at: created,
        updated_at: closed ?? (status === 'under_review' ? reviewed : status === 'submitted' ? created : decided),
      },
    });
  }
  const rows = await insertRows('incidents', 'discipline_incidents', incidents.map((i) => i.row), { select: 'id, incident_no' });
  for (const i of incidents) i.id = rows.find((r) => r.incident_no === i.row.incident_no).id;

  const students = [];
  const acts = [];
  for (const inc of incidents) {
    inc.kids.forEach((k, n) =>
      students.push({ school_id: sid, incident_id: inc.id, student_id: k.id, severity_override: inc.kids.length > 1 && n > 0 && inc.severity === 'major' ? 'moderate' : null, created_at: inc.created }),
    );
    inc.actions.forEach((type, n) => {
      const kid = inc.kids[Math.min(n, inc.kids.length - 1)];
      const needsApproval = type === 'suspension' && (inc.severity === 'major' || inc.extra.escalate);
      const pending = needsApproval && inc.status === 'pending_approval';
      acts.push({
        school_id: sid,
        incident_id: inc.id,
        student_id: kid.id,
        action_type: type,
        notes: {
          verbal_warning: 'Spoken to by the class teacher; promised it will not repeat.',
          written_warning: 'Written warning issued and signed by the parent in the diary.',
          detention: 'Saturday detention, 9:00–11:00, supervised by the duty teacher.',
          parent_meeting: 'Parents met the Vice Principal; behaviour contract agreed.',
          suspension: inc.extra.escalate ? 'One-day suspension after the third incident this term.' : 'Two-day suspension recommended given the severity.',
        }[type],
        approval_status: needsApproval ? (pending ? 'pending' : 'approved') : 'not_required',
        approved_by: needsApproval && !pending ? L.principal : null,
        approved_at: needsApproval && !pending ? addMin(inc.decided, 90) : null,
        decision_reason: needsApproval && !pending ? 'Approved after meeting the parents.' : null,
        recorded_by: L.principal,
        recorded_at: inc.decided,
        created_at: inc.decided,
      });
    });
  }
  await insertRows('incident students', 'discipline_incident_students', students);
  if (acts.length) await insertRows('incident actions', 'discipline_incident_actions', acts);

  /* ---- counselling ---- */
  const counsellor = ctx.counsellor?.profile_id ?? null;
  const bully = incidents.find((i) => i.extra.counselling);
  const g10 = ctx.rollOn('2025-11-10').filter((s) => s.class_name === 'Grade 10' && s.gender === 'F');
  const joiner = ctx.current.students.find((s) => !s.promoted_from_id && s.class_name === 'Grade 9');
  const CASES = [
    {
      no: 'CNS-2025-00001', student: R.pick(g10), incident: null, type: 'parent_requested', opened: '2025-11-10', status: 'closed', closed: '2026-02-25',
      summary: 'Exam anxiety much reduced. Uses a breathing routine and a weekly study plan; sat the board exams with confidence. Parents updated.',
      sessions: [
        ['2025-11-12', 40, ['exam anxiety', 'sleep routine'], 'Reports racing thoughts the night before tests; sleeping after midnight.', 'Introduce 4-7-8 breathing; fixed bedtime.'],
        ['2025-11-26', 40, ['study plan', 'time management'], 'Has started a timetable; still cramming the night before.', 'Split revision into 40-minute blocks.'],
        ['2025-12-17', 35, ['test performance', 'self-talk'], 'Felt calmer during Unit Test 2; scores improved in Science.', 'Continue the routine through the holidays.'],
        ['2026-01-21', 30, ['pre-board preparation'], 'Some anxiety before pre-boards; using breathing before each paper.', 'Check in after pre-board results.'],
        ['2026-02-18', 30, ['board exam readiness', 'closure'], 'Confident and well prepared. Parents supportive.', 'Close the case after the exams begin.'],
      ],
    },
    bully && {
      no: 'CNS-2026-00001', student: bully.kids[0], incident: bully, type: 'incident_referral', opened: '2026-08-06', status: 'follow_up', closed: null,
      sessions: [
        ['2026-08-10', 45, ['empathy', 'impact of teasing'], 'Initially defensive; acknowledged that the teasing hurt his classmate.', 'Apology to be offered in person.'],
        ['2026-08-24', 40, ['anger management', 'peer pressure'], 'Says he joined in to fit in with friends.', 'Role-play saying no to the group.'],
        ['2026-09-14', 35, ['friendship', 'repair'], 'Apologised; the two now sit together in the lab.', 'Monthly check-in.'],
        ['2026-10-12', 30, ['check-in'], 'No further reports from the class teacher.', 'Final check-in before closing.'],
      ],
    },
    joiner && {
      no: 'CNS-2026-00002', student: joiner, incident: null, type: 'proactive_checkin', opened: '2026-07-06', status: 'open', closed: null,
      sessions: [
        ['2026-07-08', 30, ['settling in', 'new school'], 'Finds the pace of Mathematics faster than his previous school; has made two friends.', 'Peer study buddy arranged.'],
        ['2026-08-12', 30, ['academics', 'confidence'], 'Unit test results below expectation; worried about parents\' reaction.', 'Meet with the Maths teacher for a catch-up plan.'],
        ['2026-09-30', 25, ['half-yearly results'], 'Improved in Half-Yearly; more relaxed.', 'Review after the Diwali break.'],
      ],
    },
  ].filter(Boolean);
  for (const c of CASES) {
    const [row] = await insertRows('counselling case', 'discipline_counseling_cases', [
      {
        school_id: sid,
        case_no: c.no,
        student_id: c.student.id,
        counselor_id: counsellor,
        incident_id: c.incident?.id ?? null,
        referral_type: c.type,
        status: c.status,
        opened_at: ts(c.opened, '10:30'),
        closed_at: c.closed ? ts(c.closed, '15:00') : null,
        closure_summary: c.summary ?? null,
        created_by: L.principal,
        created_at: ts(c.opened, '10:30'),
        updated_at: ts(c.closed ?? c.sessions.at(-1)[0], '15:00'),
      },
    ], { select: 'id' });
    c.id = row.id;
    const sess = await insertRows('sessions', 'discipline_counseling_sessions', c.sessions.map(([d, mins, topics, obs, plan], n) => ({
      school_id: sid,
      case_id: c.id,
      session_date: ts(d, '11:20'),
      duration_minutes: mins,
      topics,
      observations: obs,
      notes: `Session ${n + 1} with Shruti Menon (Counsellor).`,
      follow_up_plan: plan,
      next_session_date: c.sessions[n + 1]?.[0] ?? null,
      created_by: counsellor,
      created_at: ts(d, '12:10'),
      updated_at: ts(d, '12:10'),
    })), { select: 'id, session_date' });
    const fus = sess.map((s, n) => {
      const next = c.sessions[n + 1];
      const due = next ? next[0] : c.status === 'closed' ? null : c.status === 'follow_up' ? near('2026-10-26') : near('2026-10-29');
      if (!due) return null;
      const done = !!next;
      return {
        school_id: sid,
        case_id: c.id,
        session_id: s.id,
        counselor_id: counsellor,
        follow_up_date: ts(due, '11:00'),
        purpose: done ? 'Next scheduled session' : c.status === 'follow_up' ? 'Final check-in before closing the case' : 'Review after the Diwali break',
        status: done ? 'completed' : 'overdue',
        completed_at: done ? ts(due, '11:45') : null,
        notes: done ? 'Session held as planned.' : null,
        created_by: counsellor,
        created_at: addMin(s.session_date, 50),
        updated_at: done ? ts(due, '11:45') : addMin(s.session_date, 50),
      };
    }).filter(Boolean);
    if (fus.length) await insertRows('follow-ups', 'discipline_counseling_followups', fus);
    if (L.principal) {
      await insertRows('access log', 'discipline_counseling_access_logs', [
        { school_id: sid, case_id: c.id, session_id: null, viewed_by: L.principal, viewed_at: ts(c.sessions.at(-1)[0], '16:05'), action: 'view_case' },
        { school_id: sid, case_id: c.id, session_id: sess[0].id, viewed_by: L.principal, viewed_at: ts(c.sessions.at(-1)[0], '16:07'), action: 'view_session' },
      ]);
    }
  }
  const counters = [
    ...Object.entries(seq).map(([y, n]) => ({ school_id: sid, doc_type: 'incident', year_label: y, next_number: n + 1 })),
    { school_id: sid, doc_type: 'counseling_case', year_label: '2025', next_number: 2 },
    { school_id: sid, doc_type: 'counseling_case', year_label: '2026', next_number: CASES.filter((c) => c.no.includes('2026')).length + 1 },
  ];
  await run('discipline counters', () => db.from('discipline_number_seq').upsert(counters, { onConflict: 'school_id,doc_type,year_label' }));
  console.log(`✓ ${types.length} types, ${incidents.length} incidents (${incidents.filter((i) => i.created < '2026-04').length} in 2025-26), ${students.length} student links, ${acts.length} actions, ${CASES.length} counselling cases`);
}

/* ========================================================================== */
/* 4. HEALTH                                                                   */
/* ========================================================================== */

// [name, unit, reorder level, stock left on AS_OF]
const MEDICINES = [
  ['Paracetamol 500 mg', 'tablet', 30, 64],
  ['Paracetamol Syrup 250 mg/5 ml', 'ml', 100, 380],
  ['ORS Sachet (Electral)', 'sachet', 15, 22],
  ['Antiseptic Solution (Savlon)', 'ml', 100, 340],
  ['Adhesive Bandage Strips', 'strip', 40, 118],
  ['Sterile Cotton Roll', 'roll', 3, 2],
  ['Crepe Bandage 10 cm', 'roll', 3, 5],
  ['Cetirizine 5 mg', 'tablet', 10, 18],
  ['Antacid Tablet (Digene)', 'tablet', 15, 9],
  ['Calamine Lotion', 'ml', 50, 160],
  ['Pain Relief Spray (Volini)', 'can', 1, 2],
  ['Glucose-D Powder', 'sachet', 10, 14],
  ['Saline Eye Drops', 'bottle', 2, 4],
  ['Burn Gel (Silverex)', 'tube', 1, 2],
  ['Povidone-Iodine Ointment', 'tube', 2, 3],
];

const COMPLAINTS = [
  { s: 'Headache', w: 14, act: 'Rested in the sick room for 20 minutes; given water.', meds: (a) => (a >= 10 ? [['Paracetamol 500 mg', '1 tablet', 1]] : []), rest: true },
  { s: 'Stomach ache', w: 14, act: 'Rested; asked about breakfast and toilet. Felt better after 30 minutes.', meds: (a, R) => (a >= 11 && R.chance(0.3) ? [['Antacid Tablet (Digene)', '1 tablet, chewed', 1]] : []), rest: true },
  { s: 'Fever', w: 10, sev: 'moderate', act: 'Temperature high; parent called and the child sent home.', meds: (a) => (a >= 10 ? [['Paracetamol 500 mg', '1 tablet', 1]] : [['Paracetamol Syrup 250 mg/5 ml', '5 ml', 5]]), back: false, temp: true },
  { s: 'Minor cut on the knee after a fall in the playground', w: 12, act: 'Wound cleaned with antiseptic and dressed.', meds: () => [['Antiseptic Solution (Savlon)', 'to clean', 5], ['Adhesive Bandage Strips', '1 strip', 1]] },
  { s: 'Nosebleed', w: 5, act: 'Head tilted forward and nose pinched; cold compress applied. Stopped in five minutes.', meds: () => [['Sterile Cotton Roll', 'small swab', 0.5]] },
  { s: 'Vomiting', w: 5, sev: 'moderate', act: 'ORS given in sips; parent informed and the child taken home.', meds: () => [['ORS Sachet (Electral)', '1 sachet in 200 ml water', 1]], back: false },
  { s: 'Toothache', w: 3, act: 'Clove oil applied; parent asked to see a dentist.', meds: () => [] },
  { s: 'Eye irritation — dust', w: 4, act: 'Eyes washed with clean water; saline drops put in.', meds: () => [] },
  { s: 'Bee sting on the hand', w: 2, act: 'Sting checked; calamine applied. No swelling after observation.', meds: () => [['Calamine Lotion', 'thin layer', 5]] },
  { s: 'Allergic rash on the arms', w: 3, act: 'Calamine applied; parent informed by phone.', meds: (a) => [['Calamine Lotion', 'thin layer', 5], ...(a >= 6 ? [['Cetirizine 5 mg', '1 tablet', 1]] : [])] },
  { s: 'Twisted ankle during PE', w: 4, act: 'Ice pack and pain-relief spray; crepe bandage applied. Walking comfortably after 20 minutes.', meds: () => [['Crepe Bandage 10 cm', '1 roll', 1]], rest: true },
  { s: 'Menstrual cramps', w: 4, girlsOver: 11, act: 'Rested with a hot-water bag for 30 minutes.', meds: () => [['Paracetamol 500 mg', '1 tablet', 1]], rest: true },
  { s: 'Dizziness — skipped breakfast', w: 4, act: 'Glucose water and biscuits given; rested.', meds: () => [['Glucose-D Powder', '1 sachet', 1]], rest: true },
  { s: 'Cough and cold', w: 7, act: 'Warm water given; note sent home in the diary.', meds: () => [] },
  { s: 'Bumped head on a desk corner', w: 5, act: 'Ice pack applied; observed for 30 minutes — no swelling or vomiting. Parent informed.', meds: () => [], rest: true },
  { s: 'Ear pain', w: 2, act: 'Parent informed and advised to see an ENT doctor.', meds: () => [] },
  { s: 'Scraped elbow on the basketball court', w: 4, act: 'Cleaned and dressed.', meds: () => [['Antiseptic Solution (Savlon)', 'to clean', 5], ['Adhesive Bandage Strips', '1 strip', 1]] },
];

const MAJOR = [
  { date: '2025-08-21', cls: 'Grade 4', s: 'Fell from the climbing frame; pain and swelling in the left wrist', category: 'injury', sev: 'serious', hospital: 'Fortis Hospital, Bannerghatta Road', transport: 'School van, accompanied by the nurse', act: 'Wrist immobilised with a splint; parents called; taken for an X-ray.', outcome: 'Hairline fracture; plaster for three weeks. Returned to school on 25 Aug with a PE exemption.' },
  { date: '2026-01-29', cls: 'Grade 7', s: 'Allergic reaction after lunch — lip swelling and hives', category: 'illness', sev: 'major', hospital: 'Apollo Clinic, JP Nagar', transport: "Parent's car, nurse accompanied", act: 'Cetirizine given; airway monitored; parent reached in 15 minutes.', outcome: 'Peanut allergy confirmed. Medical alert added to the student file; canteen informed.' },
  { date: '2026-07-21', cls: 'Grade 9', s: 'Collided with another player during football; cut above the eyebrow', category: 'injury', sev: 'major', hospital: 'Sakra World Hospital (emergency)', transport: 'School van with the PE teacher', act: 'Pressure applied; wound cleaned and dressed; taken for stitches.', outcome: 'Three stitches; recovered well. Stitches removed after a week.' },
  { date: '2026-09-09', cls: 'Grade 2', s: 'High fever (103°F) with shivering', category: 'illness', sev: 'major', hospital: 'Rainbow Children\'s Hospital, Bannerghatta Road', transport: "Parent's car", act: 'Paracetamol syrup and tepid sponging; parents called immediately.', outcome: 'Viral fever; three days of rest. Returned on 14 Sep.' },
];

async function health(ctx) {
  const sid = ctx.schoolId;
  const L = ctx.logins;
  banner('health');
  if (RESET.includes('health')) {
    await run('unlink visits', () => db.from('nurse_visits').update({ incident_id: null }).eq('school_id', sid));
    await run('unlink incidents', () => db.from('student_incidents').update({ nurse_visit_id: null }).eq('school_id', sid).eq('reported_by', 'Nurse visit log'));
    for (const t of ['nurse_visit_medicines', 'nurse_visits', 'health_medicines', 'student_health_checkups', 'student_immunizations', 'immunization_schedule']) await run(`reset ${t}`, () => db.from(t).delete().eq('school_id', sid));
    await run('reset nurse incidents', () => db.from('student_incidents').delete().eq('school_id', sid).eq('reported_by', 'Nurse visit log'));
  }
  if ((await count('nurse_visits', sid)) > 0) {
    console.log('· nurse visits already present — kept');
    return;
  }
  const R = rng(`${SCHOOL_CODE}-${SEED}-health`);
  const nurse = ctx.nurse?.profile_id ?? null;

  /* ---- visits ---- */
  const visits = [];
  const pastDays = ctx.past.days.filter((d) => d >= '2025-06-02');
  const curDays = ctx.current.days.filter((d) => d >= '2026-06-08');
  const pick = (days, n) => Array.from({ length: n }, () => R.pick(days)).sort();
  for (const d of [...pick(pastDays, 72), ...pick(curDays, 74)]) {
    const roll = ctx.rollOn(d);
    if (!roll.length) continue;
    const s = R.pick(roll);
    const a = ageOn(s.dob, d);
    let c = weighted(R, COMPLAINTS.map((x) => [x, x.w]));
    if (c.girlsOver && (s.gender !== 'F' || a < c.girlsOver)) c = COMPLAINTS[0];
    const fever = c.temp ? `${(100.4 + R.int(2, 18) / 10).toFixed(1)}°F` : R.chance(0.4) ? `${(97.8 + R.int(0, 12) / 10).toFixed(1)}°F` : null;
    visits.push({
      date: d,
      student: s,
      at: ts(d, clock(R, 9, 14)),
      symptoms: c.temp ? `Fever (${fever})` : c.s,
      temperature: fever,
      pulse: R.chance(0.5) ? R.int(78, 108) : null,
      bp: a >= 10 && R.chance(0.3) ? `${R.int(98, 118)}/${R.int(62, 78)}` : null,
      action: c.act,
      rest: !!c.rest,
      back: c.back !== false,
      severity: c.sev ?? 'minor',
      referred: R.chance(0.55) ? 'Self' : staffName(ctx.sectionTeacher(s)) ?? 'Class teacher',
      meds: c.meds(a, R),
    });
  }
  // The four serious ones: an incident first, so the escalation trigger does not write a second.
  for (const m of MAJOR) {
    const d = ctx.officeDay(m.date);
    const s = R.pick(ctx.rollOn(d).filter((x) => x.class_name === m.cls));
    const at = ts(d, clock(R, 10, 13));
    const [inc] = await insertRows('serious incident', 'student_incidents', [
      {
        school_id: sid,
        student_id: s.id,
        occurred_on: d,
        category: m.category,
        severity: m.sev,
        description: m.s,
        action_taken: m.act,
        reported_by: 'Nurse visit log',
        parents_informed: true,
        informed_on: d,
        status: 'resolved',
        resolved_on: addDays(d, 4),
        resolution: m.outcome,
        recorded_by: L.principal,
        location: m.category === 'injury' ? (m.cls === 'Grade 9' ? 'Football ground' : 'Playground') : 'Sick room',
        witnesses: m.category === 'injury' ? 'Duty teacher and two classmates' : null,
        hospital_name: m.hospital,
        transport_mode: m.transport,
        accompanying_staff: 'Mary Joseph (School Nurse)',
        parent_ack_at: addMin(at, 40),
        parent_ack_note: 'Parent acknowledged on the phone and came to school.',
        created_at: addMin(at, 30),
        updated_at: ts(addDays(d, 4), '15:00'),
      },
    ], { select: 'id' });
    await insertRows('incident follow-ups', 'incident_follow_ups', [
      { school_id: sid, incident_id: inc.id, noted_on: addDays(d, 1), note: 'Called the parent; child resting at home and comfortable.', created_by: L.principal, created_at: ts(addDays(d, 1), '11:00') },
      { school_id: sid, incident_id: inc.id, noted_on: addDays(d, 4), note: m.outcome, created_by: L.principal, created_at: ts(addDays(d, 4), '14:30') },
    ]);
    visits.push({
      date: d, student: s, at, symptoms: m.s, temperature: m.category === 'illness' ? '101.6°F' : null, pulse: R.int(96, 118), bp: null,
      action: m.act, rest: true, back: false, severity: 'major', referred: staffName(ctx.sectionTeacher(s)) ?? 'Class teacher',
      meds: m.category === 'illness' && m.cls === 'Grade 2' ? [['Paracetamol Syrup 250 mg/5 ml', '7.5 ml', 7.5]] : m.category === 'illness' ? [['Cetirizine 5 mg', '2 tablets', 2]] : [['Antiseptic Solution (Savlon)', 'to clean', 10], ['Sterile Cotton Roll', 'pad', 0.5]],
      incident: inc.id,
    });
  }
  visits.sort((a, b) => a.at.localeCompare(b.at));

  // Stock: opening = what is left on AS_OF plus everything given out.
  const given = {};
  for (const v of visits) for (const [n, , q] of v.meds) given[n] = (given[n] ?? 0) + q;
  const meds = await insertRows('medicines', 'health_medicines', MEDICINES.map(([name, unit, reorder, left]) => ({
    school_id: sid, name, unit, reorder_level: reorder, stock_qty: left + (given[name] ?? 0), is_active: true, created_at: '2025-06-02T04:30:00Z', updated_at: '2026-10-05T06:00:00Z',
  })), { select: 'id, name' });
  const medId = (n) => meds.find((m) => m.name === n).id;

  const vRows = await insertRows('nurse visits', 'nurse_visits', visits.map((v) => ({
    school_id: sid,
    student_id: v.student.id,
    visited_at: v.at,
    referred_by: v.referred,
    symptoms: v.symptoms,
    temperature: v.temperature,
    pulse: v.pulse,
    bp: v.bp,
    action_taken: v.action,
    rest_given: v.rest,
    sent_back_to_class: v.back,
    severity: v.severity,
    incident_id: v.incident ?? null,
    recorded_by: nurse,
    created_at: addMin(v.at, 25),
    updated_at: addMin(v.at, 25),
  })), { select: 'id, incident_id, student_id, visited_at' });
  const visitKey = (studentId, at) => `${studentId}|${new Date(at).toISOString()}`;
  const visitId = new Map(vRows.map((r) => [visitKey(r.student_id, r.visited_at), r.id]));
  const lines = [];
  for (const v of visits) {
    const id = visitId.get(visitKey(v.student.id, v.at));
    for (const [name, dosage, q] of v.meds) lines.push({ school_id: sid, nurse_visit_id: id, medicine_id: medId(name), dosage, quantity: q, created_at: addMin(v.at, 20) });
  }
  if (lines.length) await insertRows('medicines given', 'nurse_visit_medicines', lines);
  for (const r of vRows.filter((x) => x.incident_id)) await run('link incident', () => db.from('student_incidents').update({ nurse_visit_id: r.id }).eq('id', r.incident_id));

  /* ---- annual check-ups ---- */
  const checkups = [];
  for (const [y, camp] of [[ctx.past, ['2025-08-04', '2025-08-05', '2025-08-06', '2025-08-07', '2025-08-08']], [ctx.current, ['2026-08-03', '2026-08-04', '2026-08-05', '2026-08-06', '2026-08-07']]]) {
    const roll = y.students.filter((s) => ctx.presentOn(s, camp[0]));
    for (const s of roll) {
      const k = classIdx(s.class_name);
      const day = camp[Math.min(4, Math.floor(k / 3))];
      const C = rng(`${SEED}-child-${s.admission_no}`); // the same child, both years
      const zH = (C() + C() + C() - 1.5) * 0.9;
      const zB = (C() + C() + C() - 1.5) * 1.1;
      const glasses = C() < 0.07;
      const a = ageOn(s.dob, day);
      const base = s.gender === 'F' ? (a < 11 ? 74 + 6.1 * a : a < 14 ? 141 + 5.5 * (a - 11) : 157.5 + 1.2 * (a - 14)) : a < 12 ? 75 + 6.0 * a : 147 + 6.5 * (a - 12);
      const h = Math.round((base * (1 + zH * 0.04)) * 10) / 10;
      const bmi = (a < 8 ? 15.4 : 15.4 + (a - 8) * 0.45) * (1 + zB * 0.11);
      const w = Math.round(bmi * (h / 100) ** 2 * 10) / 10;
      const vis = glasses ? '6/6 with glasses' : C() < 0.06 ? '6/9' : '6/6';
      const flags = [];
      if (bmi < 13.6) flags.push('Underweight — diet advice given to parents');
      if (bmi > 21 + Math.max(0, a - 10) * 0.6) flags.push('Overweight — encourage outdoor play');
      if (vis === '6/9') flags.push('Refer for eye test');
      const dental = weighted(R, [['Healthy', 62], ['Dental caries (2 teeth) — dentist visit advised', 16], ['Mild plaque — brushing technique explained', 14], ['Malocclusion — orthodontic review suggested', 4], ['Milk teeth shedding — normal', a < 9 ? 10 : 0]]);
      checkups.push({
        school_id: sid,
        student_id: s.id,
        checked_on: day,
        height_cm: h,
        weight_kg: w,
        vision_left: vis,
        vision_right: vis === '6/9' && R.chance(0.5) ? '6/6' : vis,
        uses_glasses: glasses,
        dental,
        ear_nose_throat: weighted(R, [['Normal', 88], ['Tonsils enlarged', 6], ['Wax in the left ear', 4], ['Nasal congestion', 2]]),
        hearing_left: 'Normal',
        hearing_right: 'Normal',
        bp: a >= 10 ? `${R.int(98, 118)}/${R.int(62, 78)}` : null,
        pulse: R.int(76, 104),
        remarks: flags.join('; ') || null,
        examined_by: 'Dr Meera Rao (School Medical Officer)',
        recorded_by: nurse,
        created_at: ts(day, '15:30'),
        updated_at: ts(day, '15:30'),
      });
    }
  }
  await insertRows('check-ups', 'student_health_checkups', checkups);

  /* ---- immunisation ---- */
  const SCHEDULE = [
    ['DTwP/DTaP Booster 1', 16], ['MMR (2nd dose)', 15], ['Hepatitis A (2nd dose)', 19], ['Varicella (2nd dose)', 18],
    ['Typhoid Conjugate Vaccine', 9], ['DTwP/DTaP Booster 2', 54], ['OPV Booster', 54], ['MMR (3rd dose)', 54],
    ['Influenza (annual)', null], ['Tdap', 120], ['HPV', 108],
  ];
  const sched = await insertRows('immunisation schedule', 'immunization_schedule', SCHEDULE.map(([v, m], i) => ({ school_id: sid, vaccine_name: v, recommended_age_months: m, sort_order: i + 1, created_at: '2025-06-02T04:40:00Z', updated_at: '2025-06-02T04:40:00Z' })), { select: 'id, vaccine_name, recommended_age_months' });
  const imm = [];
  const months = (dob, m) => addDays(dob, Math.round(m * 30.44));
  // Children already here who had the second DTP booster during 2026-27.
  const boosted = new Map();
  for (const s of ctx.current.students.filter((x) => PRE.includes(x.class_name) && x.promoted_from_id)) {
    const due = months(s.dob, 54);
    if (due >= '2026-04-01' && due <= AS_OF && R.chance(0.7)) boosted.set(s.admission_no, { s, due });
  }
  const card = (s, entered) => {
    // Doses already on the vaccination card, entered when the child came in.
    const doses = [['DTwP/DTaP Booster 1', 16], ['MMR (2nd dose)', 15], ['Hepatitis A (2nd dose)', 19], ['Varicella (2nd dose)', 18], ['Typhoid Conjugate Vaccine', 9], ['DTwP/DTaP Booster 2', 54], ['OPV Booster', 54]]
      .map(([v, m]) => [v, addDays(months(s.dob, m), R.int(0, 45))])
      .filter(([, given]) => given <= entered && !R.chance(0.07));
    const due2 = months(s.dob, 54);
    const has2 = doses.some(([v]) => v === 'DTwP/DTaP Booster 2') || boosted.has(s.admission_no);
    for (const [v, given] of doses) {
      // The second booster shows as due — and, past its date, overdue — on the
      // record of the first, until it is given.
      const next = v === 'DTwP/DTaP Booster 1' && !has2 && due2 <= AS_OF && due2 >= given ? due2 : null;
      imm.push({ school_id: sid, student_id: s.id, schedule_id: sched.find((x) => x.vaccine_name === v).id, vaccine_name: v, date_given: given, next_due_date: next, notes: 'From the vaccination card', recorded_by: nurse, created_at: ts(entered, '12:00'), updated_at: ts(entered, '12:00') });
    }
  };
  for (const s of ctx.past.students.filter((x) => PRE.includes(x.class_name))) card(s, ctx.officeDay(s.date_of_admission > '2025-06-02' ? s.date_of_admission : '2025-06-09'));
  for (const s of ctx.current.students.filter((x) => PRE.includes(x.class_name) && !x.promoted_from_id)) card(s, ctx.officeDay(s.date_of_admission > '2026-06-08' ? s.date_of_admission : '2026-06-10'));
  // Boosters given during 2026 to children who were already here, and the
  // flu camp each October.
  for (const { s, due } of boosted.values()) {
    {
      const given = addDays(due, R.int(5, 40)) > AS_OF ? AS_OF : addDays(due, R.int(5, 40));
      for (const v of ['DTwP/DTaP Booster 2', 'OPV Booster']) {
        imm.push({ school_id: sid, student_id: s.id, schedule_id: sched.find((x) => x.vaccine_name === v).id, vaccine_name: v, date_given: given, next_due_date: null, notes: 'Given at the family paediatrician; card copy submitted', recorded_by: nurse, created_at: ts(ctx.officeDay(given), '12:30'), updated_at: ts(ctx.officeDay(given), '12:30') });
      }
    }
  }
  const flu = sched.find((x) => x.vaccine_name === 'Influenza (annual)');
  for (const [y, day] of [[ctx.past, '2025-10-16'], [ctx.current, '2026-10-15']]) {
    for (const s of y.students.filter((x) => PRE.includes(x.class_name) && ctx.presentOn(x, day))) {
      if (!R.chance(0.45)) continue;
      imm.push({ school_id: sid, student_id: s.id, schedule_id: flu.id, vaccine_name: flu.vaccine_name, date_given: day, next_due_date: null, notes: 'School flu camp (with parental consent)', recorded_by: nurse, created_at: ts(day, '14:00'), updated_at: ts(day, '14:00') });
    }
  }
  await insertRows('immunisations', 'student_immunizations', imm);
  const yr = (rows, f) => `${rows.filter((r) => f(r) <= '2026-03-31').length}/${rows.filter((r) => f(r) > '2026-03-31').length}`;
  console.log(`✓ ${meds.length} medicines, ${vRows.length} nurse visits (25-26/26-27 ${yr(visits, (v) => v.date)}), ${lines.length} doses given, ${checkups.length} check-ups (${yr(checkups, (c) => c.checked_on)}), ${sched.length} schedule rows, ${imm.length} immunisations`);
}

/* ========================================================================== */
/* 5. RECORDS                                                                  */
/* ========================================================================== */

const NOTES = {
  academic: ['Struggling with long division; extra worksheets sent home.', 'Excellent improvement in English reading this term.', 'Selected for the inter-school science quiz.', 'Needs to complete Hindi notebook corrections.', 'Recommended for the Maths Olympiad practice group.'],
  behaviour: ['Very helpful to classmates; volunteered at the library.', 'Restless in the last two periods; discussed seating change.', 'Showed leadership during the class assembly.'],
  attendance: ['Absent for 4 days — family function in Hubballi (leave letter received).', 'Frequently late on Mondays; spoke to the father.', 'Long leave for a surgery; medical certificate received.'],
  fees: ['Father requested an instalment extension until the 20th — approved by the office.', 'Second-term fee paid by cheque; cleared.', 'Sibling concession applied from this term.'],
  health: ['Mild asthma — inhaler kept with the class teacher.', 'Wears spectacles from this term; front-row seating.', 'Allergic to peanuts — canteen informed.'],
  meeting: ['Met both parents about the Unit Test results; agreed on a reading plan.', 'PTM: parents happy with progress; asked about extra-curricular options.', 'Parents met the Principal regarding a section change request.'],
  phone_call: ['Called the mother: child complained of stomach ache; picked up at 11:30.', 'Father called to update the emergency contact number.', 'Mother called about a missing water bottle — found in lost and found.'],
  general: ['Changed bus stop from Puttenahalli to Arekere from next month.', 'Updated the address after the family moved within JP Nagar.', 'Represented the school in the zonal athletics meet (100 m).'],
};
const CONDUCT = [
  ['commendation', 'minor', 'Returned a lost wallet found near the gate to the office.'],
  ['commendation', 'minor', 'Won first prize in the inter-house elocution competition.'],
  ['commendation', 'minor', 'Helped a new student settle in during the first week.'],
  ['uniform', 'minor', 'Without the school ID card and tie for three days.'],
  ['attendance', 'minor', 'Bunked the last period and was found in the playground.'],
  ['academic', 'minor', 'Homework not submitted for five consecutive days in Mathematics.'],
  ['safety', 'minor', 'Climbing on the compound wall during the break.'],
  ['property', 'minor', 'Damaged a library book (torn pages). Parent asked to replace it.'],
  ['bullying', 'minor', 'Teasing a classmate about his height; spoken to by the class teacher.'],
  ['injury', 'minor', 'Fell on the staircase and scraped both knees. First aid given.'],
  ['injury', 'minor', 'Hit by a cricket ball on the shin during the break; ice applied.'],
  ['discipline', 'minor', 'Shouting in the corridor during the exam period.'],
];
const EXTERNAL = [
  ['PES University', 'B.Tech (Computer Science)'], ['Christ University', 'B.Com'], ['Mount Carmel PU College', 'II PUC (Science)'],
  ['Jain College, Jayanagar', 'I PUC (Commerce)'], ['RV College of Engineering', 'B.E. (Electronics)'], ['Kidzee, JP Nagar', 'Playgroup'],
  ['St. Joseph\'s College', 'B.A. (Journalism)'], ['MS Ramaiah Medical College', 'MBBS'], ['National Public School, Koramangala', 'Grade 11'],
];

async function records(ctx) {
  const sid = ctx.schoolId;
  const L = ctx.logins;
  banner('student records');
  if (RESET.includes('records')) {
    for (const t of ['student_notes', 'student_external_siblings', 'issued_documents']) await run(`reset ${t}`, () => db.from(t).delete().eq('school_id', sid));
    // Documents carried over from the enquiries stay; the rest are this stage's.
    const fresh = ctx.current.students.filter((s) => !s.promoted_from_id).map((s) => s.id);
    await run('reset documents', () => db.from('student_documents').delete().eq('school_id', sid).not('student_id', 'in', `(${fresh.join(',')})`));
  }
  if ((await count('student_notes', sid)) > 0) {
    console.log('· notes already present — kept');
    return;
  }
  const R = rng(`${SCHOOL_CODE}-${SEED}-records`);
  const teacher = L.teacher;

  /* ---- documents for everyone already on the roll ---- */
  const master = await run('docs master', () => db.from('admission_documents').select('id, name, class_names').eq('school_id', sid));
  const docRows = [];
  const onFile = (s, when) => {
    const joinedLate = s.date_of_admission && classIdx(s.class_name) - Math.max(0, Math.round((new Date(when) - new Date(s.date_of_admission)) / 3.156e10)) >= 3;
    const add = (name, status, extra = {}) => {
      const m = master.find((x) => x.name === name);
      docRows.push({ school_id: sid, student_id: s.id, document_id: m?.id ?? null, name, status, uploaded_by: L.frontdesk, created_at: ts(when, '11:00'), updated_at: ts(when, '11:00'), ...extra });
    };
    add('Birth Certificate', R.chance(0.95) ? 'collected' : 'soft_copy', { issued_on: addDays(s.dob, R.int(10, 40)) });
    add('Aadhaar Card (Child)', weighted(R, [['collected', 82], ['soft_copy', 12], ['pending', 6]]));
    add('Passport-size Photographs', 'collected');
    add("Parents' Aadhaar / ID Proof", R.chance(0.9) ? 'collected' : 'soft_copy');
    add('Address Proof', R.chance(0.8) ? 'collected' : 'pending');
    if (joinedLate) {
      add('Transfer Certificate', 'collected');
      add('Previous Report Card', R.chance(0.85) ? 'collected' : 'soft_copy');
    }
    if (PRE.includes(s.class_name)) add('Immunization Card', R.chance(0.75) ? 'collected' : 'pending');
    if (s.details?.category && s.details.category !== 'General' && R.chance(0.7)) add('Caste / Category Certificate', 'collected');
    if (R.chance(0.45)) add('Transport Consent Form', 'collected');
    add('Photo & Media Consent', R.chance(0.88) ? 'collected' : 'pending');
    if (classIdx(s.class_name) >= 8) add('Code of Conduct Undertaking', R.chance(0.8) ? 'collected' : 'pending');
    if (R.chance(0.2)) add('Medical Fitness Certificate', 'collected', { issued_on: addDays(when, -R.int(5, 40)) });
  };
  for (const s of ctx.current.students.filter((x) => x.promoted_from_id)) onFile(s, ctx.officeDay(addDays('2026-06-08', R.int(0, 30))));
  for (const s of ctx.past.students.filter((x) => x.status === 'inactive')) onFile(s, ctx.officeDay(addDays('2025-06-02', R.int(0, 30))));
  // The new admissions got their papers from the enquiry; add what is collected after joining.
  for (const s of ctx.current.students.filter((x) => !x.promoted_from_id)) {
    const when = ctx.officeDay(s.date_of_admission > '2026-06-08' ? s.date_of_admission : '2026-06-10');
    docRows.push({ school_id: sid, student_id: s.id, document_id: null, name: 'Photo & Media Consent', status: 'collected', uploaded_by: L.frontdesk, created_at: ts(when, '12:00'), updated_at: ts(when, '12:00') });
  }
  for (let i = 0; i < docRows.length; i += 400) {
    const part = docRows.slice(i, i + 400);
    await run('student documents', () => db.from('student_documents').upsert(part, { onConflict: 'student_id,name', ignoreDuplicates: true }));
  }

  /* ---- letters and certificates through the register ---- */
  const letterTemplates = await run('letter templates', () => db.from('document_templates').select('id, name').eq('school_id', sid).eq('kind', 'letter').eq('is_active', true));
  const tpl = (want) => letterTemplates.find((t) => t.name.toLowerCase().includes(want)) ?? letterTemplates.find((t) => t.name.toLowerCase().includes('letterhead')) ?? letterTemplates[0];
  const issued = [];
  if (letterTemplates.length) {
    const passOuts = ctx.past.students.filter((s) => s.status === 'inactive');
    for (const s of passOuts) {
      const exitDay = s.inactive_from >= '2026-03-31' ? ctx.officeDay(addDays('2026-04-08', R.int(0, 20))) : ctx.officeDay(addDays(s.inactive_from, 2));
      issued.push({ s, when: exitDay, t: tpl('character'), fields: { subject: 'Character Certificate', conduct: R.pick(['Very good', 'Good', 'Good', 'Excellent']), purpose: s.inactive_from >= '2026-03-31' ? 'Admission to PU college' : 'Admission to a new school' } });
    }
    const BONA = ['Passport application', 'Opening a bank account', 'Scholarship application (State Merit)', 'Aadhaar address update', 'Sports association registration', 'Visa application (family travel)', 'Railway concession'];
    for (const [y, n] of [[ctx.past, 11], [ctx.current, 16]]) {
      for (let i = 0; i < n; i++) {
        const d = R.pick(y.days.filter((x) => x >= `${y.start.slice(0, 4)}-06-08`));
        const s = R.pick(ctx.rollOn(d));
        issued.push({ s, when: d, t: tpl('bonafide'), fields: { subject: 'Bonafide Certificate', purpose: R.pick(BONA) } });
      }
    }
    issued.sort((a, b) => a.when.localeCompare(b.when));
    const docs = [];
    for (const x of issued) {
      const no = await run('letter number', () =>
        db.rpc('next_series_no', {
          p_school_id: sid, p_doc_type: 'letter', p_template: x.t.name, p_class: x.s.class_name,
          p_fee_type: null, p_fee_category: null, p_template_id: x.t.id, p_class_id: x.s.class_id, p_session_id: x.s.academic_session_id,
        }),
      );
      docs.push({
        school_id: sid, student_id: x.s.id, kind: 'letter', template_id: x.t.id, template_name: x.t.name, class_name: x.s.class_name, section: x.s.section,
        document_no: no, fields: x.fields, issued_by: R.chance(0.7) ? L.frontdesk : L.principal, issued_at: ts(x.when, clock(R, 10, 15)),
      });
    }
    await insertRows('issued documents', 'issued_documents', docs);
  }

  /* ---- notes ---- */
  const notes = [];
  const authors = { academic: teacher, behaviour: teacher, attendance: teacher, fees: L.accounts, health: L.frontdesk, meeting: L.principal, phone_call: L.frontdesk, general: L.frontdesk };
  for (const [y, n] of [[ctx.past, 38], [ctx.current, 52]]) {
    const days = y.days.filter((d) => d >= `${y.start.slice(0, 4)}-06-02`);
    for (let i = 0; i < n; i++) {
      const d = R.pick(days);
      const s = R.pick(ctx.rollOn(d));
      const cat = weighted(R, [['academic', 18], ['behaviour', 10], ['attendance', 12], ['fees', 10], ['health', 8], ['meeting', 14], ['phone_call', 16], ['general', 12]]);
      const at = ts(d, clock(R, 9, 16));
      notes.push({ school_id: sid, student_id: s.id, noted_on: d, category: cat, body: R.pick(NOTES[cat]), created_by: authors[cat], created_at: at, updated_at: at });
    }
  }
  await insertRows('notes', 'student_notes', notes);

  /* ---- brothers and sisters elsewhere ---- */
  const ext = [];
  const families = R.shuffle(ctx.current.students.filter((s) => s.status === 'active')).slice(0, 22);
  for (const s of families) {
    const g = R.chance(0.5) ? 'M' : 'F';
    const pool = COMMUNITY.find((c) => c.religion === s.religion) ?? COMMUNITY[0];
    const younger = ageOn(s.dob, AS_OF) >= 7 && R.chance(0.2);
    const dob = younger ? addDays(AS_OF, -R.int(550, 1000)) : addDays(s.dob, -R.int(4, 10) * 365 - R.int(0, 200));
    const age = ageOn(dob, AS_OF);
    const [inst, course] = younger
      ? EXTERNAL.find((x) => x[1] === 'Playgroup')
      : age >= 18
        ? R.pick(EXTERNAL.filter((x) => /^(B\.|MBBS)/.test(x[1])))
        : age >= 16
          ? R.pick(EXTERNAL.filter((x) => x[1].includes('PUC')))
          : ['National Public School, Koramangala', `Grade ${Math.max(1, Math.min(10, Math.floor(age) - 5))}`];
    ext.push({ school_id: sid, student_id: s.id, name: `${R.pick(g === 'M' ? pool.boys : pool.girls)} ${s.last_name}`, gender: GENDER_WORD[g], dob, institution: inst, course, created_at: ts('2026-06-15', '11:00') });
  }
  await insertRows('external siblings', 'student_external_siblings', ext);
  console.log(`✓ ${docRows.length} student documents, ${issued.length} letters/certificates issued, ${notes.length} notes, ${ext.length} external siblings`);
}

/** The conduct register on the student file (`student_incidents`), not the nurse's. */
async function conduct(ctx) {
  const sid = ctx.schoolId;
  const L = ctx.logins;
  banner('conduct register');
  const mine = (q) => q.neq('reported_by', 'Nurse visit log');
  if (RESET.includes('conduct')) {
    const ids = (await selectAll('conduct', () => mine(db.from('student_incidents').select('id').eq('school_id', sid)).order('id'))).map((r) => r.id);
    for (let i = 0; i < ids.length; i += 150) await run('reset follow-ups', () => db.from('incident_follow_ups').delete().in('incident_id', ids.slice(i, i + 150)));
    await run('reset conduct', () => mine(db.from('student_incidents').delete().eq('school_id', sid)));
  }
  if ((await count('student_incidents', sid, mine)) > 0) {
    console.log('· conduct entries already present — kept');
    return;
  }
  const R = rng(`${SCHOOL_CODE}-${SEED}-conduct`);
  const rows = [];
  for (const [y, n] of [[ctx.past, 14], [ctx.current, 13], ['recent', 3]]) {
    const days = y === 'recent' ? ctx.current.days.filter((d) => d >= near('2026-10-26')) : y.days.filter((d) => d >= `${y.start.slice(0, 4)}-06-08`);
    for (let i = 0; i < n; i++) {
      const d = R.pick(days);
      const s = R.pick(ctx.rollOn(d));
      const [category, severity, description] = y === 'recent' ? R.pick(CONDUCT.filter((c) => c[0] !== 'commendation')) : R.pick(CONDUCT);
      const open = y === 'recent';
      const informed = category !== 'commendation' && (open ? i > 0 : R.chance(0.7));
      const ct = ctx.sectionTeacher(s);
      rows.push({
        school_id: sid, student_id: s.id, occurred_on: d, category, severity, description,
        action_taken: category === 'commendation' ? 'Appreciated in the assembly; certificate given.' : category === 'injury' ? 'First aid by the nurse.' : 'Spoken to; note sent home in the diary.',
        reported_by: staffName(ct) ?? 'Class teacher', parents_informed: informed, informed_on: informed ? d : null,
        status: open ? 'open' : 'resolved', resolved_on: open ? null : addDays(d, R.int(0, 5)),
        resolution: open ? null : category === 'commendation' ? 'Recorded.' : 'No repeat reported.',
        recorded_by: L.teacher, location: category === 'injury' || category === 'safety' ? 'Playground' : null,
        created_at: ts(d, clock(R, 10, 15)), updated_at: ts(d, '16:00'),
      });
    }
  }
  const inserted = await insertRows('conduct', 'student_incidents', rows, { select: 'id, occurred_on, status, category' });
  const fu = inserted
    .filter((r) => r.category !== 'commendation' && (r.status === 'open' || R.chance(0.25)))
    .map((r) => ({ school_id: sid, incident_id: r.id, noted_on: r.occurred_on, note: r.status === 'open' ? 'Class teacher to speak to the parents at pick-up.' : 'Parent acknowledged the note in the diary.', created_by: L.teacher, created_at: ts(r.occurred_on, '15:20') }));
  if (fu.length) await insertRows('conduct follow-ups', 'incident_follow_ups', fu);
  console.log(`✓ ${rows.length} conduct entries (${rows.filter((r) => r.occurred_on <= '2026-03-31').length} in 2025-26, ${rows.filter((r) => r.status === 'open').length} open), ${fu.length} follow-ups`);
}

/* ========================================================================== */
/* 6. FAMILY — matching the app's way, then decisions                          */
/* ========================================================================== */

async function family(ctx) {
  const sid = ctx.schoolId;
  const L = ctx.logins;
  banner('families: siblings and staff parents');
  if (RESET.includes('family')) {
    await run('reset links', () => db.from('student_family_links').delete().eq('school_id', sid));
  }
  if ((await count('student_family_links', sid)) > 0) {
    console.log('· family decisions already present — kept');
    return;
  }
  const R = rng(`${SCHOOL_CODE}-${SEED}-family`);
  const roll = ctx.current.students.filter((s) => s.status === 'active');
  const currentIds = new Set(ctx.current.students.map((s) => s.id));

  // The board's "Look again" button, one child at a time: recheck_student_family
  // reads current_school_id(), so it runs as the principal.
  const client = await signedIn('principal');
  let n = 0;
  for (const s of roll) {
    await run(`recheck ${s.admission_no}`, () => client.rpc('recheck_student_family', { p_student_id: s.id }));
    if (++n % 100 === 0) console.log(`  … rechecked ${n} / ${roll.length}`);
  }
  await signOutHere(client);

  // Each year is its own student row, so the matcher pairs every promoted
  // child with their own 2025-26 row (same parents, same phone) — and with
  // their siblings' old rows. Only this year's rows are a family on the board.
  const matches = await selectAll('matches', () => db.from('student_sibling_matches').select('id, student_id, sibling_id, matched_on, confidence').eq('school_id', sid).order('id'));
  const stale = matches.filter((m) => !currentIds.has(m.sibling_id) || !currentIds.has(m.student_id));
  for (let i = 0; i < stale.length; i += 150) {
    const ids = stale.slice(i, i + 150).map((m) => m.id);
    await run('drop cross-year matches', () => db.from('student_sibling_matches').delete().in('id', ids));
  }
  const kept = matches.filter((m) => !stale.includes(m));
  await run('date matches', () => db.from('student_sibling_matches').update({ matched_at: '2026-06-12T06:00:00Z' }).eq('school_id', sid).gt('matched_at', FRESH));
  await run('date staff matches', () => db.from('student_staff_parents').update({ matched_at: '2026-06-12T06:00:00Z' }).eq('school_id', sid).gt('matched_at', FRESH));

  // Decisions: most strong pairs confirmed, one namesake rejected, a few left for the office.
  const existing = await selectAll('sibling rows', () => db.from('student_siblings').select('student_id, sibling_id').eq('school_id', sid).order('id'));
  const linked = new Set(existing.map((x) => `${x.student_id}:${x.sibling_id}`));
  const seen = new Set();
  const links = [];
  for (const m of kept.sort((a, b) => a.student_id.localeCompare(b.student_id))) {
    const pair = [m.student_id, m.sibling_id].sort().join(':');
    if (seen.has(pair) || linked.has(`${m.student_id}:${m.sibling_id}`)) continue;
    seen.add(pair);
    const strong = m.confidence === 'strong';
    if (strong && R.chance(0.15)) continue; // still on the board, waiting for the office
    if (!strong && !R.chance(0.3)) continue;
    const at = ts(ctx.officeDay(addDays('2026-06-15', R.int(0, 40))), clock(R, 10, 16));
    links.push({ school_id: sid, student_id: m.student_id, kind: 'sibling', sibling_id: m.sibling_id, decision: strong ? 'confirmed' : 'rejected', matched_on: m.matched_on, note: strong ? null : 'Different family — same name. Checked with the class teacher.', decided_by: L.frontdesk, decided_at: at });
  }

  // Staff parents: two teachers whose children study here, confirmed.
  const staffMatches = await selectAll('staff matches', () => db.from('student_staff_parents').select('student_id, staff_id, matched_on, relation, confidence').eq('school_id', sid).order('id'));
  const teachers = new Set(ctx.staff.filter((s) => s.department === 'Academics' && s.designation !== 'Principal').map((s) => s.id));
  const designation = (id) => ctx.staff.find((s) => s.id === id)?.designation ?? '';
  const phoneOf = (id) => ctx.studentById.get(id)?.phone;
  const chosen = [];
  const candidates = R.shuffle(staffMatches.filter((x) => currentIds.has(x.student_id) && teachers.has(x.staff_id) && x.relation))
    .sort((a, b) => (/Teacher/.test(designation(a.staff_id)) ? 0 : 1) - (/Teacher/.test(designation(b.staff_id)) ? 0 : 1));
  for (const m of candidates) if (chosen.length < 2 && !chosen.some((p) => p.staff_id === m.staff_id)) chosen.push(m);
  // A teacher with two children here is the parent of both.
  const picks = staffMatches.filter((x) => chosen.some((c) => c.staff_id === x.staff_id && phoneOf(c.student_id) === phoneOf(x.student_id) && currentIds.has(x.student_id)));
  let staffNote = `${chosen.length} teachers confirmed from the matcher (${picks.length} children)`;
  if (chosen.length < 2) {
    // The matcher found too few; the office links the rest by hand, as the board allows.
    const byHand = [['Neha', 'Kapoor', 'mother'], ['Manjunath', 'Gowda', 'father'], ['Priya', 'Iyer', 'mother']];
    for (const [f, l, rel] of byHand) {
      if (new Set(picks.map((p) => p.staff_id)).size >= 2) break;
      const t = ctx.staffBy(f, l);
      const kid = roll.find((s) => s.last_name === l && !picks.some((p) => p.student_id === s.id) && classIdx(s.class_name) <= 8);
      if (t && kid && !picks.some((p) => p.staff_id === t.id)) picks.push({ student_id: kid.id, staff_id: t.id, relation: rel, matched_on: null, manual: true });
    }
    staffNote += `, ${picks.filter((p) => p.manual).length} linked by hand`;
  }
  for (const p of picks) {
    links.push({ school_id: sid, student_id: p.student_id, kind: 'staff_child', staff_id: p.staff_id, relation: p.relation, decision: 'confirmed', matched_on: p.matched_on, note: 'Staff ward — confirmed with the teacher.', decided_by: L.principal, decided_at: ts('2026-06-20', '12:00') });
  }
  // One possible staff match that is just a namesake: a staff member nobody
  // confirmed, preferably not a teacher.
  const namesake = staffMatches
    .filter((x) => currentIds.has(x.student_id) && x.confidence === 'possible' && !picks.some((p) => p.staff_id === x.staff_id))
    .sort((a, b) => (/Teacher|Principal/.test(designation(a.staff_id)) ? 1 : 0) - (/Teacher|Principal/.test(designation(b.staff_id)) ? 1 : 0))[0];
  if (namesake) links.push({ school_id: sid, student_id: namesake.student_id, kind: 'staff_child', staff_id: namesake.staff_id, relation: namesake.relation, decision: 'rejected', matched_on: namesake.matched_on, note: 'Not related — same name.', decided_by: L.principal, decided_at: ts('2026-06-20', '12:05') });
  if (links.length) await insertRows('family decisions', 'student_family_links', links);
  await run('date sibling rows', () => db.from('student_siblings').update({ created_at: '2026-06-20T06:30:00Z' }).eq('school_id', sid).gt('created_at', FRESH));
  console.log(`✓ rechecked ${roll.length} children: ${kept.length} sibling matches kept (${stale.length} cross-year rows dropped), ${staffMatches.length} staff-parent matches; ${links.filter((l) => l.kind === 'sibling' && l.decision === 'confirmed').length} sibling pairs confirmed, ${links.filter((l) => l.decision === 'rejected').length} rejected; staff parents: ${staffNote}`);
}

/* ========================================================================== */
/* 7. SIBLINGS — every real family linked, in both years                       */
/* ========================================================================== */

/**
 * Families as core made them: children who share a guardian row (or the
 * father's phone core wrote on every child of the family). Returns a family
 * key per student row; a child's two year-rows share it.
 */
async function familyKeys(ctx) {
  const sid = ctx.schoolId;
  const links = await selectAll('guardian links', () => db.from('guardian_students').select('id, guardian_id, student_id').eq('school_id', sid).order('id'));
  const parent = new Map(ctx.allStudents.map((s) => [s.id, s.id]));
  const find = (x) => {
    while (parent.get(x) !== x) {
      parent.set(x, parent.get(parent.get(x)));
      x = parent.get(x);
    }
    return x;
  };
  const union = (a, b) => {
    if (!parent.has(a) || !parent.has(b)) return;
    const ra = find(a);
    const rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };
  const first = new Map();
  for (const l of links) {
    if (first.has(l.guardian_id)) union(first.get(l.guardian_id), l.student_id);
    else first.set(l.guardian_id, l.student_id);
  }
  // The promotion chain is one child, and so one family.
  for (const s of ctx.current.students) if (s.promoted_from_id) union(s.id, s.promoted_from_id);
  return { key: (id) => find(id), links };
}

async function siblingLinks(ctx) {
  const sid = ctx.schoolId;
  const L = ctx.logins;
  banner('sibling links — every family, both years');
  const fam = await familyKeys(ctx);
  const pairs = [];
  const families = {};
  for (const y of [ctx.past, ctx.current]) {
    const groups = new Map();
    for (const s of y.students) {
      const k = fam.key(s.id);
      if (!groups.has(k)) groups.set(k, []);
      groups.get(k).push(s);
    }
    const multi = [...groups.values()].filter((g) => g.length > 1);
    families[y.name] = { families: multi.length, pairs: 0 };
    for (const g of multi) {
      const ids = g.map((s) => s.id).sort();
      for (let i = 0; i < ids.length; i++) {
        for (let j = i + 1; j < ids.length; j++) {
          pairs.push({ a: ids[i], b: ids[j], year: y });
          families[y.name].pairs++;
        }
      }
    }
  }
  const genuine = new Set(pairs.map((p) => `${p.a}:${p.b}`));
  const pairKey = (x, y) => (x < y ? `${x}:${y}` : `${y}:${x}`);

  const decisions = await selectAll('sibling decisions', () => db.from('student_family_links').select('id, student_id, sibling_id, decision').eq('school_id', sid).eq('kind', 'sibling').order('id'));
  const byPair = new Map();
  for (const d of decisions) {
    const k = pairKey(d.student_id, d.sibling_id);
    if (!byPair.has(k)) byPair.set(k, []);
    byPair.get(k).push(d);
  }
  const R = rng(`${SCHOOL_CODE}-${SEED}-sibling-links`);
  const decidedOn = (y) => ts(ctx.officeDay(addDays(`${y.start.slice(0, 4)}-06-15`, R.int(0, 20))), clock(R, 10, 16));

  // A genuine pair someone said no to was a mistake: the answer becomes yes.
  const flipUp = [];
  const fresh = [];
  for (const p of pairs) {
    const ds = byPair.get(`${p.a}:${p.b}`) ?? [];
    if (ds.some((d) => d.decision === 'confirmed')) continue;
    const rejected = ds.find((d) => d.decision === 'rejected');
    if (rejected) flipUp.push(rejected.id);
    else fresh.push({ school_id: sid, student_id: p.a, kind: 'sibling', sibling_id: p.b, staff_id: null, relation: null, decision: 'confirmed', matched_on: null, note: null, decided_by: L.frontdesk, decided_at: decidedOn(p.year) });
  }
  // And a "yes" between two different families is the false positive.
  const flipDown = decisions.filter((d) => d.decision === 'confirmed' && !genuine.has(pairKey(d.student_id, d.sibling_id))).map((d) => d.id);
  for (let i = 0; i < flipUp.length; i += 100) {
    await run('confirm genuine pairs', () => db.from('student_family_links').update({ decision: 'confirmed', note: null }).in('id', flipUp.slice(i, i + 100)));
  }
  for (let i = 0; i < flipDown.length; i += 100) {
    await run('reject false pairs', () => db.from('student_family_links').update({ decision: 'rejected', note: 'Different family — checked against the guardian records.' }).in('id', flipDown.slice(i, i + 100)));
  }
  for (let i = 0; i < fresh.length; i += 200) {
    const part = fresh.slice(i, i + 200);
    await run('sibling decisions', () => db.from('student_family_links').upsert(part, { onConflict: 'student_id,kind,target_id' }));
  }

  // Any sibling row left over that joins two families (none expected).
  const rows = await selectAll('sibling rows', () => db.from('student_siblings').select('id, student_id, sibling_id, created_at').eq('school_id', sid).order('id'));
  const stray = rows.filter((r) => !genuine.has(pairKey(r.student_id, r.sibling_id)));
  const crossYear = stray.filter((r) => fam.key(r.student_id) === fam.key(r.sibling_id));
  if (crossYear.length) console.log(`  · ${crossYear.length / 2} link(s) to an elder sibling who has since left (last year's row) — kept`);
  if (stray.length > crossYear.length) console.log(`  ! ${(stray.length - crossYear.length) / 2} sibling link(s) join different families — left for review`);

  // The triggers stamped the new rows with today; they were linked at the start of each year.
  const pastIds = ctx.past.students.map((s) => s.id);
  for (let i = 0; i < pastIds.length; i += 150) {
    await run('date sibling rows', () => db.from('student_siblings').update({ created_at: '2025-06-20T06:30:00Z' }).in('student_id', pastIds.slice(i, i + 150)).gt('created_at', FRESH));
  }
  await run('date sibling rows', () => db.from('student_siblings').update({ created_at: '2026-06-20T06:30:00Z' }).eq('school_id', sid).gt('created_at', FRESH));

  const linked = new Set(rows.map((r) => pairKey(r.student_id, r.sibling_id)));
  const after = await selectAll('sibling rows', () => db.from('student_siblings').select('student_id, sibling_id').eq('school_id', sid).order('id'));
  const have = new Set(after.map((r) => pairKey(r.student_id, r.sibling_id)));
  const missing = pairs.filter((p) => !have.has(`${p.a}:${p.b}`)).length;
  console.log(`✓ ${Object.entries(families).map(([y, f]) => `${y}: ${f.families} families, ${f.pairs} pairs`).join('; ')} — ${fresh.length} new decisions, ${flipUp.length} rejections reversed, ${flipDown.length} false links rejected; ${linked.size} → ${have.size} linked pairs, ${missing} missing`);
}

/* ========================================================================== */
/* 8. STUDENT DETAILS — the blanks on the Record tab                           */
/* ========================================================================== */

const MARKS = ['A mole on the left cheek', 'A mole above the right eyebrow', 'A small scar on the right knee', 'A birthmark on the left forearm', 'A scar on the chin', 'A mole on the neck (left side)', 'A small scar on the left elbow', 'A birthmark behind the right ear', 'A mole near the upper lip', 'A scar on the right thumb'];
const DOCTORS = [['Dr Ramesh Babu (paediatrician)', '080-2658 4412'], ['Dr Sunanda Kulkarni', '080-2649 7731'], ['Dr Arun Shetty (family physician)', '080-2676 1180'], ['Dr Fathima Banu', '080-2663 9024'], ['Dr K. S. Prakash', '080-4152 3307']];
const HOSPITALS = ["Rainbow Children's Hospital, Bannerghatta Road", 'Apollo Hospital, Jayanagar', 'Fortis Hospital, Bannerghatta Road', 'Sakra World Hospital', 'Manipal Hospital, Jayanagar', 'Sagar Hospital, Jayanagar'];
const WORK = {
  'Software Engineer': [['Infosys', 'Wipro', 'Accenture', 'IBM India', 'Bosch Global Software', 'Oracle India', 'SAP Labs', 'TCS'], ['Senior Software Engineer', 'Technical Lead', 'Software Architect'], [1800000, 4500000]],
  Business: [['Self-employed'], ['Proprietor', 'Managing Partner'], [1200000, 6000000]],
  Doctor: [['Fortis Hospital', 'Apollo Hospital', 'Manipal Hospital', 'Own clinic'], ['Consultant', 'Senior Resident', 'Physician'], [2400000, 6000000]],
  'Government Employee': [['BBMP', 'KPTCL', 'Karnataka Secretariat', 'South Western Railway', 'BSNL'], ['Section Officer', 'Assistant Engineer', 'Superintendent'], [600000, 1400000]],
  'Bank Officer': [['State Bank of India', 'Canara Bank', 'HDFC Bank', 'ICICI Bank'], ['Assistant Manager', 'Branch Manager', 'Credit Officer'], [900000, 1800000]],
  'Chartered Accountant': [['{surname} & Associates', 'Deloitte', 'KPMG'], ['Partner', 'Manager — Audit'], [1500000, 4000000]],
  Advocate: [['High Court of Karnataka', 'City Civil Court'], ['Advocate'], [800000, 3000000]],
  'Shop Owner': [['Self-employed'], ['Proprietor'], [400000, 1200000]],
  Architect: [['Own practice', 'Mindspace Architects'], ['Principal Architect', 'Architect'], [1000000, 2500000]],
  'Sales Manager': [['Hindustan Unilever', 'Asian Paints', 'Tata Motors', 'ITC'], ['Area Sales Manager', 'Regional Manager'], [1000000, 2200000]],
  Pharmacist: [['Apollo Pharmacy', 'MedPlus'], ['Pharmacist'], [400000, 800000]],
  'Civil Engineer': [['L&T Construction', 'Prestige Group', 'Sobha Ltd', 'Brigade Group'], ['Site Engineer', 'Project Engineer'], [800000, 1800000]],
  Professor: [['Christ University', 'RV College of Engineering', 'Bangalore University', 'PES University'], ['Associate Professor', 'Assistant Professor'], [900000, 2000000]],
  'Police Officer': [['Karnataka State Police'], ['Sub-Inspector', 'Inspector'], [700000, 1200000]],
  'Real Estate': [['Self-employed'], ['Director'], [1000000, 4000000]],
  'Project Manager': [['Infosys', 'Accenture', 'Capgemini', 'Cognizant'], ['Project Manager', 'Delivery Manager'], [2200000, 4000000]],
  Teacher: [['Kendriya Vidyalaya', 'Delhi Public School', 'National Public School'], ['Teacher', 'PGT'], [400000, 900000]],
  Nurse: [['Narayana Health', 'St. John\'s Medical College Hospital'], ['Staff Nurse'], [400000, 700000]],
  'HR Manager': [['Infosys', 'Flipkart', 'Biocon'], ['HR Manager', 'HR Business Partner'], [1200000, 2600000]],
  Designer: [['Freelance', 'Myntra'], ['Designer', 'Senior Designer'], [700000, 1600000]],
};

async function studentDetails(ctx) {
  const sid = ctx.schoolId;
  banner('student details');
  const fam = await familyKeys(ctx);
  const houses = await run('houses', () => db.from('houses').select('id, name').eq('school_id', sid));
  const houseName = new Map(houses.map((h) => [h.id, h.name]));
  const enquiries = await run('enquiries', () => db.from('admission_enquiries').select('student_id, previous_school').eq('school_id', sid).not('student_id', 'is', null));
  const prevSchool = new Map(enquiries.map((e) => [e.student_id, e.previous_school]));
  const extra = await selectAll('student rows', () => db.from('students').select('id, inactive_reason, phone, email, guardian_phone, details').eq('school_id', sid).order('id'));
  const row = new Map(extra.map((x) => [x.id, x]));
  const staff = await run('staff', () => db.from('staff').select('id, first_name, last_name, dob, phone, email, designation, details').eq('school_id', sid));
  // Only the staff parents the office CONFIRMED (the family step, or by hand).
  // `student_staff_parents` also holds the matcher's unconfirmed name-only
  // guesses, and a namesake there is somebody else's family: giving it the
  // teacher's phone collides with the real family's guardian, who already has it.
  const staffParents = await run('staff parents', () =>
    db.from('student_family_links').select('student_id, staff_id, relation').eq('school_id', sid).eq('kind', 'staff_child').eq('decision', 'confirmed'),
  );

  // The staff parents, by family: every row of the child and its siblings, both years.
  const staffSide = new Map();
  for (const m of staffParents) {
    const t = staff.find((s) => s.id === m.staff_id);
    if (!t || !m.relation || m.relation === 'parent') continue;
    staffSide.set(fam.key(m.student_id), { staff: t, side: m.relation });
  }

  const famChildren = new Map();
  for (const s of ctx.allStudents) {
    const k = fam.key(s.id);
    if (!famChildren.has(k)) famChildren.set(k, []);
    famChildren.get(k).push(s);
  }
  const occ = (title, R, surname) => {
    const w = WORK[title];
    if (!w) return null;
    return { org: R.pick(w[0]).replace('{surname}', surname), desig: R.pick(w[1]), income: String(Math.round(R.int(w[2][0], w[2][1]) / 10000) * 10000) };
  };

  const updates = [];
  const topLevel = [];
  for (const s of ctx.allStudents) {
    const cur = row.get(s.id);
    const d0 = cur?.details ?? {};
    const k = fam.key(s.id);
    const C = rng(`${SEED}-child-details-${s.admission_no}`);
    const F = rng(`${SEED}-family-details-${k}`);
    const num = Number(String(s.admission_no).replace(/\D/g, '')) || 0;
    const doaYear = Number((s.date_of_admission ?? s.year.start).slice(0, 4));
    const rowYear = Number(s.year.start.slice(0, 4));
    const admIdx = Math.max(0, classIdx(s.class_name) - Math.max(0, rowYear - doaYear));
    const kids = famChildren.get(k);
    const eldest = kids.map((x) => x.dob).filter(Boolean).sort()[0] ?? s.dob;
    const fatherDob = addDays(eldest, -R1(F, 27, 36) * 365 - F.int(0, 300));
    const motherDob = addDays(fatherDob, F.int(1, 6) * 365 + F.int(0, 200));
    const fw = occ(d0.father_occupation, F, s.last_name);
    const mw = occ(d0.mother_occupation, F, s.last_name);
    const doctor = F.chance(0.6) ? F.pick(DOCTORS) : null;
    const gen = {
      house: houseName.get(s.house_id) ?? undefined,
      admission_class: CLASSES[admIdx],
      identification_marks: C.pick(MARKS),
      student_reg_no: `DS1/${doaYear}/${pad(num, 4)}`,
      serial_number: String(num),
      attendance_code: String(1000 + num),
      fee_due_from: s.date_of_admission && s.date_of_admission > `${doaYear}-04-01` ? s.date_of_admission : `${doaYear}-04-01`,
      allergies: C.chance(0.86) ? 'None known' : C.pick(['Dust', 'Pollen', 'Peanuts', 'Penicillin', 'Lactose intolerance', 'Prawns']),
      medical_conditions: C.chance(0.92) ? undefined : C.pick(['Mild asthma — inhaler kept in the school bag', 'Seasonal wheezing in winter', 'Myopia — wears spectacles', 'Eczema on the arms']),
      learning_disability: C.chance(0.99) ? 'no' : 'yes',
      serious_disease: 'no',
      disciplinary_issues: 'no',
      special_needs: 'no',
      doctor_name: doctor?.[0],
      doctor_phone: doctor?.[1],
      preferred_hospital: F.chance(0.7) ? F.pick(HOSPITALS) : undefined,
      landline: F.chance(0.3) ? `080-${F.int(2600, 2699)} ${F.int(1000, 9999)}` : undefined,
      alt_mobile: F.chance(0.25) ? d0.mother_mobile : undefined,
      father_dob: fatherDob,
      mother_dob: motherDob,
      father_organization: fw?.org,
      father_designation: fw?.desig,
      father_income: fw?.income,
      mother_organization: mw?.org,
      mother_designation: mw?.desig,
      mother_income: mw?.income,
      father_national_id: `XXXX XXXX ${F.int(1000, 9999)}`,
      mother_national_id: `XXXX XXXX ${F.int(1000, 9999)}`,
      father_city: d0.city, father_state: d0.state, father_country: d0.country, father_pincode: d0.pincode,
      mother_city: d0.city, mother_state: d0.state, mother_country: d0.country, mother_pincode: d0.pincode,
      father_is_staff: 'no',
      mother_is_staff: 'no',
    };
    if (admIdx >= 1) {
      const pre = admIdx <= 2;
      Object.assign(gen, {
        prev_school_name: prevSchool.get(s.id) ?? (pre ? C.pick(PRESCHOOLS) : C.pick(SCHOOLS)),
        prev_board: pre ? undefined : C.pick(['CBSE', 'CBSE', 'State Board (Karnataka)', 'ICSE']),
        prev_passing_class: CLASSES[admIdx - 1],
        prev_year: `${doaYear - 1}-${String(doaYear).slice(2)}`,
        prev_percentage: pre ? undefined : String(C.int(62, 96)),
        prev_withdrawal_reason: C.pick(['Family moved to Bengaluru', 'Moved closer to home', 'Wanted a CBSE school', 'Previous school offered classes only up to ' + CLASSES[admIdx - 1]]),
      });
    }
    if (s.status === 'inactive' && cur?.inactive_reason) gen.withdrawal_reason = cur.inactive_reason;
    for (const key of Object.keys(gen)) if (gen[key] === undefined || gen[key] === null) delete gen[key];

    // A parent on the staff: the record says so, with the school's own contact.
    const over = {};
    const sp = staffSide.get(k);
    if (sp) {
      const t = sp.staff;
      const side = sp.side;
      Object.assign(over, {
        [`${side}_name`]: `${t.first_name} ${t.last_name}`,
        [`${side}_mobile`]: t.phone,
        [`${side}_email`]: t.email,
        [`${side}_occupation`]: `${t.designation}, ${ctx.school.name}`,
        [`${side}_organization`]: ctx.school.name,
        [`${side}_designation`]: t.designation,
        [`${side}_is_staff`]: 'yes',
        [`${side}_dob`]: t.dob ?? gen[`${side}_dob`],
        ...(t.details?.highest_qualification ? { [`${side}_qualification`]: t.details.highest_qualification } : {}),
        ...(t.details?.basic_salary ? { [`${side}_income`]: String(Number(t.details.basic_salary) * 12) } : {}),
      });
      if (side === 'father' && (cur.phone !== t.phone || cur.email !== t.email)) topLevel.push({ id: s.id, phone: t.phone, guardian_phone: t.phone, email: t.email });
    }
    const merged = { ...gen, ...d0, ...over };
    // jsonb hands keys back in its own order, so compare sorted.
    const canon = (o) => JSON.stringify(Object.keys(o).sort().map((x) => [x, o[x]]));
    if (canon(merged) !== canon(d0)) {
      if (process.env.DEBUG_DETAILS) console.log(s.admission_no, Object.keys(merged).filter((x) => JSON.stringify(merged[x]) !== JSON.stringify(d0[x])).map((x) => `${x}: ${JSON.stringify(d0[x])} → ${JSON.stringify(merged[x])}`).join('; '));
      updates.push({ id: s.id, details: merged });
    }
  }

  // Sequential-ish: three at a time.
  let done = 0;
  const queue = [...updates];
  const worker = async () => {
    while (queue.length) {
      const u = queue.shift();
      await run(`details ${u.id}`, () => db.from('students').update({ details: u.details }).eq('id', u.id).eq('school_id', sid));
      if (++done % 200 === 0) console.log(`  … ${done} / ${updates.length}`);
    }
  };
  await Promise.all([worker(), worker(), worker()]);
  for (const t of topLevel) await run('staff parent contact', () => db.from('students').update({ phone: t.phone, guardian_phone: t.guardian_phone, email: t.email }).eq('id', t.id).eq('school_id', sid));

  // The guardian record is the same parent: same phone and email.
  let guardiansTouched = 0;
  for (const [k, sp] of staffSide) {
    const ids = famChildren.get(k).map((s) => s.id);
    const gids = [...new Set(fam.links.filter((l) => ids.includes(l.student_id)).map((l) => l.guardian_id))];
    if (!gids.length) continue;
    const gs = await run('guardians', () => db.from('guardians').select('id, relation, phone, email').in('id', gids).eq('school_id', sid));
    for (const g of gs.filter((x) => x.relation === sp.side && (x.phone !== sp.staff.phone || x.email !== sp.staff.email))) {
      await run('guardian contact', () => db.from('guardians').update({ phone: sp.staff.phone, email: sp.staff.email }).eq('id', g.id).eq('school_id', sid));
      guardiansTouched++;
    }
  }

  // Staff parents confirmed on every row of their children, both years.
  const decisions = [];
  for (const [k, sp] of staffSide) {
    for (const s of famChildren.get(k)) {
      decisions.push({ school_id: sid, student_id: s.id, kind: 'staff_child', sibling_id: null, staff_id: sp.staff.id, relation: sp.side, decision: 'confirmed', matched_on: ['mobile', 'email', sp.side], note: `${sp.side === 'father' ? 'Father' : 'Mother'} is our ${sp.staff.designation}.`, decided_by: ctx.logins.principal, decided_at: ts(s.year === ctx.past ? '2025-06-20' : '2026-06-20', '12:00') });
    }
  }
  const existing = await run('staff decisions', () => db.from('student_family_links').select('student_id, staff_id, decision').eq('school_id', sid).eq('kind', 'staff_child'));
  const todo = decisions.filter((d) => !existing.some((e) => e.student_id === d.student_id && e.staff_id === d.staff_id && e.decision === 'confirmed'));
  if (todo.length) await run('staff decisions', () => db.from('student_family_links').upsert(todo, { onConflict: 'student_id,kind,target_id' }));

  // The matcher, asked again for these children now their records name the staff contact.
  if (topLevel.length || todo.length || updates.some((u) => staffSide.has(fam.key(u.id)))) {
    const client = await signedIn('principal');
    const currentIds = new Set(ctx.current.students.map((s) => s.id));
    const kids = [...staffSide.keys()].flatMap((k) => famChildren.get(k)).filter((s) => currentIds.has(s.id) && s.status === 'active');
    for (const s of kids) await run(`recheck ${s.admission_no}`, () => client.rpc('recheck_student_family', { p_student_id: s.id }));
    await signOutHere(client);
    const ms = await run('matches', () => db.from('student_sibling_matches').select('id, sibling_id').in('student_id', kids.map((s) => s.id)));
    const stale = ms.filter((m) => !currentIds.has(m.sibling_id)).map((m) => m.id);
    if (stale.length) await run('drop cross-year matches', () => db.from('student_sibling_matches').delete().in('id', stale));
    await run('date matches', () => db.from('student_sibling_matches').update({ matched_at: '2026-06-12T06:00:00Z' }).eq('school_id', sid).gt('matched_at', FRESH));
    await run('date staff matches', () => db.from('student_staff_parents').update({ matched_at: '2026-06-12T06:00:00Z' }).eq('school_id', sid).gt('matched_at', FRESH));
  }
  console.log(`✓ ${updates.length} student rows given details (of ${ctx.allStudents.length}), ${staffSide.size} staff-parent families (${topLevel.length} rows' contact, ${guardiansTouched} guardian rows set to the staff contact), ${todo.length} staff-child decisions confirmed`);
}

/** A whole number of years in [lo, hi] drawn from a family's generator. */
function R1(F, lo, hi) {
  return F.int(lo, hi);
}

/* ========================================================================== */
/* 9. CERTIFICATES — proper designs, and the register on them                  */
/* ========================================================================== */

const CERT_DESIGNS = [
  ['bonafide', 'Bonafide Certificate — Classic'],
  ['character', 'Character Certificate — Classic'],
  ['study', 'Study Certificate — Facts Table'],
];

async function certificates(ctx) {
  const sid = ctx.schoolId;
  const L = ctx.logins;
  banner('certificates');

  // Designs taken from the library the way the gallery does (adoptLibraryTemplate).
  const library = await run('library', () => db.from('template_library').select('id, kind, name, html, page_size, is_active').in('kind', ['letter', 'transfer_certificate']).eq('is_active', true));
  const mine = await run('school designs', () => db.from('document_templates').select('id, kind, name, html, is_active').eq('school_id', sid).in('kind', ['letter', 'transfer_certificate']));
  const tpl = {};
  for (const [key, name] of CERT_DESIGNS) {
    let t = mine.find((m) => m.kind === 'letter' && m.name === name);
    if (!t) {
      const src = library.find((l) => l.kind === 'letter' && l.name === name);
      if (!src) throw new Error(`Library design "${name}" is missing`);
      [t] = await insertRows('adopt design', 'document_templates', [
        { school_id: sid, kind: 'letter', name: src.name, html: src.html, page_size: src.page_size, is_active: true, source_library_id: src.id, created_at: '2025-05-20T06:00:00Z', updated_at: '2025-05-20T06:00:00Z' },
      ], { select: 'id, kind, name' });
    }
    tpl[key] = t;
  }
  // The transfer certificate: one active, non-empty design is what /students/exits prints from.
  let tc = mine.find((m) => m.kind === 'transfer_certificate' && m.is_active && m.html?.trim());
  if (!tc) {
    const src = library.find((l) => l.kind === 'transfer_certificate' && l.name === 'Transfer Certificate — Classic');
    [tc] = await insertRows('adopt TC design', 'document_templates', [
      { school_id: sid, kind: 'transfer_certificate', name: src.name, html: src.html, page_size: src.page_size, is_active: true, source_library_id: src.id, created_at: '2025-05-20T06:00:00Z', updated_at: '2025-05-20T06:00:00Z' },
    ], { select: 'id, kind, name' });
  }

  // The letters issued on the letterhead were these certificates (their own
  // fields say which); they are re-pointed to the design, numbers unchanged.
  const issued = await selectAll('issued', () => db.from('issued_documents').select('id, template_id, template_name, document_no, fields').eq('school_id', sid).eq('kind', 'letter').order('id'));
  const letterhead = mine.find((m) => m.kind === 'letter' && m.name.startsWith('School Letterhead'));
  let repointed = 0;
  for (const [key, subject] of [['bonafide', 'Bonafide Certificate'], ['character', 'Character Certificate']]) {
    const ids = issued.filter((d) => d.template_id === letterhead?.id && d.fields?.subject === subject).map((d) => d.id);
    for (let i = 0; i < ids.length; i += 100) {
      await run('re-point', () => db.from('issued_documents').update({ template_id: tpl[key].id, template_name: tpl[key].name }).in('id', ids.slice(i, i + 100)));
    }
    repointed += ids.length;
  }

  // New issues — study certificates and more bonafides — once.
  const already = await count('issued_documents', sid, (q) => q.eq('template_id', tpl.study.id));
  let added = 0;
  if (!already) {
    const R = rng(`${SCHOOL_CODE}-${SEED}-certificates`);
    const used = new Set(issued.map((d) => d.document_no));
    const plan = [];
    const STUDY = ['Scholarship application (SSP Karnataka)', "Parent's employer — children's education allowance", 'Sports Authority of India trials', 'Passport renewal', 'Income tax claim (tuition fees)', 'Bank education account'];
    const BONA = ['Opening a bank account', 'Passport application', 'Aadhaar address update', 'Visa application (family travel)', 'Railway concession', 'Inter-school sports meet', 'National Talent Search registration'];
    for (const [y, nStudy, nBona] of [[ctx.past, 6, 6], [ctx.current, 8, 8]]) {
      const days = y.days.filter((d) => d >= `${y.start.slice(0, 4)}-06-08`);
      for (const [n, key, list] of [[nStudy, 'study', STUDY], [nBona, 'bonafide', BONA]]) {
        for (let i = 0; i < n; i++) {
          const d = R.pick(days);
          const s = R.pick(ctx.rollOn(d).filter((x) => key !== 'study' || classIdx(x.class_name) >= 3));
          plan.push({ s, d, key, purpose: R.pick(list) });
        }
      }
    }
    plan.sort((a, b) => a.d.localeCompare(b.d));
    const rows = [];
    for (const p of plan) {
      const t = tpl[p.key];
      let no;
      // A number already printed on an earlier certificate is skipped, as a spoilt form would be.
      for (let guard = 0; guard < 80; guard++) {
        no = await run('certificate number', () =>
          db.rpc('next_series_no', {
            p_school_id: sid, p_doc_type: 'letter', p_template: t.name, p_class: p.s.class_name,
            p_fee_type: null, p_fee_category: null, p_template_id: t.id, p_class_id: p.s.class_id, p_session_id: p.s.academic_session_id,
          }),
        );
        if (!used.has(no)) break;
      }
      used.add(no);
      rows.push({
        school_id: sid, student_id: p.s.id, kind: 'letter', template_id: t.id, template_name: t.name, class_name: p.s.class_name, section: p.s.section,
        document_no: no, fields: { purpose: p.purpose }, issued_by: R.chance(0.7) ? L.frontdesk : L.principal, issued_at: ts(p.d, clock(R, 10, 15)),
      });
    }
    await insertRows('certificates', 'issued_documents', rows);
    added = rows.length;
  }
  const byDesign = {};
  for (const d of await selectAll('issued', () => db.from('issued_documents').select('id, template_name').eq('school_id', sid).order('id'))) byDesign[d.template_name] = (byDesign[d.template_name] ?? 0) + 1;
  console.log(`✓ designs: ${Object.values(tpl).map((t) => t.name).join(', ')}; TC design "${tc.name}"; ${repointed} letterhead issues re-pointed, ${added} new — register ${JSON.stringify(byDesign)}`);
}

/* ========================================================================== */

async function main() {
  const ctx = await context();
  console.log(`Stage 50 for ${ctx.school.code} (${ctx.school.name}) up to ${AS_OF}`);
  if (!ctx.logins.principal || !ctx.logins.frontdesk) throw new Error('Run 00-core.mjs first: the seeded logins are missing.');
  const outboxBefore = await count('message_outbox', ctx.schoolId);
  if (wanted('admissions')) await admissions(ctx);
  if (wanted('frontoffice')) await frontOffice(ctx);
  if (wanted('discipline')) await discipline(ctx);
  if (wanted('health')) await health(ctx);
  if (wanted('records')) await records(ctx);
  if (wanted('conduct')) await conduct(ctx);
  if (wanted('family')) await family(ctx);
  if (wanted('siblings')) await siblingLinks(ctx);
  if (wanted('details')) await studentDetails(ctx);
  if (wanted('certificates')) await certificates(ctx);
  const outboxAfter = await count('message_outbox', ctx.schoolId);
  const bell = await count('notifications', ctx.schoolId, (q) => q.gt('created_at', FRESH));
  banner('done');
  console.log(`  message_outbox for ${ctx.school.code}: ${outboxBefore} → ${outboxAfter}; notifications stamped today: ${bell}`);
}

main().catch((error) => {
  console.error(error.message ?? error);
  process.exit(1);
});
