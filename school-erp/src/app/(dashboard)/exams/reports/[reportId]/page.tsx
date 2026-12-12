import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { ExamReport } from '@/features/exams/exam-reports';
import { examReport } from '@/features/exams/report-catalog';
import { requirePage } from '@/lib/auth/session';
import { reportActionFailure } from '@/lib/error-report';
import { getAcademicYear } from '@/lib/academic-year';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Examination report' };

/**
 * One §7 report.
 *
 * ── What crosses the boundary, and what does not ──────────────────────────
 * The report ID, the rows and the filter options — all serialisable. The
 * columns and metrics are functions and stay on the client, resolved from the
 * ID by `ExamReport`. Handing them down from here is what breaks
 * `/inventory/reports/stock-status` today: a 200 with the component missing and
 * "Functions cannot be passed directly to Client Components" in the dev log.
 *
 * ── Why the pickers are fetched before the rows ───────────────────────────
 * Not for the pickers' sake. None of these views carry `academic_session_id`,
 * so the only way to hold a report to ONE year is to narrow it by the exam or
 * term ids belonging to that year — which are exactly what the pickers are made
 * of. Until this ran in that order, a mark sheet filtered by class alone
 * returned every mark the school had ever recorded, mixed across years and then
 * truncated at the cap, with nothing on the page saying so.
 */
export default async function ExamReportPage({
  params,
  searchParams,
}: {
  params: Promise<{ reportId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('exams');

  const { reportId } = await params;
  const descriptor = examReport(reportId);
  if (!descriptor) notFound();

  const query = await searchParams;
  const supabase = await createClient();
  const year = await getAcademicYear();

  const chosen = (id: string) => {
    const value = query[id];
    return typeof value === 'string' && value && value !== 'all' ? value : null;
  };

  const [{ data: exams }, { data: terms }, { data: classes }, { data: sections }] =
    await Promise.all([
      year.selected
        ? supabase
            .from('exams')
            .select('id, name')
            .eq('academic_session_id', year.selected.id)
            .order('sort_order')
            .order('name')
        : Promise.resolve({ data: [] }),
      year.selected
        ? supabase
            .from('terms')
            .select('id, name')
            .eq('academic_session_id', year.selected.id)
            .order('sort_order')
            .order('name')
        : Promise.resolve({ data: [] }),
      /*
       * The class list is the selected year's, like the two above it.
       *
       * A class belongs to exactly one session, so an unscoped list is every
       * year's classes at once: DEMO has eight across two sessions and offers
       * "UKG" twice. The two entries are indistinguishable in the picker, and
       * picking the wrong one runs the report against a class the selected year
       * has no marks for — which reads as "no records found" rather than as a
       * year the report was never going to answer for.
       */
      year.selected
        ? supabase
            .from('classes')
            .select('id, name')
            .eq('academic_session_id', year.selected.id)
            .order('sort_order')
        : Promise.resolve({ data: [] }),
      supabase.from('sections').select('id, name, class_id').order('sort_order'),
    ]);

  const className = new Map((classes ?? []).map((row) => [row.id, row.name]));
  const chosenClass = chosen('class_id');

  /**
   * A section picker that names its class.
   *
   * Seven classes each have a section called "A", so an un-narrowed list was
   * seven identical entries and picking one was guesswork. Choosing a class
   * narrows it; with no class chosen the class is part of the label.
   *
   * A section carries no session of its own, so it inherits its class's: one
   * belonging to a class outside the selected year is dropped rather than
   * labelled "— – A", which is what it rendered as once the class list above
   * became the year's.
   */
  const sectionOptions = (sections ?? [])
    .filter((row) => className.has(row.class_id))
    .filter((row) => !chosenClass || row.class_id === chosenClass)
    .map((row) => ({
      label: chosenClass ? row.name : `${className.get(row.class_id) ?? '—'} – ${row.name}`,
      value: row.id,
    }));

  const filterOptions: Record<string, { label: string; value: string }[]> = {
    exam_id: (exams ?? []).map((row) => ({ label: row.name, value: row.id })),
    term_id: (terms ?? []).map((row) => ({ label: row.name, value: row.id })),
    class_id: (classes ?? []).map((row) => ({ label: row.name, value: row.id })),
    section_id: sectionOptions,
  };

  /* ---- What this report refuses to run without --------------------------- */
  const missing = (descriptor.requires ?? []).filter((id) => !chosen(id));

  /**
   * The ids that hold the report to the selected year.
   *
   * An empty list is not the same as "do not narrow": a year with no exams in it
   * has no rows to show, and `.in(column, [])` is the honest way to say so — but
   * PostgREST is happier not being asked at all, so the fetch is skipped.
   */
  const scopeIds =
    descriptor.scope === 'exam'
      ? (exams ?? []).map((row) => row.id)
      : descriptor.scope === 'term'
        ? (terms ?? []).map((row) => row.id)
        : null;

  const scopeColumn = descriptor.scope === 'exam' ? 'exam_id' : 'term_id';
  const outsideYear = scopeIds !== null && scopeIds.length === 0;

  // A report is read, not paged through — but an unbounded select on a school
  // with six years of marks is a page that never arrives. The cap is stated
  // under the table rather than silently applied.
  const LIMIT = 5000;

  let data: Record<string, unknown>[] = [];
  let failure = false;

  if (missing.length === 0 && !outsideYear) {
    let rows = supabase.from(descriptor.viewName).select('*');

    if (scopeIds) rows = rows.in(scopeColumn, scopeIds);

    for (const filter of descriptor.filters) {
      const value = chosen(filter.id);
      if (value) rows = rows.eq(filter.column, value);
    }

    if (descriptor.defaultSort) {
      rows = rows.order(descriptor.defaultSort.column, {
        ascending: !descriptor.defaultSort.desc,
        nullsFirst: false,
      });
    }

    const result = await rows.limit(LIMIT);
    data = (result.data ?? []) as Record<string, unknown>[];

    /*
      ── A refused read is not an empty school ─────────────────────────────
      supabase-js folds a failed request into `data: null`, and this page
      used to render that as "Nothing to report". That is how Rank List and
      five others read as empty for months (see 0378): PostgREST was
      answering "permission denied for function …" and the screen said the
      school had no data. The detail goes to the error log; the reader is
      told the report failed, which is the true sentence.
    */
    if (result.error) {
      await reportActionFailure(result.error, {
        page: `/exams/reports/${descriptor.id}`,
        action: 'examReport',
        table: descriptor.viewName,
      });
      failure = true;
    }
  }

  const reached = data.length >= LIMIT;
  const requiredLabels = (descriptor.requires ?? [])
    .map((id) => descriptor.filters.find((filter) => filter.id === id)?.label ?? id)
    .join(' and ');

  return (
    <>
      <PageHeader
        title={descriptor.title}
        description={descriptor.description}
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: 'Reports', href: '/exams/reports' },
          { label: descriptor.title },
        ]}
      />

      {/*
        The report always renders, filters first. A missing required filter
        used to replace the whole report with "Choose an assessment" — and the
        assessment picker lived inside the report, so there was nothing on the
        page to choose it with. The notice now sits under the filters.
      */}
      <ExamReport
        reportId={descriptor.id}
        data={data}
        filterOptions={filterOptions}
        schoolName={session.school?.name ?? ''}
        sessionName={year.selected?.name ?? null}
        failed={failure}
        blocked={
          outsideYear
            ? {
                title: `Nothing recorded in ${year.selected?.name ?? 'this year'}`,
                description:
                  descriptor.scope === 'term'
                    ? 'This academic year has no terms set up yet, so there is no term result to roll up.'
                    : 'This academic year has no assessments set up yet, so there are no marks to report on.',
              }
            : missing.length > 0
              ? {
                  title: `Choose ${requiredLabels.toLowerCase()} to run this report`,
                  description: `${descriptor.title} is one row per child per subject, so it is read one ${requiredLabels.toLowerCase()} at a time. Pick one above and the table fills in.`,
                }
              : null
        }
      />


      {reached && (
        <p className="text-sm text-warning-strong">
          Showing the first {LIMIT.toLocaleString()} rows. Narrow the filters to see the rest —
          nothing is missing from the data, only from this page.
        </p>
      )}
    </>
  );
}
