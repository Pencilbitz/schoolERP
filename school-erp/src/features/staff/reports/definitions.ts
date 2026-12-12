import type { ReportShape, ReportTone } from '@/components/shared/report-thumbnail';

/**
 * The staff report catalogue.
 *
 * The students' index reads its groups from `student_report_categories`, with a
 * compiled list behind it for a school seeded before those tables existed. The
 * staff side has no such tables, so this file IS the catalogue — which is why
 * each report carries its own `path` rather than being resolved through a
 * `[reportId]` route: every staff report is a page in its own right and always
 * has been.
 *
 * The consequence worth naming: a report that exists as a route and not as a
 * row here is unreachable from the index. `classroom-resource-consumption` was
 * exactly that until this list was written — a built, working page with no link
 * to it anywhere in the app.
 */

export interface StaffReportItem {
  id: string;
  /** e.g. "1.1" — the numbering the old cards showed, kept for the URLs in circulation. */
  code: string;
  title: string;
  description: string;
  path: string;
  categoryKey: string;
}

export interface StaffReportCategory {
  key: string;
  number: number;
  title: string;
  description: string;
  reports: StaffReportItem[];
}

export const STAFF_REPORT_CATEGORIES: StaffReportCategory[] = [
  {
    key: 'staff-count',
    number: 1,
    title: 'Staff List and Count Reports',
    description:
      'Custom lists and counts of the establishment, filtered on whatever the question needs.',
    reports: [
      {
        id: 'custom-list',
        code: '1.1',
        title: 'Custom Staff List',
        description: 'Pick your filters and your columns, and take the staffroom out as a list.',
        path: '/staff/reports/custom-list',
        categoryKey: 'staff-count',
      },
      {
        id: 'custom-report',
        code: '1.2',
        title: 'Staff Custom Report',
        description: 'Pick the columns you want off the staff record and take the list out.',
        path: '/staff/reports/custom-report',
        categoryKey: 'staff-count',
      },
      {
        id: 'custom-count',
        code: '1.3',
        title: 'Custom Staff Count',
        description: 'Staff counts rather than names, grouped by department, designation or status.',
        path: '/staff/reports/custom-count',
        categoryKey: 'staff-count',
      },
    ],
  },
  {
    key: 'staff-events',
    number: 2,
    title: 'Staff Events and Documentation Reports',
    description: 'Dates that come round each year, such as birthdays, joining anniversaries and new arrivals.',
    reports: [
      {
        id: 'birthday',
        code: '2.1',
        title: 'Staff Birthday Report',
        description: 'Who has a birthday in the period you choose.',
        path: '/staff/reports/birthday',
        categoryKey: 'staff-events',
      },
      {
        id: 'joinees',
        code: '2.2',
        title: 'Staff Joinees Report',
        description: 'Who joined between two dates, with their department and designation.',
        path: '/staff/reports/joinees',
        categoryKey: 'staff-events',
      },
    ],
  },
  {
    key: 'staff-teaching',
    number: 3,
    title: 'Teaching and Resource Reports',
    description: 'What the teaching staff actually did with the timetable and the room.',
    reports: [
      {
        id: 'classroom-resource-consumption',
        code: '3.1',
        title: 'Classroom Resource Consumption',
        /*
         * Named for what it now reads rather than what it once claimed. The
         * old wording — 'Resources drawn against a class and subject over a
         * period, by branch and board' — described a resource-issue table that
         * does not exist, on a page that answered with `Math.random()`. The
         * teaching time a class and subject is committed to IS what this
         * school's schema can say about classroom consumption.
         */
        description:
          'Teaching time committed per class, section and subject, from the timetable.',
        path: '/staff/reports/classroom-resource-consumption',
        categoryKey: 'staff-teaching',
      },
    ],
  },
];

/* -------------------------------------------------------------------------- */
/*  How the catalogue is drawn                                                 */
/* -------------------------------------------------------------------------- */

/** One plain sentence per group, and the colour it is drawn in. */
export const STAFF_CATEGORY_PRESENTATION: Record<string, { blurb: string; tone: ReportTone }> = {
  'staff-count': {
    blurb: 'How many there are, who they are, and under whatever filters you pick.',
    tone: 'primary',
  },
  'staff-events': {
    blurb: 'Birthdays coming up, and who joined when.',
    tone: 'warning',
  },
  'staff-teaching': {
    blurb: 'What was used in the classroom, and by whom.',
    tone: 'info',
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
export const STAFF_REPORT_PRESENTATION: Record<string, { shape: ReportShape; source: string }> = {
  'custom-list': { shape: 'sheet', source: 'staff, all columns' },
  /* Not `custom_field_definitions`, which this report has never read. The
     columns on offer are the staff table's own and the keys the staff form
     writes into `details` — which is what `report-fields.ts` generates. */
  'custom-report': { shape: 'picker', source: 'staff columns and the staff form’s own fields' },
  'custom-count': { shape: 'matrix', source: 'staff, counted under the filters you pick' },
  birthday: { shape: 'timeline', source: 'staff dates of birth' },
  joinees: { shape: 'people', source: 'staff dates of joining' },
  'classroom-resource-consumption': {
    shape: 'bars',
    source: 'timetable periods against classes and subjects',
  },
};

export const DEFAULT_REPORT_PRESENTATION = {
  shape: 'rows' as ReportShape,
  source: 'staff records',
};

/** Presentation for a category key, never undefined. */
export function categoryPresentation(key: string) {
  return STAFF_CATEGORY_PRESENTATION[key] ?? DEFAULT_CATEGORY_PRESENTATION;
}

/** Presentation for a report key, never undefined. */
export function reportPresentation(id: string) {
  return STAFF_REPORT_PRESENTATION[id] ?? DEFAULT_REPORT_PRESENTATION;
}

/** A report by key or by its numbered code — older links carry the number. */
export function findStaffReport(id: string): StaffReportItem | undefined {
  for (const category of STAFF_REPORT_CATEGORIES) {
    const match = category.reports.find((report) => report.id === id || report.code === id);
    if (match) return match;
  }
  return undefined;
}
