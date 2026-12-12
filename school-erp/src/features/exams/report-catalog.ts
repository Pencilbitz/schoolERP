import type { ReportShape } from '@/components/shared/report-thumbnail';
import type { ReportViewName } from '@/features/reports/types';

/**
 * The examination reports — §7 — as DATA a server component can read.
 *
 * The prose used to say "§7's ten" and there have not been ten for some time.
 * The count is deliberately absent now: the next report added would make a liar
 * of it again, and `EXAM_REPORTS.length` is never wrong.
 *
 * ── Why this file has no functions in it ──────────────────────────────────
 * `ReportEngine` is a `'use client'` component, and a server page that hands it
 * a config containing `cell:` renderers and `calculate:` metrics fails at
 * render with "Functions cannot be passed directly to Client Components" — a
 * 200 with the component silently missing. That is not hypothetical: it is
 * exactly what `/inventory/reports/stock-status` does today, nine times per
 * request.
 *
 * So the config is split. This half — the id, the view to read, the filters to
 * apply — is serialisable and lives on the server. The other half, the columns
 * and metrics, lives in `exam-reports.tsx` behind `'use client'` and is
 * resolved there from the id. The only thing that crosses the boundary is a
 * string.
 */

export interface ExamReportFilter {
  id: string;
  label: string;
  /** The column on the view this filter narrows. */
  column: string;
  /** Where the picker's options come from, resolved by the page. */
  source: 'exam' | 'term' | 'class' | 'section' | 'subject' | 'grade' | 'result' | 'status';
}

/**
 * How a report narrows to ONE academic year.
 *
 * None of these views carry `academic_session_id` — they expose `exam_id` and
 * `term_id`, and the session lives a join away on `exams`. So the page narrows
 * by the ids belonging to the chosen year, which it already fetches to fill the
 * pickers. Until it did, a mark sheet filtered only by class returned every
 * mark the school had ever recorded, silently mixed across years and then cut
 * off at the row cap.
 *
 * `'none'` is the audit log, which is a record of what staff did rather than a
 * record of a year, and is deliberately not narrowed.
 */
export type ExamReportScope = 'exam' | 'term' | 'none';

/** Which shelf of the reports hub a report sits on. */
export type ExamReportGroup = 'Marks' | 'Results & ranks' | 'Comparison' | 'Process';

export interface ExamReportDescriptor {
  id: string;
  title: string;
  description: string;
  viewName: ReportViewName;
  filters: ExamReportFilter[];
  defaultSort?: { column: string; desc: boolean };
  scope: ExamReportScope;
  group: ExamReportGroup;
  /**
   * The sketch on its card, so a report can be recognised before it is opened.
   *
   * A promise about the output, not a decoration: 'Subject-wise Performance',
   * 'Subject Rank List' and 'Grade Distribution' are three titles out of the
   * same four words, and a reader picking among fifteen of those gets the answer
   * from the picture — a bar chart, a ranked list, a share chart — faster than
   * from the prose under it. Change the shape when the columns change.
   */
  shape: ReportShape;
  /**
   * Filters the report cannot produce anything meaningful without.
   *
   * A mark sheet is one row per child per subject per assessment. Asked for
   * without an assessment it is every assessment at once — a table nobody wants,
   * expensive to build, and cut off at the cap before it finishes. So it asks
   * first rather than answering wrongly.
   */
  requires?: string[];
}

const EXAM: ExamReportFilter = {
  id: 'exam_id', label: 'Assessment', column: 'exam_id', source: 'exam',
};
const CLASS: ExamReportFilter = {
  id: 'class_id', label: 'Class', column: 'class_id', source: 'class',
};
const SECTION: ExamReportFilter = {
  id: 'section_id', label: 'Section', column: 'section_id', source: 'section',
};

export const EXAM_REPORTS: ExamReportDescriptor[] = [
  {
    id: 'mark-sheet',
    scope: 'exam',
    group: 'Marks',
    shape: 'sheet',
    requires: ['exam_id'],
    title: 'Term / Assessment Mark Sheet',
    description: 'Consolidated marks for a class across every subject in one assessment.',
    viewName: 'vw_exam_mark_sheet',
    filters: [EXAM, CLASS, SECTION],
    defaultSort: { column: 'roll_no', desc: false },
  },
  {
    id: 'subject-performance',
    scope: 'exam',
    group: 'Marks',
    shape: 'bars',
    title: 'Subject-wise Performance',
    description: 'Class average, highest and lowest per subject. Averages exclude the absent.',
    viewName: 'vw_exam_subject_performance',
    filters: [EXAM, CLASS, SECTION],
    defaultSort: { column: 'average_percent', desc: true },
  },
  {
    id: 'activity-analysis',
    scope: 'exam',
    group: 'Marks',
    shape: 'bars',
    title: 'Activity-wise Analysis',
    description: 'Performance broken down by component, comparing Written, Oral and Project.',
    viewName: 'vw_exam_activity_analysis',
    filters: [EXAM, CLASS, SECTION],
    defaultSort: { column: 'average_percent', desc: false },
  },
  {
    id: 'rank-list',
    scope: 'exam',
    group: 'Results & ranks',
    shape: 'ranking',
    title: 'Rank List',
    description: 'Ranked by the school’s own scope and tie-break. Ties share a place.',
    viewName: 'vw_exam_rank_list',
    filters: [EXAM, CLASS, SECTION],
    defaultSort: { column: 'rank', desc: false },
  },
  {
    id: 'subject-rank-list',
    scope: 'exam',
    group: 'Results & ranks',
    shape: 'ranking',
    title: 'Subject Rank List',
    description:
      'A rank within each subject, such as 1st in Mathematics, for schools that publish it. This stays empty unless the rank rule asks for subject ranks.',
    viewName: 'vw_exam_subject_rank_list',
    filters: [EXAM, CLASS, SECTION],
    defaultSort: { column: 'subject_name', desc: false },
  },
  {
    id: 'pass-fail',
    scope: 'exam',
    group: 'Results & ranks',
    shape: 'donut',
    title: 'Pass / Fail Summary',
    description: 'How a class divided between the school’s own result labels.',
    viewName: 'vw_exam_passfail_summary',
    filters: [EXAM, CLASS, SECTION],
    defaultSort: { column: 'students', desc: true },
  },
  {
    id: 'grade-distribution',
    scope: 'exam',
    group: 'Marks',
    shape: 'bars',
    title: 'Grade Distribution',
    description: 'How many children fell in each grade, per subject.',
    viewName: 'vw_exam_grade_distribution',
    filters: [EXAM, CLASS, SECTION],
    defaultSort: { column: 'students', desc: true },
  },
  {
    id: 'entry-status',
    scope: 'exam',
    group: 'Process',
    shape: 'checklist',
    title: 'Mark Entry Status',
    description: 'Which subjects have marks entered, submitted, approved or locked.',
    viewName: 'vw_exam_entry_status',
    filters: [EXAM, CLASS],
    defaultSort: { column: 'students_with_marks', desc: false },
  },
  {
    id: 'publish-status',
    scope: 'exam',
    group: 'Process',
    shape: 'ticks',
    title: 'Report Card Publish Status',
    description: 'Released against pending, per class and section.',
    viewName: 'vw_exam_publish_status',
    filters: [EXAM, CLASS],
    defaultSort: { column: 'published_at', desc: true },
  },
  {
    id: 'term-result',
    scope: 'term',
    group: 'Results & ranks',
    shape: 'rows',
    title: 'Term Result',
    description:
      'The weighted total of a term\'s assessments. While marks are still being entered, the figure is averaged over the assessments completed so far, and the report shows how many that is.',
    viewName: 'vw_exam_term_result',
    filters: [
      { id: 'term_id', label: 'Term', column: 'term_id', source: 'term' },
      CLASS,
      SECTION,
    ],
    defaultSort: { column: 'rank', desc: false },
  },
  {
    id: 'student-progress',
    scope: 'exam',
    group: 'Results & ranks',
    shape: 'capacity',
    title: 'Student Progress',
    description: 'Term over term for one child, with the change since the last assessment.',
    viewName: 'vw_exam_student_progress',
    filters: [CLASS, SECTION],
    defaultSort: { column: 'starts_on', desc: false },
  },
  /* ---- §25 to §29: comparison ------------------------------------------ */
  {
    id: 'class-comparison',
    scope: 'exam',
    group: 'Comparison',
    shape: 'matrix',
    title: 'Class Comparison',
    description:
      'A comparison of classes for one assessment, showing average, median, highest, lowest and pass rate.',
    viewName: 'vw_exam_class_comparison',
    filters: [EXAM],
    defaultSort: { column: 'average_percent', desc: true },
  },
  {
    id: 'section-comparison',
    scope: 'exam',
    group: 'Comparison',
    shape: 'matrix',
    title: 'Section Comparison',
    description: '8A against 8B against 8C, on the same figures as the class comparison.',
    viewName: 'vw_exam_section_comparison',
    filters: [EXAM, CLASS],
    defaultSort: { column: 'average_percent', desc: true },
  },
  {
    id: 'stream-comparison',
    scope: 'exam',
    group: 'Comparison',
    shape: 'matrix',
    title: 'Stream Comparison',
    description:
      'A comparison of Science, Commerce and Humanities. A stream belongs to a class, so this groups the classes that have one.',
    viewName: 'vw_exam_stream_comparison',
    filters: [EXAM],
    defaultSort: { column: 'average_percent', desc: true },
  },
  {
    id: 'audit',
    scope: 'none',
    group: 'Process',
    shape: 'log',
    title: 'Audit Log',
    description: 'Every mark edit, approval, unlock and publish, with who and when.',
    viewName: 'vw_exam_audit',
    filters: [],
    defaultSort: { column: 'created_at', desc: true },
  },
];

export function examReport(id: string): ExamReportDescriptor | undefined {
  return EXAM_REPORTS.find((report) => report.id === id);
}
