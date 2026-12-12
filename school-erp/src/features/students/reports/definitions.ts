import type { ReportShape, ReportTone } from '@/components/shared/report-thumbnail';

export interface StudentReportItem {
  id: string;
  code: string; // e.g. "1.1"
  title: string;
  description: string;
  categoryKey: string;
  bookmarked?: boolean;
}

export interface StudentReportCategory {
  key: string;
  number: number;
  title: string;
  description: string;
  badgeColor?: string; // bg color style class
  reports: StudentReportItem[];
}

export const STUDENT_REPORT_CATEGORIES: StudentReportCategory[] = [
  {
    key: 'student-count',
    number: 1,
    title: 'Student Count Reports',
    description:
      'Reports on student enrolment, including custom, class-wise and tally reports, so you can see how students are spread across the school.',
    badgeColor: 'bg-blue-600 text-white',
    reports: [
      {
        id: 'class-wise-count-report',
        code: '1.1',
        title: 'Class Wise Count Report',
        description: 'View class and section-wise count of students breakdown across all divisions.',
        categoryKey: 'student-count',
      },
      {
        id: 'custom-student-count-report',
        code: '1.2',
        title: 'Custom Student Count Report',
        description: 'Generate customised student enrolment counts filtered by custom parameters.',
        categoryKey: 'student-count',
      },
      {
        id: 'student-count-tally-report',
        code: '1.3',
        title: 'Student Count Tally Report',
        description: 'Cross-tabulation of total student counts per gender and category.',
        categoryKey: 'student-count',
      },
      {
        id: 'student-count-monthly-report',
        code: '1.4',
        title: 'Student Count Monthly Report',
        description: 'Month-by-month historical trend of active student registrations.',
        categoryKey: 'student-count',
      },
    ],
  },
  {
    key: 'behavior-incidents',
    number: 2,
    title: 'Student Behaviour and Incident Reports',
    description:
      'Reports on student behaviour, penalties and remark scores, so the school can act early where a child needs support.',
    badgeColor: 'bg-rose-500 text-white',
    reports: [
      {
        id: 'incident-penalty-report',
        code: '2.1',
        title: 'Incident Penalty Report',
        description: 'Detailed log of recorded infractions, conduct issues, and assigned penalties.',
        categoryKey: 'behavior-incidents',
      },
      {
        id: 'student-remark-scores-report',
        code: '2.2',
        title: 'Student Remark Scores Report',
        description: 'Overall remark points and behaviour score tracking for all students.',
        categoryKey: 'behavior-incidents',
      },
    ],
  },
  {
    key: 'admission-withdrawal',
    number: 3,
    title: 'Admission and Withdrawal Reports',
    description:
      'Reports on admission withdrawals, so the school can keep accurate records of who joined and who left.',
    badgeColor: 'bg-amber-500 text-white',
    reports: [
      {
        id: 'admission-summary-report',
        code: '3.1',
        title: 'Admission and Withdrawal Report',
        description: 'Breakdown of newly admitted students, registrations, and withdrawals.',
        categoryKey: 'admission-withdrawal',
      },
    ],
  },
  {
    key: 'custom-report',
    number: 4,
    title: 'Custom Report',
    description:
      'Build your own student reports and lists, choosing the students and the columns you need.',
    badgeColor: 'bg-teal-500 text-white',
    reports: [
      {
        id: 'custom-student-filter-report',
        code: '4.1',
        title: 'Custom Student List Report',
        description: 'Filter students dynamically by gender, status, admission date, and custom tags.',
        categoryKey: 'custom-report',
      },
      {
        id: 'student-custom-report',
        code: '4.2',
        title: 'Student Custom Report',
        description: 'Build your own student reports and lists, choosing the students and the columns you need.',
        categoryKey: 'custom-report',
      },
    ],
  },
  {
    key: 'birthday-family',
    number: 5,
    title: 'Student Birthday and Family Reports',
    description:
      'Reports on student birthdays and siblings, so the school can keep track of family links and upcoming birthdays.',
    badgeColor: 'bg-amber-600 text-white',
    reports: [
      {
        id: 'sibling-directory-report',
        code: '5.1',
        title: 'Sibling Report',
        description: 'Cross-reference of enrolled siblings in the school.',
        categoryKey: 'birthday-family',
      },
      {
        id: 'birthday-calendar-report',
        code: '5.2',
        title: 'Student Birthday Report',
        description: 'List of students celebrating birthdays in the selected period.',
        categoryKey: 'birthday-family',
      },
    ],
  },
  {
    key: 'documentation',
    number: 6,
    title: 'Student Documentation Reports',
    description:
      'Reports on student certificates and document checklists. You can see which papers are on file and which are missing.',
    badgeColor: 'bg-purple-600 text-white',
    reports: [
      {
        id: 'document-compliance-report',
        code: '6.1',
        title: 'Student Certificate Report',
        description: 'Status of birth certificates, Aadhaar, previous TC, and photo submissions.',
        categoryKey: 'documentation',
      },
      {
        id: 'student-document-checklist-report',
        code: '6.2',
        title: 'Student Document Checklist Report',
        description: 'Track document checklists, missing files, and student registration requirements.',
        categoryKey: 'documentation',
      },
    ],
  },
  {
    key: 'system-management',
    number: 7,
    title: 'System Management Reports',
    description:
      'A report listing deleted student records, so every removal can be checked later.',
    badgeColor: 'bg-orange-500 text-white',
    reports: [
      {
        id: 'deleted-students-report',
        code: '7.1',
        title: 'Deleted Students Report',
        description: 'Comprehensive log of deleted student records and profiles.',
        categoryKey: 'system-management',
      },
      {
        id: 'student-record-audit-trail-report',
        code: '7.2',
        title: 'Student Record Audit Trail Report',
        description: 'System audit logs for edits, updates, promotions, and changes to student profiles.',
        categoryKey: 'system-management',
      },
    ],
  },
];

/* -------------------------------------------------------------------------- */
/*  How the catalogue is drawn                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The report index shows a sketch of each report above its title.
 *
 * Fifteen reports whose titles all begin with the word 'Student' are fifteen
 * rows of near-identical text, and the only way to learn which one is which is
 * to open all of them. A picture of the output — a grid of counts, a tick
 * sheet, a struck-through log — is read before the title is.
 *
 * The catalogue itself lives in the database (`student_report_categories` and
 * `student_reports`), so a school can switch a report off; what a report *looks
 * like* is a property of the code that renders it, not of the row, and it lives
 * here. Anything the database knows about and this file does not falls back to
 * a plain list, which is honest rather than wrong.
 */

/** One plain sentence per category, and the colour it is drawn in. */
export const STUDENT_CATEGORY_PRESENTATION: Record<
  string,
  { blurb: string; tone: ReportTone }
> = {
  'student-count': {
    blurb: 'How many students there are, and how they are spread across the school.',
    tone: 'primary',
  },
  'behavior-incidents': {
    blurb: 'What was recorded against a student, and what it cost them.',
    tone: 'danger',
  },
  'admission-withdrawal': {
    blurb: 'Who joined, who left, and when.',
    tone: 'success',
  },
  'custom-report': {
    blurb: 'Your own columns, your own filters.',
    tone: 'info',
  },
  'birthday-family': {
    blurb: 'Birthdays coming up, and brothers and sisters already here.',
    tone: 'warning',
  },
  'documentation': {
    blurb: 'Papers handed in, and the ones still missing.',
    tone: 'info',
  },
  'system-management': {
    blurb: 'What was deleted or edited, by whom, and when.',
    tone: 'neutral',
  },
};

export const DEFAULT_CATEGORY_PRESENTATION = {
  blurb: 'Reports in this group.',
  tone: 'neutral' as ReportTone,
};

/**
 * What each report comes out as, and what it is built from.
 *
 * `shape` is a promise about the output — a report declared `matrix` that
 * renders four columns of text has mis-sold itself, so change the shape when
 * the columns change. `source` is the technical answer to 'where did this
 * number come from', which the one-line description deliberately is not.
 */
export const STUDENT_REPORT_PRESENTATION: Record<
  string,
  { shape: ReportShape; source: string }
> = {
  'class-wise-count-report': {
    shape: 'matrix',
    source: 'students, counted by class and section',
  },
  'custom-student-count-report': {
    shape: 'picker',
    source: 'students, counted under the filters you pick',
  },
  'student-count-tally-report': {
    shape: 'donut',
    source: 'students, counted by gender and category',
  },
  'student-count-monthly-report': {
    shape: 'daybars',
    source: 'student admission dates, grouped by month',
  },
  'incident-penalty-report': {
    shape: 'rows',
    source: 'discipline incidents and the penalties issued',
  },
  'student-remark-scores-report': {
    shape: 'ranking',
    source: 'student remarks and the points on them',
  },
  'admission-summary-report': {
    shape: 'funnel',
    source: 'students admitted and students withdrawn',
  },
  'exit-tc-report': {
    shape: 'ticks',
    source: 'student exits and transfer certificates',
  },
  'custom-student-filter-report': {
    shape: 'sheet',
    source: 'students, all columns',
  },
  'student-custom-report': {
    shape: 'picker',
    source: 'students and custom_field_definitions',
  },
  'sibling-directory-report': {
    shape: 'people',
    source: 'students who share a guardian',
  },
  'birthday-calendar-report': {
    shape: 'timeline',
    source: 'student dates of birth',
  },
  'document-compliance-report': {
    shape: 'checklist',
    source: 'student documents against the required list',
  },
  'student-document-checklist-report': {
    shape: 'checklist',
    source: 'student_document_types against what was uploaded',
  },
  'portal-activity-report': {
    shape: 'log',
    source: 'student portal sign-ins',
  },
  'deleted-students-report': {
    shape: 'voided',
    source: 'audit_logs — the record itself is gone',
  },
  'student-record-audit-trail-report': {
    shape: 'log',
    source: 'audit_logs against student records',
  },
};

export const DEFAULT_REPORT_PRESENTATION = {
  shape: 'rows' as ReportShape,
  source: 'student records',
};

/** Presentation for a category key, never undefined. */
export function categoryPresentation(key: string) {
  return STUDENT_CATEGORY_PRESENTATION[key] ?? DEFAULT_CATEGORY_PRESENTATION;
}

/** Presentation for a report key, never undefined. */
export function reportPresentation(id: string) {
  return STUDENT_REPORT_PRESENTATION[id] ?? DEFAULT_REPORT_PRESENTATION;
}

/**
 * A report from the built-in catalogue, by key or by its numbered code.
 *
 * A link can carry either — the cards link by key, and the older numbered
 * links ('4.2') are still in circulation.
 */
export function findStudentReport(id: string): StudentReportItem | undefined {
  for (const category of STUDENT_REPORT_CATEGORIES) {
    const match = category.reports.find((report) => report.id === id || report.code === id);
    if (match) return match;
  }
  return undefined;
}
