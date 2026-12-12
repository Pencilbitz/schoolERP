/**
 * G-map — the subject-teacher mapping spreadsheet, out and back in.
 *
 * The round trip is the whole feature: a school exports six hundred rows, types
 * teacher names down a column in Excel, and sends the file back. Two properties
 * have to hold or that workflow quietly destroys work, and neither is visible
 * on screen until it has already happened:
 *
 *   1. Export, re-import, change nothing. If a file that nobody edited would
 *      rewrite a single mapping, then every import carries a risk nobody can
 *      see, and the safe advice becomes "don't use the import".
 *   2. A blank cell means "leave this alone", and only the word `-` clears.
 *      A school correcting twelve rows of a four-hundred-row export must not
 *      wipe the other three hundred and eighty-eight.
 *
 * Run:
 *   node --experimental-strip-types --import ./scripts/ci/alias-register.mjs \
 *     scripts/ci/subject-teacher-mapping.ts
 */
import { toCsv } from '../../src/lib/csv.ts';
import {
  MAPPING_HEADERS,
  mappingToRows,
  readMappingFile,
} from '../../src/features/academic-setup/teacher-mapping-csv.ts';
import {
  buildMappingRows,
  groupRowsBySubject,
  holdingsOf,
  type MappingWorkspace,
} from '../../src/features/academic-setup/teacher-mapping-types.ts';

let failed = 0;
function eq(what: string, got: unknown, want: unknown) {
  const ok = JSON.stringify(got) === JSON.stringify(want);
  if (!ok) failed += 1;
  console.log(
    `  ${ok ? '✓' : '✗'} ${what}` +
      (ok ? '' : `\n      got  ${JSON.stringify(got)}\n      want ${JSON.stringify(want)}`),
  );
}

/* -------------------------------------------------------------------------- */
/* A small school                                                             */
/* -------------------------------------------------------------------------- */

const RAVI = 'aaaaaaaa-0000-4000-8000-000000000001';
const PRIYA = 'aaaaaaaa-0000-4000-8000-000000000002';
const DEEPA = 'aaaaaaaa-0000-4000-8000-000000000003';
/** Two people with the same name — the case a name-keyed file cannot settle. */
const PRIYA_TWO = 'aaaaaaaa-0000-4000-8000-000000000004';

const CLASS6 = 'bbbbbbbb-0000-4000-8000-000000000001';
const SEC_A = 'cccccccc-0000-4000-8000-000000000001';
const SEC_B = 'cccccccc-0000-4000-8000-000000000002';
const MATHS = 'dddddddd-0000-4000-8000-000000000001';
const PE = 'dddddddd-0000-4000-8000-000000000002';

/** 6A Mathematics, 6B Mathematics, and PE taken by the whole of 6. */
const ALLOC_A = 'eeeeeeee-0000-4000-8000-000000000001';
const ALLOC_B = 'eeeeeeee-0000-4000-8000-000000000002';
const ALLOC_PE = 'eeeeeeee-0000-4000-8000-000000000003';

const YEAR = 'a0a0a0a0-0000-4000-8000-000000000001';
const LAST_YEAR = 'a0a0a0a0-0000-4000-8000-000000000002';

const school: MappingWorkspace = {
  year: { id: YEAR, name: '2026-2027', isActive: true, isHistorical: false, isFuture: false },
  years: [
    { id: YEAR, name: '2026-2027', isActive: true, classes: 1 },
    { id: LAST_YEAR, name: '2025-2026', isActive: false, classes: 1 },
  ],
  classes: [{ id: CLASS6, name: 'Grade 6', sort_order: 6 }],
  sections: [
    {
      id: SEC_A,
      class_id: CLASS6,
      name: 'A',
      sort_order: 1,
      class_teacher_id: RAVI,
      assistant_class_teacher_id: null,
    },
    {
      id: SEC_B,
      class_id: CLASS6,
      name: 'B',
      sort_order: 2,
      class_teacher_id: null,
      assistant_class_teacher_id: null,
    },
  ],
  subjects: [
    { id: MATHS, name: 'Mathematics', code: 'MAT', subject_type: 'core', is_active: true },
    { id: PE, name: 'Physical Education', code: 'PHE', subject_type: 'co_scholastic', is_active: true },
  ],
  staff: [
    { id: RAVI, name: 'Ravi Kulkarni', employee_no: 'EMP0002', designation: 'Senior Teacher', department: 'Academics' },
    { id: PRIYA, name: 'Priya Nair', employee_no: 'EMP0005', designation: 'Teacher', department: 'Academics' },
    { id: DEEPA, name: 'Deepa Raghavan', employee_no: 'FAM-T01', designation: 'Senior Teacher', department: 'Academics' },
    { id: PRIYA_TWO, name: 'Priya Nair', employee_no: 'EMP0011', designation: 'Teacher', department: 'Science' },
  ],
  allocations: [
    { id: ALLOC_A, class_id: CLASS6, section_id: SEC_A, subject_id: MATHS, is_elective: false, weekly_periods: 6, sort_order: 1 },
    { id: ALLOC_B, class_id: CLASS6, section_id: SEC_B, subject_id: MATHS, is_elective: false, weekly_periods: 6, sort_order: 1 },
    { id: ALLOC_PE, class_id: CLASS6, section_id: null, subject_id: PE, is_elective: false, weekly_periods: 2, sort_order: 2 },
  ],
  teachers: [
    { id: 'ffffffff-0000-4000-8000-000000000001', class_subject_id: ALLOC_A, staff_id: RAVI, is_primary: true },
    { id: 'ffffffff-0000-4000-8000-000000000002', class_subject_id: ALLOC_A, staff_id: DEEPA, is_primary: false },
  ],
  canEdit: true,
};

const rows = buildMappingRows(school);
const file = (body: string[][]) => toCsv([...MAPPING_HEADERS], body);

console.log('G-map — subject teacher mapping, out and back in\n');

/* -------------------------------------------------------------------------- */

console.log('What the grid is made of');
eq('one row per allocation, never one per section', rows.length, 3);
eq(
  'a whole-class allocation is ONE row covering every section',
  rows.filter((row) => row.wholeClass).map((row) => row.sectionName),
  ['All sections'],
);
eq('the primary teacher is the subject teacher', rows.find((r) => r.allocationId === ALLOC_A)?.primary.map((p) => p.name), ['Ravi Kulkarni']);
eq('the others are co-teachers', rows.find((r) => r.allocationId === ALLOC_A)?.assistants.map((p) => p.name), ['Deepa Raghavan']);
eq('a section carries its class teacher onto every row', rows.find((r) => r.allocationId === ALLOC_A)?.classTeacher?.name, 'Ravi Kulkarni');
eq(
  'co-scholastic comes from the subject, not from is_elective',
  rows.filter((row) => row.isCoScholastic).map((row) => row.subjectName),
  ['Physical Education'],
);

/* -------------------------------------------------------------------------- */

console.log('\nThe round trip — the property the whole feature rests on');
const exported = file(mappingToRows(rows));
const reread = readMappingFile(exported, school);
eq('every exported row is read back', reread.rows.length, 3);
eq('and none of them asks for a change', reread.rows.every((row) => row.status === 'unchanged'), true);
eq('so nothing would be written', reread.ready, 0);

console.log('\nThe template is the same file with the teachers rubbed out');
const template = readMappingFile(file(mappingToRows(rows, true)), school);
eq('a blank template changes nothing either', template.rows.every((row) => row.status === 'unchanged'), true);

/* -------------------------------------------------------------------------- */

console.log('\nA blank cell leaves that mapping alone; only a word clears it');
const edited = readMappingFile(
  [
    'Class,Section,Subject,Subject Teacher,Co-Teachers',
    'Grade 6,B,Mathematics,Priya Nair (EMP0005),',
    'Grade 6,A,Mathematics,,Priya Nair (EMP0005); Deepa Raghavan',
  ].join('\n'),
  school,
);
eq('the edited row is ready', edited.rows[0].status, 'ready');
eq('and names the person asked for', edited.rows[0].payload?.teachers?.primary_staff_id, PRIYA);
eq(
  'a blank subject-teacher cell keeps the teacher already on it',
  edited.rows[1].payload?.teachers?.primary_staff_id,
  RAVI,
);
eq(
  'while the co-teacher column it DID fill in is taken as written',
  edited.rows[1].payload?.teachers?.assistant_staff_ids?.length,
  2,
);

// The one that used to reach the database and fail there: a blank subject
// teacher inherits Ravi, and Ravi is also listed as a co-teacher, so the set
// named him twice and the unique index refused the row AFTER the import ran.
const doubled = readMappingFile(
  [
    'Class,Section,Subject,Subject Teacher,Co-Teachers',
    'Grade 6,A,Mathematics,,Ravi Kulkarni; Priya Nair (EMP0005)',
  ].join('\n'),
  school,
);
eq(
  'the inherited subject teacher cannot also be a co-teacher',
  doubled.rows[0].message,
  'The subject teacher is listed again as a co-teacher',
);

const cleared = readMappingFile(
  ['Class,Section,Subject,Subject Teacher,Co-Teachers', 'Grade 6,A,Mathematics,-,-'].join('\n'),
  school,
);
eq('a dash clears the subject teacher', cleared.rows[0].payload?.teachers?.primary_staff_id, null);
eq('and the co-teachers with it', cleared.rows[0].payload?.teachers?.assistant_staff_ids, []);

/* -------------------------------------------------------------------------- */

console.log('\nWhat it refuses, and says why');
const bad = readMappingFile(
  [
    'Class,Section,Subject,Subject Teacher',
    'Grade 7,A,Mathematics,Ravi Kulkarni',
    'Grade 6,C,Mathematics,Ravi Kulkarni',
    'Grade 6,A,Sanskrit,Ravi Kulkarni',
    'Grade 6,A,Mathematics,Nobody Here',
    'Grade 6,A,Mathematics,Priya Nair',
  ].join('\n'),
  school,
);
eq('every bad row is an error, none of them silently skipped', bad.errors, 5);
eq('an unknown class says so', bad.rows[0].message, 'No class called “Grade 7”');
eq('an unknown section names the class', bad.rows[1].message, 'Grade 6 has no section called “C”');
eq('an unknown subject says so', bad.rows[2].message, 'No subject called “Sanskrit”');
eq('an unknown teacher says so', bad.rows[3].message, 'No active member of staff called “Nobody Here”');
eq(
  'two staff with one name is refused rather than guessed',
  bad.rows[4].message,
  'More than one member of staff is called “Priya Nair” — use the employee number',
);

const byNumber = readMappingFile(
  ['Class,Section,Subject,Subject Teacher', 'Grade 6,A,Mathematics,Priya Nair (EMP0011)'].join('\n'),
  school,
);
eq('and the employee number settles it', byNumber.rows[0].payload?.teachers?.primary_staff_id, PRIYA_TWO);

/* -------------------------------------------------------------------------- */

console.log('\nThe class teacher, stated once per section however often it appears');
const twice = readMappingFile(
  [
    'Class,Section,Subject,Class Teacher',
    'Grade 6,A,Mathematics,Priya Nair (EMP0005)',
    'Grade 6,A,Physical Education,Priya Nair (EMP0005)',
  ].join('\n'),
  school,
);
eq('the first row asks for it', twice.rows[0].payload?.class_teachers?.class_teacher_id, PRIYA);
eq('the second says the same thing and asks for nothing', twice.rows[1].payload?.class_teachers, undefined);

const contradicts = readMappingFile(
  [
    'Class,Section,Subject,Class Teacher',
    'Grade 6,A,Mathematics,Priya Nair (EMP0005)',
    'Grade 6,A,Physical Education,Deepa Raghavan',
  ].join('\n'),
  school,
);
eq('a file that contradicts itself is refused, not resolved by row order', contradicts.errors, 1);

const deputyAlone = readMappingFile(
  ['Class,Section,Subject,Class Teacher,Assistant Class Teacher', 'Grade 6,B,Mathematics,-,Deepa Raghavan'].join('\n'),
  school,
);
eq('a second class teacher without a first is refused', deputyAlone.errors, 1);

/* -------------------------------------------------------------------------- */

console.log('\nA subject the class does not have is reported, never added quietly');
const newSubject = readMappingFile(
  ['Class,Section,Subject,Subject Teacher', 'Grade 6,B,Physical Education,Priya Nair (EMP0005)'].join('\n'),
  school,
);
eq('the row is ready but flagged', newSubject.rows[0].status, 'ready');
eq('and counted as a new allocation', newSubject.newAllocations, 1);
eq('with no allocation id to write to', newSubject.rows[0].payload?.class_subject_id, null);

/* -------------------------------------------------------------------------- */

console.log('\nFiles a school actually sends');
const headerless = readMappingFile('Mathematics,Grade 6\n', school);
eq('a file with no Class/Subject columns is refused whole', Boolean(headerless.fatal), true);

const aliased = readMappingFile(
  ['Grade,Division,Subject Name,Teacher', 'Grade 6,A,Mathematics,Priya Nair (EMP0005)'].join('\n'),
  school,
);
eq('the columns are matched by the names schools use', aliased.ready, 1);

const wholeClass = readMappingFile(
  ['Class,Section,Subject,Subject Teacher', 'Grade 6,All sections,Physical Education,Deepa Raghavan'].join('\n'),
  school,
);
eq('"All sections" reaches the whole-class allocation', wholeClass.rows[0].payload?.class_subject_id, ALLOC_PE);
eq('and not a section of it', wholeClass.rows[0].payload?.section_id, null);

const quoted = readMappingFile(
  ['Class,Section,Subject,Subject Teacher', '"Grade 6","A","Mathematics","Kulkarni, Ravi"'].join('\n'),
  school,
);
eq('a quoted cell containing a comma stays one cell', quoted.rows[0].message, 'No active member of staff called “Kulkarni, Ravi”');

/* -------------------------------------------------------------------------- */

console.log('\nThe subject axis — the question no other tab answers');
const bySubject = groupRowsBySubject(school, rows);
eq('every subject the school has appears', bySubject.map((group) => group.subject.name), [
  'Mathematics',
  'Physical Education',
]);
eq('Mathematics is taken by two sections of one class', bySubject[0].rows.length, 2);
eq('and counts the class once, not once per section', bySubject[0].classes, 1);
eq('one of the two has a subject teacher', bySubject[0].staffed, 1);
eq(
  'everybody on it is listed once, whichever role they hold',
  bySubject[0].teachers.map((person) => person.name),
  ['Ravi Kulkarni', 'Deepa Raghavan'],
);
eq('PE is allocated but unstaffed', [bySubject[1].rows.length, bySubject[1].staffed], [1, 0]);

// A subject nobody has been given is the one state only this view can report.
const unallocated = groupRowsBySubject(
  { ...school, subjects: [...school.subjects, { id: 'dddddddd-0000-4000-8000-000000000009', name: 'Sanskrit', code: 'SAN', subject_type: 'core', is_active: true }] },
  rows,
);
eq('a subject no class takes is still listed', unallocated.at(-1)?.subject.name, 'Sanskrit');
eq('with nothing on it', unallocated.at(-1)?.rows.length, 0);
eq(
  'and is droppable when the caller only wants what is allocated',
  groupRowsBySubject({ ...school, subjects: unallocated.map((g) => g.subject) }, rows, false).length,
  2,
);

/* -------------------------------------------------------------------------- */

console.log('\nWhat a handover would move');
const ravi = holdingsOf(school, rows, RAVI);
eq('the subjects he leads', ravi.primary.map((row) => row.subjectName), ['Mathematics']);
eq('separately from the ones he assists on', ravi.assisting.length, 0);
eq('and the sections he takes', ravi.led.map(({ section }) => section.name), ['A']);

const deepa = holdingsOf(school, rows, DEEPA);
eq('a co-teacher is not counted as leading it', deepa.primary.length, 0);
eq('but IS counted as assisting', deepa.assisting.map((row) => row.subjectName), ['Mathematics']);
eq('and leads no section', deepa.led.length, 0);

const priya = holdingsOf(school, rows, PRIYA);
eq('somebody on nothing has nothing to move', [priya.primary.length, priya.assisting.length, priya.led.length], [0, 0, 0]);

/* -------------------------------------------------------------------------- */

console.log(
  failed === 0
    ? '\nG-map: PASS — a file that came out of this screen can go back into it.\n'
    : `\nG-map: FAIL — ${failed} rule(s) broken.\n`,
);
process.exit(failed === 0 ? 0 : 1);
