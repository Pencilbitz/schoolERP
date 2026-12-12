import {
  Activity,
  AlertTriangle,
  ClipboardPlus,
  Package,
  ShieldAlert,
  Stethoscope,
  Syringe,
  Users,
} from '@/components/icons';
import Link from 'next/link';

import { BarList } from '@/components/dashboard/bar-list';
import { ChartWell, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { TrendArea } from '@/components/dashboard/trend-area';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import {
  loadHealthOverviewAnalytics,
  WINDOW_DAYS,
} from '@/features/health/dashboard-analytics';
import { getImmunizationDue } from '@/features/health/queries';
import { MedicalAlertRowActions } from '@/features/health/medical-alert-actions';
import { medicalAlertSummary, readMedicalFacts } from '@/features/health/medical-facts';
import { inClassScope, inScope, isScoped, type HealthScope } from '@/features/health/scope';
import { formatDate, formatNumber, fullName, titleCase } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

/** How many rows each of the overview's two short queues shows before it links on. */
const QUEUE_LIMIT = 6;

/**
 * The landing tab: where the module stands right now.
 *
 * Deliberately not a sixth list. Everything here either counts something or
 * links into one of the other five tabs — a nurse arrives to find out whether
 * anything needs them today, and the answer is a row of figures, the children
 * carrying a medical alert, and two short queues.
 *
 * The alert card is the one thing this page has that none of the registers do.
 * An allergy is not an event, so it never appears in a log; it is a standing
 * fact on the record, and the only reason to read it is that somebody is about
 * to hand a child a tablet. See `features/health/medical-facts.ts` for why the
 * labels are not written out here.
 */
export async function HealthOverviewPanel({
  schoolId,
  scope,
  canEditRecord = false,
}: {
  schoolId: string;
  scope: HealthScope;
  /** Whether the reader may write the `students` row the facts live on. */
  canEditRecord?: boolean;
}) {
  const supabase = await createClient();

  const todayStart = new Date();
  todayStart.setHours(0, 0, 0, 0);

  const [
    { count: studentsCount },
    { count: checkupsCount },
    { count: openIncidents },
    { count: visitsToday },
    { data: medicineStock },
    { data: alertStudents },
    { data: checkups },
    { data: incidents },
    immunizationDue,
  ] = await Promise.all([
    supabase
      .from('students')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', 'active'),
    supabase
      .from('student_health_checkups')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId),
    supabase
      .from('student_incidents')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .eq('status', 'open'),
    supabase
      .from('nurse_visits')
      .select('id', { count: 'exact', head: true })
      .eq('school_id', schoolId)
      .gte('visited_at', todayStart.toISOString()),
    // Postgres can't filter one column against another over PostgREST, so a
    // low-stock count is read client-side from the small medicines table
    // rather than pushed into the query.
    supabase
      .from('health_medicines')
      .select('stock_qty, reorder_level')
      .eq('school_id', schoolId)
      .eq('is_active', true),
    // Only the children who have one. PostgREST filters inside jsonb, so this
    // is a handful of rows rather than the whole roll's `details` bags — an
    // empty string still slips through, which `medicalAlertSummary` discards.
    supabase
      .from('students')
      .select('id, first_name, last_name, class_name, section, blood_group, details')
      .eq('school_id', schoolId)
      .eq('status', 'active')
      .or('details->>allergies.not.is.null,details->>medical_conditions.not.is.null')
      .order('class_name')
      .limit(200),
    supabase
      .from('student_health_checkups')
      .select('id, student_id, checked_on, height_cm, weight_kg')
      .eq('school_id', schoolId)
      .order('checked_on', { ascending: false })
      .limit(40),
    supabase
      .from('student_incidents')
      .select('id, student_id, occurred_on, category, severity, status')
      .eq('school_id', schoolId)
      .order('occurred_on', { ascending: false })
      .limit(40),
    getImmunizationDue(schoolId),
  ]);

  // One lookup for both queues — the class is what the scope filter needs, and
  // neither table carries it.
  const studentIds = [
    ...new Set([
      ...(checkups ?? []).map((row) => row.student_id),
      ...(incidents ?? []).map((row) => row.student_id),
    ]),
  ];
  const { data: students } = studentIds.length
    ? await supabase
        .from('students')
        .select('id, first_name, last_name, class_name, section')
        .in('id', studentIds)
    : { data: [] };
  const studentById = new Map((students ?? []).map((student) => [student.id, student]));

  const scopedCheckups = (checkups ?? [])
    .filter((row) => inScope(studentById.get(row.student_id), scope))
    .slice(0, QUEUE_LIMIT);
  const scopedIncidents = (incidents ?? [])
    .filter((row) => inScope(studentById.get(row.student_id), scope))
    .slice(0, QUEUE_LIMIT);

  const alertRows = alertStudents ?? [];
  const alerts = alertRows
    .filter((student) => inScope(student, scope))
    .map((student) => ({ student, summary: medicalAlertSummary(student) }))
    .filter((row): row is { student: (typeof alertRows)[number]; summary: string } =>
      Boolean(row.summary),
    );

  const scopedDue = immunizationDue.filter((row) => inClassScope(row.className, scope));
  const overdue = scopedDue.filter((row) => row.isOverdue).length;
  const lowStock = (medicineStock ?? []).filter((row) => row.stock_qty <= row.reorder_level).length;
  /*
   * Whether there is a cupboard to report on at all. Nothing low and nothing
   * stocked both count zero, and "everything is above its reorder level" is
   * a reassuring sentence about a shelf that does not exist — the school has
   * not stocked the room yet, which is the opposite of reassuring.
   */
  const anyMedicine = (medicineStock ?? []).length > 0;

  // The shape of the term, on the same class scope as everything above it.
  // "Eleven visits today" means nothing until you know whether eleven is double
  // the usual, and none of the counts above can say.
  const analytics = await loadHealthOverviewAnalytics(schoolId, scope);

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        <StatCard
          index={0}
          label="Students on roll"
          value={formatNumber(studentsCount ?? 0)}
          hint="Active students"
          icon={Users}
          tone="primary"
        />
        <StatCard
          index={1}
          label="Nurse visits today"
          value={formatNumber(visitsToday ?? 0)}
          hint="Logged in the nurse's room"
          icon={Stethoscope}
          tone={visitsToday ? 'info' : 'neutral'}
        />
        <StatCard
          index={2}
          label="Medical alerts on file"
          value={formatNumber(alerts.length)}
          hint="Allergy or standing condition"
          icon={AlertTriangle}
          tone={alerts.length ? 'warning' : 'neutral'}
        />
        <StatCard
          index={3}
          label="Immunisations due"
          value={formatNumber(scopedDue.length)}
          hint={overdue ? `${formatNumber(overdue)} already overdue` : 'Due within 60 days'}
          icon={Syringe}
          tone={overdue ? 'destructive' : scopedDue.length ? 'warning' : 'success'}
        />
        <StatCard
          index={4}
          label="Open incidents"
          value={formatNumber(openIncidents ?? 0)}
          hint={openIncidents ? 'Follow-up still required' : 'Nothing outstanding'}
          icon={ShieldAlert}
          tone={openIncidents ? 'destructive' : 'success'}
        />
        <StatCard
          index={5}
          label="Medicines low on stock"
          value={formatNumber(lowStock)}
          hint={
            lowStock
              ? 'At or below reorder level'
              : anyMedicine
                ? 'Everything above reorder level'
                : 'No medicine on file yet'
          }
          icon={Package}
          tone={lowStock ? 'warning' : anyMedicine ? 'success' : 'neutral'}
        />
      </section>

      <section className="grid gap-4 xl:grid-cols-3">
        <GlassPanel
          className="xl:col-span-2"
          title="Nurse-room visits"
          description={`Day by day across the last ${WINDOW_DAYS} days. A count of today is only meaningful against the shape of the term behind it.`}
          tone="info"
          more={{ href: '/health?tab=visits', label: 'The visit log' }}
        >
          {analytics.visits > 0 ? (
            <ChartWell>
              <TrendArea data={analytics.visitTrend} format="number" measure="Visits" />
            </ChartWell>
          ) : (
            <EmptyState
              icon={Stethoscope}
              title="No visits logged"
              description={`Nothing has been recorded in the nurse's room in ${WINDOW_DAYS} days.`}
              className="py-8"
            />
          )}
        </GlassPanel>

        <GlassPanel
          title="How serious"
          description={`Every visit of the last ${WINDOW_DAYS} days, by the severity it was logged at.`}
          tone="warning"
        >
          <div className="space-y-4">
            {analytics.visits > 0 ? (
              <ShareBar
                data={(['major', 'moderate', 'minor'] as const)
                  .filter((level) => (analytics.bySeverity[level] ?? 0) > 0)
                  .map((level) => ({
                    name: titleCase(level),
                    value: analytics.bySeverity[level] ?? 0,
                  }))}
                format="number"
                measure="visits"
                preserveOrder
              />
            ) : (
              <p className="text-sm text-muted-foreground">Nothing logged in the window.</p>
            )}
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow
                label="Visits in the window"
                value={formatNumber(analytics.visits)}
                href="/health?tab=visits"
              />
              <StatRow
                label="Not sent back to class"
                value={formatNumber(analytics.sentHome)}
                hint="Rested, sent home, or referred on"
              />
              <StatRow
                label="Children coming back"
                value={formatNumber(analytics.repeats.length)}
                hint="More than twice in the window"
              />
            </div>
          </div>
        </GlassPanel>
      </section>

      <section className="grid gap-4 xl:grid-cols-3">
        <GlassPanel
          title="Children coming back"
          description={`More than two visits in ${WINDOW_DAYS} days — unwell or unhappy, and either way worth knowing.`}
          tone="destructive"
          more={{ href: '/health?tab=visits', label: 'The visit log' }}
        >
          {analytics.repeats.length > 0 ? (
            <RecordList
              items={analytics.repeats.map((child) => ({
                id: child.studentId,
                title: child.name,
                meta: [child.className, `last seen ${formatDate(child.lastVisit)}`]
                  .filter(Boolean)
                  .join(' · '),
                href: `/students/${child.studentId}?tab=health`,
                trailing: (
                  <Badge variant={child.visits >= 5 ? 'destructive' : 'secondary'}>
                    {formatNumber(child.visits)} visits
                  </Badge>
                ),
              }))}
            />
          ) : (
            <EmptyState
              icon={Users}
              title="Nobody is coming back"
              description="No child has been in the nurse's room more than twice."
              className="py-8"
            />
          )}
        </GlassPanel>

        <GlassPanel
          title="What they come in with"
          description="Symptoms as the nurse wrote them, normalised only for case."
          tone="primary"
        >
          {analytics.symptoms.length > 0 ? (
            <BarList
              data={analytics.symptoms.map((row) => ({ label: row.name, value: row.value }))}
              format={formatNumber}
              measure="Visits by symptom"
            />
          ) : (
            <EmptyState
              icon={Activity}
              title="No symptoms recorded"
              description="A visit can be logged without one, but the pattern needs them."
              className="py-8"
            />
          )}
        </GlassPanel>

        <GlassPanel
          title="Running short"
          description="The items furthest below their reorder level come first. The order is by how short the stock is, not by how small the number looks."
          tone="warning"
          more={{ href: '/health?tab=medicines', label: 'Medicine stock' }}
        >
          {analytics.lowStock.length > 0 ? (
            <BarList
              data={analytics.lowStock.slice(0, 8).map((row) => ({
                label: row.name,
                value: row.value,
                hint: `reorder at ${formatNumber(row.level)}`,
              }))}
              format={formatNumber}
              measure="Stock on hand"
            />
          ) : (
            <EmptyState
              icon={Package}
              title={anyMedicine ? 'Nothing is short' : 'No medicine on file yet'}
              description={
                anyMedicine
                  ? 'Every active medicine is above its reorder level.'
                  : 'Add what the nurse’s room keeps, with a reorder level, and anything running low appears here.'
              }
              className="py-8"
            />
          )}
        </GlassPanel>
      </section>

      <section className="grid gap-4 xl:grid-cols-5">
        <Card className="xl:col-span-3">
          <CardHeader>
            <CardTitle className="text-base">Medical Alerts</CardTitle>
            <p className="text-sm text-muted-foreground">
              Children with an allergy or a standing condition on the record.
            </p>
            <CardAction>
              <AlertTriangle className="size-5 text-warning-strong" aria-hidden />
            </CardAction>
          </CardHeader>
          <CardContent>
            {alerts.length === 0 ? (
              <EmptyState
                icon={ShieldAlert}
                title="No alerts on file"
                description={
                  isScoped(scope)
                    ? 'Nobody in this class has an allergy or a condition recorded. A blank box is not the same as "none" — it may simply never have been asked.'
                    : 'Allergies and conditions are asked on the admission form and edited on a child’s Record tab. A blank box means nobody has answered, not that there is nothing to answer.'
                }
              />
            ) : (
              <ul className="divide-y divide-border">
                {alerts.slice(0, 8).map(({ student, summary }) => (
                  <li key={student.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-sm">
                    <Link
                      href={`/students/${student.id}?tab=health`}
                      className="font-medium hover:underline"
                    >
                      {fullName(student.first_name, student.last_name)}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {[student.class_name, student.section].filter(Boolean).join(' — ')}
                    </span>
                    <span className="ml-auto text-right text-xs text-muted-foreground">{summary}</span>
                    {canEditRecord && (
                      <MedicalAlertRowActions
                        studentId={student.id}
                        studentName={fullName(student.first_name, student.last_name)}
                        bloodGroup={student.blood_group}
                        details={Object.fromEntries(
                          readMedicalFacts(student).map((fact) => [fact.key, fact.value ?? '']),
                        )}
                      />
                    )}
                  </li>
                ))}
              </ul>
            )}
            {alerts.length > 8 && (
              <p className="pt-3 text-xs text-muted-foreground">
                {formatNumber(alerts.length - 8)} more.{' '}
                <Link href="/students?from=health" className="underline">
                  Open the student list
                </Link>
              </p>
            )}
          </CardContent>
        </Card>

        <Card className="xl:col-span-2">
          <CardHeader>
            <CardTitle className="text-base">Recent Checkups</CardTitle>
            <p className="text-sm text-muted-foreground">
              {formatNumber(checkupsCount ?? 0)} recorded across every student file.
            </p>
          </CardHeader>
          <CardContent>
            {scopedCheckups.length === 0 ? (
              <EmptyState
                icon={Activity}
                title="No checkups recorded"
                description="Checkups added to a student's Health tab appear here."
              />
            ) : (
              <ul className="divide-y divide-border">
                {scopedCheckups.map((checkup) => {
                  const student = studentById.get(checkup.student_id);
                  return (
                    <li key={checkup.id} className="flex items-center gap-3 py-2.5 text-sm">
                      <div className="min-w-0">
                        <Link
                          href={`/students/${checkup.student_id}?tab=health`}
                          className="font-medium hover:underline"
                        >
                          {student ? fullName(student.first_name, student.last_name) : 'Student record'}
                        </Link>
                        <p className="text-xs text-muted-foreground">{formatDate(checkup.checked_on)}</p>
                      </div>
                      <span className="ml-auto shrink-0 text-xs text-muted-foreground tabular-nums">
                        {checkup.height_cm ?? '—'} cm / {checkup.weight_kg ?? '—'} kg
                      </span>
                    </li>
                  );
                })}
              </ul>
            )}
          </CardContent>
        </Card>
      </section>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Incident Follow-up</CardTitle>
          <p className="text-sm text-muted-foreground">
            The most recent incidents on record, health and conduct alike.
          </p>
          <CardAction>
            <Link href="/health?tab=incidents" className="text-sm underline">
              All incidents
            </Link>
          </CardAction>
        </CardHeader>
        <CardContent>
          {scopedIncidents.length === 0 ? (
            <EmptyState
              icon={ClipboardPlus}
              title="No incidents recorded"
              description="Incidents stay in the child's file for future reference once they are closed."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Student</TableHead>
                    <TableHead>Class</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead>Severity</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Date</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {scopedIncidents.map((incident) => {
                    const student = studentById.get(incident.student_id);
                    return (
                      <TableRow key={incident.id}>
                        <TableCell className="font-medium">
                          <Link href={`/health/incidents/${incident.id}`} className="hover:underline">
                            {student ? fullName(student.first_name, student.last_name) : 'Student record'}
                          </Link>
                        </TableCell>
                        <TableCell className="text-muted-foreground">
                          {[student?.class_name, student?.section].filter(Boolean).join(' — ') || '—'}
                        </TableCell>
                        <TableCell className="capitalize text-muted-foreground">{incident.category}</TableCell>
                        <TableCell>
                          <Badge
                            variant={
                              incident.severity === 'serious' || incident.severity === 'major'
                                ? 'destructive'
                                : 'outline'
                            }
                          >
                            {incident.severity}
                          </Badge>
                        </TableCell>
                        <TableCell>
                          <Badge variant={incident.status === 'open' ? 'warning' : 'success'}>
                            {incident.status}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right text-muted-foreground tabular-nums">
                          {formatDate(incident.occurred_on)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
