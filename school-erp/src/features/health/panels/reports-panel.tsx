import { Activity, AlertTriangle, Droplet, FileSearch, Package, Stethoscope, Syringe, Users } from '@/components/icons';
import Link from 'next/link';
import type { ReactNode } from 'react';

import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  getFrequentVisitors,
  getGrowthOutliers,
  getImmunizationDue,
  getIncidentNotificationLog,
  getMedicineStockUsage,
} from '@/features/health/queries';
import { HealthReportSubTabs } from '@/features/health/report-sub-tabs';
import { describeScope, inClassScope, type HealthScope } from '@/features/health/scope';
import { HEALTH_REPORT_LABELS, type HealthReport } from '@/features/health/tabs';
import { INCIDENT_CATEGORIES, SEVERITIES } from '@/features/students/conduct-constants';
import { formatDate, formatDateTime, formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

const BLURBS: Record<HealthReport, string> = {
  'health-card': 'How much of the roll actually has a health record behind it.',
  immunization: 'Children due or overdue against the school’s own vaccine schedule.',
  growth: 'Patterns in a child’s own measurement history — never an absolute threshold.',
  frequent: 'Three or more nurse visits in the last 30 days.',
  incidents: 'Every incident on record, counted by category and severity.',
  notifications: 'Every incident alert sent to a parent, and whether they acknowledged it.',
  medicine: 'What the nurse’s room holds, and what it has dispensed.',
};

/**
 * The seven reports of §5 — one report per address.
 *
 * They were seven Radix panels inside one client component, which meant all
 * seven were queried on every visit to the tab: opening the Health Card Summary
 * paid for the growth scan over every checkup ever recorded and for 200 rows of
 * message log. Only the chosen report is built now, and it is a link somebody
 * can send rather than a click somebody has to describe.
 */
export async function HealthReportsPanel({
  schoolId,
  report,
  scope,
}: {
  schoolId: string;
  report: HealthReport;
  scope: HealthScope;
}) {
  return (
    <div className="space-y-4">
      <HealthReportSubTabs active={report} />

      <Card>
        <CardHeader>
          <CardTitle className="text-base">{HEALTH_REPORT_LABELS[report]}</CardTitle>
          <p className="text-sm text-muted-foreground">
            {BLURBS[report]}{' '}
            {report === 'medicine' || report === 'health-card' || report === 'incidents'
              ? 'Whole school — this report is not narrowed by the class filter.'
              : `Scope: ${describeScope(scope)}.`}
          </p>
        </CardHeader>
        <CardContent>
          {report === 'health-card' && <HealthCardReport schoolId={schoolId} />}
          {report === 'immunization' && <ImmunizationReport schoolId={schoolId} scope={scope} />}
          {report === 'growth' && <GrowthReport schoolId={schoolId} scope={scope} />}
          {report === 'frequent' && <FrequentReport schoolId={schoolId} scope={scope} />}
          {report === 'incidents' && <IncidentSummaryReport schoolId={schoolId} />}
          {report === 'notifications' && <NotificationReport schoolId={schoolId} />}
          {report === 'medicine' && <MedicineUsageReport schoolId={schoolId} />}
        </CardContent>
      </Card>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Health Card Summary                                                        */
/* -------------------------------------------------------------------------- */

/**
 * Coverage, not a census.
 *
 * Every figure is "how many children have this answered", because the reason
 * anybody opens this report is to find out what the school does NOT know before
 * it needs to know it. The keys counted here are the same critical keys
 * `medical-facts.ts` names — the ones that change what a first-aider does.
 *
 * An empty string is not an answer, which is why each jsonb filter excludes
 * one: a field that was opened and left blank looks identical to a filled one
 * to `is not null`.
 */
async function HealthCardReport({ schoolId }: { schoolId: string }) {
  const supabase = await createClient();

  const active = () =>
    supabase
      .from('students')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', 'active');

  const [
    { count: totalStudents },
    { count: withBloodGroup },
    { count: withAllergies },
    { count: withConditions },
    { data: checkupStudentIds },
    { data: immunizationStudentIds },
  ] = await Promise.all([
    active(),
    active().not('blood_group', 'is', null).neq('blood_group', ''),
    active().not('details->>allergies', 'is', null).neq('details->>allergies', ''),
    active().not('details->>medical_conditions', 'is', null).neq('details->>medical_conditions', ''),
    supabase.from('student_health_checkups').select('student_id').eq('school_id', schoolId),
    supabase.from('student_immunizations').select('student_id').eq('school_id', schoolId),
  ]);

  const total = totalStudents ?? 0;
  const withCheckup = new Set((checkupStudentIds ?? []).map((row) => row.student_id)).size;
  const withImmunization = new Set((immunizationStudentIds ?? []).map((row) => row.student_id)).size;

  /** "412 of 480" says more than "412" — the gap is the point of the report. */
  const share = (value: number) =>
    total > 0 ? `${formatNumber(value)} of ${formatNumber(total)} · ${Math.round((value / total) * 100)}%` : 'No students on roll';

  return (
    <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-fill-3">
      <StatCard index={0} label="Active students" value={formatNumber(total)} hint="On the roll today" icon={Users} tone="primary" />
      <StatCard
        index={1}
        label="Blood group on file"
        value={formatNumber(withBloodGroup ?? 0)}
        hint={share(withBloodGroup ?? 0)}
        icon={Droplet}
        tone={total && (withBloodGroup ?? 0) < total ? 'warning' : 'success'}
      />
      <StatCard
        index={2}
        label="Allergies answered"
        value={formatNumber(withAllergies ?? 0)}
        hint={share(withAllergies ?? 0)}
        icon={AlertTriangle}
        tone="info"
      />
      <StatCard
        index={3}
        label="Conditions answered"
        value={formatNumber(withConditions ?? 0)}
        hint={share(withConditions ?? 0)}
        icon={Stethoscope}
        tone="info"
      />
      <StatCard
        index={4}
        label="A checkup on file"
        value={formatNumber(withCheckup)}
        hint={share(withCheckup)}
        icon={Activity}
        tone={total && withCheckup < total ? 'warning' : 'success'}
      />
      <StatCard
        index={5}
        label="An immunisation on file"
        value={formatNumber(withImmunization)}
        hint={share(withImmunization)}
        icon={Syringe}
        tone={total && withImmunization < total ? 'warning' : 'success'}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The six list reports                                                       */
/* -------------------------------------------------------------------------- */

async function ImmunizationReport({ schoolId, scope }: { schoolId: string; scope: HealthScope }) {
  const rows = (await getImmunizationDue(schoolId)).filter((row) => inClassScope(row.className, scope));

  if (rows.length === 0) {
    return <Nothing title="Nothing due" description="No immunisations are due or overdue in the next 60 days." />;
  }

  return (
    <ReportTable headers={['Student', 'Class', 'Vaccine', 'Due']}>
      {rows.map((row) => (
        <TableRow key={row.id}>
          <TableCell>
            <StudentLink id={row.studentId} name={row.studentName} />
          </TableCell>
          <TableCell className="text-muted-foreground">{row.className ?? '—'}</TableCell>
          <TableCell>{row.vaccineName}</TableCell>
          <TableCell>
            <Badge variant={row.isOverdue ? 'destructive' : 'warning'}>
              {row.isOverdue ? 'Overdue' : 'Due'} {formatDate(row.nextDueDate)}
            </Badge>
          </TableCell>
        </TableRow>
      ))}
    </ReportTable>
  );
}

async function GrowthReport({ schoolId, scope }: { schoolId: string; scope: HealthScope }) {
  const rows = (await getGrowthOutliers(schoolId)).filter((row) => inClassScope(row.className, scope));

  if (rows.length === 0) {
    return (
      <Nothing
        title="No outliers"
        description="No student's growth history shows a flagged pattern at the moment. This report needs at least two checkups for a child before it can show anything."
      />
    );
  }

  return (
    <ReportTable headers={['Student', 'Class', 'What was noticed', 'Last checkup']}>
      {rows.map((row) => (
        <TableRow key={`${row.studentId}-${row.flag}`}>
          <TableCell>
            <StudentLink id={row.studentId} name={row.studentName} />
          </TableCell>
          <TableCell className="text-muted-foreground">{row.className ?? '—'}</TableCell>
          <TableCell className="text-muted-foreground">{row.detail}</TableCell>
          <TableCell className="text-muted-foreground tabular-nums">{formatDate(row.lastCheckedOn)}</TableCell>
        </TableRow>
      ))}
    </ReportTable>
  );
}

async function FrequentReport({ schoolId, scope }: { schoolId: string; scope: HealthScope }) {
  const rows = (await getFrequentVisitors(schoolId)).filter((row) => inClassScope(row.className, scope));

  if (rows.length === 0) {
    return <Nothing title="No frequent visitors" description="No one has crossed the threshold in the last 30 days." />;
  }

  return (
    <ReportTable headers={['Student', 'Class', 'Visits', 'Last visit']}>
      {rows.map((row) => (
        <TableRow key={row.studentId}>
          <TableCell>
            <StudentLink id={row.studentId} name={row.studentName} />
          </TableCell>
          <TableCell className="text-muted-foreground">{row.className ?? '—'}</TableCell>
          <TableCell>
            <Badge variant="warning">{row.visitCount}</Badge>
          </TableCell>
          <TableCell className="text-muted-foreground tabular-nums">{formatDateTime(row.lastVisitedAt)}</TableCell>
        </TableRow>
      ))}
    </ReportTable>
  );
}

async function IncidentSummaryReport({ schoolId }: { schoolId: string }) {
  const supabase = await createClient();
  const { data } = await supabase
    .from('student_incidents')
    .select('category, severity')
    .eq('school_id', schoolId);

  const counts = new Map<string, number>();
  for (const row of data ?? []) {
    const key = `${row.category}|${row.severity}`;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }

  const rows = [...counts.entries()]
    .map(([key, count]) => {
      const [category, severity] = key.split('|');
      return { category, severity, count };
    })
    .sort((a, b) => b.count - a.count);

  if (rows.length === 0) {
    return <Nothing title="No incidents" description="Nothing on record yet." />;
  }

  return (
    <>
      <ReportTable headers={['Category', 'Severity', 'Count']}>
        {rows.map((row) => (
          <TableRow key={`${row.category}-${row.severity}`}>
            <TableCell>
              {INCIDENT_CATEGORIES[row.category as keyof typeof INCIDENT_CATEGORIES] ?? row.category}
            </TableCell>
            <TableCell className="text-muted-foreground">
              {SEVERITIES[row.severity as keyof typeof SEVERITIES] ?? row.severity}
            </TableCell>
            <TableCell>
              <Badge variant="secondary">{formatNumber(row.count)}</Badge>
            </TableCell>
          </TableRow>
        ))}
      </ReportTable>
      <p className="pt-3 text-xs text-muted-foreground">
        <Link href="/health?tab=incidents" className="underline">
          Open the incident register
        </Link>{' '}
        to see the individual rows behind these counts.
      </p>
    </>
  );
}

async function NotificationReport({ schoolId }: { schoolId: string }) {
  const rows = await getIncidentNotificationLog(schoolId);

  if (rows.length === 0) {
    return <Nothing title="No notifications sent" description="Incident alerts sent to parents will appear here." />;
  }

  return (
    <ReportTable headers={['Student', 'Channel', 'Status', 'Sent', 'Acknowledged']}>
      {rows.map((row) => (
        <TableRow key={row.id}>
          <TableCell>
            <Link href={`/health/incidents/${row.incidentId}`} className="font-medium hover:underline">
              {row.studentName}
            </Link>
          </TableCell>
          <TableCell className="uppercase text-muted-foreground">{row.channel}</TableCell>
          <TableCell>
            <Badge
              variant={row.status === 'sent' ? 'success' : row.status === 'failed' ? 'destructive' : 'secondary'}
            >
              {row.status}
            </Badge>
          </TableCell>
          <TableCell className="text-muted-foreground tabular-nums">{formatDateTime(row.sentAt)}</TableCell>
          <TableCell className="text-muted-foreground tabular-nums">
            {row.ackAt ? formatDateTime(row.ackAt) : '—'}
          </TableCell>
        </TableRow>
      ))}
    </ReportTable>
  );
}

async function MedicineUsageReport({ schoolId }: { schoolId: string }) {
  const rows = await getMedicineStockUsage(schoolId);

  if (rows.length === 0) {
    return (
      <Nothing
        icon={Package}
        title="No medicines on file"
        description="Nothing has been added to the nurse's room stock list yet."
      />
    );
  }

  return (
    <ReportTable headers={['Medicine', 'Unit', 'In stock', 'Reorder level', 'Dispensed']}>
      {rows.map((row) => (
        <TableRow key={row.medicineId}>
          <TableCell className="font-medium">
            {row.name}
            {row.stockQty <= 0 ? (
              <Badge variant="destructive" className="ml-2">
                Out of stock
              </Badge>
            ) : (
              row.lowStock && (
                <Badge variant="warning" className="ml-2">
                  Low
                </Badge>
              )
            )}
          </TableCell>
          <TableCell className="text-muted-foreground">{row.unit ?? '—'}</TableCell>
          <TableCell className="tabular-nums">{formatNumber(row.stockQty)}</TableCell>
          <TableCell className="text-muted-foreground tabular-nums">{formatNumber(row.reorderLevel)}</TableCell>
          <TableCell className="text-muted-foreground tabular-nums">{formatNumber(row.quantityUsed)}</TableCell>
        </TableRow>
      ))}
    </ReportTable>
  );
}

/* -------------------------------------------------------------------------- */
/* Shared bits                                                                */
/* -------------------------------------------------------------------------- */

function ReportTable({ headers, children }: { headers: string[]; children: ReactNode }) {
  return (
    <div className="overflow-x-auto">
      <Table>
        <TableHeader>
          <TableRow>
            {headers.map((header) => (
              <TableHead key={header}>{header}</TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>{children}</TableBody>
      </Table>
    </div>
  );
}

function StudentLink({ id, name }: { id: string; name: string }) {
  return (
    <Link href={`/students/${id}?tab=health`} className="font-medium hover:underline">
      {name}
    </Link>
  );
}

function Nothing({
  icon = FileSearch,
  title,
  description,
}: {
  icon?: typeof FileSearch;
  title: string;
  description: string;
}) {
  return <EmptyState icon={icon} title={title} description={description} />;
}
