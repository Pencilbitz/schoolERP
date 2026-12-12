import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { ShieldAlert } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { PageHeader } from '@/components/shared/page-header';
import { TableSkeleton } from '@/components/shared/states';
import { IncidentsPanel } from '@/features/discipline/panels/incidents-panel';
import { OffendersPanel } from '@/features/discipline/panels/offenders-panel';
import { OverviewPanel } from '@/features/discipline/panels/overview-panel';
import { ReportsPanel } from '@/features/discipline/panels/reports-panel';
import { queryFilteredIncidents } from '@/features/discipline/queries';
import {
  isDisciplineReport,
  isDisciplineTab,
  type DisciplineReport,
  type DisciplineTab,
} from '@/features/discipline/tabs';
import { DisciplineWorkspaceTabs } from '@/features/discipline/workspace-tabs';
import { canEdit, canExport } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Discipline' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

const DESCRIPTIONS: Record<string, string> = {
  overview: 'Incidents, reviews and repeat-offender tracking, as they stand right now.',
  incidents: 'Every incident on record, filtered, searchable and exportable.',
  review: 'Incidents still waiting on somebody — submitted, under review, or awaiting approval.',
  offenders: 'Students crossing the incident-count threshold, for escalation review.',
  reports: 'Monthly volume and the full log of actions taken.',
};

/**
 * The whole Discipline module, on one page.
 *
 * It used to be seven: a dashboard, an incident list, a review queue, a
 * repeat-offender list, and three reports — of which the review queue was the
 * incident list with one status filter, and the repeat-offender report was the
 * repeat-offender list with four tiles above it. Seven sidebar entries for four
 * genuinely different questions is a menu the reader has to learn before they
 * can use it.
 *
 * The tab lives in the URL rather than in client state, which is what makes
 * this a consolidation rather than a bundle: only the active tab's panel is
 * rendered, so only its queries run, and every tab is still a link somebody can
 * bookmark or paste into an email. The incident form and the incident detail
 * page stay separate routes — they are a different thing, not a fifth view of
 * the same table.
 */
export default async function DisciplinePage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('discipline');
  const params = await searchParams;

  const requestedTab = one(params.tab);
  const tab: DisciplineTab = isDisciplineTab(requestedTab) ? requestedTab : 'overview';

  const requestedReport = one(params.report);
  const report: DisciplineReport = isDisciplineReport(requestedReport) ? requestedReport : 'trend';

  const filters = {
    status: one(params.status),
    severity: one(params.severity),
    typeId: one(params.type),
    className: one(params.class),
    section: one(params.section),
    from: one(params.from),
    to: one(params.to),
  };

  const editable = canEdit(session, 'discipline');
  const exportable = canExport(session, 'discipline');
  const schoolName = session.school?.name ?? '';

  // The one figure the strip needs before a tab is opened: how much is waiting.
  // Cheap on purpose — ids only, and only the three statuses that mean somebody
  // still has to act.
  const supabase = await createClient();
  const queued = await queryFilteredIncidents(supabase, session.schoolId, { ...filters, status: null }, 2000);
  const reviewCount = queued.filter((incident) =>
    ['submitted', 'under_review', 'pending_approval'].includes(incident.status),
  ).length;

  return (
    <>
      <PageHeader
        title="Discipline"
        description={DESCRIPTIONS[tab]}
        breadcrumbs={[{ label: 'Discipline' }]}
        actions={
          editable ? (
            <Button asChild size="sm">
              <Link href="/discipline/incidents/new">
                <ShieldAlert className="size-4" aria-hidden />
                Report Incident
              </Link>
            </Button>
          ) : undefined
        }
      />

      <Suspense fallback={null}>
        <DisciplineWorkspaceTabs active={tab} counts={{ review: reviewCount }} />
      </Suspense>

      {/* Keyed on the tab so React tears the old panel down rather than trying
          to reconcile a stat grid into a data table. */}
      <Suspense key={`${tab}:${report}`} fallback={<TableSkeleton />}>
        {tab === 'overview' && (
          <OverviewPanel schoolId={session.schoolId} filters={filters} />
        )}

        {(tab === 'incidents' || tab === 'review') && (
          <IncidentsPanel
            schoolId={session.schoolId}
            filters={filters}
            mode={tab === 'review' ? 'queue' : 'register'}
            canEdit={editable}
            canExport={exportable}
            schoolName={schoolName}
          />
        )}

        {tab === 'offenders' && (
          <OffendersPanel
            schoolId={session.schoolId}
            minCount={Math.max(2, Number(one(params.min)) || 2)}
            canExport={exportable}
            schoolName={schoolName}
          />
        )}

        {tab === 'reports' && (
          <ReportsPanel
            schoolId={session.schoolId}
            report={report}
            actionFilters={{
              actionType: one(params.action),
              approvalStatus: one(params.status),
              from: one(params.from),
              to: one(params.to),
            }}
            canExport={exportable}
            schoolName={schoolName}
          />
        )}
      </Suspense>
    </>
  );
}

export const dynamic = 'force-dynamic';
