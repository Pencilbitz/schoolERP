import Link from 'next/link';

import {
  AlertTriangle,
  ClipboardList,
  Gavel,
  HeartHandshake,
  MapPin,
  ShieldAlert,
  Users,
} from '@/components/icons';
import { BarList } from '@/components/dashboard/bar-list';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { TrendArea } from '@/components/dashboard/trend-area';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { loadDisciplineOverviewAnalytics } from '@/features/discipline/dashboard-analytics';
import { queryFilteredIncidents, queryIncidentTrend } from '@/features/discipline/queries';
import { IncidentStatusBadge, SeverityBadge } from '@/features/discipline/status';
import type { IncidentFilterParams } from '@/features/discipline/queries';
import { formatDate, formatDateTime, formatNumber, titleCase } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

/** The trailing window the overview's trend covers, current month inclusive. */
const MONTHS_BACK = 5;

/**
 * The landing tab: where the module stands right now.
 *
 * Deliberately not a fifth list. Everything here either counts something or
 * links into one of the other four tabs — the reader arrives to find out
 * whether anything needs them today, and the full registers are one tab away.
 *
 * ── One filter, every panel ────────────────────────────────────────────────
 * Every figure below the trend is derived from the same filtered incident set
 * the rest of the workspace is showing, so narrowing to 8B moves the whole
 * screen together. The only exception is the monthly trend, which is explicitly
 * labelled school-wide: it answers "is this getting worse", which a class filter
 * would make unanswerable rather than more precise.
 *
 * ── Incidents and children are different counts ────────────────────────────
 * One brawl submitted against six students is one incident and six children
 * whose parents will ask what happened. The two are counted separately
 * throughout and never substituted for one another.
 */
export async function OverviewPanel({
  schoolId,
  filters,
}: {
  schoolId: string;
  filters: IncidentFilterParams;
}) {
  const supabase = await createClient();

  const [incidents, trend] = await Promise.all([
    queryFilteredIncidents(supabase, schoolId, filters, 2000),
    queryIncidentTrend(supabase, schoolId, MONTHS_BACK),
  ]);

  const analytics = await loadDisciplineOverviewAnalytics(incidents);

  const open = incidents.filter((incident) => incident.status !== 'closed').length;
  const pendingApprovals = incidents.filter((incident) => incident.status === 'pending_approval');
  const major = analytics.bySeverity.major ?? 0;

  // "Students requiring review" is a headcount, not an incident count: one
  // brawl submitted against six students is one incident and six children whose
  // parents will ask what happened.
  const submittedIds = incidents
    .filter((incident) => incident.status === 'submitted')
    .map((incident) => incident.id);
  const { data: reviewLinks } = submittedIds.length
    ? await supabase
        .from('discipline_incident_students')
        .select('student_id')
        .in('incident_id', submittedIds)
    : { data: [] as { student_id: string }[] };
  const studentsRequiringReview = new Set((reviewLinks ?? []).map((row) => row.student_id)).size;

  const recent = incidents.slice(0, 6);

  const nothing = (title: string, description?: string, icon = ShieldAlert) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  return (
    <DashField className="space-y-4">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          index={0}
          label="Incidents on this filter"
          value={formatNumber(incidents.length)}
          icon={ClipboardList}
          tone="primary"
          hint={`Naming ${formatNumber(analytics.studentsNamed)} children`}
        />
        <MetricTile
          index={1}
          label="Open incidents"
          value={formatNumber(open)}
          /* Nothing open and nothing logged both count zero, and "everything is
             closed" is a sentence about incidents that were dealt with — not
             about a filter that matched none. */
          hint={
            open > 0
              ? 'Not yet closed'
              : incidents.length > 0
                ? 'Everything is closed'
                : 'Nothing logged on this filter'
          }
          icon={ShieldAlert}
          tone={open > 0 ? 'warning' : incidents.length > 0 ? 'success' : 'neutral'}
        />
        <MetricTile
          index={2}
          label="Students awaiting review"
          value={formatNumber(studentsRequiringReview)}
          hint="Named on a submitted incident"
          icon={Users}
          tone={studentsRequiringReview > 0 ? 'info' : 'neutral'}
        />
        <MetricTile
          index={3}
          label="Pending approvals"
          value={formatNumber(pendingApprovals.length)}
          hint={pendingApprovals.length > 0 ? 'Waiting on the Principal' : 'Nothing waiting'}
          icon={AlertTriangle}
          tone={pendingApprovals.length > 0 ? 'destructive' : 'success'}
        />
      </section>

      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <MetricTile
          index={4}
          label="Serious incidents"
          value={formatNumber(major)}
          icon={AlertTriangle}
          tone={major > 0 ? 'destructive' : 'success'}
          hint={major > 0 ? 'Logged as major' : 'None on this filter'}
        />
        <MetricTile
          index={5}
          label="Named more than once"
          value={formatNumber(analytics.repeats.length)}
          icon={Users}
          tone={analytics.repeats.length > 0 ? 'warning' : 'success'}
          hint={
            analytics.repeats.length > 0
              ? 'A pattern rather than an incident'
              : 'No child appears twice'
          }
        />
        <MetricTile
          index={6}
          label="Actions awaiting a signature"
          value={formatNumber(analytics.awaitingApproval)}
          icon={Gavel}
          tone={analytics.awaitingApproval > 0 ? 'destructive' : 'success'}
          hint={
            analytics.awaitingApproval > 0
              ? 'Recorded, and not yet approved'
              : 'Nothing waiting on a decision'
          }
        />
        {/*
          The figure is not confidential: it counts incidents whose reporter
          ticked `counseling_recommended`, a column on a `discipline`-gated row
          (0176 §5). It never counts cases — that number would say how many
          children are in counselling. No link: the counselling page is hidden
          from the platform (see the Discipline section in navigation.ts).
        */}
        <MetricTile
          index={7}
          label="Counselling recommended"
          value={formatNumber(analytics.counsellingRecommended)}
          icon={HeartHandshake}
          tone={analytics.counsellingRecommended > 0 ? 'info' : 'neutral'}
          hint="Whether a case was opened is confidential and is not shown here"
        />
      </section>

      <section className="grid gap-4 xl:grid-cols-5">
        <GlassPanel
          className="xl:col-span-2"
          title="Severity mix"
          description={`How the ${formatNumber(incidents.length)} incidents on this filter break down.`}
          tone="destructive"
        >
          <div className="space-y-4">
            {incidents.length > 0 ? (
              <ShareBar
                data={(['major', 'moderate', 'minor'] as const)
                  .filter((level) => (analytics.bySeverity[level] ?? 0) > 0)
                  .map((level) => ({
                    name: titleCase(level),
                    value: analytics.bySeverity[level] ?? 0,
                  }))}
                format="number"
                measure="incidents"
                preserveOrder
              />
            ) : (
              <p className="text-sm text-muted-foreground">No incident matches these filters.</p>
            )}
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow
                label="Incident types set up"
                value={formatNumber(analytics.typesConfigured)}
                hint={
                  analytics.typesConfigured === 0
                    ? 'Nothing can be logged until one exists'
                    : 'A reporter picks from these'
                }
                href="/settings/discipline/incident-types"
              />
              <StatRow label="Children named" value={formatNumber(analytics.studentsNamed)} />
            </div>
          </div>
        </GlassPanel>

        <GlassPanel
          className="xl:col-span-3"
          title="Incidents per month"
          description={`Volume over the last ${MONTHS_BACK + 1} months, school-wide — the one panel here a class filter does not narrow, because "is this getting worse" is not a per-class question.`}
          tone="primary"
        >
          {trend.months.some((month) => month.total > 0) ? (
            <ChartWell>
              <TrendArea
                data={trend.months.map((month) => ({ label: month.label, value: month.total }))}
                format="number"
                measure="Incidents"
              />
            </ChartWell>
          ) : (
            nothing('Nothing recorded', 'The line appears with the first incident.', ClipboardList)
          )}
        </GlassPanel>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <GlassPanel
          title="Children named more than once"
          description="Repeated incidents rather than a single one. This is the list a head of school acts on."
          tone="warning"
          more={{ href: '/discipline?tab=offenders', label: 'Repeat offenders' }}
        >
          {analytics.repeats.length > 0 ? (
            <RecordList
              items={analytics.repeats.map((child) => ({
                id: child.studentId,
                title: child.name,
                meta: `${formatNumber(child.incidents)} incidents on this filter`,
                href: `/students/${child.studentId}`,
                trailing: (
                  <Badge variant={child.worst === 'major' ? 'destructive' : 'secondary'}>
                    Worst: {titleCase(child.worst)}
                  </Badge>
                ),
              }))}
            />
          ) : (
            nothing(
              'No repeats',
              'No child has been named in more than one of these incidents.',
              Users,
            )
          )}
        </GlassPanel>

        <GlassPanel
          title="What was done about it"
          description="Actions recorded against these incidents, by kind."
          tone="destructive"
          more={{ href: '/discipline?tab=reports', label: 'Action log' }}
        >
          {Object.keys(analytics.actions).length > 0 ? (
            <BarList
              data={Object.entries(analytics.actions).map(([kind, n]) => ({
                label: titleCase(kind.replace(/_/g, ' ')),
                value: n,
              }))}
              format={formatNumber}
              measure="Actions by kind"
            />
          ) : (
            nothing(
              'No action recorded',
              'An incident can be closed without one, but most are not.',
              Gavel,
            )
          )}
        </GlassPanel>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <GlassPanel
          title="Most common types"
          description="Across the incidents matching this filter."
          tone="info"
        >
          {analytics.byType.length > 0 ? (
            <BarList
              data={analytics.byType.map((row) => ({ label: row.name, value: row.value }))}
              format={formatNumber}
              measure="Incidents by type"
            />
          ) : (
            nothing('Nothing recorded on this filter')
          )}
        </GlassPanel>

        <GlassPanel
          title="Where it happens"
          description="Only incidents whose reporter recorded a location."
          tone="warning"
        >
          {analytics.byLocation.length > 0 ? (
            <BarList
              data={analytics.byLocation.map((row) => ({ label: row.name, value: row.value }))}
              format={formatNumber}
              measure="Incidents by location"
            />
          ) : (
            nothing(
              'No locations recorded',
              'The corridor nobody supervises only shows up if reporters name it.',
              MapPin,
            )
          )}
        </GlassPanel>
      </section>

      <section className="grid gap-4 xl:grid-cols-2">
        <GlassPanel
          title="Recent incidents"
          description="Newest first, on this filter."
          tone="primary"
          more={{ href: '/discipline?tab=incidents', label: 'All incidents' }}
        >
          {recent.length === 0 ? (
            nothing('No incidents match these filters')
          ) : (
            <RecordList
              items={recent.map((incident) => ({
                id: incident.id,
                title: incident.incident_no,
                meta: formatDateTime(incident.occurred_at),
                href: `/discipline/incidents/${incident.id}`,
                trailing: (
                  <>
                    <SeverityBadge severity={incident.severity} />
                    <IncidentStatusBadge status={incident.status} />
                  </>
                ),
              }))}
            />
          )}
        </GlassPanel>

        <GlassPanel
          title="Pending approvals"
          description="Incidents whose recorded action is waiting for an approval."
          tone="destructive"
          more={{ href: '/discipline?tab=review', label: 'Review queue' }}
        >
          {pendingApprovals.length === 0 ? (
            nothing('Nothing pending', 'No action is waiting on a signature.', Gavel)
          ) : (
            <RecordList
              items={pendingApprovals.slice(0, 6).map((incident) => ({
                id: incident.id,
                title: incident.incident_no,
                meta: `Occurred ${formatDate(incident.occurred_at)}`,
                href: `/discipline/incidents/${incident.id}`,
                trailing: <SeverityBadge severity={incident.severity} />,
              }))}
            />
          )}
        </GlassPanel>
      </section>

      <p className="text-xs text-muted-foreground">
        <Link href="/discipline?tab=reports" className="hover:underline">
          Monthly volume and the full action log
        </Link>{' '}
        carry the same figures over a longer window.
      </p>
    </DashField>
  );
}
