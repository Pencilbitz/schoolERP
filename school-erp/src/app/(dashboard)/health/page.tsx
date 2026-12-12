import type { Metadata } from 'next';
import Link from 'next/link';
import { Suspense } from 'react';

import { Users } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { TableSkeleton } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import { HealthIncidentsPanel } from '@/features/health/panels/incidents-panel';
import { HealthImmunizationsPanel } from '@/features/health/panels/immunizations-panel';
import { HealthMedicinesPanel } from '@/features/health/panels/medicines-panel';
import { HealthOverviewPanel } from '@/features/health/panels/overview-panel';
import { HealthReportsPanel } from '@/features/health/panels/reports-panel';
import { HealthVisitsPanel } from '@/features/health/panels/visits-panel';
import { HealthQuickActions } from '@/features/health/quick-actions';
import { listActiveImmunizationSchedule, listActiveMedicines } from '@/features/health/queries';
import { getHealthScopeOptions, type HealthScope } from '@/features/health/scope';
import { HealthScopeFilter } from '@/features/health/scope-filter';
import {
  isHealthReport,
  isHealthTab,
  type HealthReport,
  type HealthTab,
} from '@/features/health/tabs';
import { HealthWorkspaceTabs } from '@/features/health/workspace-tabs';
import { canEdit } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Health & medical' };

/** One value, or null. A repeated query parameter is a malformed link, not input. */
function one(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first && first.length > 0 ? first : null;
}

const DESCRIPTIONS: Record<HealthTab, string> = {
  overview: 'Alerts, visits and outstanding follow-up, as they stand right now.',
  visits: 'The nurse-room log across every student, and who is coming back too often.',
  immunizations: 'Due-and-overdue tracking against the school’s own vaccine schedule.',
  incidents: 'Every incident on record, health and conduct alike.',
  medicines: 'The nurse-room stock list, and what it has dispensed.',
  reports: 'The seven health & medical reports, one at a time.',
};

/**
 * The whole Health & Medical module, on one page.
 *
 * It used to be six: an overview, a nurse-visit log, an immunization screen, an
 * incident list, a medicine store and a reports page — of which the overview
 * restated four of the other five, and the reports page carried a second copy
 * of the immunization list and the medicine table inside client-side tabs. Six
 * sidebar entries for four genuinely different questions is a menu the reader
 * has to learn before they can use it.
 *
 * The tab lives in the URL rather than in client state, which is what makes
 * this a consolidation rather than a bundle: only the active tab's panel is
 * rendered, so only its queries run, and every tab is still a link somebody can
 * bookmark or paste into an email. An incident's detail page stays a separate
 * route — it is a different thing, not a seventh view of the same table.
 *
 * A visit, a checkup and an immunization are still WRITTEN from the child's own
 * file, not here. This module is the read surface across every student; there is
 * exactly one form per fact, and it is on the record the fact belongs to.
 */
export default async function HealthPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const session = await requirePage('health');
  const params = await searchParams;

  const requestedTab = one(params.tab);
  const tab: HealthTab = isHealthTab(requestedTab) ? requestedTab : 'overview';

  const requestedReport = one(params.report);
  const report: HealthReport = isHealthReport(requestedReport) ? requestedReport : 'health-card';

  const scope: HealthScope = { className: one(params.class), section: one(params.section) };
  const editable = canEdit(session, 'health');
  // The standing medical facts are a `students` write, gated on that resource
  // rather than on health — see `saveStudentMedicalFacts`.
  const canEditRecord = canEdit(session, 'students');

  const supabase = await createClient();

  // The figure the strip needs before a tab is opened: how much is waiting.
  // Cheap on purpose — ids only, a head count, no rows returned.
  //
  // The medicine and vaccine masters come with it because the header's write
  // forms need them, and both are small per-school tables the clinic edits a
  // handful of times a year.
  const [{ count: openIncidents }, scopeOptions, medicines, schedule] = await Promise.all([
    supabase
      .from('student_incidents')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', session.schoolId)
      .eq('status', 'open'),
    getHealthScopeOptions(supabase, session.schoolId),
    editable ? listActiveMedicines(session.schoolId) : Promise.resolve([]),
    editable ? listActiveImmunizationSchedule(session.schoolId) : Promise.resolve([]),
  ]);

  return (
    <>
      <PageHeader
        title="Health & Medical"
        description={DESCRIPTIONS[tab]}
        breadcrumbs={[{ label: 'Health & Medical' }]}
        actions={
          <>
            {editable && (
              <HealthQuickActions
                tab={tab}
                medicines={medicines}
                schedule={schedule}
                canEditRecord={canEditRecord}
              />
            )}
            <Button asChild size="sm" variant="outline">
              <Link href="/students?from=health">
                <Users className="size-4" aria-hidden />
                Student health files
              </Link>
            </Button>
          </>
        }
      />

      <Suspense fallback={null}>
        <HealthWorkspaceTabs active={tab} counts={{ incidents: openIncidents ?? 0 }} />
      </Suspense>

      {/* Medicine stock belongs to the room, not to a class, so the scope
          control is not shown on the one tab it cannot narrow. */}
      {tab !== 'medicines' && (
        <div className="mt-4">
          <Suspense fallback={null}>
            <HealthScopeFilter
              classes={scopeOptions.classes}
              sectionsByClass={scopeOptions.sectionsByClass}
              className={scope.className}
              section={scope.section}
            />
          </Suspense>
        </div>
      )}

      {/* Keyed on the tab so React tears the old panel down rather than trying
          to reconcile a stat grid into a data table. */}
      <div className="mt-4">
        <Suspense key={`${tab}:${report}:${scope.className}:${scope.section}`} fallback={<TableSkeleton />}>
          {tab === 'overview' && (
            <HealthOverviewPanel
              schoolId={session.schoolId}
              scope={scope}
              canEditRecord={canEditRecord}
            />
          )}

          {tab === 'visits' && <HealthVisitsPanel schoolId={session.schoolId} scope={scope} />}

          {tab === 'immunizations' && (
            <HealthImmunizationsPanel schoolId={session.schoolId} scope={scope} canEdit={editable} />
          )}

          {tab === 'incidents' && (
            <HealthIncidentsPanel
              schoolId={session.schoolId}
              scope={scope}
              filters={{ severity: one(params.severity), status: one(params.status) }}
            />
          )}

          {tab === 'medicines' && (
            <HealthMedicinesPanel schoolId={session.schoolId} canEdit={editable} />
          )}

          {tab === 'reports' && (
            <HealthReportsPanel schoolId={session.schoolId} report={report} scope={scope} />
          )}
        </Suspense>
      </div>
    </>
  );
}

export const dynamic = 'force-dynamic';
