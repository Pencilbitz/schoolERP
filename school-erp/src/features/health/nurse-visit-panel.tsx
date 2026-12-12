'use client';

import { Loader2, Plus, Stethoscope, Trash2 } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { EmptyState } from '@/components/shared/states';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { removeNurseVisit, saveNurseVisit, type HealthStudent } from '@/features/health/actions';
import { StudentField } from '@/features/health/student-field';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { HealthMedicineRow, NurseVisitMedicineRow, NurseVisitRow } from '@/types/database';

const SEVERITY_LABEL: Record<NurseVisitRow['severity'], string> = {
  minor: 'Minor',
  moderate: 'Moderate',
  major: 'Major',
};

const SEVERITY_TONE: Record<NurseVisitRow['severity'], 'secondary' | 'warning' | 'destructive'> = {
  minor: 'secondary',
  moderate: 'warning',
  major: 'destructive',
};

/**
 * The nurse visit log — a same-day, walk-in register, distinct from the
 * scheduled `student_health_checkups` above it on this tab. See 0164.
 *
 * A `major` visit escalates into an incident automatically at the database
 * layer (`trg_nurse_visits_escalate`); this panel only shows the result —
 * a link to the incident — rather than deciding when to create one.
 */
export function NurseVisitPanel({
  studentId,
  visits,
  medicines,
  medicineLines,
  canEdit,
}: {
  studentId: string;
  visits: NurseVisitRow[];
  medicines: HealthMedicineRow[];
  medicineLines: NurseVisitMedicineRow[];
  canEdit: boolean;
}) {
  const medicineNameById = new Map(medicines.map((med) => [med.id, med.name]));

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Nurse visits</h3>
          <p className="text-xs text-muted-foreground">
            {visits.length === 0 ? 'No visits logged yet.' : `${visits.length} recorded, newest first.`}
          </p>
        </div>
        {canEdit && <VisitDialog studentId={studentId} medicines={medicines} />}
      </div>

      {visits.length === 0 ? (
        <EmptyState
          icon={Stethoscope}
          title="No nurse visits on file"
          description="Every walk-in to the nurse's room gets logged here, separately from a scheduled checkup."
        />
      ) : (
        <ul className="space-y-3">
          {visits.map((visit) => (
            <VisitCard
              key={visit.id}
              visit={visit}
              medicineNameById={medicineNameById}
              lines={medicineLines.filter((line) => line.nurse_visit_id === visit.id)}
              canEdit={canEdit}
            />
          ))}
        </ul>
      )}
    </section>
  );
}

function VisitCard({
  visit,
  medicineNameById,
  lines,
  canEdit,
}: {
  visit: NurseVisitRow;
  medicineNameById: Map<string, string>;
  lines: NurseVisitMedicineRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);

  const facts: { label: string; value: string | null }[] = [
    { label: 'Referred by', value: visit.referred_by },
    { label: 'Temperature', value: visit.temperature },
    { label: 'Pulse', value: visit.pulse != null ? `${visit.pulse}/min` : null },
    { label: 'BP', value: visit.bp },
  ].filter((fact) => fact.value);

  return (
    <li>
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <p className="font-medium">{formatDateTime(visit.visited_at)}</p>
            <Badge variant={SEVERITY_TONE[visit.severity]}>{SEVERITY_LABEL[visit.severity]}</Badge>
            {visit.incident_id && (
              <Link href={`/health/incidents/${visit.incident_id}`} className="text-xs underline">
                Escalated — view incident
              </Link>
            )}

            {canEdit && (
              <div className="ml-auto">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirming(true)}
                  aria-label={`Delete the visit of ${formatDateTime(visit.visited_at)}`}
                >
                  <Trash2 className="size-3.5" aria-hidden />
                </Button>
                <ConfirmDialog
                  open={confirming}
                  onOpenChange={setConfirming}
                  title="Delete this visit?"
                  description="It comes off the child's nurse visit history. Any medicine it drew from stock is returned."
                  confirmLabel="Delete"
                  destructive
                  onConfirm={async () => {
                    const done = toastResult(await removeNurseVisit(visit.id), 'Visit deleted.');
                    if (done) router.refresh();
                  }}
                />
              </div>
            )}
          </div>

          {visit.symptoms && <p className="text-sm">{visit.symptoms}</p>}

          {facts.length > 0 && (
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-3 lg:grid-cols-4 2xl:grid-fill-4">
              {facts.map((fact) => (
                <div key={fact.label} className="text-sm">
                  <dt className="text-xs text-muted-foreground">{fact.label}</dt>
                  <dd className="font-medium">{fact.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {visit.action_taken && (
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Action taken: </span>
              {visit.action_taken}
            </p>
          )}

          {lines.length > 0 && (
            <p className="text-sm text-muted-foreground">
              <span className="font-medium text-foreground">Medicine given: </span>
              {lines
                .map((line) => {
                  const name = medicineNameById.get(line.medicine_id) ?? 'Medicine';
                  return line.dosage ? `${name} (${line.dosage})` : name;
                })
                .join(', ')}
            </p>
          )}

          <p className="text-xs text-muted-foreground">
            {visit.rest_given ? 'Given rest. ' : ''}
            {visit.sent_back_to_class ? 'Sent back to class.' : 'Not sent back to class.'}
          </p>
        </CardContent>
      </Card>
    </li>
  );
}

interface MedicineLine {
  medicine_id: string;
  dosage: string;
  quantity: string;
}

/**
 * The one nurse-visit form, in both the places a visit gets written.
 *
 * `studentId` given — opened from a child's own file — and the form knows who
 * it is about. `studentId` omitted — opened from the clinic's Nurse Visits tab —
 * and the child becomes the first field. Same component, same action, same
 * validation: a visit logged at the clinic desk and a visit logged from the
 * record are the same row, not two nearly-identical forms that will drift.
 */
export function VisitDialog({
  studentId,
  medicines,
  trigger,
}: {
  studentId?: string;
  medicines: HealthMedicineRow[];
  /** Overrides the default outline button — the workspace wants a primary one. */
  trigger?: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [picked, setPicked] = useState<HealthStudent | null>(null);

  // Whoever the caller named wins; otherwise it is whoever was searched for.
  const targetId = studentId ?? picked?.id ?? null;

  const now = () => new Date().toISOString().slice(0, 16);
  const [visitedAt, setVisitedAt] = useState(now);
  const [referredBy, setReferredBy] = useState('');
  const [symptoms, setSymptoms] = useState('');
  const [temperature, setTemperature] = useState('');
  const [pulse, setPulse] = useState('');
  const [bp, setBp] = useState('');
  const [actionTaken, setActionTaken] = useState('');
  const [restGiven, setRestGiven] = useState(false);
  const [sentBack, setSentBack] = useState(true);
  const [severity, setSeverity] = useState<NurseVisitRow['severity']>('minor');
  const [lines, setLines] = useState<MedicineLine[]>([]);

  function reset() {
    setVisitedAt(now());
    setReferredBy('');
    setSymptoms('');
    setTemperature('');
    setPulse('');
    setBp('');
    setActionTaken('');
    setRestGiven(false);
    setSentBack(true);
    setSeverity('minor');
    setLines([]);
    setPicked(null);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        if (!next) reset();
      }}
    >
      <DialogTrigger asChild>
        {trigger ?? (
          <Button size="sm" variant="outline">
            <Plus className="size-4" aria-hidden />
            Log a visit
          </Button>
        )}
      </DialogTrigger>

      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Log a nurse visit</DialogTitle>
          <DialogDescription>
            A major visit creates a linked incident automatically once it is saved.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          {!studentId && <StudentField student={picked} onChange={setPicked} disabled={pending} />}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="visited-at">
                When<span className="text-destructive"> *</span>
              </Label>
              <Input
                id="visited-at"
                type="datetime-local"
                value={visitedAt}
                onChange={(event) => setVisitedAt(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="referred-by">Referred by</Label>
              <Input
                id="referred-by"
                value={referredBy}
                maxLength={120}
                placeholder="Self, or the teacher's name"
                onChange={(event) => setReferredBy(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="symptoms">Symptoms</Label>
            <Textarea
              id="symptoms"
              rows={2}
              maxLength={1000}
              value={symptoms}
              onChange={(event) => setSymptoms(event.target.value)}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="temperature">Temperature</Label>
              <Input
                id="temperature"
                value={temperature}
                maxLength={20}
                placeholder="99.2°F"
                onChange={(event) => setTemperature(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="pulse">Pulse (per minute)</Label>
              <Input
                id="pulse"
                type="number"
                min="1"
                max="299"
                value={pulse}
                onChange={(event) => setPulse(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="visit-bp">Blood pressure</Label>
              <Input
                id="visit-bp"
                value={bp}
                maxLength={20}
                placeholder="110/70"
                onChange={(event) => setBp(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="action-taken">Action taken</Label>
            <Textarea
              id="action-taken"
              rows={2}
              maxLength={1000}
              value={actionTaken}
              onChange={(event) => setActionTaken(event.target.value)}
              placeholder="First aid given; advised rest for 15 minutes."
            />
          </div>

          {medicines.length > 0 && (
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <Label>Medicine given</Label>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  onClick={() => setLines((prev) => [...prev, { medicine_id: '', dosage: '', quantity: '1' }])}
                >
                  <Plus className="size-3.5" aria-hidden />
                  Add
                </Button>
              </div>
              {lines.map((line, index) => (
                <div key={index} className="grid grid-cols-[1fr_auto_auto_auto] items-end gap-2">
                  <Select
                    value={line.medicine_id}
                    onValueChange={(value) =>
                      setLines((prev) => prev.map((l, i) => (i === index ? { ...l, medicine_id: value } : l)))
                    }
                  >
                    <SelectTrigger size="sm">
                      <SelectValue placeholder="Medicine" />
                    </SelectTrigger>
                    <SelectContent>
                      {medicines.map((med) => (
                        <SelectItem key={med.id} value={med.id}>
                          {med.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  <Input
                    className="w-28"
                    placeholder="Dosage"
                    value={line.dosage}
                    onChange={(event) =>
                      setLines((prev) =>
                        prev.map((l, i) => (i === index ? { ...l, dosage: event.target.value } : l)),
                      )
                    }
                  />
                  <Input
                    className="w-20"
                    type="number"
                    min="0.5"
                    step="0.5"
                    value={line.quantity}
                    onChange={(event) =>
                      setLines((prev) =>
                        prev.map((l, i) => (i === index ? { ...l, quantity: event.target.value } : l)),
                      )
                    }
                  />
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setLines((prev) => prev.filter((_, i) => i !== index))}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                  </Button>
                </div>
              ))}
            </div>
          )}

          <div className="grid gap-4 sm:grid-cols-3 2xl:grid-fill-3">
            <div className="space-y-1.5">
              <Label>Severity</Label>
              <Select value={severity} onValueChange={(value) => setSeverity(value as NurseVisitRow['severity'])}>
                <SelectTrigger>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="minor">Minor</SelectItem>
                  <SelectItem value="moderate">Moderate</SelectItem>
                  <SelectItem value="major">Major — creates an incident</SelectItem>
                </SelectContent>
              </Select>
            </div>
            <label className="flex items-center gap-2 self-end text-sm">
              <input type="checkbox" checked={restGiven} onChange={(event) => setRestGiven(event.target.checked)} />
              Rest given
            </label>
            <label className="flex items-center gap-2 self-end text-sm">
              <input type="checkbox" checked={sentBack} onChange={(event) => setSentBack(event.target.checked)} />
              Sent back to class
            </label>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || !visitedAt || !targetId}
            onClick={() =>
              startTransition(async () => {
                if (!targetId) return;
                const result = await saveNurseVisit({
                  student_id: targetId,
                  visited_at: new Date(visitedAt).toISOString(),
                  referred_by: referredBy.trim(),
                  symptoms: symptoms.trim(),
                  temperature: temperature.trim(),
                  pulse,
                  bp: bp.trim(),
                  action_taken: actionTaken.trim(),
                  rest_given: restGiven,
                  sent_back_to_class: sentBack,
                  severity,
                  medicines: lines
                    .filter((line) => line.medicine_id)
                    .map((line) => ({ medicine_id: line.medicine_id, dosage: line.dosage.trim(), quantity: line.quantity })),
                });
                const done = toastResult(
                  result,
                  result.ok && result.data.incidentId
                    ? result.data.parentNotified
                      ? 'Visit logged — an incident was created and the family notified automatically.'
                      : 'Visit logged — an incident was created automatically. The family could not be reached (check messaging setup).'
                    : 'Visit logged.',
                );
                if (done) {
                  setOpen(false);
                  reset();
                  router.refresh();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save visit
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
