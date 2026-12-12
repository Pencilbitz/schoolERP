import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { IncidentEscalationPanel } from '@/features/health/incident-escalation-panel';
import { INCIDENT_CATEGORIES, SEVERITIES } from '@/features/students/conduct-constants';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { formatDate, fullName } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';

export const metadata: Metadata = { title: 'Incident' };

export default async function IncidentDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const session = await requirePage('health');
  const supabase = await createClient();

  const { data: incident } = await supabase.from('student_incidents').select('*').eq('id', id).maybeSingle();
  if (!incident) notFound();

  const [{ data: student }, { data: followUps }, canEdit, canEditHealth] = await Promise.all([
    supabase.from('students').select('id, first_name, last_name, class_name, admission_no').eq('id', incident.student_id).maybeSingle(),
    supabase.from('incident_follow_ups').select('*').eq('incident_id', id).order('noted_on', { ascending: false }),
    canEditNow(session, 'students'),
    canEditNow(session, 'health'),
  ]);

  const name = student ? fullName(student.first_name, student.last_name) : 'Student record';

  return (
    <>
      <PageHeader
        title={name}
        description={incident.description}
        breadcrumbs={[
          { label: 'Health & Medical', href: '/health' },
          { label: 'Incidents', href: '/health/incidents' },
          { label: name },
        ]}
      />

      <div className="mt-6 space-y-6">
        <div className="flex flex-wrap items-center gap-2">
          <Link href={`/students/${incident.student_id}?tab=conduct`} className="text-sm underline">
            {student?.class_name} · {student?.admission_no}
          </Link>
          <Badge variant="secondary">{INCIDENT_CATEGORIES[incident.category]}</Badge>
          <Badge variant={incident.severity === 'serious' || incident.severity === 'major' ? 'destructive' : 'outline'}>
            {SEVERITIES[incident.severity]}
          </Badge>
          <Badge variant={incident.status === 'open' ? 'destructive' : 'outline'}>
            {incident.status === 'open' ? 'Open' : `Resolved ${incident.resolved_on ? formatDate(incident.resolved_on) : ''}`}
          </Badge>
          <span className="ml-auto text-xs text-muted-foreground">{formatDate(incident.occurred_on)}</span>
        </div>

        {incident.action_taken && (
          <p className="text-sm text-muted-foreground">
            <span className="font-medium text-foreground">First aid / action taken: </span>
            {incident.action_taken}
          </p>
        )}

        <IncidentEscalationPanel
          incident={incident}
          followUps={followUps ?? []}
          canEdit={canEdit}
          canEditHealth={canEditHealth}
        />
      </div>
    </>
  );
}
