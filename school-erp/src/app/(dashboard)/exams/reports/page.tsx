import { BarChart3, ClipboardCheck, GitCompare, Trophy } from '@/components/icon-set';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import {
  ReportIndex,
  reportIndexTotal,
  type ReportIndexGroup,
} from '@/components/shared/report-index';
import type { ReportTone } from '@/components/shared/report-thumbnail';
import { Badge } from '@/components/ui/badge';
import { EXAM_REPORTS, type ExamReportGroup } from '@/features/exams/report-catalog';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Examination reports' };

const GROUP_ICONS: Record<ExamReportGroup, typeof BarChart3> = {
  Marks: BarChart3,
  'Results & ranks': Trophy,
  Comparison: GitCompare,
  Process: ClipboardCheck,
};

/**
 * The order of the shelves is the order of the work: enter marks, read results,
 * compare, then check the process.
 */
const SHELVES: { group: ExamReportGroup; blurb: string; tone: ReportTone }[] = [
  { group: 'Marks', blurb: 'What was scored, per subject and per component.', tone: 'primary' },
  {
    group: 'Results & ranks',
    blurb: 'What the marks came to once the rules were applied.',
    tone: 'success',
  },
  { group: 'Comparison', blurb: 'One class, section or stream against another.', tone: 'info' },
  { group: 'Process', blurb: 'Whether the work is done, and who did it.', tone: 'warning' },
];

/**
 * The examination reports hub.
 *
 * Grouped rather than listed. Fifteen cards in one undifferentiated wall gave
 * the reader no way to tell "how did 8B do" from "has 8B been keyed yet"
 * without reading all fifteen titles — and those are two different questions
 * asked on two different days.
 *
 * ── What went ─────────────────────────────────────────────────────────────
 * A plain `Card` per report carrying a title and one sentence, and nothing
 * else: no sketch, no source line, no hint of what the output would be. Three
 * of the fifteen titles are built from the same four words. It is now the same
 * wall of cards every other module's reports use, drawn by the same component
 * — see `components/shared/report-index.tsx`.
 */
export default async function ExamReportsPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  await requirePage('exams');

  const groups: ReportIndexGroup[] = SHELVES.map((shelf) => ({
    key: shelf.group,
    title: shelf.group,
    blurb: shelf.blurb,
    tone: shelf.tone,
    icon: GROUP_ICONS[shelf.group],
    reports: EXAM_REPORTS.filter((report) => report.group === shelf.group).map((report) => ({
      id: report.id,
      href: `/exams/reports/${report.id}`,
      title: report.title,
      description: report.description,
      shape: report.shape,
      source: report.viewName,
    })),
  }));

  return (
    <>
      <PageHeader
        title="Examination reports"
        description="Find a report below. These reports use the same marks and rules as the report cards."
        breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: 'Reports' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {reportIndexTotal(groups)} reports
          </Badge>
        }
      />

      <ReportIndex groups={groups} search={{ href: "/exams/reports", query: (await searchParams).q }} />
    </>
  );
}
