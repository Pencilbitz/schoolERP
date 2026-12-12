/**
 * The two tenants under test, and how big each one is.
 *
 * Sized DELIBERATELY SMALL. The database this runs against is on a 250 MB
 * plan and was already at 224 MB when the run was written, so the fixture is
 * built to prove behaviour, not to prove volume: 6 classes, 12 sections, 8
 * staff and 120 children per school, ten days of attendance rather than a
 * term of it. Where a number matters — storage per school, latency per staff
 * member — it is MEASURED here and extrapolated in the report, which is both
 * cheaper and more honest than seeding a school nobody has room for.
 *
 * `ZZ` prefixes everything so a half-finished run is findable and purgeable:
 * `select * from schools where code like 'ZZT%'`.
 */
export const PASSWORD = 'ZzTest@12345';

export const YEAR_ONE = { name: '2026-2027', start_date: '2026-04-01', end_date: '2027-03-31' };
export const YEAR_TWO = { name: '2027-2028', start_date: '2027-04-01', end_date: '2028-03-31' };

export const CLASSES = [
  { name: 'Grade 1', sort_order: 1, sections: ['A', 'B'] },
  { name: 'Grade 2', sort_order: 2, sections: ['A', 'B'] },
  { name: 'Grade 3', sort_order: 3, sections: ['A', 'B'] },
  { name: 'Grade 4', sort_order: 4, sections: ['A', 'B'] },
  { name: 'Grade 5', sort_order: 5, sections: ['A', 'B'] },
  { name: 'Grade 6', sort_order: 6, sections: ['A', 'B'] },
];

/** Where a Grade N child goes next year. Grade 6 leaves — nothing above it. */
export const NEXT_CLASS = {
  'Grade 1': 'Grade 2',
  'Grade 2': 'Grade 3',
  'Grade 3': 'Grade 4',
  'Grade 4': 'Grade 5',
  'Grade 5': 'Grade 6',
};

export const SUBJECTS = [
  { name: 'English', code: 'ENG' },
  { name: 'Mathematics', code: 'MAT' },
  { name: 'Science', code: 'SCI' },
  { name: 'Social Studies', code: 'SST' },
  { name: 'Hindi', code: 'HIN' },
  { name: 'Computer Science', code: 'CSC' },
];

export const TERMS = [
  { name: 'Term 1', start_date: '2026-04-01', end_date: '2026-09-30', sort_order: 1, weightage: 50 },
  { name: 'Term 2', start_date: '2026-10-01', end_date: '2027-03-31', sort_order: 2, weightage: 50 },
];

export const STUDENTS_PER_SECTION = 10; // × 12 sections = 120 a school

/** The staff who will be working at the same time in the concurrency stage. */
export const STAFF = [
  { key: 'admin', name: 'Anita Raman', roleName: 'Administrator', designation: 'Principal' },
  { key: 'teacher1', name: 'Bhaskar Nair', roleName: 'Teacher', designation: 'Class Teacher' },
  { key: 'teacher2', name: 'Chitra Devi', roleName: 'Teacher', designation: 'Class Teacher' },
  { key: 'teacher3', name: 'Dinesh Kumar', roleName: 'Teacher', designation: 'Class Teacher' },
  { key: 'teacher4', name: 'Esha Pillai', roleName: 'Teacher', designation: 'Subject Teacher' },
  { key: 'frontdesk', name: 'Farida Sheikh', roleName: 'Front Desk', designation: 'Receptionist' },
  { key: 'accounts', name: 'Ganesh Iyer', roleName: 'Accountant', designation: 'Accounts Officer' },
  { key: 'teacher5', name: 'Harini Rao', roleName: 'Teacher', designation: 'Subject Teacher' },
];

export const SCHOOLS = [
  {
    key: 'T1',
    code: 'ZZT1',
    name: 'Zz Test One Public School',
    board: 'CBSE',
    domain: 'zzt1.test',
    adminName: 'Anita Raman',
  },
  {
    key: 'T2',
    code: 'ZZT2',
    name: 'Zz Test Two International School',
    board: 'ICSE',
    domain: 'zzt2.test',
    adminName: 'Anita Raman',
  },
];

export const emailFor = (school, staffKey) => `${staffKey}@${school.domain}`;

const FIRST = ['Aarav','Ishita','Vivaan','Ananya','Aditya','Diya','Arjun','Saanvi','Reyansh','Aadhya',
  'Kabir','Myra','Vihaan','Pari','Sai','Kiara','Ayaan','Anika','Dhruv','Navya'];
const LAST = ['Sharma','Reddy','Nair','Iyer','Patel','Gupta','Menon','Rao','Das','Chauhan'];

/** Deterministic names, so two runs produce comparable data. */
export function studentName(index) {
  return { first_name: FIRST[index % FIRST.length], last_name: LAST[(index * 7) % LAST.length] };
}
