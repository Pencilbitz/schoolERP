import { BarChart3, BookOpen, Boxes, IndianRupee, TrendingUp, Users } from '@/components/icon-set';
import type { Metadata } from 'next';

import { PageHeader } from '@/components/shared/page-header';
import {
  ReportIndex,
  reportIndexTotal,
  type ReportIndexGroup,
} from '@/components/shared/report-index';
import type { ReportTone } from '@/components/shared/report-thumbnail';
import { Badge } from '@/components/ui/badge';
import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import {
  LIBRARY_REPORTS,
  REPORT_GROUPS,
  type ReportGroup,
} from '@/features/library/reports/definitions';

export const metadata: Metadata = { title: 'Library reports' };

const GROUP_ICONS: Record<ReportGroup, typeof BarChart3> = {
  Circulation: BarChart3,
  Money: IndianRupee,
  Catalogue: BookOpen,
  Members: Users,
  Stock: Boxes,
  Usage: TrendingUp,
};

const GROUP_BLURBS: Record<ReportGroup, string> = {
  Circulation: 'What went out, what came back, and what is still overdue.',
  Money: 'Fines collected, and what is still outstanding.',
  Catalogue: 'Which titles actually get read.',
  Members: 'Who is borrowing, and the shape of the membership.',
  Stock: 'What is on the shelf, and what has gone astray.',
  Usage: 'Trends over time, and who reads the most.',
};

/**
 * The colour each shelf's sketches are drawn in.
 *
 * Named after the design token rather than after the group, so Money gets the
 * green every money screen in the product uses and Stock gets the amber that
 * means "look at this" — the reader learns one vocabulary, not one per module.
 */
const GROUP_TONES: Record<ReportGroup, ReportTone> = {
  Circulation: 'primary',
  Money: 'success',
  Catalogue: 'info',
  Members: 'primary',
  Stock: 'warning',
  Usage: 'info',
};

/**
 * The library report index.
 *
 * ── What went ─────────────────────────────────────────────────────────────
 * A bordered box per report: the title, one sentence, and a line naming the
 * view it reads. No picture. Twenty-nine reports whose titles are all a library
 * word plus 'register', 'summary' or 'by something' are twenty-nine lines of
 * near-identical text, and the only way to learn which one is which was to open
 * all of them.
 *
 * It is now the same wall of cards every other module's reports use, drawn by
 * the same component — see `components/shared/report-index.tsx` for why that is
 * shared rather than copied a tenth time. The sketch on each card says what the
 * output IS before the title says what it is about: a day chart, a ranked list,
 * a spreadsheet, a strike-through log.
 */
export default async function LibraryReportsPage({ searchParams }: {
  searchParams: Promise<{ q?: string | string[] }>;
}) {
  const session = await requirePage('library');
  const ctx = { role: session.role, permissions: session.permissions };

  const groups: ReportIndexGroup[] = REPORT_GROUPS.map((group) => ({
    key: group,
    title: group,
    blurb: GROUP_BLURBS[group],
    tone: GROUP_TONES[group],
    icon: GROUP_ICONS[group],
    reports: LIBRARY_REPORTS.filter(
      (report) => report.group === group && canView(ctx, report.page),
    ).map((report) => ({
      id: report.slug,
      href: `/library/reports/${report.slug}`,
      title: report.title,
      description: report.description,
      shape: report.shape,
      source: report.source,
    })),
  }));

  return (
    <>
      <PageHeader
        title="Library reports"
        description="Find a report by name or topic. Each card shows what the report looks like."
        breadcrumbs={[{ label: 'Library', href: '/library/dashboard' }, { label: 'Reports' }]}
        badge={
          <Badge variant="secondary" className="tabular-nums">
            {reportIndexTotal(groups)} reports
          </Badge>
        }
      />

      <ReportIndex groups={groups} search={{ href: "/library/reports", query: (await searchParams).q }} />
    </>
  );
}
