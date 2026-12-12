'use client';

import { AlertTriangle, Check, Eye, EyeOff, Loader2, Paperclip, Send, X } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { useTransition } from '@/hooks/use-transition';
import { openStoredFile } from '@/lib/storage/stored-file-link';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import {
  approveIncidentAction,
  closeIncident,
  recordIncidentAction,
  reviewIncident,
  setIncidentParentVisibility,
} from '@/features/discipline/actions';
import { ACTION_TYPE_LABELS, ACTION_TYPES, SEVERITIES, SEVERITY_LABELS } from '@/features/discipline/schema';
import { ActionApprovalBadge, IncidentStatusBadge, SeverityBadge } from '@/features/discipline/status';
import { formatDate, formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type {
  DisciplineActionType,
  DisciplineIncidentActionRow,
  DisciplineIncidentStatus,
  DisciplineSeverity,
} from '@/types/database';

export interface IncidentDetailStudent {
  id: string;
  fullName: string;
  classSection: string;
  severityOverride: DisciplineSeverity | null;
  priorIncidents: { id: string; incidentNo: string; typeName: string; severity: DisciplineSeverity; occurredAt: string }[];
}

export interface IncidentDetailAction extends Pick<
  DisciplineIncidentActionRow,
  'id' | 'student_id' | 'action_type' | 'approval_status' | 'notes' | 'recorded_at' | 'decision_reason'
> {
  studentName: string;
}

export function IncidentDetail({
  incident,
  students,
  actions,
  canEdit,
  canApprove,
}: {
  incident: {
    id: string;
    incidentNo: string;
    typeName: string;
    severity: DisciplineSeverity;
    status: DisciplineIncidentStatus;
    description: string;
    location: string | null;
    occurredAt: string;
    reportedByName: string;
    witnesses: { name: string; role?: string | null; statement?: string | null }[];
    attachments: { url: string; name: string; uploaded_at: string }[];
    escalationTriggered: boolean;
    escalationRuleLabel: string | null;
    /** What the form decided at filing — see 0624. */
    notifyParents: boolean;
    visibleToParents: boolean;
  };
  students: IncidentDetailStudent[];
  actions: IncidentDetailAction[];
  canEdit: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [reviewSeverity, setReviewSeverity] = useState<DisciplineSeverity>(incident.severity);
  const [actionForStudent, setActionForStudent] = useState<string | null>(null);
  const [actionType, setActionType] = useState<DisciplineActionType>('verbal_warning');
  const [actionNotes, setActionNotes] = useState('');
  /*
    Held locally as well as in the prop, and not cleared on save.

    `router.refresh()` takes several seconds to bring the server component back
    on a dev build, and a switch that springs back to its old position for that
    whole window reads as a failed save — the reader flips it again and the
    second call undoes the first. See [[optimistic-list-survives-refresh]].
  */
  const [shared, setShared] = useState(incident.visibleToParents);

  function refresh() {
    router.refresh();
  }

  function handleReview() {
    startTransition(async () => {
      const result = await reviewIncident({
        incidentId: incident.id,
        severity: reviewSeverity,
        studentOverrides: [],
      });
      toastResult(result, 'Incident reviewed.');
      if (result.ok) refresh();
    });
  }

  function handleRecordAction(studentId: string) {
    startTransition(async () => {
      const result = await recordIncidentAction({
        incidentId: incident.id,
        studentId,
        actionType,
        notes: actionNotes,
      });
      toastResult(result, 'Action recorded.');
      if (result.ok) {
        setActionForStudent(null);
        setActionNotes('');
        refresh();
      }
    });
  }

  function handleApproval(actionId: string, decision: 'approved' | 'rejected') {
    startTransition(async () => {
      const result = await approveIncidentAction({ actionId, decision });
      toastResult(result, decision === 'approved' ? 'Suspension approved.' : 'Suspension rejected.');
      if (result.ok) refresh();
    });
  }

  function handleShare(next: boolean) {
    setShared(next);
    startTransition(async () => {
      const result = await setIncidentParentVisibility({
        incidentId: incident.id,
        visibleToParents: next,
      });
      toastResult(
        result,
        next ? 'Shared with the families involved.' : 'Withdrawn from the parent app.',
      );
      if (result.ok) refresh();
      else setShared(!next);
    });
  }

  function handleClose() {
    return closeIncident({ incidentId: incident.id }).then((result) => {
      toastResult(result, 'Incident closed.');
      if (result.ok) refresh();
    });
  }

  const actionsByStudent = new Map<string, IncidentDetailAction[]>();
  for (const action of actions) {
    const list = actionsByStudent.get(action.student_id) ?? [];
    list.push(action);
    actionsByStudent.set(action.student_id, list);
  }

  return (
    <div className="grid gap-6 lg:grid-cols-3">
      <div className="space-y-6 lg:col-span-2">
        <Card>
          <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
            <CardTitle>{incident.typeName}</CardTitle>
            <div className="flex items-center gap-2">
              <SeverityBadge severity={incident.severity} />
              <IncidentStatusBadge status={incident.status} />
            </div>
          </CardHeader>
          <CardContent className="space-y-5">
            {incident.escalationTriggered && (
              <div className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning-subtle px-3 py-2.5 text-sm text-warning-foreground">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                <span>Auto-escalation triggered — {incident.escalationRuleLabel}</span>
              </div>
            )}

            <div className="grid grid-cols-2 gap-4 text-sm sm:grid-cols-3 2xl:grid-fill-3">
              <div>
                <p className="text-muted-foreground">Date &amp; Time</p>
                <p className="font-medium tabular-nums">{formatDateTime(incident.occurredAt)}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Location</p>
                <p className="font-medium">{incident.location ?? '—'}</p>
              </div>
              <div>
                <p className="text-muted-foreground">Reported By</p>
                <p className="font-medium">{incident.reportedByName}</p>
              </div>
            </div>

            <div>
              <p className="mb-1 text-sm text-muted-foreground">Description</p>
              <p className="text-sm whitespace-pre-wrap">{incident.description}</p>
            </div>

            {incident.witnesses.length > 0 && (
              <div>
                <p className="mb-2 text-sm text-muted-foreground">Witnesses</p>
                <ul className="space-y-2">
                  {incident.witnesses.map((witness, index) => (
                    <li key={index} className="rounded-lg border border-border p-2.5 text-sm">
                      <span className="font-medium">{witness.name}</span>
                      {witness.role && <span className="text-muted-foreground"> · {witness.role}</span>}
                      {witness.statement && <p className="mt-1 text-muted-foreground">{witness.statement}</p>}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {incident.attachments.length > 0 && (
              <div>
                <p className="mb-2 text-sm text-muted-foreground">Attachments</p>
                <div className="flex flex-wrap gap-2">
                  {incident.attachments.map((attachment, index) => (
                    <button
                      key={index}
                      type="button"
                      onClick={() => void openStoredFile('discipline-attachments', attachment.url)}
                      className="flex items-center gap-1.5 rounded-full border border-border bg-card px-2.5 py-1 text-sm hover:bg-accent/40"
                    >
                      <Paperclip className="size-3.5 text-muted-foreground" aria-hidden />
                      {attachment.name}
                    </button>
                  ))}
                </div>
              </div>
            )}
          </CardContent>
        </Card>

        {incident.status === 'submitted' && canEdit && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Confirm Review</CardTitle>
            </CardHeader>
            <CardContent className="flex flex-wrap items-end gap-3">
              <div className="space-y-1.5">
                <p className="text-sm text-muted-foreground">Confirmed severity</p>
                <Select value={reviewSeverity} onValueChange={(v) => setReviewSeverity(v as DisciplineSeverity)}>
                  <SelectTrigger className="w-48"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {SEVERITIES.map((value) => (
                      <SelectItem key={value} value={value}>{SEVERITY_LABELS[value]}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Button onClick={handleReview} disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Confirm Review
              </Button>
            </CardContent>
          </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Students &amp; Actions</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {students.map((student) => {
              const studentActions = actionsByStudent.get(student.id) ?? [];
              const canRecordAction =
                canEdit && (incident.status === 'under_review' || incident.status === 'pending_approval');

              return (
                <div key={student.id} className="rounded-lg border border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <p className="font-medium">{student.fullName}</p>
                      <p className="text-xs text-muted-foreground">
                        {student.classSection} · {student.priorIncidents.length} prior incident
                        {student.priorIncidents.length === 1 ? '' : 's'}
                      </p>
                    </div>
                    {canRecordAction && actionForStudent !== student.id && (
                      <Button size="sm" variant="outline" onClick={() => setActionForStudent(student.id)}>
                        Record Action
                      </Button>
                    )}
                  </div>

                  {studentActions.length > 0 && (
                    <ul className="mt-3 space-y-2">
                      {studentActions.map((action) => (
                        <li key={action.id} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-surface px-3 py-2 text-sm">
                          <span>
                            {ACTION_TYPE_LABELS[action.action_type]}
                            <span className="ml-2 text-xs text-muted-foreground">{formatDate(action.recorded_at)}</span>
                          </span>
                          <div className="flex items-center gap-2">
                            <ActionApprovalBadge status={action.approval_status} />
                            {action.approval_status === 'pending' && canApprove && (
                              <div className="flex gap-1.5">
                                <Button size="sm" variant="outline" onClick={() => handleApproval(action.id, 'approved')} disabled={pending}>
                                  <Check className="size-3.5" aria-hidden /> Approve
                                </Button>
                                <Button size="sm" variant="outline" onClick={() => handleApproval(action.id, 'rejected')} disabled={pending}>
                                  <X className="size-3.5" aria-hidden /> Reject
                                </Button>
                              </div>
                            )}
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}

                  {actionForStudent === student.id && (
                    <div className="mt-3 space-y-2.5 rounded-md border border-dashed border-border p-3">
                      <Select value={actionType} onValueChange={(v) => setActionType(v as DisciplineActionType)}>
                        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          {ACTION_TYPES.map((value) => (
                            <SelectItem key={value} value={value}>{ACTION_TYPE_LABELS[value]}</SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                      <Textarea
                        value={actionNotes}
                        onChange={(event) => setActionNotes(event.target.value)}
                        placeholder="Notes (optional)"
                        rows={2}
                      />
                      {actionType === 'suspension' && (incident.severity === 'major' || incident.escalationTriggered) && (
                        <p className="text-xs text-warning-foreground">
                          This suspension will require Principal approval before it takes effect.
                        </p>
                      )}
                      <div className="flex justify-end gap-2">
                        <Button size="sm" variant="ghost" onClick={() => setActionForStudent(null)}>
                          Cancel
                        </Button>
                        <Button size="sm" onClick={() => handleRecordAction(student.id)} disabled={pending}>
                          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                          Save Action
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              );
            })}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle className="text-base">Previous Incident History</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {students.every((s) => s.priorIncidents.length === 0) ? (
              <EmptyState title="No prior incidents" description="None of the students involved have prior discipline records." className="py-6" />
            ) : (
              students
                .filter((s) => s.priorIncidents.length > 0)
                .map((student) => (
                  <div key={student.id}>
                    <p className="mb-2 text-sm font-medium">{student.fullName}</p>
                    <ul className="space-y-1.5">
                      {student.priorIncidents.map((prior) => (
                        <li key={prior.id} className="flex items-center justify-between gap-2 rounded-md bg-surface px-3 py-2 text-sm">
                          <span className="flex items-center gap-2">
                            <span className="font-mono text-xs text-muted-foreground">{prior.incidentNo}</span>
                            {prior.typeName}
                          </span>
                          <span className="flex items-center gap-2">
                            <SeverityBadge severity={prior.severity} />
                            <span className="tabular-nums text-muted-foreground">{formatDate(prior.occurredAt)}</span>
                          </span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ))
            )}
          </CardContent>
        </Card>
      </div>

      <div className="space-y-6">
        {/*
          The family, in the sidebar rather than the main column.

          It is not part of the account of what happened — it is what the school
          has DONE with that account, which is the same class of thing as
          "Close Incident" below it.
        */}
        <Card>
          <CardHeader>
            <CardTitle className="text-base">The Family</CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {/* Stated, not offered. An alert is an act with a time on it; there
                is no switch for it because there is no un-sending it. */}
            <div className="flex items-start gap-2.5 text-sm">
              <Send className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
              <div>
                <p className="font-medium">
                  {incident.notifyParents ? 'Alert sent' : 'No alert sent'}
                </p>
                <p className="text-xs text-muted-foreground">
                  {incident.notifyParents
                    ? 'The families were notified when this was filed.'
                    : 'The person filing this chose not to notify the families.'}
                </p>
              </div>
            </div>

            <div className="flex items-start justify-between gap-3 border-t border-border pt-4">
              <div className="flex items-start gap-2.5 text-sm">
                {shared ? (
                  <Eye className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                ) : (
                  <EyeOff className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
                )}
                <div>
                  <p className="font-medium" id="incident-share-label">
                    {shared ? 'Shown in the parent app' : 'Not shown in the parent app'}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {shared
                      ? 'Each family sees this incident and their own child on it — never the others.'
                      : 'The families cannot read this record. Only the alert, if one was sent.'}
                  </p>
                </div>
              </div>
              {canEdit && (
                <Switch
                  checked={shared}
                  onCheckedChange={handleShare}
                  disabled={pending}
                  aria-labelledby="incident-share-label"
                />
              )}
            </div>
          </CardContent>
        </Card>

        {incident.status === 'action_recorded' && canEdit && (
          <Card>
            <CardContent className="pt-6">
              <ConfirmDialog
                trigger={<Button className="w-full">Close Incident</Button>}
                title="Close this incident?"
                description="This marks the incident resolved. It can still be viewed, but no further actions can be recorded."
                confirmLabel="Close Incident"
                onConfirm={handleClose}
              />
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
