import Link from 'next/link';

import { AlertTriangle, ClipboardList, ShieldBan, TrendingUp, XCircle, Zap } from '@/components/icons';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { ActionLogFilters } from '@/features/discipline/action-log-filters';
import { IncidentTrendChart, SeverityMix } from '@/features/discipline/charts';
import { ExportButtons } from '@/features/discipline/export-buttons';
import { queryActionLog, queryIncidentTrend } from '@/features/discipline/queries';
import type { ActionLogFilterParams } from '@/features/discipline/queries';
import { ACTION_APPROVAL_STATUS_LABELS, ACTION_TYPE_LABELS } from '@/features/discipline/schema';
import { ActionApprovalBadge } from '@/features/discipline/status';
import type { DisciplineReport } from '@/features/discipline/tabs';
import { ReportSubTabs } from '@/features/discipline/report-sub-tabs';
import type { ReportColumn } from '@/features/discipline/report-shape';
import { formatDateTime, formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

const MONTHS_BACK = 11;

export async function ReportsPanel({
  schoolId,
  report,
  actionFilters,
  canExport,
  schoolName,
}: {
  schoolId: string;
  report: DisciplineReport;
  actionFilters: ActionLogFilterParams;
  canExport: boolean;
  schoolName: string;
}) {
  return (
    <div className="space-y-6">
      <ReportSubTabs active={report} />
      {report === 'trend' ? (
        <TrendReport schoolId={schoolId} canExport={canExport} schoolName={schoolName} />
      ) : (
        <ActionLogReport schoolId={schoolId} filters={actionFilters} canExport={canExport} schoolName={schoolName} />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Incident trend                                                             */
/* -------------------------------------------------------------------------- */

const TREND_COLUMNS: ReportColumn[] = [
  { key: 'month', label: 'Month' },
  { key: 'minor', label: 'Minor', format: 'number', total: true },
  { key: 'moderate', label: 'Moderate', format: 'number', total: true },
  { key: 'major', label: 'Major', format: 'number', total: true },
  { key: 'total', label: 'Total', format: 'number', total: true },
];

async function TrendReport({
  schoolId,
  canExport,
  schoolName,
}: {
  schoolId: string;
  canExport: boolean;
  schoolName: string;
}) {
  const supabase = await createClient();
  const trend = await queryIncidentTrend(supabase, schoolId, MONTHS_BACK);

  const busiest = trend.months.reduce((a, b) => (b.total > a.total ? b : a), trend.months[0]);
  const average = trend.total / Math.max(trend.months.length, 1);
  const counts = trend.months.reduce(
    (running, month) => ({
      minor: running.minor + month.minor,
      moderate: running.moderate + month.moderate,
      major: running.major + month.major,
    }),
    { minor: 0, moderate: 0, major: 0 },
  );

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard index={0} label="Total Incidents" value={formatNumber(trend.total)} icon={ClipboardList} tone="primary" />
        <StatCard index={1} label="Avg per Month" value={average.toFixed(1)} icon={TrendingUp} tone="info" />
        <StatCard
          index={2}
          label="Busiest Month"
          value={busiest?.total ? busiest.label : '—'}
          hint={busiest?.total ? `${formatNumber(busiest.total)} incidents` : undefined}
          tone="warning"
        />
        <StatCard
          index={3}
          label="Escalations Triggered"
          value={formatNumber(trend.escalations)}
          icon={Zap}
          tone={trend.escalations > 0 ? 'destructive' : 'neutral'}
        />
      </section>

      <Card>
        {/* `CardAction` rather than a flex row: CardHeader is a grid, and it only
            opens a second column for a child carrying that slot — a `justify-between`
            on the header itself is silently ignored and the buttons drop under
            the description. */}
        <CardHeader>
          <CardTitle className="text-base">Incidents per Month</CardTitle>
          <p className="text-sm text-muted-foreground">
            The last {MONTHS_BACK + 1} months, current month inclusive. Hover a column for its severity split.
          </p>
          {canExport && (
            <CardAction>
              <ExportButtons
                payload={{
                  title: 'Discipline — Incident Trend',
                  subtitle: `Monthly volume over the last ${MONTHS_BACK + 1} months  ·  ${trend.total} incident(s)`,
                  columns: TREND_COLUMNS,
                  rows: trend.months.map((month) => ({
                    month: month.label,
                    minor: month.minor,
                    moderate: month.moderate,
                    major: month.major,
                    total: month.total,
                  })),
                  caveats: [
                    `Counted by the date the incident occurred, not the date it was filed. The window is the last ${MONTHS_BACK + 1} months, current month inclusive — so the newest month is partial.`,
                    'School-wide. The class and section filters on the other tabs do not narrow this report.',
                  ],
                  filenameBase: 'discipline-incident-trend',
                  schoolName,
                }}
              />
            </CardAction>
          )}
        </CardHeader>
        <CardContent className="space-y-6">
          <IncidentTrendChart months={trend.months} />
          <SeverityMix counts={counts} />
        </CardContent>
      </Card>

      <section className="grid grid-cols-1 gap-4 xl:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Monthly Breakdown</CardTitle>
          </CardHeader>
          <CardContent>
            {trend.total === 0 ? (
              <EmptyState title="No incidents in this window" className="py-10" />
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>Month</TableHead>
                      <TableHead className="text-right">Minor</TableHead>
                      <TableHead className="text-right">Moderate</TableHead>
                      <TableHead className="text-right">Major</TableHead>
                      <TableHead className="text-right">Total</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {trend.months.map((month) => (
                      <TableRow key={month.key}>
                        <TableCell>{month.label}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">{month.minor}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">{month.moderate}</TableCell>
                        <TableCell className="text-right tabular-nums text-muted-foreground">{month.major}</TableCell>
                        <TableCell className="text-right tabular-nums font-semibold">{month.total}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              </div>
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2 text-base">
              <AlertTriangle className="size-4 text-muted-foreground" aria-hidden />
              Top Incident Types
            </CardTitle>
          </CardHeader>
          <CardContent>
            {trend.topTypes.length === 0 ? (
              <EmptyState title="No incidents in this window" className="py-10" />
            ) : (
              <ul className="space-y-3">
                {trend.topTypes.map((type) => (
                  <li key={type.name} className="space-y-1.5">
                    <div className="flex items-center justify-between gap-3 text-sm">
                      <span className="min-w-0 truncate font-medium">{type.name}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">{formatNumber(type.count)}</span>
                    </div>
                    <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-chart-1"
                        style={{ width: `${(type.count / (trend.topTypes[0]?.count || 1)) * 100}%` }}
                      />
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Action log                                                                 */
/* -------------------------------------------------------------------------- */

const ACTION_COLUMNS: ReportColumn[] = [
  { key: 'recordedAt', label: 'Recorded', format: 'date' },
  { key: 'incidentNo', label: 'Incident' },
  { key: 'studentName', label: 'Student' },
  { key: 'classSection', label: 'Class' },
  { key: 'actionType', label: 'Action' },
  { key: 'approvalStatus', label: 'Status' },
  { key: 'decisionReason', label: 'Reason' },
  { key: 'recordedByName', label: 'Recorded By' },
  { key: 'approvedByName', label: 'Approved By' },
];

async function ActionLogReport({
  schoolId,
  filters,
  canExport,
  schoolName,
}: {
  schoolId: string;
  filters: ActionLogFilterParams;
  canExport: boolean;
  schoolName: string;
}) {
  const supabase = await createClient();
  const actions = await queryActionLog(supabase, schoolId, filters);

  const pending = actions.filter((action) => action.approvalStatus === 'pending').length;
  const rejected = actions.filter((action) => action.approvalStatus === 'rejected').length;
  const suspensions = actions.filter((action) => action.actionType === 'suspension').length;

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard index={0} label="Actions Recorded" value={formatNumber(actions.length)} icon={ClipboardList} tone="primary" />
        <StatCard
          index={1}
          label="Awaiting Principal"
          value={formatNumber(pending)}
          icon={AlertTriangle}
          tone={pending > 0 ? 'warning' : 'neutral'}
        />
        <StatCard
          index={2}
          label="Suspensions"
          value={formatNumber(suspensions)}
          icon={ShieldBan}
          tone={suspensions > 0 ? 'destructive' : 'neutral'}
        />
        <StatCard index={3} label="Rejected" value={formatNumber(rejected)} icon={XCircle} tone="neutral" />
      </section>

      <div className="space-y-4 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm font-medium">Filters</p>
          {canExport && (
            <ExportButtons
              payload={{
                title: 'Discipline — Action Log',
                subtitle: `Every disciplinary action recorded, with its approval outcome  ·  ${actions.length} action(s)`,
                columns: ACTION_COLUMNS,
                rows: actions.map((action) => ({
                  recordedAt: action.recordedAt,
                  incidentNo: action.incidentNo,
                  studentName: action.studentName,
                  classSection: action.classSection,
                  actionType: ACTION_TYPE_LABELS[action.actionType],
                  approvalStatus: ACTION_APPROVAL_STATUS_LABELS[action.approvalStatus],
                  decisionReason: action.decisionReason,
                  recordedByName: action.recordedByName,
                  approvedByName: action.approvedByName,
                }),
                ),
                caveats: [
                  'One row per action, not per incident — an incident carrying a warning and a suspension appears twice.',
                  '“Effective” means the action needed no approval under the school’s current rules, not that it was approved.',
                  'Capped at the 500 most recent actions on this filter.',
                ],
                filenameBase: 'discipline-action-log',
                schoolName,
              }}
            />
          )}
        </div>

        <ActionLogFilters
          basePath="/discipline"
          actionType={filters.actionType ?? null}
          approvalStatus={filters.approvalStatus ?? null}
          from={filters.from ?? null}
          to={filters.to ?? null}
        />
      </div>

      {actions.length === 0 ? (
        <EmptyState title="No actions match these filters" className="py-10" />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Recorded</TableHead>
                <TableHead>Incident</TableHead>
                <TableHead>Student</TableHead>
                <TableHead>Action</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Recorded By</TableHead>
                <TableHead>Approved By</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {actions.map((action) => (
                <TableRow key={action.id}>
                  <TableCell className="whitespace-nowrap text-sm text-muted-foreground">
                    {formatDateTime(action.recordedAt)}
                  </TableCell>
                  <TableCell>
                    <Link href={`/discipline/incidents/${action.incidentId}`} className="font-mono text-sm hover:underline">
                      {action.incidentNo}
                    </Link>
                  </TableCell>
                  <TableCell>
                    <div className="text-sm font-medium">{action.studentName}</div>
                    <div className="text-xs text-muted-foreground">{action.classSection}</div>
                  </TableCell>
                  <TableCell>{ACTION_TYPE_LABELS[action.actionType]}</TableCell>
                  <TableCell>
                    <ActionApprovalBadge status={action.approvalStatus} />
                    {action.approvalStatus === 'rejected' && action.decisionReason && (
                      <div className="mt-1 max-w-[16rem] text-xs text-muted-foreground">{action.decisionReason}</div>
                    )}
                  </TableCell>
                  <TableCell className="text-sm text-muted-foreground">{action.recordedByName}</TableCell>
                  <TableCell className="text-sm text-muted-foreground">{action.approvedByName ?? '—'}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}
    </div>
  );
}
