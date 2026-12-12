import type { ReportShape, ReportTone } from '@/components/shared/report-thumbnail';

/**
 * The attendance report catalogue.
 *
 * Modelled on `features/staff/reports/definitions.ts`, and for the same
 * reason: there are no `attendance_report_categories` tables to read a
 * catalogue out of, so this file IS the catalogue. A report that exists as a
 * route and not as a row here is unreachable from the index.
 *
 * ── Why this sits beside `reports.ts` rather than inside it ────────────────
 * `features/attendance/reports.ts` is the *month report* — one whole-school
 * aggregate, shared byte-for-byte with the scheduled email dispatcher, and
 * deliberately not a catalogue of anything. This directory is the catalogue
 * and the sixteen tables built on top of those same facts. Keeping them apart
 * is what stops a new report's filters leaking into the arithmetic the emailed
 * report depends on.
 *
 * ── `external` ─────────────────────────────────────────────────────────────
 * Two entries point at screens that are not tables and never should be — the
 * monthly dashboard with its trend and email schedule, and the class register.
 * They are listed because somebody looking for "the attendance report" should
 * find them here, and flagged because the shared table shell cannot render
 * them and the API has no handler for them.
 */

export interface AttendanceReportItem {
  id: string;
  /** e.g. "1.1" — the numbering the cards show, and an alias the API accepts. */
  code: string;
  title: string;
  description: string;
  path: string;
  categoryKey: string;
  /** An existing purpose-built screen rather than a report this shell renders. */
  external?: boolean;
  /**
   * Reads the staffroom, so it is gated on `staff` rather than `attendance`.
   * A class teacher who marks the children's register has no business reading
   * arrival times — see the note on the staff link in `lib/navigation.ts`.
   */
  staffScoped?: boolean;
}

export interface AttendanceReportCategory {
  key: string;
  number: number;
  title: string;
  description: string;
  reports: AttendanceReportItem[];
}

export const ATTENDANCE_REPORT_CATEGORIES: AttendanceReportCategory[] = [
  {
    key: 'overview',
    number: 1,
    title: 'Attendance Summary Reports',
    description: 'How full the school was, shown by class, by day, by child, and month by month.',
    reports: [
      {
        id: 'class-summary',
        code: '1.1',
        title: 'Class Attendance Summary',
        description: 'Every class-section over a period, with strength, working days and the percentage.',
        path: '/attendance/reports/class-summary',
        categoryKey: 'overview',
      },
      {
        id: 'day-wise',
        code: '1.2',
        title: 'Day-wise Attendance Report',
        description: 'One row for each date, showing how many were present, absent, late or on leave that day.',
        path: '/attendance/reports/day-wise',
        categoryKey: 'overview',
      },
      {
        id: 'student-ledger',
        code: '1.3',
        title: 'Student Attendance Ledger',
        description: 'Every child measured in the period, with their own days and percentage.',
        path: '/attendance/reports/student-ledger',
        categoryKey: 'overview',
      },
      {
        id: 'monthly-trend',
        code: '1.4',
        title: 'Month-wise Attendance Trend',
        description: 'One row for each class and one column for each month. You can see which classes are falling behind.',
        path: '/attendance/reports/monthly-trend',
        categoryKey: 'overview',
      },
      {
        id: 'monthly-dashboard',
        code: '1.5',
        title: 'Monthly Attendance Dashboard',
        description: 'The month at a glance, with the trend chart and the emailed schedule.',
        path: '/attendance/reports/summary',
        categoryKey: 'overview',
        external: true,
      },
      {
        id: 'class-register',
        code: '1.6',
        title: 'Monthly Class Register',
        description: 'The grid a class teacher signs, with one child in each row and one day in each column.',
        path: '/attendance/reports/register',
        categoryKey: 'overview',
        external: true,
      },
    ],
  },
  {
    key: 'exceptions',
    number: 2,
    title: 'Shortage and Follow-up Reports',
    description: 'The lists the front office acts on, showing who to call and what about.',
    reports: [
      {
        id: 'shortage',
        code: '2.1',
        title: 'Attendance Shortage Report',
        description: 'Students below the eligibility threshold, with the gap and a phone number.',
        path: '/attendance/reports/shortage',
        categoryKey: 'exceptions',
      },
      {
        id: 'irregular',
        code: '2.2',
        title: 'Irregular Attendance Report',
        description: 'Runs of consecutive absences, longest first, with the dates they cover.',
        path: '/attendance/reports/irregular',
        categoryKey: 'exceptions',
      },
      {
        id: 'absentees',
        code: '2.3',
        title: 'Daily Absentee List',
        description: 'Who was not in on one date, with the guardian to ring about it.',
        path: '/attendance/reports/absentees',
        categoryKey: 'exceptions',
      },
      {
        id: 'late-comers',
        code: '2.4',
        title: 'Late Comers Report',
        description: 'Who was marked late over the period, how often, and when they arrived.',
        path: '/attendance/reports/late-comers',
        categoryKey: 'exceptions',
      },
      {
        id: 'perfect-attendance',
        code: '2.5',
        title: 'Full Attendance Roll of Honour',
        description: 'Children with full attendance, which is the list read out at assembly.',
        path: '/attendance/reports/perfect-attendance',
        categoryKey: 'exceptions',
      },
    ],
  },
  {
    key: 'register',
    number: 3,
    title: 'Register and Platform Health Reports',
    description: 'Whether the register was kept at all, and whether the hardware is still awake.',
    reports: [
      {
        id: 'unmarked-days',
        code: '3.1',
        title: 'Register Not Marked',
        description: 'Class-sections with no register on a day the rest of the school marked one.',
        path: '/attendance/reports/unmarked-days',
        categoryKey: 'register',
      },
      {
        id: 'source-mix',
        code: '3.2',
        title: 'Manual vs Biometric Marking',
        description: 'How much of each day was recorded by a device, and how much was entered by hand.',
        path: '/attendance/reports/source-mix',
        categoryKey: 'register',
      },
      {
        id: 'enrolment-gap',
        code: '3.3',
        title: 'Biometric Enrolment Gap',
        description: 'People with no device PIN. A device can never record their attendance.',
        path: '/attendance/reports/enrolment-gap',
        categoryKey: 'register',
      },
      {
        id: 'device-activity',
        code: '3.4',
        title: 'Platform Activity Report',
        description: 'Each platform, when it last spoke, and how many punches it has sent.',
        path: '/attendance/reports/device-activity',
        categoryKey: 'register',
      },
    ],
  },
  {
    key: 'staff',
    number: 4,
    title: 'Staff Attendance Reports',
    description: 'The staff attendance register, showing days recorded, days missed and arrival times.',
    reports: [
      {
        id: 'staff-summary',
        code: '4.1',
        title: 'Staff Attendance Summary',
        description: 'One employee per row, with days present, absent, on leave and the percentage.',
        path: '/attendance/reports/staff-summary',
        categoryKey: 'staff',
        staffScoped: true,
      },
      {
        id: 'staff-day-wise',
        code: '4.2',
        title: 'Staff Day-wise Attendance',
        description: 'One row for each date, showing how much of the staff attendance was recorded that morning.',
        path: '/attendance/reports/staff-day-wise',
        categoryKey: 'staff',
        staffScoped: true,
      },
      {
        id: 'staff-late',
        code: '4.3',
        title: 'Staff Late Arrival Report',
        description:
          "The first punch after the start of each person's rostered shift. For staff who have no shift, the cut-off time you set here is used instead.",
        path: '/attendance/reports/staff-late',
        categoryKey: 'staff',
        staffScoped: true,
      },
    ],
  },
];

/* -------------------------------------------------------------------------- */
/*  How the catalogue is drawn                                                 */
/* -------------------------------------------------------------------------- */

/** One plain sentence per group, and the colour it is drawn in. */
export const ATTENDANCE_CATEGORY_PRESENTATION: Record<
  string,
  { blurb: string; tone: ReportTone }
> = {
  overview: { blurb: 'How full the school was, cut four ways.', tone: 'primary' },
  exceptions: { blurb: 'Who is short, who is missing, and who to ring.', tone: 'danger' },
  register: { blurb: 'Whether the register was kept and the platforms are alive.', tone: 'warning' },
  staff: { blurb: 'The staffroom register, not the children’s.', tone: 'info' },
};

export const DEFAULT_CATEGORY_PRESENTATION = {
  blurb: 'Reports in this group.',
  tone: 'neutral' as ReportTone,
};

/**
 * What each report comes out as, and what it is built from.
 *
 * `shape` is a promise about the output — change it when the columns change.
 * `source` is the technical answer to 'where did this number come from', which
 * the one-line description deliberately is not. Several of these say
 * `attendance_month_facts` because that is the truth: the counting happens in
 * Postgres, and saying so is what stops somebody re-deriving it in TypeScript
 * off a response PostgREST has already truncated at a thousand rows.
 */
export const ATTENDANCE_REPORT_PRESENTATION: Record<
  string,
  { shape: ReportShape; source: string }
> = {
  'class-summary': { shape: 'matrix', source: 'attendance_month_facts, by class-section' },
  'day-wise': { shape: 'daybars', source: 'attendance_month_facts, by date' },
  'student-ledger': { shape: 'sheet', source: 'attendance_month_facts, by student' },
  'monthly-trend': { shape: 'bars', source: 'one month-facts call per month' },
  'monthly-dashboard': { shape: 'donut', source: 'the month report and its schedule' },
  'class-register': { shape: 'ticks', source: 'the class register, day by day' },
  shortage: { shape: 'ranking', source: 'per-student percentages against a threshold' },
  irregular: { shape: 'timeline', source: 'attendance_consecutive_absences' },
  absentees: { shape: 'people', source: 'the register for one date' },
  'late-comers': { shape: 'rows', source: 'register rows marked late' },
  'perfect-attendance': { shape: 'ticks', source: 'per-student percentages at 100%' },
  'unmarked-days': { shape: 'checklist', source: 'dates each class-section did and did not mark' },
  'source-mix': { shape: 'donut', source: 'the register’s own manual/device stamp' },
  /* Not 'locked'. That sketch is captioned "Not built yet" on the card, which
     is a promise about the output and would be a lie about a report that runs. */
  'enrolment-gap': { shape: 'people', source: 'staff and students against biometric_enrolments' },
  'device-activity': { shape: 'log', source: 'biometric_devices and what they last said' },
  'staff-summary': { shape: 'people', source: 'staff_attendance_days' },
  'staff-day-wise': { shape: 'daybars', source: 'staff_attendance_days, by date' },
  'staff-late': { shape: 'rows', source: "staff first-in times against each person's rostered shift" },
};

export const DEFAULT_REPORT_PRESENTATION = {
  shape: 'rows' as ReportShape,
  source: 'the attendance register',
};

/** Presentation for a category key, never undefined. */
export function categoryPresentation(key: string) {
  return ATTENDANCE_CATEGORY_PRESENTATION[key] ?? DEFAULT_CATEGORY_PRESENTATION;
}

/** Presentation for a report key, never undefined. */
export function reportPresentation(id: string) {
  return ATTENDANCE_REPORT_PRESENTATION[id] ?? DEFAULT_REPORT_PRESENTATION;
}

/** A report by key or by its numbered code — a card's code is a valid alias. */
export function findAttendanceReport(id: string): AttendanceReportItem | undefined {
  for (const category of ATTENDANCE_REPORT_CATEGORIES) {
    const match = category.reports.find((report) => report.id === id || report.code === id);
    if (match) return match;
  }
  return undefined;
}

/** The group a report is filed under, for the breadcrumb. */
export function attendanceGroupTitle(report: AttendanceReportItem): string | undefined {
  return ATTENDANCE_REPORT_CATEGORIES.find((category) => category.key === report.categoryKey)
    ?.title;
}
