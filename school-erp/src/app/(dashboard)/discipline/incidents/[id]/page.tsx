import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { canEdit, canApprove } from '@/lib/auth/permissions';
import { createClient } from '@/lib/supabase/server';
import { fullName } from '@/lib/format';
import { IncidentDetail, type IncidentDetailStudent, type IncidentDetailAction } from '@/features/discipline/incident-detail';
import type {
  DisciplineIncidentRow,
  DisciplineIncidentStatus,
  DisciplineSeverity,
} from '@/types/database';

export const metadata: Metadata = { title: 'Incident Review - Discipline' };

export default async function IncidentReviewPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await requirePage('discipline');
  const supabase = await createClient();
  const { id } = await params;

  // 1. Fetch incident & type
  const { data: incident } = await supabase
    .from('discipline_incidents')
    .select('*, type:discipline_incident_types(name)')
    .eq('id', id)
    .single();

  if (!incident) notFound();

  // 2. Fetch reporter name (safely handle null reporter)
  let reporterName = 'System';
  if (incident.reported_by) {
    const { data: reporter } = await supabase
      .from('profiles')
      .select('full_name')
      .eq('id', incident.reported_by)
      .maybeSingle();
    
    // `full_name` is nullable — a profile that has never been filled in falls
    // back to the same 'System' the missing-reporter case uses, rather than
    // printing an empty byline on an incident record.
    reporterName = reporter?.full_name ?? reporterName;
  }

  // 3. Fetch linked students and overrides
  const { data: studentLinks } = await supabase
    .from('discipline_incident_students')
    .select('student_id, severity_override')
    .eq('incident_id', id);

  const studentIds = (studentLinks ?? []).map(link => link.student_id);

  // 4. Fetch student details (name, class, section)
  const { data: studentRows } = studentIds.length > 0 
    ? await supabase.from('students').select('id, first_name, last_name, class_name, section').in('id', studentIds)
    : { data: [] };

  // 5. Fetch prior incidents for these students
  const { data: priorLinks } = studentIds.length > 0
    ? await supabase.from('discipline_incident_students').select('student_id, incident_id').in('student_id', studentIds)
    : { data: [] };

  const priorIncidentIds = [...new Set((priorLinks ?? []).map(link => link.incident_id).filter(pid => pid !== id))];
  
  const { data: priorIncidents } = priorIncidentIds.length > 0
    ? await supabase
        .from('discipline_incidents')
        .select('id, incident_no, severity, occurred_at, type:discipline_incident_types(name)')
        .in('id', priorIncidentIds)
        .order('occurred_at', { ascending: false })
    : { data: [] };

  const priorById = new Map((priorIncidents ?? []).map(p => [p.id, p]));

  const students: IncidentDetailStudent[] = (studentRows ?? []).map(student => {
    const link = (studentLinks ?? []).find(l => l.student_id === student.id);
    
    // Find prior incidents for this student
    const studentPriors = (priorLinks ?? [])
      .filter(l => l.student_id === student.id && l.incident_id !== id)
      .map(l => priorById.get(l.incident_id))
      .filter((p): p is NonNullable<typeof p> => Boolean(p));

    return {
      id: student.id,
      fullName: fullName(student.first_name, student.last_name),
      classSection: `${student.class_name ?? ''} ${student.section ?? ''}`.trim() || 'Unknown Class',
      severityOverride: (link?.severity_override as DisciplineSeverity | null),
      priorIncidents: studentPriors.map(p => ({
        id: p.id,
        incidentNo: p.incident_no,
        typeName: (p.type as any)?.name ?? 'Unknown',
        severity: p.severity as DisciplineSeverity,
        occurredAt: p.occurred_at,
      })),
    };
  });

  // 6. Fetch actions recorded for this incident
  const { data: actionsRows } = await supabase
    .from('discipline_incident_actions')
    .select('*')
    .eq('incident_id', id)
    .order('recorded_at', { ascending: false });

  const actions: IncidentDetailAction[] = (actionsRows ?? []).map(action => ({
    id: action.id,
    student_id: action.student_id,
    action_type: action.action_type,
    approval_status: action.approval_status,
    notes: action.notes,
    recorded_at: action.recorded_at,
    decision_reason: action.decision_reason,
    studentName: students.find(s => s.id === action.student_id)?.fullName ?? 'Unknown',
  }));

  const canEditDiscipline = canEdit({ role: session.role, permissions: session.permissions }, 'discipline');
  const canApproveDiscipline = canApprove({ role: session.role, permissions: session.permissions }, 'discipline');

  /*
    The two 0624 flags, read defensively.

    `select('*')` against a database the migration has not reached returns no
    such KEY — not a null — while the row type says both are booleans, so a
    plain `??` is dead code to tsc and a live fallback at runtime. Spelled as a
    partial view of the row so the fallback survives the type-check and states
    what it assumes: an incident filed before the columns existed alerted the
    families (that was unconditional) and was shown to nobody.
  */
  const family = incident as Partial<
    Pick<DisciplineIncidentRow, 'notify_parents' | 'visible_to_parents'>
  >;

  const mappedIncident = {
    id: incident.id,
    incidentNo: incident.incident_no,
    typeName: (incident.type as any)?.name ?? 'Unknown',
    severity: incident.severity as DisciplineSeverity,
    status: incident.status as DisciplineIncidentStatus,
    description: incident.description,
    location: incident.location,
    occurredAt: incident.occurred_at,
    reportedByName: reporterName,
    witnesses: (incident.witnesses as any[]) ?? [],
    attachments: (incident.attachments as any[]) ?? [],
    escalationTriggered: incident.escalation_triggered,
    escalationRuleLabel: incident.escalation_rule_label,
    notifyParents: family.notify_parents ?? true,
    visibleToParents: family.visible_to_parents ?? false,
  };

  return (
    <div className="mx-auto w-full max-w-5xl">
      <PageHeader
        title={`Incident ${incident.incident_no}`}
        description="Review details, confirm severity, and record disciplinary actions."
        breadcrumbs={[
          { label: 'Discipline', href: '/discipline' },
          { label: 'Incidents', href: '/discipline/incidents' },
          { label: incident.incident_no }
        ]}
      />
      <div className="mt-6">
        <IncidentDetail 
          incident={mappedIncident}
          students={students}
          actions={actions}
          canEdit={canEditDiscipline}
          canApprove={canApproveDiscipline}
        />
      </div>
    </div>
  );
}
