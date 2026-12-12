import { ShieldAlert } from '@/components/icons';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { describeScope, inScope, type HealthScope } from '@/features/health/scope';
import { INCIDENT_CATEGORIES, SEVERITIES } from '@/features/students/conduct-constants';
import { formatDate, formatNumber, fullName } from '@/lib/format';
import { cn } from '@/lib/utils';
import { createClient } from '@/lib/supabase/server';

const FETCH_LIMIT = 300;
const SHOW_LIMIT = 100;

export interface IncidentFilters {
  severity: string | null;
  status: string | null;
}

/**
 * Every incident on record, by severity and status.
 *
 * `student_incidents` is the shared register 0154 already names as covering
 * "incident follow-up" for health alongside conduct, so this lists every
 * category rather than a health-only subset — a fall in the playground and a
 * fight in the corridor are the same row to the nurse who treats both.
 *
 * The severity and status chips are links, not client state: a filtered view is
 * an address somebody can send to the head of section.
 */
export async function HealthIncidentsPanel({
  schoolId,
  scope,
  filters,
}: {
  schoolId: string;
  scope: HealthScope;
  filters: IncidentFilters;
}) {
  const supabase = await createClient();

  let query = supabase
    .from('student_incidents')
    .select('id, student_id, occurred_on, category, severity, description, status, hospital_name, parents_informed')
    .eq('school_id', schoolId)
    .order('occurred_on', { ascending: false })
    .limit(FETCH_LIMIT);

  if (filters.severity === 'minor' || filters.severity === 'major' || filters.severity === 'serious') {
    query = query.eq('severity', filters.severity);
  }
  if (filters.status === 'open' || filters.status === 'resolved') {
    query = query.eq('status', filters.status);
  }

  const { data: incidents } = await query;

  const studentIds = [...new Set((incidents ?? []).map((incident) => incident.student_id))];
  const { data: students } = studentIds.length
    ? await supabase
        .from('students')
        .select('id, first_name, last_name, class_name, section')
        .in('id', studentIds)
    : { data: [] };
  const studentById = new Map((students ?? []).map((student) => [student.id, student]));

  const scoped = (incidents ?? []).filter((incident) =>
    inScope(studentById.get(incident.student_id), scope),
  );
  const shown = scoped.slice(0, SHOW_LIMIT);

  const chips = [
    { label: 'All', severity: null, status: null },
    { label: 'Open', severity: null, status: 'open' },
    { label: 'Resolved', severity: null, status: 'resolved' },
    { label: 'Minor', severity: 'minor', status: null },
    { label: 'Major', severity: 'major', status: null },
    { label: 'Serious', severity: 'serious', status: null },
  ];

  function chipHref(severity: string | null, status: string | null) {
    const next = new URLSearchParams({ tab: 'incidents' });
    if (scope.className) next.set('class', scope.className);
    if (scope.section) next.set('section', scope.section);
    if (severity) next.set('severity', severity);
    if (status) next.set('status', status);
    return `/health?${next.toString()}`;
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Incidents</CardTitle>
        <p className="text-sm text-muted-foreground">
          {formatNumber(shown.length)} shown, for {describeScope(scope)}. Open one
          to record first aid, a hospital referral, or the call home.
        </p>
        <div className="flex flex-wrap gap-2 pt-2">
          {chips.map((chip) => {
            const active = filters.severity === chip.severity && filters.status === chip.status;
            return (
              <Link
                key={chip.label}
                href={chipHref(chip.severity, chip.status)}
                scroll={false}
                className={cn(
                  'rounded-full border px-3 py-1 text-xs transition-colors',
                  active
                    ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
                    : 'border-border text-muted-foreground hover:bg-muted',
                )}
              >
                {chip.label}
              </Link>
            );
          })}
        </div>
      </CardHeader>
      <CardContent>
        {shown.length === 0 ? (
          <EmptyState
            icon={ShieldAlert}
            title="No incidents"
            description="Nothing matches this filter. Clear it to see the whole register."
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
                  <TableHead>Parents</TableHead>
                  <TableHead className="text-right">Date</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {shown.map((incident) => {
                  const student = studentById.get(incident.student_id);
                  return (
                    <TableRow key={incident.id}>
                      <TableCell>
                        <Link href={`/health/incidents/${incident.id}`} className="font-medium hover:underline">
                          {student ? fullName(student.first_name, student.last_name) : 'Student record'}
                        </Link>
                        {incident.description && (
                          <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">
                            {incident.description}
                          </p>
                        )}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {[student?.class_name, student?.section].filter(Boolean).join(' — ') || '—'}
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {INCIDENT_CATEGORIES[incident.category as keyof typeof INCIDENT_CATEGORIES] ??
                          incident.category}
                      </TableCell>
                      <TableCell>
                        <Badge
                          variant={
                            incident.severity === 'serious' || incident.severity === 'major'
                              ? 'destructive'
                              : 'outline'
                          }
                        >
                          {SEVERITIES[incident.severity as keyof typeof SEVERITIES] ?? incident.severity}
                        </Badge>
                        {incident.hospital_name && (
                          <Badge variant="warning" className="ml-1.5">
                            Hospital
                          </Badge>
                        )}
                      </TableCell>
                      <TableCell>
                        <Badge variant={incident.status === 'open' ? 'warning' : 'success'}>
                          {incident.status}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-muted-foreground">
                        {incident.parents_informed ? 'Informed' : '—'}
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

        {scoped.length > SHOW_LIMIT && (
          <p className="pt-3 text-xs text-muted-foreground">
            Showing the {formatNumber(SHOW_LIMIT)} most recent of {formatNumber(scoped.length)}.
            Narrow by severity, status or class to see the rest.
          </p>
        )}
      </CardContent>
    </Card>
  );
}
