'use client';

import { CheckCircle2, Loader2, Plus } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  acknowledgeIncidentNotification,
  addIncidentFollowUp,
  saveIncidentEscalation,
  sendIncidentParentNotification,
} from '@/features/health/actions';
import { markParentsInformed, resolveIncident } from '@/features/students/file-actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDate, formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { IncidentFollowUpRow, StudentIncidentRow } from '@/types/database';

/**
 * The escalation surface for one incident: hospital referral, parent
 * notification with a staff-entered acknowledgement, the follow-up log, and
 * closure. See 0164 and §4 of the PDF spec.
 *
 * Two grants meet here — see `features/health/actions.ts`'s header. Fields
 * that write to `student_incidents` (escalation details, notify, ack, close)
 * are gated on `canEdit` (the `'students'` grant); the follow-up log writes to
 * a new table gated on `canEditHealth` (the `'health'` grant).
 */
export function IncidentEscalationPanel({
  incident,
  followUps,
  canEdit,
  canEditHealth,
}: {
  incident: StudentIncidentRow;
  followUps: IncidentFollowUpRow[];
  canEdit: boolean;
  canEditHealth: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [location, setLocation] = useState(incident.location ?? '');
  const [witnesses, setWitnesses] = useState(incident.witnesses ?? '');
  const [hospitalName, setHospitalName] = useState(incident.hospital_name ?? '');
  const [transportMode, setTransportMode] = useState(incident.transport_mode ?? '');
  const [accompanyingStaff, setAccompanyingStaff] = useState(incident.accompanying_staff ?? '');

  const [ackNote, setAckNote] = useState('');
  const [followUpNote, setFollowUpNote] = useState('');
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-6">
      <Card>
        <CardContent className="space-y-4 p-4">
          <h3 className="font-semibold">Escalation details</h3>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="esc-location">Where</Label>
              <Input id="esc-location" value={location} maxLength={200} disabled={!canEdit} onChange={(e) => setLocation(e.target.value)} placeholder="Playground, near the basketball court" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="esc-witnesses">Witnesses</Label>
              <Input id="esc-witnesses" value={witnesses} maxLength={500} disabled={!canEdit} onChange={(e) => setWitnesses(e.target.value)} />
            </div>
          </div>
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="esc-hospital">Hospital</Label>
              <Input id="esc-hospital" value={hospitalName} maxLength={200} disabled={!canEdit} onChange={(e) => setHospitalName(e.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="esc-transport">Mode of transport</Label>
              <Input id="esc-transport" value={transportMode} maxLength={100} disabled={!canEdit} onChange={(e) => setTransportMode(e.target.value)} placeholder="School ambulance" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="esc-staff">Accompanying staff</Label>
              <Input id="esc-staff" value={accompanyingStaff} maxLength={200} disabled={!canEdit} onChange={(e) => setAccompanyingStaff(e.target.value)} />
            </div>
          </div>
          {canEdit && (
            <Button
              size="sm"
              disabled={pending}
              onClick={() =>
                startTransition(async () => {
                  const done = toastResult(
                    await saveIncidentEscalation({
                      id: incident.id,
                      location: location.trim(),
                      witnesses: witnesses.trim(),
                      hospital_name: hospitalName.trim(),
                      transport_mode: transportMode.trim(),
                      accompanying_staff: accompanyingStaff.trim(),
                    }),
                    'Escalation details saved.',
                  );
                  if (done) router.refresh();
                })
              }
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save
            </Button>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 p-4">
          <h3 className="font-semibold">Parent notification</h3>

          {incident.parents_informed ? (
            <p className="flex items-center gap-1 text-sm text-success-strong">
              <CheckCircle2 className="size-4" aria-hidden />
              Informed{incident.informed_on ? ` on ${formatDate(incident.informed_on)}` : ''}
            </p>
          ) : (
            <p className="text-sm text-warning-strong">Not yet informed.</p>
          )}

          {canEdit && (
            <div className="flex flex-wrap gap-2">
              {(['sms', 'whatsapp', 'email'] as const).map((channel) => (
                <Button
                  key={channel}
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      const result = await sendIncidentParentNotification({ incident_id: incident.id, channels: [channel] });
                      toastResult(
                        result,
                        result.ok ? result.data.outcomes.map((o) => o.detail).join(' ') : undefined,
                      );
                      if (result.ok) router.refresh();
                    })
                  }
                >
                  Notify via {channel.toUpperCase()}
                </Button>
              ))}
              {!incident.parents_informed && (
                <Button
                  size="sm"
                  variant="ghost"
                  disabled={pending}
                  onClick={() =>
                    startTransition(async () => {
                      const done = toastResult(
                        await markParentsInformed({ id: incident.id, informed_on: today }),
                        'Recorded — the family was told today.',
                      );
                      if (done) router.refresh();
                    })
                  }
                >
                  Mark informed manually
                </Button>
              )}
            </div>
          )}

          {incident.parent_ack_at ? (
            <p className="text-sm text-muted-foreground">
              Acknowledged {formatDateTime(incident.parent_ack_at)}
              {incident.parent_ack_note ? ` — ${incident.parent_ack_note}` : ''}
            </p>
          ) : (
            canEdit &&
            incident.parents_informed && (
              <div className="flex flex-wrap items-end gap-2">
                <div className="min-w-64 flex-1 space-y-1.5">
                  <Label htmlFor="ack-note">Record the parent&rsquo;s acknowledgement</Label>
                  <Input
                    id="ack-note"
                    value={ackNote}
                    maxLength={300}
                    onChange={(e) => setAckNote(e.target.value)}
                    placeholder="Mother confirmed by phone at 3:40pm"
                  />
                </div>
                <Button
                  size="sm"
                  disabled={pending || !ackNote.trim()}
                  onClick={() =>
                    startTransition(async () => {
                      const done = toastResult(
                        await acknowledgeIncidentNotification({ incident_id: incident.id, note: ackNote.trim() }),
                        'Acknowledgement recorded.',
                      );
                      if (done) {
                        setAckNote('');
                        router.refresh();
                      }
                    })
                  }
                >
                  Save
                </Button>
              </div>
            )
          )}
        </CardContent>
      </Card>

      <Card>
        <CardContent className="space-y-4 p-4">
          <div className="flex items-center justify-between">
            <h3 className="font-semibold">Follow-up</h3>
            {incident.status === 'resolved' && <Badge variant="outline">Closed</Badge>}
          </div>

          {followUps.length > 0 && (
            <ul className="space-y-2">
              {followUps.map((note) => (
                <li key={note.id} className="rounded-lg border border-border p-3 text-sm">
                  <p className="text-xs text-muted-foreground">{formatDate(note.noted_on)}</p>
                  <p>{note.note}</p>
                </li>
              ))}
            </ul>
          )}

          {canEditHealth && incident.status !== 'resolved' && (
            <div className="flex flex-wrap items-end gap-2">
              <div className="min-w-64 flex-1 space-y-1.5">
                <Label htmlFor="follow-up-note">Add a follow-up note</Label>
                <Textarea
                  id="follow-up-note"
                  rows={2}
                  maxLength={2000}
                  value={followUpNote}
                  onChange={(e) => setFollowUpNote(e.target.value)}
                  placeholder="The condition improved by the next morning, with no restriction on activity."
                />
              </div>
              <Button
                size="sm"
                disabled={pending || !followUpNote.trim()}
                onClick={() =>
                  startTransition(async () => {
                    const done = toastResult(
                      await addIncidentFollowUp({ incident_id: incident.id, noted_on: today, note: followUpNote.trim() }),
                      'Follow-up added.',
                    );
                    if (done) {
                      setFollowUpNote('');
                      router.refresh();
                    }
                  })
                }
              >
                <Plus className="size-4" aria-hidden />
                Add
              </Button>
            </div>
          )}

          {canEdit && incident.status !== 'resolved' && (
            <CloseIncident incidentId={incident.id} />
          )}
        </CardContent>
      </Card>
    </div>
  );
}

function CloseIncident({ incidentId }: { incidentId: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [resolution, setResolution] = useState('');
  const today = new Date().toISOString().slice(0, 10);

  return (
    <div className="space-y-2 border-t border-border pt-4">
      <Label htmlFor="close-resolution">Close this incident</Label>
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-64 flex-1 space-y-1.5">
          <Textarea
            id="close-resolution"
            rows={2}
            maxLength={1000}
            value={resolution}
            onChange={(e) => setResolution(e.target.value)}
            placeholder="Recovered fully, and back to normal activity from Monday."
          />
        </div>
        <Button
          size="sm"
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const done = toastResult(
                await resolveIncident({ id: incidentId, resolution, resolved_on: today }),
                'Closed.',
              );
              if (done) router.refresh();
            })
          }
        >
          {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
          Close
        </Button>
      </div>
    </div>
  );
}
