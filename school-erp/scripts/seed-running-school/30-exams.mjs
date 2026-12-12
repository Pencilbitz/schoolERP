/**
 * Stage 30 — examinations, marks, results and report cards, across both years.
 *
 *   2025-2026  Unit Test 1, Half-Yearly, Unit Test 2 and Annual: set up, sat,
 *              keyed by the subject teachers, approved, locked and published
 *              (the Annual on Results Day, 28 March 2026), with remarks.
 *   2026-2027  Unit Test 1 and Half-Yearly marked and published (the
 *              Half-Yearly on 5 October 2026, before the PTM); Unit Test 2 and
 *              the Annual set up and timetabled, nothing keyed.
 *
 * ── How marks land ──────────────────────────────────────────────────────────
 * Exactly the way the entry grid lands them: one `exam_activity_marks` row per
 * child per column, while the assessment is `open`. The database's own triggers
 * fill the scope columns, refuse a write against a locked exam or an approved
 * batch, check a typed grade against its scale, and roll every child's
 * components up into `exam_marks`. Nothing here writes `exam_marks` directly —
 * it only back-dates the `created_at` of the rows the roll-up produced.
 *
 * Then the batch is signed off (the school's approval policy is "named staff":
 * the principal), the assessment is locked, each class is released through an
 * `exam_publications` row shaped exactly as `exam_publish` writes it (inserted
 * directly so `published_at` can carry the real Results Day — the RPC stamps
 * now()), and the assessment is marked published.
 *
 * ── What is deliberately NOT written ────────────────────────────────────────
 * No `exam_notifications` row (a `queued` one is what the dispatch sweeper
 * sends real SMS/e-mail from), nothing in `message_outbox` or `notifications`.
 * No `exam_result_runs`: a ready run must point at a PDF rendered by headless
 * Chrome into storage, which no script can honestly fake.
 *
 * No `exam_marks` row for a grade-only subject (Art, Music, PE, every
 * pre-primary subject). The app keys those grades as `exam_activity_marks.grade`
 * (`writeActivityMarks`) and the engine never rolls them up (0192). The
 * /exams list's "n/m subjects" counter (`exam_session_mark_counts`, 0356) reads
 * only `exam_marks`, so it shows them as unkeyed, as it does for any school
 * grading through the app. A hand-written `exam_marks` row would satisfy the
 * counter but print the subject twice: both the card (`report-card-print.ts`)
 * and the family portal (`my_child_result_lines`, 0358) take every
 * `exam_marks` row AND add a grade line per grade-only map.
 *
 * ── The children ────────────────────────────────────────────────────────────
 * A child's ability, subject strengths and the direction they are heading in
 * are seeded from the 2025-26 row (a promoted child's 2026-27 row reaches it
 * through `promoted_from_id`), so the same child is recognisably the same
 * student in both years. Marks are a pure function of (child, subject,
 * assessment), so a re-run lands on the same numbers.
 *
 * Re-runnable: every step reads what is there and adds only what is missing.
 * `--purge` removes this stage's rows for this school (only), `--verify` only
 * runs the read-back.
 *
 *   node scripts/seed-running-school/30-exams.mjs
 */
import {
  AS_OF,
  addDays,
  banner,
  db,
  eachDay,
  istTimestamp,
  loadContext,
  must,
  rng,
  selectAll,
  signOutHere,
  signedIn,
  weekday,
} from './lib.mjs';

const ARGS = new Set(process.argv.slice(2));

/* -------------------------------------------------------------------------- */
/* The shape of the examination year                                           */
/* -------------------------------------------------------------------------- */

const SUBJECT_ORDER = ['ENG', 'HIN', 'KAN', 'MATH', 'EVS', 'SCI', 'SST', 'CS', 'GK', 'ART', 'MUS', 'PE'];
const SCHOLASTIC = new Set(['ENG', 'HIN', 'KAN', 'MATH', 'EVS', 'SCI', 'SST', 'CS']);
const CO_SCHOLASTIC = new Set(['ART', 'MUS', 'PE']);
const PRE_PRIMARY = new Set(['Nursery', 'LKG', 'UKG']);

/**
 * idx orders the six papers a child sits across the two years, so a child's
 * trend can be applied as one straight line through both of them.
 */
const CALENDAR = {
  past: [
    { code: 'UT1', name: 'Unit Test 1', term: 'T1', type: 'formative', kind: 'ut', seq: 1, weight: 20, from: '2025-07-14', to: '2025-07-19', publish: '2025-07-25', created: '2025-06-16', marked: true, idx: 0, adj: 2 },
    { code: 'HY', name: 'Half-Yearly Examination', term: 'T1', type: 'summative', kind: 'term', seq: 2, weight: 80, from: '2025-09-15', to: '2025-09-26', publish: '2025-10-10', created: '2025-08-18', marked: true, idx: 1, adj: -1 },
    { code: 'UT2', name: 'Unit Test 2', term: 'T2', type: 'formative', kind: 'ut', seq: 1, weight: 20, from: '2025-12-08', to: '2025-12-12', publish: '2025-12-19', created: '2025-11-10', marked: true, idx: 2, adj: 2 },
    { code: 'ANN', name: 'Annual Examination', term: 'T2', type: 'summative', kind: 'term', seq: 2, weight: 80, from: '2026-03-02', to: '2026-03-14', publish: '2026-03-28', created: '2026-02-02', marked: true, idx: 3, adj: -2 },
  ],
  current: [
    { code: 'UT1', name: 'Unit Test 1', term: 'T1', type: 'formative', kind: 'ut', seq: 1, weight: 20, from: '2026-07-13', to: '2026-07-18', publish: '2026-07-24', created: '2026-06-15', marked: true, idx: 4, adj: 2 },
    { code: 'HY', name: 'Half-Yearly Examination', term: 'T1', type: 'summative', kind: 'term', seq: 2, weight: 80, from: '2026-09-16', to: '2026-09-26', publish: '2026-10-05', created: '2026-08-17', marked: true, idx: 5, adj: -1 },
    { code: 'UT2', name: 'Unit Test 2', term: 'T2', type: 'formative', kind: 'ut', seq: 1, weight: 20, from: '2026-12-07', to: '2026-12-11', publish: null, created: '2026-10-26', marked: false, idx: 6, adj: 2 },
    { code: 'ANN', name: 'Annual Examination', term: 'T2', type: 'summative', kind: 'term', seq: 2, weight: 80, from: '2027-03-01', to: '2027-03-13', publish: null, created: '2026-10-28', marked: false, idx: 7, adj: -2 },
  ],
};

const SCALES = [
  {
    key: 'cbse',
    name: 'CBSE 9-Point (Scholastic)',
    kind: 'percent',
    isDefault: true,
    sort: 1,
    description: 'CBSE nine-point grading for scholastic subjects, from the overall percentage.',
    // [grade, min, max, grade point, remark, is_pass, colour]
    bands: [
      ['A1', 91, 100, 10, 'Outstanding', true, '#047857'],
      ['A2', 81, 90.99, 9, 'Excellent', true, '#059669'],
      ['B1', 71, 80.99, 8, 'Very Good', true, '#0d9488'],
      ['B2', 61, 70.99, 7, 'Good', true, '#0284c7'],
      ['C1', 51, 60.99, 6, 'Fair', true, '#4f46e5'],
      ['C2', 41, 50.99, 5, 'Satisfactory', true, '#7c3aed'],
      ['D', 33, 40.99, 4, 'Pass', true, '#d97706'],
      ['E1', 21, 32.99, null, 'Needs Improvement', false, '#dc2626'],
      ['E2', 0, 20.99, null, 'Needs Improvement', false, '#991b1b'],
    ],
  },
  {
    key: 'co',
    name: 'Co-Scholastic (3-Point)',
    kind: 'ordinal',
    isDefault: false,
    sort: 2,
    description: 'CBSE three-point scale for Art Education, Music and Health & Physical Education.',
    bands: [
      ['A', 'Outstanding', 'Consistently excellent participation and skill.', '#047857'],
      ['B', 'Very Good', 'Regular, confident participation.', '#0284c7'],
      ['C', 'Fair', 'Participates; needs encouragement to develop the skill.', '#d97706'],
    ],
  },
  {
    key: 'pre',
    name: 'Early Years (Descriptive)',
    kind: 'ordinal',
    isDefault: false,
    sort: 3,
    description: 'Descriptive levels for Nursery, LKG and UKG — no marks, no ranks.',
    bands: [
      ['Exceeding', 'Exceeding', 'Consistently goes beyond what is expected at this age.', '#047857'],
      ['Secure', 'Secure', 'Does this confidently and independently.', '#0284c7'],
      ['Developing', 'Developing', 'Making steady progress with some support.', '#7c3aed'],
      ['Emerging', 'Emerging', 'Beginning to show this; needs regular support.', '#d97706'],
    ],
  },
];

/** What a pre-primary teacher writes against, under each subject's one graded column. */
const PRE_RUBRICS = {
  ENG: ['Listens to stories and rhymes and responds', 'Recognises letters and their sounds', 'Holds a pencil correctly and forms letters'],
  MATH: ['Counts objects and says number names in order', 'Recognises and writes numerals', 'Sorts and matches by shape, size and colour'],
  EVS: ['Names parts of the body, plants and animals', 'Talks about family, home and neighbourhood', 'Shows curiosity and asks questions'],
  ART: ['Colours neatly within the lines', 'Uses clay, paper and crayons creatively'],
  MUS: ['Sings rhymes with actions', 'Keeps rhythm with claps and simple instruments'],
};
const RUBRIC_LEVELS = ['Consistently', 'Usually', 'Sometimes', 'Not yet'];

/** How hard a subject is on top of a child's general ability. */
const DIFFICULTY = { ENG: 2, HIN: -1, KAN: -4, MATH: -4, EVS: 3, SCI: -2, SST: -1, CS: 4, GK: 1 };

/** Paper order on an exam timetable: the heavy papers spread apart. */
const PAPER_ORDER = ['ENG', 'MATH', 'HIN/KAN', 'SCI', 'EVS', 'SST', 'CS', 'GK'];

const COMMENT_FIELDS = [
  { field_key: 'strengths', label: 'Strengths', field_type: 'text', sort_order: 1 },
  { field_key: 'focus_areas', label: 'Areas to work on', field_type: 'text', sort_order: 2 },
];

const REMARK_PHRASES = [
  ['class_teacher', 'Consistent effort and a positive attitude in class.'],
  ['class_teacher', 'Participates actively and helps classmates.'],
  ['class_teacher', 'Needs to complete homework regularly and on time.'],
  ['class_teacher', 'Should read for at least twenty minutes every day.'],
  ['class_teacher', 'Neat and careful work; well organised.'],
  ['class_teacher', 'Is capable of more — please encourage daily revision.'],
  ['subject_teacher', 'Needs more practice with written answers.'],
  ['subject_teacher', 'Strong grasp of the concepts taught this term.'],
  ['subject_teacher', 'Should revise the chapters marked in the notebook.'],
  ['principal', 'Well done. Keep it up.'],
  ['principal', 'We would like to meet the parents before the next assessment.'],
];

/* -------------------------------------------------------------------------- */
/* Small helpers                                                               */
/* -------------------------------------------------------------------------- */

const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
function gauss(R) {
  const u = Math.max(R(), 1e-9);
  const v = R();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
const chunks = (list, size) => {
  const out = [];
  for (let i = 0; i < list.length; i += size) out.push(list.slice(i, i + size));
  return out;
};
const minTs = (a, b) => (a < b ? a : b);

/** One retry on a timeout or a dropped connection; anything else is a real error. */
async function retry(label, fn) {
  try {
    return await fn(false);
  } catch (error) {
    const msg = String(error?.message ?? error);
    if (!/timeout|canceling statement|fetch failed|ECONNRESET|socket|502|503|504/i.test(msg)) throw error;
    console.log(`  … ${label}: ${msg.slice(0, 80)} — retrying once`);
    await new Promise((r) => setTimeout(r, 3000));
    return fn(true);
  }
}

/** Insert in chunks; a duplicate on the RETRY means the first attempt landed. */
async function insertRows(table, rows, { chunk = 400, select = null } = {}) {
  const out = [];
  for (const part of chunks(rows, chunk)) {
    const attempt = async (isRetry) => {
      const q = db.from(table).insert(part);
      const { data, error } = await (select ? q.select(select) : q);
      if (error) {
        if (isRetry && error.code === '23505' && !select) return [];
        throw new Error(`insert ${table}: ${error.message}${error.details ? ` — ${error.details}` : ''}`);
      }
      return data ?? [];
    };
    out.push(...(await retry(`insert ${table}`, attempt)));
  }
  return out;
}

/** `select … where column in (ids)`, chunked so the URL stays short. */
async function selectIn(label, table, columns, column, ids) {
  const out = [];
  for (const part of chunks(ids, 80)) {
    out.push(...(await selectAll(label, () => db.from(table).select(columns).in(column, part).order('id'))));
  }
  return out;
}

async function update(label, query) {
  return retry(label, async () => must(label, await query()));
}

const pronoun = (s) => (s.gender === 'F' ? { he: 'she', him: 'her', his: 'her', He: 'She', His: 'Her' } : { he: 'he', him: 'him', his: 'his', He: 'He', His: 'His' });
const levelOf = (className) => {
  if (PRE_PRIMARY.has(className)) return 'pre';
  const n = Number(className.replace(/\D/g, ''));
  return n <= 5 ? 'primary' : n <= 8 ? 'middle' : 'secondary';
};
const gradeNo = (className) => Number(className.replace(/\D/g, '')) || 0;

/* -------------------------------------------------------------------------- */
/* Context                                                                     */
/* -------------------------------------------------------------------------- */

const ctx = await loadContext();
const SID = ctx.schoolId;
const PRINCIPAL = ctx.logins.principal;
if (ctx.school.code !== 'DEMOSCH01' && !process.env.SCHOOL) throw new Error('refusing: unexpected school');

const subjectById = new Map(ctx.subjects.map((s) => [s.id, s]));
const codeOf = (subjectId) => subjectById.get(subjectId)?.code;
const subjectNameOf = (code) => ctx.subjects.find((s) => s.code === code)?.name ?? code;
const staffProfile = new Map(ctx.staff.map((s) => [s.id, s.profile_id ?? null]));

const enrolments = await selectAll('student_subjects', () =>
  db.from('student_subjects').select('student_id, class_subject_id, ends_on').eq('school_id', SID).order('id'),
);
const enrolled = new Set(enrolments.filter((r) => !r.ends_on).map((r) => `${r.student_id}|${r.class_subject_id}`));

const holidays = must('holidays', await db.from('holidays').select('start_date, end_date, closes_school').eq('school_id', SID));
const closed = new Set();
for (const h of holidays) if (h.closes_school !== false) for (const d of eachDay(h.start_date, h.end_date)) closed.add(d);
const schoolDaysIn = (from, to) => eachDay(from, to).filter((d) => weekday(d) !== 0 && !closed.has(d));
/** A working day on or after `d`. */
const workingOnOrAfter = (d) => {
  let x = d;
  while (weekday(x) === 0 || closed.has(x)) x = addDays(x, 1);
  return x;
};

/* -------------------------------------------------------------------------- */
/* The children: ability that carries across both years                        */
/* -------------------------------------------------------------------------- */

const traitsCache = new Map();
function traits(rootId) {
  if (traitsCache.has(rootId)) return traitsCache.get(rootId);
  const R = rng(`exam-traits:${rootId}`);
  let base = 68 + 12 * gauss(R);
  if (R.chance(0.06)) base -= 14; // a handful who genuinely struggle
  base = clamp(base, 27, 97);
  const roll = R();
  let slope = 1.1 * gauss(R);
  if (roll < 0.1) slope = 2 + 1.5 * R(); // steadily improving
  else if (roll < 0.17) slope = -(1.7 + 1.3 * R()); // slipping
  const apt = Object.fromEntries(SUBJECT_ORDER.map((c) => [c, 6 * gauss(R)]));
  const co = Object.fromEntries([...CO_SCHOLASTIC].map((c) => [c, clamp(70 + 13 * gauss(R), 30, 99)]));
  const dev = clamp(68 + 12 * gauss(R), 32, 98);
  const t = { base, slope, apt, co, dev, sickly: R.chance(0.05) };
  traitsCache.set(rootId, t);
  return t;
}
const rootOf = (student) => student.promoted_from_id ?? student.id;

/** The percentage a child earns in one subject of one assessment. */
function subjectPercent(student, className, code, exam) {
  const t = traits(rootOf(student));
  const R = rng(`exam-paper:${rootOf(student)}:${exam.idx}:${code}`);
  const classAdj = 5 - gradeNo(className) * 0.7;
  const p = t.base + t.apt[code] + (DIFFICULTY[code] ?? 0) + classAdj + exam.adj + t.slope * (exam.idx - 2.5) + 5 * gauss(R);
  return clamp(p, 4, 99.5);
}

/* -------------------------------------------------------------------------- */
/* School-wide setup                                                           */
/* -------------------------------------------------------------------------- */

async function ensureScales() {
  banner('grading scales');
  const existing = must('scales', await db.from('grade_scales').select('id, name, is_default').eq('school_id', SID));
  const ids = {};
  for (const s of SCALES) {
    let row = existing.find((x) => x.name === s.name);
    if (!row) {
      if (s.isDefault && existing.some((x) => x.is_default)) throw new Error('another default grade scale exists');
      [row] = await insertRows(
        'grade_scales',
        [{ school_id: SID, name: s.name, description: s.description, is_default: s.isDefault, is_active: true, sort_order: s.sort, scale_kind: s.kind, created_at: '2025-05-20T05:00:00Z', updated_at: '2025-05-20T05:00:00Z' }],
        { select: 'id, name' },
      );
      console.log(`✓ ${s.name}`);
    }
    ids[s.key] = row.id;
    const bands = must('bands', await db.from('grade_bands').select('grade').eq('scale_id', row.id));
    const missing = s.bands
      .map((b, i) =>
        s.kind === 'percent'
          ? { school_id: SID, scale_id: row.id, grade: b[0], min_percent: b[1], max_percent: b[2], grade_point: b[3], remark: b[4], is_pass: b[5], color: b[6], sort_order: i }
          : { school_id: SID, scale_id: row.id, grade: b[0], min_percent: null, max_percent: null, grade_point: null, remark: b[1], description: b[2], color: b[3], is_pass: true, sort_order: i },
      )
      .filter((b) => !bands.some((x) => x.grade === b.grade));
    if (missing.length) await insertRows('grade_bands', missing.map((b) => ({ ...b, created_at: '2025-05-20T05:00:00Z' })));
  }
  console.log(`· ${SCALES.length} scales: ${SCALES.map((s) => s.name).join(', ')}`);
  return ids;
}

async function ensureSchoolRules(scale) {
  banner('school-wide result rules');
  const stamp = '2025-05-20T05:30:00Z';

  const approval = must('approval', await db.from('exam_approval_settings').select('school_id').eq('school_id', SID));
  if (!approval.length) {
    await insertRows('exam_approval_settings', [
      { school_id: SID, mode: 'named_staff', approver_ids: [PRINCIPAL], allow_self_approval: true, lock_on_approval: true, updated_by: PRINCIPAL, updated_at: stamp },
    ]);
    console.log('✓ approval: named staff (principal), lock on approval');
  }

  const pf = must('pf', await db.from('exam_passfail_configs').select('id').eq('school_id', SID).is('exam_id', null).is('class_id', null));
  if (!pf.length) {
    await insertRows('exam_passfail_configs', [
      { school_id: SID, mode: 'each_subject', min_subject_percent: 33, min_aggregate_percent: 33, grace_max_marks: 2, grace_max_subjects: 1, compartment_max_subjects: 0, label_pass: 'Pass', label_fail: 'Fail', label_compartment: 'Compartment', round_mode: 'half_up', round_decimals: 2, created_at: stamp, updated_at: stamp },
    ]);
  }
  const rank = must('rank', await db.from('exam_rank_configs').select('id').eq('school_id', SID).is('exam_id', null).is('class_id', null));
  if (!rank.length) {
    await insertRows('exam_rank_configs', [
      { school_id: SID, enabled: true, scope: 'class', exclude_co_scholastic: true, subject_rank: true, marks_source: 'obtained', measure: 'percent', include_failed: true, passed_first: false, skip_ranks: true, created_at: stamp, updated_at: stamp },
    ]);
  }
  const rule = must('rule', await db.from('exam_grade_scale_rules').select('id').eq('school_id', SID).is('term_id', null).is('class_id', null).is('exam_id', null));
  if (!rule.length) await insertRows('exam_grade_scale_rules', [{ school_id: SID, scale_id: scale.cbse, created_at: stamp, updated_at: stamp }]);

  const fields = must('fields', await db.from('report_card_comment_fields').select('field_key').eq('school_id', SID));
  const newFields = COMMENT_FIELDS.filter((f) => !fields.some((x) => x.field_key === f.field_key));
  if (newFields.length) await insertRows('report_card_comment_fields', newFields.map((f) => ({ ...f, school_id: SID, is_active: true, created_at: stamp })));

  const phrases = must('phrases', await db.from('exam_remark_phrases').select('text').eq('school_id', SID));
  const newPhrases = REMARK_PHRASES.filter(([, text]) => !phrases.some((p) => p.text === text));
  if (newPhrases.length) {
    await insertRows(
      'exam_remark_phrases',
      newPhrases.map(([type, text], i) => ({ school_id: SID, class_id: null, remark_type: type, text, sort_order: REMARK_PHRASES.findIndex((p) => p[1] === text) + 1, is_active: true, created_by: PRINCIPAL, created_at: stamp, updated_at: stamp })),
    );
  }

  const graphs = must('graphs', await db.from('exam_graph_configs').select('name').eq('school_id', SID));
  const GRAPHS = [
    { name: 'Subject profile', chart_type: 'column', level: 'session', x_basis: 'subjects', x_label: 'Subjects', y_label: 'Marks %', series: ['student', 'average', 'highest'], sort_order: 1 },
    { name: 'Term comparison', chart_type: 'column', level: 'terms', x_basis: 'terms', x_label: 'Terms', y_label: 'Percentage', series: ['student', 'average'], sort_order: 2 },
    { name: 'Assessment trend', chart_type: 'line', level: 'assessments', x_basis: 'assessments', x_label: 'Assessments', y_label: 'Marks %', series: ['student', 'average', 'lowest'], sort_order: 3 },
  ].filter((g) => !graphs.some((x) => x.name === g.name));
  if (GRAPHS.length) {
    await insertRows(
      'exam_graph_configs',
      GRAPHS.map((g) => ({ ...g, school_id: SID, academic_session_id: null, class_id: null, term_ids: [], exam_ids: [], include_total: false, subject_types: ['core', 'language'], y_measure: 'percent', is_active: true, created_by: PRINCIPAL, created_at: stamp, updated_at: stamp })),
    );
  }

  const curricula = must('curricula', await db.from('curricula').select('id').eq('school_id', SID));
  if (!curricula.length) {
    await insertRows('curricula', [
      { school_id: SID, name: 'CBSE — Primary & Secondary', board: 'CBSE', description: 'NCERT textbooks from Grade 1; CBSE scheme of studies and nine-point grading for Grades 1–10, descriptive reporting for pre-primary.', is_active: true, created_at: stamp },
    ]);
  }
  const groups = must('groups', await db.from('subject_groups').select('id, name').eq('school_id', SID));
  const GROUPS = [
    { name: 'Second Language (Grades 9–10)', description: 'Each student takes Hindi or Kannada as the second language.', min_choices: 1, max_choices: 1, subjects: [['HIN', true], ['KAN', true]] },
    { name: 'Co-Scholastic Areas', description: 'Graded on the three-point scale; not counted in the total.', min_choices: 0, max_choices: null, subjects: [['ART', false], ['MUS', false], ['PE', false]] },
  ];
  for (const g of GROUPS) {
    if (groups.some((x) => x.name === g.name)) continue;
    const [row] = await insertRows('subject_groups', [{ school_id: SID, name: g.name, description: g.description, min_choices: g.min_choices, max_choices: g.max_choices, created_at: stamp }], { select: 'id' });
    await insertRows(
      'subject_group_subjects',
      g.subjects.map(([code, elective], i) => ({ school_id: SID, group_id: row.id, subject_id: ctx.subjects.find((s) => s.code === code).id, is_elective: elective, sort_order: i + 1 })),
    );
  }
  console.log('· pass/fail, rank and scale rules · approval policy · commentary fields · phrase bank · graphs · curriculum · subject groups');
}

/* -------------------------------------------------------------------------- */
/* One year                                                                    */
/* -------------------------------------------------------------------------- */

async function ensureYearSetup(yearKey, scale) {
  const Y = ctx[yearKey];
  const session = Y.session;
  banner(`${session.name}: terms, groups, exams`);
  const terms = must('terms', await db.from('terms').select('id, code, name, start_date, end_date').eq('academic_session_id', session.id).eq('school_id', SID));
  const termByCode = Object.fromEntries(terms.map((t) => [t.code, t]));
  if (!termByCode.T1 || !termByCode.T2) throw new Error(`${session.name}: terms T1/T2 missing`);
  const y0 = Number(Y.start.slice(0, 4));
  const stamp = istTimestamp(`${y0}-05-25`, '11:00');

  // Term configs — the attendance window a term card prints.
  const configs = must('term configs', await db.from('exam_term_configs').select('term_id').in('term_id', terms.map((t) => t.id)));
  // Attendance on a term card runs to the last paper of the term, not to the term's paper end date.
  const windows = { T1: [`${y0}-04-01`, CALENDAR[yearKey][1].to], T2: [`${y0}-10-01`, CALENDAR[yearKey][3].to] };
  const missingConfigs = ['T1', 'T2'].filter((c) => !configs.some((x) => x.term_id === termByCode[c].id));
  if (missingConfigs.length) {
    await insertRows(
      'exam_term_configs',
      missingConfigs.map((c) => ({ school_id: SID, term_id: termByCode[c].id, attendance_starts_on: windows[c][0], attendance_ends_on: windows[c][1], is_mandatory: false, hyphen_for_absentees: false, max_marks: null, cut_off_percent: 33, grade_scale_id: scale.cbse, created_by: PRINCIPAL, created_at: stamp, updated_at: stamp })),
    );
  }

  // Term-level scale rule, and the pre-primary classes graded descriptively.
  const rules = must('rules', await db.from('exam_grade_scale_rules').select('term_id, class_id').eq('school_id', SID));
  const ruleRows = [];
  for (const c of ['T1', 'T2']) if (!rules.some((r) => r.term_id === termByCode[c].id)) ruleRows.push({ school_id: SID, term_id: termByCode[c].id, scale_id: scale.cbse });
  const preClasses = Y.classes.filter((c) => PRE_PRIMARY.has(c.name));
  for (const c of preClasses) if (!rules.some((r) => r.class_id === c.id)) ruleRows.push({ school_id: SID, class_id: c.id, scale_id: scale.pre });
  if (ruleRows.length) await insertRows('exam_grade_scale_rules', ruleRows.map((r) => ({ ...r, created_at: stamp, updated_at: stamp })));

  // No ranks in pre-primary; Grades 9–10 allow a compartment.
  const ranks = must('ranks', await db.from('exam_rank_configs').select('class_id').eq('school_id', SID).not('class_id', 'is', null));
  const rankRows = preClasses.filter((c) => !ranks.some((r) => r.class_id === c.id)).map((c) => ({ school_id: SID, class_id: c.id, enabled: false, scope: 'class', exclude_co_scholastic: true, subject_rank: false, created_at: stamp, updated_at: stamp }));
  if (rankRows.length) await insertRows('exam_rank_configs', rankRows);
  const pfs = must('pfs', await db.from('exam_passfail_configs').select('class_id').eq('school_id', SID).not('class_id', 'is', null));
  const seniors = Y.classes.filter((c) => c.name === 'Grade 9' || c.name === 'Grade 10');
  const pfRows = seniors.filter((c) => !pfs.some((r) => r.class_id === c.id)).map((c) => ({ school_id: SID, class_id: c.id, mode: 'each_subject', min_subject_percent: 33, min_aggregate_percent: 33, grace_max_marks: 2, grace_max_subjects: 1, compartment_max_subjects: 2, label_pass: 'Pass', label_fail: 'Fail', label_compartment: 'Compartment', round_mode: 'half_up', round_decimals: 2, created_at: stamp, updated_at: stamp }));
  if (pfRows.length) await insertRows('exam_passfail_configs', pfRows);

  // Horizontal totals, and the year's final figure from both terms.
  const methods = must('methods', await db.from('exam_total_methods').select('id').eq('academic_session_id', session.id).is('class_id', null));
  if (!methods.length) await insertRows('exam_total_methods', [{ school_id: SID, academic_session_id: session.id, class_id: null, method: 'horizontal', updated_by: PRINCIPAL, created_at: stamp, updated_at: stamp }]);
  let [termGroup] = must('term group', await db.from('exam_term_groups').select('id').eq('academic_session_id', session.id).eq('name', 'Final Result'));
  if (!termGroup) {
    [termGroup] = await insertRows(
      'exam_term_groups',
      [{ school_id: SID, academic_session_id: session.id, name: 'Final Result', short_name: 'FINAL', converts_to: 100, calc_method: 'average', rounding: 'round_add', decimals: 2, cut_off_percent: 33, grade_scale_id: scale.cbse, is_session_level: true, sort_order: 3, is_active: true, created_by: PRINCIPAL, created_at: stamp, updated_at: stamp }],
      { select: 'id' },
    );
  }
  const tgm = must('tgm', await db.from('exam_term_group_members').select('term_id').eq('group_id', termGroup.id));
  const tgmRows = ['T1', 'T2'].filter((c) => !tgm.some((m) => m.term_id === termByCode[c].id)).map((c, i) => ({ school_id: SID, group_id: termGroup.id, term_id: termByCode[c].id, sort_order: c === 'T1' ? 1 : 2, created_at: stamp }));
  if (tgmRows.length) await insertRows('exam_term_group_members', tgmRows);

  // The four assessments.
  const existing = must('exams', await db.from('exams').select('*').eq('school_id', SID).eq('academic_session_id', session.id));
  const exams = [];
  for (const plan of CALENDAR[yearKey]) {
    let row = existing.find((e) => e.name === plan.name);
    if (!row) {
      const created = istTimestamp(plan.created, '10:15');
      [row] = await insertRows(
        'exams',
        [
          {
            school_id: SID,
            academic_session_id: session.id,
            term_id: termByCode[plan.term].id,
            name: plan.name,
            code: plan.code,
            starts_on: plan.from,
            ends_on: plan.to,
            weightage: plan.weight,
            assessment_type: plan.type,
            sort_order: plan.seq,
            status: plan.marked ? 'open' : 'draft',
            remark_types: plan.kind === 'term' ? ['subject_teacher', 'class_teacher', 'principal'] : ['subject_teacher', 'class_teacher'],
            default_entry_mode: 'marks',
            default_grade_scale_id: scale.cbse,
            scholastic_type: 'scholastic',
            is_mandatory: false,
            hyphen_for_absentees: false,
            created_by: PRINCIPAL,
            created_at: created,
            updated_at: created,
          },
        ],
        { select: '*' },
      );
      console.log(`✓ ${plan.name} (${plan.from} → ${plan.to})`);
    }
    exams.push({ ...plan, row, termId: termByCode[plan.term].id });
  }

  // Assessment groups: the unit test converts to 20, the term paper to 80.
  const groups = must('groups', await db.from('exam_assessment_groups').select('id, term_id, name').in('term_id', terms.map((t) => t.id)));
  for (const termCode of ['T1', 'T2']) {
    const pair = exams.filter((e) => e.term === termCode);
    for (const e of pair) {
      const name = e.kind === 'ut' ? 'Unit Test' : e.code === 'HY' ? 'Half-Yearly' : 'Annual';
      let g = groups.find((x) => x.term_id === termByCode[termCode].id && x.name === name);
      if (!g) {
        [g] = await insertRows(
          'exam_assessment_groups',
          [{ school_id: SID, term_id: termByCode[termCode].id, name, short_name: e.kind === 'ut' ? 'UT' : e.code === 'HY' ? 'HY' : 'AN', converts_to: e.kind === 'ut' ? 20 : 80, calc_method: 'sum', sort_order: e.seq, rounding: 'add_round', decimals: 1, grade_scale_id: scale.cbse, is_active: true, created_by: PRINCIPAL, created_at: e.row.created_at, updated_at: e.row.created_at }],
          { select: 'id, term_id, name' },
        );
      }
      const members = must('members', await db.from('exam_assessment_group_members').select('exam_id').eq('group_id', g.id));
      if (!members.some((m) => m.exam_id === e.row.id)) await insertRows('exam_assessment_group_members', [{ school_id: SID, group_id: g.id, exam_id: e.row.id, sort_order: e.seq, created_at: e.row.created_at }]);
    }
  }
  console.log(`· ${exams.map((e) => `${e.code}:${e.row.status}`).join('  ')}`);
  return exams;
}

/* -------------------------------------------------------------------------- */
/* One assessment                                                              */
/* -------------------------------------------------------------------------- */

/** What a section sits in an assessment: [{cs, code, mode}] in subject order. */
function sittingPlan(className, sectionId, Y, exam) {
  const level = levelOf(className);
  const out = [];
  for (const cs of Y.classSubjects.filter((c) => c.section_id === sectionId)) {
    const code = codeOf(cs.subject_id);
    let mode = null;
    if (level === 'pre') mode = exam.kind === 'term' ? 'pre' : null;
    else if (SCHOLASTIC.has(code)) mode = exam.kind === 'ut' ? 'ut' : 'term';
    else if (code === 'GK') mode = exam.kind === 'term' ? 'gk' : null;
    else if (CO_SCHOLASTIC.has(code)) mode = exam.kind === 'term' ? 'co' : null;
    if (mode) out.push({ cs, code, mode });
  }
  return out.sort((a, b) => SUBJECT_ORDER.indexOf(a.code) - SUBJECT_ORDER.indexOf(b.code));
}

function mapSpec(mode, scale) {
  switch (mode) {
    case 'ut':
      return { entry_mode: 'marks', counts_to_total: true, grade_scale_id: scale.cbse, pass_marks: 13, max_marks: 40, columns: [{ name: 'Written', max: 40, minPass: 13 }] };
    case 'term':
      return { entry_mode: 'marks', counts_to_total: true, grade_scale_id: scale.cbse, pass_marks: 33, max_marks: 100, columns: [{ name: 'Written', max: 80, minPass: 26 }, { name: 'Internal Assessment', max: 20, minPass: 7 }] };
    case 'gk':
      return { entry_mode: 'marks', counts_to_total: false, grade_scale_id: scale.cbse, pass_marks: 17, max_marks: 50, columns: [{ name: 'Written', max: 50, minPass: 17 }] };
    case 'co':
      return { entry_mode: 'grade', counts_to_total: false, grade_scale_id: scale.co, pass_marks: null, max_marks: null, columns: [{ name: 'Grade', max: 100, graded: true, scale: scale.co }] };
    case 'pre':
      return { entry_mode: 'grade', counts_to_total: false, grade_scale_id: scale.pre, pass_marks: null, max_marks: null, columns: [{ name: 'Overall', max: 100, graded: true, scale: scale.pre }] };
    default:
      throw new Error(mode);
  }
}

/** Paper dates for one class: [{key, date, start, end}] keyed by subject code (HIN/KAN share a sitting). */
function paperSchedule(className, plan, exam) {
  const days = schoolDaysIn(exam.from, exam.to);
  const level = levelOf(className);
  const keys = [];
  for (const p of plan) {
    if (p.mode === 'co') continue;
    const key = level === 'secondary' && (p.code === 'HIN' || p.code === 'KAN') ? 'HIN/KAN' : p.code;
    if (!keys.includes(key)) keys.push(key);
  }
  const order = level === 'pre' ? ['ENG', 'MATH', 'EVS', 'ART', 'MUS'] : PAPER_ORDER;
  keys.sort((a, b) => (order.indexOf(a) + 100 * (order.indexOf(a) < 0)) - (order.indexOf(b) + 100 * (order.indexOf(b) < 0)));
  const shift = gradeNo(className) % 2; // neighbouring classes do not sit the same paper on the same day
  const out = {};
  const perDay = Math.ceil(keys.length / days.length);
  keys.forEach((key, i) => {
    let date;
    let sitting = 0;
    if (perDay <= 1) {
      date = days[Math.min(days.length - 1, Math.floor((i * days.length) / keys.length) + (keys.length < days.length ? shift : 0))];
    } else {
      date = days[Math.floor(i / perDay)];
      sitting = i % perDay;
    }
    let start;
    let end;
    if (level === 'pre') [start, end] = ['09:30', '10:30'];
    else if (exam.kind === 'ut') [start, end] = sitting ? ['11:00', '12:30'] : ['09:00', '10:30'];
    else if (key === 'GK') [start, end] = ['09:30', '11:00'];
    else if (level === 'primary') [start, end] = ['09:30', '12:00'];
    else [start, end] = ['09:30', '12:30'];
    out[key] = { date, start, end };
  });
  return out;
}

async function ensureStructure(yearKey, exam, scale) {
  const Y = ctx[yearKey];
  const examId = exam.row.id;
  const created = exam.row.created_at;
  const setupAt = minTs(new Date(new Date(created).getTime() + 86400000).toISOString(), istTimestamp(AS_OF, '17:00'));

  const maps = await selectAll('maps', () => db.from('exam_subject_maps').select('id, class_subject_id, class_id, entry_mode, sort_order').eq('exam_id', examId).order('sort_order'));
  const want = [];
  let order = 0;
  const classes = [...Y.classes].sort((a, b) => a.sort_order - b.sort_order);
  for (const cls of classes) {
    for (const sec of Y.sections.filter((s) => s.class_id === cls.id).sort((a, b) => a.sort_order - b.sort_order)) {
      for (const p of sittingPlan(cls.name, sec.id, Y, exam)) {
        const spec = mapSpec(p.mode, scale);
        want.push({ p, spec, cls, sec, order: order++ });
      }
    }
  }
  const missingMaps = want.filter((w) => !maps.some((m) => m.class_subject_id === w.p.cs.id));
  if (missingMaps.length) {
    await insertRows(
      'exam_subject_maps',
      missingMaps.map((w) => ({
        school_id: SID,
        exam_id: examId,
        class_subject_id: w.p.cs.id,
        class_id: w.cls.id,
        counts_to_total: w.spec.counts_to_total,
        entry_mode: w.spec.entry_mode,
        grade_scale_id: w.spec.grade_scale_id,
        pass_marks: w.spec.pass_marks,
        max_marks: w.spec.max_marks,
        calc_method: 'sum',
        sort_order: w.order,
        created_at: setupAt,
        updated_at: setupAt,
      })),
      { chunk: 300 },
    );
  }
  const allMaps = await selectAll('maps', () => db.from('exam_subject_maps').select('id, class_subject_id, class_id').eq('exam_id', examId).order('sort_order'));
  const mapByCs = new Map(allMaps.map((m) => [m.class_subject_id, m]));

  const actCols = 'id, subject_map_id, serial_no, name, max_marks';
  const acts = await selectIn('activities', 'exam_activities', actCols, 'subject_map_id', allMaps.map((m) => m.id));
  const missingActs = [];
  for (const w of want) {
    const map = mapByCs.get(w.p.cs.id);
    w.spec.columns.forEach((col, i) => {
      if (acts.some((a) => a.subject_map_id === map.id && a.serial_no === i + 1)) return;
      missingActs.push({
        school_id: SID,
        subject_map_id: map.id,
        name: col.name,
        serial_no: i + 1,
        max_marks: col.max,
        min_pass_marks: col.graded ? null : col.minPass,
        entry_mode: col.graded ? 'grade' : 'marks',
        grade_scale_id: col.graded ? col.scale : scale.cbse,
        calc_included: !col.graded,
        created_at: setupAt,
        updated_at: setupAt,
      });
    });
  }
  if (missingActs.length) await insertRows('exam_activities', missingActs, { chunk: 300 });
  const allActs = missingActs.length ? await selectIn('activities', 'exam_activities', actCols, 'subject_map_id', allMaps.map((m) => m.id)) : acts;
  const actsByMap = new Map();
  for (const a of allActs) {
    if (!actsByMap.has(a.subject_map_id)) actsByMap.set(a.subject_map_id, []);
    actsByMap.get(a.subject_map_id).push(a);
  }
  for (const list of actsByMap.values()) list.sort((a, b) => a.serial_no - b.serial_no);

  // Rubrics under each pre-primary subject's one column.
  const preActs = want.filter((w) => w.p.mode === 'pre').map((w) => ({ w, act: actsByMap.get(mapByCs.get(w.p.cs.id).id)[0] }));
  let rubrics = [];
  if (preActs.length) {
    rubrics = await selectAll('rubrics', () => db.from('exam_rubrics').select('id, activity_id, serial_no, name').in('activity_id', preActs.map((x) => x.act.id)).order('id'));
    const missingRubrics = [];
    for (const { w, act } of preActs) {
      (PRE_RUBRICS[w.p.code] ?? []).forEach((name, i) => {
        if (!rubrics.some((r) => r.activity_id === act.id && r.serial_no === i + 1)) missingRubrics.push({ school_id: SID, activity_id: act.id, name, serial_no: i + 1, created_at: setupAt });
      });
    }
    if (missingRubrics.length) {
      await insertRows('exam_rubrics', missingRubrics);
      rubrics = await selectAll('rubrics', () => db.from('exam_rubrics').select('id, activity_id, serial_no, name').in('activity_id', preActs.map((x) => x.act.id)).order('id'));
    }
  }

  // The exam timetable: one slot per mapped subject per section.
  const slots = await selectAll('slots', () => db.from('exam_timetable_slots').select('exam_subject_map_id').eq('exam_id', examId).order('id'));
  const schedules = new Map();
  const slotRows = [];
  for (const cls of classes) {
    const firstSec = Y.sections.find((s) => s.class_id === cls.id);
    if (!firstSec) continue;
    const plan = sittingPlan(cls.name, firstSec.id, Y, exam);
    if (!plan.length) continue;
    const sched = paperSchedule(cls.name, plan, exam);
    schedules.set(cls.id, sched);
    for (const w of want.filter((x) => x.cls.id === cls.id)) {
      if (w.p.mode === 'co') continue;
      const key = levelOf(cls.name) === 'secondary' && (w.p.code === 'HIN' || w.p.code === 'KAN') ? 'HIN/KAN' : w.p.code;
      const s = sched[key];
      const map = mapByCs.get(w.p.cs.id);
      if (!s || slots.some((x) => x.exam_subject_map_id === map.id)) continue;
      const slotAt = minTs(istTimestamp(addDays(exam.created, 10), '12:00'), istTimestamp(AS_OF, '12:00'));
      slotRows.push({ school_id: SID, exam_subject_map_id: map.id, exam_id: examId, class_id: cls.id, exam_date: s.date, starts_at: `${s.start}:00`, ends_at: `${s.end}:00`, created_by: PRINCIPAL, created_at: slotAt, updated_at: slotAt });
    }
  }
  if (slotRows.length) await insertRows('exam_timetable_slots', slotRows, { chunk: 300 });

  return { want, mapByCs, actsByMap, rubrics, schedules };
}

/* ---- marks ----------------------------------------------------------------- */

/** Whether a child was on the roll for the whole of an assessment. */
function sits(student, exam, yearStart) {
  const admitted = student.date_of_admission ?? yearStart;
  if (admitted > exam.from) return false;
  if (student.inactive_from && student.inactive_from <= exam.to) return false;
  return true;
}

const descriptive = (v) => (v >= 82 ? 'Exceeding' : v >= 66 ? 'Secure' : v >= 48 ? 'Developing' : 'Emerging');
const coGrade = (v) => (v >= 78 ? 'A' : v >= 56 ? 'B' : 'C');
const rubricLevel = (v) => (v >= 80 ? RUBRIC_LEVELS[0] : v >= 64 ? RUBRIC_LEVELS[1] : v >= 46 ? RUBRIC_LEVELS[2] : RUBRIC_LEVELS[3]);

/**
 * Every mark the assessment should hold, computed rather than read: the
 * activity rows, the rubric grades, and a per-child summary for the remarks.
 */
function buildMarks(yearKey, exam, structure) {
  const Y = ctx[yearKey];
  const marks = [];
  const rubricGrades = [];
  const summary = new Map(); // student id -> { pct, subjects: {code: pct}, absent, graded: {code: grade} }
  const lastEntry = new Map(); // map id -> latest entry timestamp
  const publishCap = istTimestamp(addDays(exam.publish, -3), '19:00');

  for (const w of structure.want) {
    const map = structure.mapByCs.get(w.p.cs.id);
    const acts = structure.actsByMap.get(map.id) ?? [];
    const teacherProfile = staffProfile.get(w.p.cs.staff_id) ?? null;
    const students = Y.students.filter((s) => s.section_id === w.sec.id && sits(s, exam, Y.start));
    const sched = structure.schedules.get(w.cls.id) ?? {};
    const key = levelOf(w.cls.name) === 'secondary' && (w.p.code === 'HIN' || w.p.code === 'KAN') ? 'HIN/KAN' : w.p.code;
    const paperDate = sched[key]?.date ?? exam.to;

    for (const st of students) {
      if (w.p.cs.is_elective && !enrolled.has(`${st.id}|${w.p.cs.id}`)) continue;
      const R = rng(`exam-entry:${st.id}:${exam.row.id}:${w.p.code}`);
      const t = traits(rootOf(st));
      const sum = summary.get(st.id) ?? { student: st, cls: w.cls, sec: w.sec, obtained: 0, max: 0, subjects: {}, absent: [], graded: {} };
      summary.set(st.id, sum);

      let enteredDay = addDays(paperDate, R.int(1, 4));
      if (weekday(enteredDay) === 0) enteredDay = addDays(enteredDay, 1);
      let enteredAt = istTimestamp(enteredDay, `${String(R.int(15, 19)).padStart(2, '0')}:${String(R.int(0, 59)).padStart(2, '0')}`);
      enteredAt = minTs(enteredAt, publishCap);
      // A whole section is keyed in one sitting, so one timestamp per map.
      const mapStamp = lastEntry.get(map.id) ?? enteredAt;
      lastEntry.set(map.id, mapStamp);
      const base = { school_id: SID, student_id: st.id, subject_map_id: map.id, exam_id: exam.row.id, entered_by: teacherProfile, created_at: mapStamp, updated_at: mapStamp };

      if (w.p.mode === 'co') {
        const g = coGrade(t.co[w.p.code] + 6 * gauss(R));
        marks.push({ ...base, activity_id: acts[0].id, max_marks: 100, marks_obtained: null, presence: 'present', grade: g, grade_source: 'entered' });
        sum.graded[w.p.code] = g;
        continue;
      }
      if (w.p.mode === 'pre') {
        const v = t.dev + (t.apt[w.p.code] ?? 0) * 0.8 + 2.2 * (exam.idx - 1) + 5 * gauss(R);
        const g = descriptive(v);
        marks.push({ ...base, activity_id: acts[0].id, max_marks: 100, marks_obtained: null, presence: 'present', grade: g, grade_source: 'entered' });
        sum.graded[w.p.code] = g;
        sum.subjects[w.p.code] = v;
        for (const r of structure.rubrics.filter((x) => x.activity_id === acts[0].id)) {
          rubricGrades.push({ school_id: SID, rubric_id: r.id, student_id: st.id, activity_id: acts[0].id, subject_map_id: map.id, exam_id: exam.row.id, grade: rubricLevel(v + 8 * gauss(R)), entered_by: teacherProfile, created_at: mapStamp, updated_at: mapStamp });
        }
        continue;
      }

      const pct = subjectPercent(st, w.cls.name, w.p.code, exam);
      // A child off sick misses a paper or two; the sickly ones more often.
      const SR = rng(`exam-sick:${rootOf(st)}:${exam.idx}`);
      const sickChance = t.sickly ? 0.3 : 0.022;
      const sickFrom = SR.chance(sickChance) ? SR.int(0, 6) : -1;
      const paperIndex = PAPER_ORDER.indexOf(key);
      const absent = sickFrom >= 0 && paperIndex >= sickFrom && paperIndex <= sickFrom + (SR.chance(0.4) ? 1 : 0) && w.p.mode !== 'gk';

      if (w.p.mode === 'ut' || w.p.mode === 'gk') {
        const max = acts[0].max_marks;
        if (absent) {
          marks.push({ ...base, activity_id: acts[0].id, max_marks: max, marks_obtained: null, presence: 'absent', grade: null, grade_source: null });
          sum.absent.push(w.p.code);
          if (w.p.mode === 'ut') sum.max += max;
        } else {
          const got = clamp(Math.round((max * (pct + 2 * gauss(R))) / 100), 0, max);
          marks.push({ ...base, activity_id: acts[0].id, max_marks: max, marks_obtained: got, presence: 'present', grade: null, grade_source: null });
          if (w.p.mode === 'ut') {
            sum.obtained += got;
            sum.max += max;
          }
          sum.subjects[w.p.code] = (100 * got) / max;
        }
        continue;
      }

      // Term paper: Written 80 + Internal Assessment 20. Internal marks are
      // continuous assessment, so an absentee from the paper still has them.
      const [written, internal] = acts;
      const wPct = clamp(pct - 1.5 + 3 * gauss(R), 0, 100);
      let wGot = (80 * wPct) / 100;
      wGot = gradeNo(w.cls.name) >= 6 && R.chance(0.15) ? Math.round(wGot * 2) / 2 : Math.round(wGot);
      wGot = clamp(wGot, 0, 80);
      const iGot = clamp(Math.round((20 * clamp(45 + 0.55 * pct + 4 * gauss(R), 25, 100)) / 100), 0, 20);
      if (absent) {
        marks.push({ ...base, activity_id: written.id, max_marks: 80, marks_obtained: null, presence: 'absent', grade: null, grade_source: null });
        sum.absent.push(w.p.code);
      } else {
        marks.push({ ...base, activity_id: written.id, max_marks: 80, marks_obtained: wGot, presence: 'present', grade: null, grade_source: null });
      }
      marks.push({ ...base, activity_id: internal.id, max_marks: 20, marks_obtained: iGot, presence: 'present', grade: null, grade_source: null });
      const total = (absent ? 0 : wGot) + iGot;
      sum.obtained += total;
      sum.max += 100;
      sum.subjects[w.p.code] = total;
    }
  }
  for (const s of summary.values()) s.pct = s.max > 0 ? (100 * s.obtained) / s.max : null;
  return { marks, rubricGrades, summary, lastEntry };
}

async function enterMarks(exam, built) {
  const examId = exam.row.id;
  const have = await selectAll('marks', () => db.from('exam_activity_marks').select('activity_id, student_id').eq('exam_id', examId).order('id'));
  const haveSet = new Set(have.map((m) => `${m.activity_id}|${m.student_id}`));
  const missing = built.marks.filter((m) => !haveSet.has(`${m.activity_id}|${m.student_id}`));
  if (missing.length) {
    const started = Date.now();
    await insertRows('exam_activity_marks', missing, { chunk: 250 });
    console.log(`  ✓ ${missing.length} component marks keyed (${((Date.now() - started) / 1000).toFixed(0)}s)`);
  }
  if (built.rubricGrades.length) {
    const haveR = await selectAll('rubric grades', () => db.from('exam_rubric_grades').select('rubric_id, student_id').eq('exam_id', examId).order('id'));
    const rSet = new Set(haveR.map((r) => `${r.rubric_id}|${r.student_id}`));
    const missingR = built.rubricGrades.filter((r) => !rSet.has(`${r.rubric_id}|${r.student_id}`));
    if (missingR.length) {
      await insertRows('exam_rubric_grades', missingR, { chunk: 400 });
      console.log(`  ✓ ${missingR.length} pre-primary rubric grades`);
    }
  }
}

/** The roll-up stamps now(); give each class's totals the day they were keyed. */
async function backdateRollup(yearKey, exam) {
  const Y = ctx[yearKey];
  const cutoff = istTimestamp(exam.publish, '23:59');
  for (const cls of Y.classes) {
    const R = rng(`exam-rollup:${exam.row.id}:${cls.id}`);
    const at = istTimestamp(addDays(exam.to, R.int(2, 4)), '18:30');
    await update('backdate exam_marks', () =>
      db.from('exam_marks').update({ created_at: minTs(at, istTimestamp(addDays(exam.publish, -3), '19:00')) }).eq('exam_id', exam.row.id).eq('class_id', cls.id).gt('created_at', cutoff).select('id'),
    );
  }
}

/** Every section's subject signed off by the principal, the named approver. */
async function approveBatches(exam, structure, built) {
  const examId = exam.row.id;
  const have = await selectAll('batches', () => db.from('exam_mark_batches').select('subject_map_id, section_id').eq('exam_id', examId).order('id'));
  const rows = [];
  for (const w of structure.want) {
    const map = structure.mapByCs.get(w.p.cs.id);
    if (!built.lastEntry.has(map.id)) continue; // nothing keyed, nothing to sign
    if (have.some((b) => b.subject_map_id === map.id && b.section_id === w.sec.id)) continue;
    const R = rng(`exam-batch:${map.id}`);
    const keyed = built.lastEntry.get(map.id);
    const submitted = new Date(new Date(keyed).getTime() + R.int(20, 600) * 60000).toISOString();
    let reviewed = istTimestamp(addDays(submitted.slice(0, 10), R.int(1, 2)), `${R.int(10, 13)}:${String(R.int(0, 59)).padStart(2, '0')}`);
    reviewed = minTs(reviewed, istTimestamp(addDays(exam.publish, -1), '12:30'));
    rows.push({
      school_id: SID,
      exam_id: examId,
      subject_map_id: map.id,
      class_id: w.cls.id,
      section_id: w.sec.id,
      status: 'approved',
      submitted_by: staffProfile.get(w.p.cs.staff_id) ?? null,
      submitted_at: minTs(submitted, reviewed),
      reviewed_by: PRINCIPAL,
      reviewed_at: reviewed,
      created_at: minTs(submitted, reviewed),
      updated_at: reviewed,
    });
  }
  if (rows.length) {
    await insertRows('exam_mark_batches', rows, { chunk: 300 });
    console.log(`  ✓ ${rows.length} section-subject batches approved`);
  }
}

async function publish(yearKey, exam, structure, templateId) {
  const examId = exam.row.id;
  const at = istTimestamp(exam.publish, '16:00');
  if (exam.row.status !== 'locked' && exam.row.status !== 'published') {
    await update('lock exam', () => db.from('exams').update({ status: 'locked' }).eq('id', examId).select('id'));
  }
  const have = must('pubs', await db.from('exam_publications').select('class_id').eq('exam_id', examId));
  const classes = [...new Set(structure.want.map((w) => w.cls.id))];
  const rows = classes
    .filter((c) => !have.some((p) => p.class_id === c))
    .map((classId) => ({
      school_id: SID,
      exam_id: examId,
      class_id: classId,
      section_id: null,
      template_id: templateId,
      status: 'published',
      published_by: PRINCIPAL,
      published_at: at,
      reason: null,
      release_at: null,
      notified_at: istTimestamp(exam.publish, '17:30'),
      created_at: at,
      updated_at: at,
    }));
  if (rows.length) await insertRows('exam_publications', rows);
  await update('publish exam', () => db.from('exams').update({ status: 'published', published_on: exam.publish }).eq('id', examId).select('id'));
  exam.row.status = 'published';
  console.log(`  ✓ published to ${classes.length} classes on ${exam.publish}`);
}

/* ---- remarks --------------------------------------------------------------- */

const BANDS = [
  [90, ['{N} has done exceptionally well. {He} works with real care and understanding — keep it up!', 'An outstanding performance. {N} is attentive, thorough and a pleasure to teach.', '{N} has shown excellent command across subjects. {He} should keep challenging {him}self with extra reading.']],
  [75, ['{N} has done very well. A little more attention to detail in written answers will take {him} further.', 'A very good result. {N} participates well in class and grasps new ideas quickly.', '{N} is a sincere learner with a very good understanding of the work done this term.']],
  [60, ['{N} is making steady progress. Regular revision at home will help {him} consolidate the concepts.', 'A good effort. {N} should practise {weak} a little every day.', '{N} understands the lessons well but needs to be more careful in tests, especially in {weak}.']],
  [45, ['{N} needs to put in more consistent effort, particularly in {weak}. Daily practice is recommended.', '{N} is capable of better results. Please ensure homework and revision are done regularly.', 'Average performance. {N} must pay more attention in class and revise {weak} at home.']],
  [0, ['{N} is finding {weak} difficult. We would like to meet the parents to plan extra support.', '{N} needs sustained support at home and in school. Remedial classes have been suggested for {weak}.', 'A weak result this time. {N} should attend the remedial sessions and revise daily.']],
];
const PRE_REMARKS = {
  Exceeding: ['{N} is a curious and confident learner who loves stories and rhymes. {He} shares readily and follows routines independently.', 'A bright, happy learner. {N} expresses {him}self well and enjoys every activity.'],
  Secure: ['{N} has settled well and takes part eagerly in all activities. {He} is learning to share and take turns.', '{N} is cheerful and attentive, and is growing in confidence every week.'],
  Developing: ['{N} is making steady progress. Reading picture books together at home will help {his} language grow.', '{N} enjoys playtime and is slowly gaining confidence in classroom activities.'],
  Emerging: ['{N} is still settling into the routine and needs gentle encouragement. Please talk with {him} about the day at school.', '{N} needs support with pencil grip and letter sounds. Short daily practice at home will help.'],
};
const SUBJECT_NOTES = {
  ENG: ['Should read aloud daily and work on spelling.', 'Needs to write complete answers in full sentences.'],
  HIN: ['Needs regular practice in Hindi writing and vocabulary.', 'Should revise matras and practise dictation.'],
  KAN: ['Should practise reading and writing Kannada every day.', 'Needs to revise the lessons and grammar exercises.'],
  MATH: ['Needs regular practice of tables and word problems.', 'Should show all working steps and revise basic operations.'],
  EVS: ['Should revise the chapters and learn the key words.', 'Needs to write answers in own words after reading the lesson.'],
  SCI: ['Needs to revise definitions and practise diagrams.', 'Should learn the concepts rather than memorise answers.'],
  SST: ['Should revise map work and important dates.', 'Needs to write longer answers with points and examples.'],
  CS: ['Needs more practice in the computer lab activities.', 'Should revise the terms and steps learnt this term.'],
};

const fill = (text, st, weak) => {
  const p = pronoun(st);
  return text
    .replaceAll('{N}', st.first_name)
    .replaceAll('{He}', p.He)
    .replaceAll('{he}', p.he)
    .replaceAll('{him}', p.him)
    .replaceAll('{His}', p.His)
    .replaceAll('{his}', p.his)
    .replaceAll('{weak}', weak);
};

function remarkRows(yearKey, exam, structure, built, previous) {
  const Y = ctx[yearKey];
  const rows = [];
  const pubDay = exam.publish;
  for (const [studentId, s] of built.summary) {
    const st = s.student;
    const R = rng(`exam-remark:${studentId}:${exam.row.id}`);
    const at = istTimestamp(addDays(pubDay, -R.int(1, 3)), `${String(R.int(10, 16)).padStart(2, '0')}:${String(R.int(0, 59)).padStart(2, '0')}`);
    const classTeacher = staffProfile.get(Y.sections.find((x) => x.id === s.sec.id)?.class_teacher_id) ?? null;
    const base = { school_id: SID, exam_id: exam.row.id, student_id: studentId, version: 1, created_at: at };
    const level = levelOf(s.cls.name);

    if (level === 'pre') {
      const avg = Object.values(s.subjects).reduce((a, b) => a + b, 0) / Math.max(1, Object.values(s.subjects).length);
      const band = descriptive(avg);
      rows.push({ ...base, remark_type: 'class_teacher', subject_map_id: null, text: fill(R.pick(PRE_REMARKS[band]), st, ''), entered_by: classTeacher });
      const best = Object.entries(s.subjects).sort((a, b) => b[1] - a[1])[0]?.[0];
      rows.push({ ...base, remark_type: 'strengths', subject_map_id: null, text: { ENG: 'Enjoys stories, rhymes and talking about pictures.', MATH: 'Counts confidently and loves number games.', EVS: 'Curious about plants, animals and the world around.', ART: 'Creative with colours and clay.', MUS: 'Sings rhymes with enthusiasm and keeps the beat.' }[best] ?? 'Cheerful and willing to try new things.', entered_by: classTeacher });
      continue;
    }

    const scored = Object.entries(s.subjects).filter(([c]) => SCHOLASTIC.has(c));
    const weakest = scored.sort((a, b) => a[1] - b[1])[0]?.[0];
    const weak = weakest ? subjectNameOf(weakest) : 'the weaker subjects';
    const pct = s.pct ?? 0;
    let text = fill(R.pick(BANDS.find(([min]) => pct >= min)[1]), st, weak);
    const prev = previous?.get(rootOf(st));
    if (prev != null && pct - prev >= 7) text = `A clear improvement since the last assessment. ${text}`;
    else if (prev != null && prev - pct >= 7) text = `Marks have slipped since the last assessment. ${text}`;
    if (s.absent.length) text += ` Was absent for ${s.absent.map(subjectNameOf).join(' and ')}.`;
    rows.push({ ...base, remark_type: 'class_teacher', subject_map_id: null, text: text.slice(0, 600), entered_by: classTeacher });

    if (exam.kind !== 'term') continue;

    // The principal writes only where there is something worth a head's sentence.
    if (pct >= 90 || pct < 40) {
      const promotedLine = exam.code === 'ANN' ? (gradeNo(s.cls.name) === 10 ? ' All the best for the board results.' : ` Promoted to Grade ${gradeNo(s.cls.name) + 1}.`) : '';
      rows.push({
        ...base,
        remark_type: 'principal',
        subject_map_id: null,
        text: pct >= 90 ? `Excellent result — congratulations, ${st.first_name}!${promotedLine}` : `We would like to meet the parents to plan support for ${st.first_name}.${exam.code === 'ANN' && gradeNo(s.cls.name) < 10 ? ' Promoted with a remedial plan for the summer.' : ''}`,
        entered_by: PRINCIPAL,
        created_at: istTimestamp(addDays(pubDay, -1), '11:00'),
      });
    }

    // Subject teachers note the papers that went badly, and the exceptional ones.
    for (const [code, got] of Object.entries(s.subjects)) {
      if (!SCHOLASTIC.has(code)) continue;
      const w = structure.want.find((x) => x.sec.id === s.sec.id && x.p.code === code && (!x.p.cs.is_elective || enrolled.has(`${studentId}|${x.p.cs.id}`)));
      if (!w) continue;
      const map = structure.mapByCs.get(w.p.cs.id);
      let note = null;
      if (got < 38) note = R.pick(SUBJECT_NOTES[code] ?? ['Needs regular revision.']);
      else if (got >= 97) note = `Excellent grasp of ${subjectNameOf(code)}.`;
      if (note) rows.push({ ...base, remark_type: 'subject_teacher', subject_map_id: map.id, text: note, entered_by: staffProfile.get(w.p.cs.staff_id) ?? null });
    }

    // Commentary fields on the term card.
    const best = Object.entries(s.subjects).filter(([c]) => SCHOLASTIC.has(c)).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([c]) => subjectNameOf(c));
    const coA = Object.entries(s.graded).filter(([, g]) => g === 'A').map(([c]) => subjectNameOf(c));
    if (best.length) rows.push({ ...base, remark_type: 'strengths', subject_map_id: null, text: `${best.join(' and ')}${coA.length ? `; ${coA.join(', ')}` : ''}.`, entered_by: classTeacher });
    if (weakest && (s.subjects[weakest] ?? 100) < 75) {
      rows.push({ ...base, remark_type: 'focus_areas', subject_map_id: null, text: `${weak} — ${R.pick(SUBJECT_NOTES[weakest] ?? ['regular revision.']).replace(/^./, (c) => c.toLowerCase())}`, entered_by: classTeacher });
    }
  }
  return rows;
}

async function missingRemarks(rows, examId) {
  const have = await selectAll('remarks', () => db.from('exam_remarks').select('student_id, remark_type, subject_map_id').eq('exam_id', examId).order('id'));
  const set = new Set(have.map((r) => `${r.student_id}|${r.remark_type}|${r.subject_map_id ?? ''}`));
  return rows.filter((r) => !set.has(`${r.student_id}|${r.remark_type}|${r.subject_map_id ?? ''}`));
}

/**
 * Remarks are written while the assessment is still open: the live database
 * refuses a remark against a locked or published one ("Remarks for this
 * assessment are published and cannot be changed"), as it refuses a mark.
 */
async function writeRemarks(missing) {
  if (!missing.length) return;
  await insertRows('exam_remarks', missing, { chunk: 400 });
  console.log(`  ✓ ${missing.length} remarks`);
}

/* -------------------------------------------------------------------------- */
/* Purge — this stage's rows for this school only                              */
/* -------------------------------------------------------------------------- */

async function purge() {
  banner(`purge exam data for ${ctx.school.code}`);
  const sessions = [ctx.past.session.id, ctx.current.session.id];
  const exams = must('exams', await db.from('exams').select('id, name, status').eq('school_id', SID).in('academic_session_id', sessions));
  for (const e of exams) {
    await update('reopen', () => db.from('exams').update({ status: 'open' }).eq('id', e.id).eq('school_id', SID).select('id'));
    await update('batches', () => db.from('exam_mark_batches').delete().eq('exam_id', e.id).eq('school_id', SID).select('id'));
    await update('rubric grades', () => db.from('exam_rubric_grades').delete().eq('exam_id', e.id).eq('school_id', SID).select('id'));
    for (const c of [...ctx.past.classes, ...ctx.current.classes]) {
      await update('marks', () => db.from('exam_activity_marks').delete().eq('exam_id', e.id).eq('class_id', c.id).eq('school_id', SID).select('id'));
    }
    await update('marks rest', () => db.from('exam_activity_marks').delete().eq('exam_id', e.id).eq('school_id', SID).select('id'));
    await update('exam_marks', () => db.from('exam_marks').delete().eq('exam_id', e.id).eq('school_id', SID).select('id'));
    await update('exam', () => db.from('exams').delete().eq('id', e.id).eq('school_id', SID).select('id'));
    console.log(`– ${e.name}`);
  }
  for (const t of ['exam_marks_rollup', 'exam_session_students', 'exam_term_configs', 'exam_term_groups', 'exam_total_methods', 'exam_assessment_groups', 'exam_grade_scale_rules', 'exam_rank_configs', 'exam_passfail_configs', 'exam_graph_configs', 'exam_remark_phrases', 'report_card_comment_fields', 'exam_approval_settings', 'subject_group_subjects', 'subject_groups', 'curricula', 'grade_bands', 'grade_scales']) {
    await update(t, () => db.from(t).delete().eq('school_id', SID));
    console.log(`– ${t}`);
  }
}

/* -------------------------------------------------------------------------- */
/* Read-back through the module's own views, as the principal                  */
/* -------------------------------------------------------------------------- */

async function verify(examsByYear) {
  banner('verify (as principal@, through the exam views)');
  const client = await signedIn('principal');
  const count = async (view, build) => {
    try {
      const { count: n, error } = await build(client.from(view).select('*', { count: 'exact', head: true }));
      return error ? `ERR ${error.message.slice(0, 70)}` : n;
    } catch (e) {
      return `ERR ${String(e.message).slice(0, 70)}`;
    }
  };
  for (const [yearKey, exams] of Object.entries(examsByYear)) {
    const Y = ctx[yearKey];
    console.log(`\n${Y.session.name}`);
    for (const e of exams) {
      const id = e.row.id;
      const [sheet, rank, pub, res, perf, entry] = await Promise.all([
        count('vw_exam_mark_sheet', (q) => q.eq('exam_id', id)),
        count('vw_exam_rank_list', (q) => q.eq('exam_id', id)),
        count('vw_exam_publish_status', (q) => q.eq('exam_id', id).eq('status', 'published')),
      ]).then(async (a) => [
        ...a,
        await count('vw_exam_student_result', (q) => q.eq('exam_id', id)),
        await count('vw_exam_subject_performance', (q) => q.eq('exam_id', id)),
        await count('vw_exam_entry_status', (q) => q.eq('exam_id', id)),
      ]);
      console.log(`  ${e.code.padEnd(4)} ${e.row.status.padEnd(9)} mark_sheet=${sheet} rank_list=${rank} published_classes=${pub} student_result=${res} subject_perf=${perf} entry_status=${entry}`);
    }
    const terms = must('terms', await db.from('terms').select('id, code').eq('academic_session_id', Y.session.id));
    for (const t of terms.sort((a, b) => a.code.localeCompare(b.code))) {
      console.log(`  ${t.code} vw_exam_term_result=${await count('vw_exam_term_result', (q) => q.eq('term_id', t.id))}`);
    }
    const g5 = Y.classes.find((c) => c.name === 'Grade 5');
    const hy = exams.find((e) => e.code === 'HY');
    const { data: top, error } = await client.rpc('exam_results', { p_exam_id: hy.row.id, p_class_id: g5.id, p_section_id: null });
    if (error) console.log(`  exam_results ERR ${error.message}`);
    else {
      const ranked = top.filter((r) => r.rank);
      console.log(`  exam_results(HY, Grade 5): ${top.length} on roll, ${ranked.length} ranked, top: ${ranked.slice(0, 3).map((r) => `${r.rank}. ${r.student_name} ${r.percent}% ${r.grade}`).join(' | ')}; results: ${JSON.stringify(top.reduce((a, r) => ((a[r.result_status ?? '—'] = (a[r.result_status ?? '—'] ?? 0) + 1), a), {}))}`);
    }
  }
  await signOutHere(client);
}

/* -------------------------------------------------------------------------- */

async function main() {
  console.log(`school ${ctx.school.code} (${SID}) · as of ${AS_OF}`);
  if (ARGS.has('--purge')) return purge();

  const scale = await ensureScales();
  await ensureSchoolRules(scale);

  const template = must(
    'report card',
    await db.from('document_templates').select('id, name, exam_id, term_id').eq('school_id', SID).eq('kind', 'report_card').eq('is_active', true),
  );
  const generalCard = template.find((t) => !t.exam_id && !t.term_id) ?? template[0] ?? null;

  const examsByYear = {};
  for (const yearKey of ['past', 'current']) examsByYear[yearKey] = await ensureYearSetup(yearKey, scale);
  if (ARGS.has('--verify')) return verify(examsByYear);

  for (const yearKey of ['past', 'current']) {
    const Y = ctx[yearKey];
    let previous = null; // root id -> overall % in the previous marked assessment
    if (yearKey === 'current') {
      // Carry the Annual's figure across, so the UT1 remark can say "since the last assessment".
      previous = examsByYear.past.lastSummary ?? null;
    }
    for (const exam of examsByYear[yearKey]) {
      banner(`${Y.session.name} · ${exam.name} [${exam.row.status}]`);
      const structure = await ensureStructure(yearKey, exam, scale);
      console.log(`  · ${structure.want.length} section-subjects, ${structure.rubrics.length} rubrics`);
      if (!exam.marked) continue;

      const built = buildMarks(yearKey, exam, structure);
      const remarks = await missingRemarks(remarkRows(yearKey, exam, structure, built, previous), exam.row.id);
      const published = exam.row.status === 'published' && (await db.from('exam_publications').select('id', { count: 'exact', head: true }).eq('exam_id', exam.row.id)).count >= new Set(structure.want.map((w) => w.cls.id)).size;
      if (!published || remarks.length) {
        // Re-opened only to finish a run that stopped half-way; approved
        // batches keep every keyed mark frozen while it is open.
        if (exam.row.status === 'locked' || exam.row.status === 'published') {
          await update('reopen', () => db.from('exams').update({ status: 'open' }).eq('id', exam.row.id).select('id'));
          console.log(`  · re-opened to finish (${remarks.length} remarks missing)`);
          exam.row.status = 'open';
        }
        await enterMarks(exam, built);
        await backdateRollup(yearKey, exam);
        await writeRemarks(remarks);
        await approveBatches(exam, structure, built);
        await publish(yearKey, exam, structure, generalCard?.id ?? null);
      } else {
        console.log('  · already published — kept');
      }

      const next = new Map();
      for (const s of built.summary.values()) if (s.pct != null) next.set(rootOf(s.student), s.pct);
      previous = next;
      if (yearKey === 'past') examsByYear.past.lastSummary = next;
    }
  }

  banner('dashboard roll-up');
  const { data: rolled, error } = await db.rpc('refresh_exam_rollup', { p_school: SID });
  console.log(error ? `✗ refresh_exam_rollup: ${error.message}` : `✓ exam_marks_rollup refreshed (${rolled} groups)`);

  await verify(examsByYear);
  banner('done');
}

await main();
