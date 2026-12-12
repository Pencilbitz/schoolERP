import { AlertTriangle, Stethoscope } from '@/components/icons';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { getFrequentVisitors } from '@/features/health/queries';
import { describeScope, inClassScope, inScope, type HealthScope } from '@/features/health/scope';
import { formatDateTime, formatNumber, fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

const SEVERITY_TONE = { minor: 'secondary', moderate: 'warning', major: 'destructive' } as const;

/** Rows pulled before the class scope narrows them — see the caption below the log. */
const FETCH_LIMIT = 200;
const SHOW_LIMIT = 50;

/**
 * The nurse-room log across every student, plus the Frequent-Visit Report.
 *
 * A visit itself is logged from the student's own file (see
 * `features/health/nurse-visit-panel.tsx`) — this is the read surface, not a
 * second place to write one, so there is exactly one form for the fact.
 */
export async function HealthVisitsPanel({
  schoolId,
  scope,
}: {
  schoolId: string;
  scope: HealthScope;
}) {
  const supabase = await createClient();

  const [{ data: visits }, frequent] = await Promise.all([
    supabase
      .from('nurse_visits')
      .select('id, student_id, visited_at, symptoms, severity, incident_id')
      .eq('school_id', schoolId)
      .order('visited_at', { ascending: false })
      .limit(FETCH_LIMIT),
    getFrequentVisitors(schoolId),
  ]);

  const studentIds = [...new Set((visits ?? []).map((visit) => visit.student_id))];
  const { data: students } = studentIds.length
    ? await supabase
        .from('students')
        .select('id, first_name, last_name, class_name, section')
        .in('id', studentIds)
    : { data: [] };
  const studentById = new Map((students ?? []).map((student) => [student.id, student]));

  const scoped = (visits ?? []).filter((visit) => inScope(studentById.get(visit.student_id), scope));
  const shown = scoped.slice(0, SHOW_LIMIT);
  const scopedFrequent = frequent.filter((row) => inClassScope(row.className, scope));

  return (
    <div className="grid gap-4 xl:grid-cols-5">
      <Card className="xl:col-span-3">
        <CardHeader>
          <CardTitle className="text-base">Recent Visits</CardTitle>
          <p className="text-sm text-muted-foreground">
            {formatNumber(shown.length)} of the last {formatNumber(FETCH_LIMIT)} visits logged,
            for {describeScope(scope)}.
          </p>
          <CardAction>
            <Stethoscope className="size-5 text-info" aria-hidden />
          </CardAction>
        </CardHeader>
        <CardContent>
          {shown.length === 0 ? (
            <EmptyState
              icon={Stethoscope}
              title="No nurse visits yet"
              description="Visits are logged from a student's Health tab, and every one of them appears here."
            />
          ) : (
            <ul className="divide-y divide-border">
              {shown.map((visit) => {
                const student = studentById.get(visit.student_id);
                return (
                  <li key={visit.id} className="py-3 text-sm">
                    <div className="flex flex-wrap items-center gap-2">
                      <Link
                        href={`/students/${visit.student_id}?tab=health`}
                        className="font-medium hover:underline"
                      >
                        {student ? fullName(student.first_name, student.last_name) : 'Student record'}
                      </Link>
                      <span className="text-xs text-muted-foreground">
                        {[student?.class_name, student?.section].filter(Boolean).join(' — ')}
                      </span>
                      <Badge variant={SEVERITY_TONE[visit.severity as keyof typeof SEVERITY_TONE]}>
                        {visit.severity}
                      </Badge>
                      {visit.incident_id && (
                        <Link href={`/health/incidents/${visit.incident_id}`} className="text-xs underline">
                          Incident
                        </Link>
                      )}
                      <span className="ml-auto text-xs text-muted-foreground tabular-nums">
                        {formatDateTime(visit.visited_at)}
                      </span>
                    </div>
                    {visit.symptoms && <p className="mt-1 text-muted-foreground">{visit.symptoms}</p>}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card className="xl:col-span-2">
        <CardHeader>
          <CardTitle className="text-base">Frequent-Visit Report</CardTitle>
          <p className="text-sm text-muted-foreground">
            3 or more visits in the last 30 days. A child who keeps coming back is a
            question, not a statistic.
          </p>
          <CardAction>
            <AlertTriangle className="size-5 text-warning-strong" aria-hidden />
          </CardAction>
        </CardHeader>
        <CardContent>
          {scopedFrequent.length === 0 ? (
            <EmptyState
              icon={AlertTriangle}
              title="No frequent visitors"
              description="No one has crossed the threshold in the last 30 days."
            />
          ) : (
            <ul className="divide-y divide-border">
              {scopedFrequent.map((row) => (
                <li key={row.studentId} className="flex items-center justify-between gap-3 py-2.5 text-sm">
                  <div className="min-w-0">
                    <Link href={`/students/${row.studentId}?tab=health`} className="font-medium hover:underline">
                      {row.studentName}
                    </Link>
                    <p className="text-xs text-muted-foreground">
                      {row.className} · last {formatDateTime(row.lastVisitedAt)}
                    </p>
                  </div>
                  <Badge variant="warning" className="shrink-0">
                    {row.visitCount} visits
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
