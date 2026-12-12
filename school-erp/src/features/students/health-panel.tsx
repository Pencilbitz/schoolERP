'use client';

import { AlertTriangle, HeartPulse, Loader2, Pencil, Plus, Trash2 } from '@/components/icon-set';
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
import { Textarea } from '@/components/ui/textarea';
import type { HealthStudent } from '@/features/health/actions';
import { MedicalDetailsDialog } from '@/features/health/medical-details-dialog';
import type { MedicalFact } from '@/features/health/medical-facts';
import { StudentField } from '@/features/health/student-field';
import { removeHealthCheckup, saveHealthCheckup } from '@/features/students/file-actions';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { StudentHealthCheckupRow } from '@/types/database';

/**
 * Body mass index, to one decimal.
 *
 * Shown beside the measurements rather than stored, because it is arithmetic
 * on two columns that are already there: a stored copy is a third number that
 * can disagree with the two it came from.
 *
 * No interpretation is offered — no "underweight", no colour. Child BMI is
 * read against age-and-sex percentile charts that this product does not carry,
 * and a school telling a parent their eight-year-old is obese on the strength
 * of an adult threshold would be doing harm with confidence.
 */
function bmi(heightCm: number | null, weightKg: number | null): string | null {
  if (!heightCm || !weightKg || heightCm <= 0) return null;
  const metres = heightCm / 100;
  return (weightKg / (metres * metres)).toFixed(1);
}

/**
 * The health register.
 *
 * ── Why a log and not more fields on the record ─────────────────────────────
 * The record carries allergies, conditions and the family doctor, and those
 * are the standing facts — what somebody needs at once in an emergency without
 * reading a history.
 *
 * Height and weight used to sit there too, which was the mistake this register
 * was built to correct and did not, until 0116 moved them here. They are
 * measurements, not standing facts.
 *
 * A checkup is different in kind. A height is true on a date, and the question
 * a school is actually asked — by a parent, by a visiting doctor, by anybody
 * wondering whether a child is growing — is not "how tall are they" but "how
 * have they changed". Overwriting a column answers that question by destroying
 * the evidence for it.
 */
export function StudentHealthPanel({
  studentId,
  studentName,
  checkups,
  standing,
  canEdit,
  canEditRecord,
}: {
  studentId: string;
  /** Only for the edit dialog's title — the panel itself never shows it. */
  studentName: string;
  checkups: StudentHealthCheckupRow[];
  /**
   * The standing facts from the record — blood group, allergies, the doctor.
   *
   * Read with `readMedicalFacts()` so the labels here are the ones the Record
   * tab and the admission form print, rather than a third spelling of the same
   * questions. See `features/health/medical-facts.ts`.
   */
  standing: MedicalFact[];
  canEdit: boolean;
  /**
   * The standing facts live on the `students` row, which RLS gates on the
   * `students` resource — not on `health`. A nurse holding only the
   * confidential health grant can read them and cannot change them, so the
   * edit door is hidden rather than shown and refused.
   */
  canEditRecord?: boolean;
}) {
  const known = standing.filter((fact) => fact.value);
  // The three that change what a first-aider does, lifted out of the list. They
  // are the reason anybody opens this tab in a hurry, and hunting for "O+"
  // among eleven evenly-weighted rows is not reading, it is searching.
  const critical = known.filter((fact) => fact.critical);
  const rest = known.filter((fact) => !fact.critical);

  // What the record already holds, so the dialog opens on the answers rather
  // than on a blank form that would overwrite them.
  const currentBloodGroup = standing.find((fact) => fact.key === 'blood_group')?.value ?? null;
  const currentDetails = Object.fromEntries(
    standing.filter((fact) => fact.key !== 'blood_group').map((fact) => [fact.key, fact.value ?? '']),
  );

  // `checkups` arrives newest-first, so the head is the latest measurement.
  const latest = checkups[0] ?? null;

  const editDetails = canEditRecord ? (
    <MedicalDetailsDialog
      student={{ id: studentId, name: studentName }}
      initialBloodGroup={currentBloodGroup}
      initial={currentDetails}
      lastMeasurement={
        latest
          ? { heightCm: latest.height_cm, weightKg: latest.weight_kg, measuredOn: latest.checked_on }
          : null
      }
      trigger={
        <Button size="sm" variant="outline">
          <Pencil className="size-3.5" aria-hidden />
          Edit details
        </Button>
      }
    />
  ) : null;

  return (
    <div className="space-y-6">
      {critical.length > 0 && (
        <section className="rounded-lg border border-warning/40 bg-warning-subtle/40 p-4">
          <div className="flex flex-wrap items-center gap-2">
            <AlertTriangle className="size-4 text-warning-strong" aria-hidden />
            <h3 className="text-sm font-semibold">Before treating this child</h3>
            <div className="ml-auto">{editDetails}</div>
          </div>
          <dl className="mt-3 grid gap-x-8 gap-y-3 sm:grid-cols-3">
            {critical.map((fact) => (
              <div key={fact.key} className="text-sm">
                <dt className="text-xs text-muted-foreground">{fact.label}</dt>
                <dd className="font-medium">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {rest.length > 0 && (
        <section className="rounded-lg border border-border p-4">
          <div className="flex flex-wrap items-center gap-2">
            <div>
              <h3 className="text-sm font-semibold">Standing facts</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                From the record, not from a checkup. These are the same answers the Record tab holds.
              </p>
            </div>
            {critical.length === 0 && <div className="ml-auto">{editDetails}</div>}
          </div>
          <dl className="mt-3 grid gap-x-8 gap-y-2 sm:grid-cols-2 lg:grid-cols-3">
            {rest.map((fact) => (
              <div key={fact.key} className="text-sm">
                <dt className="text-xs text-muted-foreground">{fact.label}</dt>
                <dd className="font-medium">{fact.value}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}

      {known.length === 0 && (
        <section className="rounded-lg border border-dashed border-border p-4">
          <div className="flex flex-wrap items-center gap-3">
            <div>
              <h3 className="text-sm font-semibold">No standing facts recorded</h3>
              <p className="mt-0.5 text-xs text-muted-foreground">
                No blood group, allergy or condition has been answered for this child. A blank
                box is not the same as &ldquo;none&rdquo; — it is a question nobody has asked.
              </p>
            </div>
            <div className="ml-auto">{editDetails}</div>
          </div>
        </section>
      )}

      <section>
        <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="font-semibold">Checkups</h3>
            <p className="text-xs text-muted-foreground">
              {checkups.length === 0
                ? 'Nothing recorded yet.'
                : `${checkups.length} recorded, newest first.`}
            </p>
          </div>
          {canEdit && <CheckupDialog studentId={studentId} />}
        </div>

        {checkups.length === 0 ? (
          <EmptyState
            icon={HeartPulse}
            title="No checkups on file"
            description="Record the school medical, the dental camp or a vision test, so the child's measurements build up as a series instead of one number that keeps getting overwritten."
          />
        ) : (
          <ul className="space-y-3">
            {checkups.map((checkup, index) => (
              <CheckupCard
                key={checkup.id}
                checkup={checkup}
                previous={checkups[index + 1] ?? null}
                canEdit={canEdit}
              />
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}

function CheckupCard({
  checkup,
  previous,
  canEdit,
}: {
  checkup: StudentHealthCheckupRow;
  /** The one before it in time, so growth can be stated rather than inferred. */
  previous: StudentHealthCheckupRow | null;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);

  const index = bmi(checkup.height_cm, checkup.weight_kg);
  const grew =
    checkup.height_cm != null && previous?.height_cm != null
      ? Math.round((checkup.height_cm - previous.height_cm) * 10) / 10
      : null;

  const facts: { label: string; value: string | null }[] = [
    { label: 'Height', value: checkup.height_cm != null ? `${checkup.height_cm} cm` : null },
    { label: 'Weight', value: checkup.weight_kg != null ? `${checkup.weight_kg} kg` : null },
    { label: 'BMI', value: index },
    { label: 'Vision (L)', value: checkup.vision_left },
    { label: 'Vision (R)', value: checkup.vision_right },
    { label: 'Hearing (L)', value: checkup.hearing_left },
    { label: 'Hearing (R)', value: checkup.hearing_right },
    { label: 'Corrective aid', value: [checkup.uses_glasses && 'Glasses', checkup.uses_hearing_aid && 'Hearing aid'].filter(Boolean).join(', ') || null },
    { label: 'Dental', value: checkup.dental },
    { label: 'ENT', value: checkup.ear_nose_throat },
    { label: 'Blood pressure', value: checkup.bp },
    { label: 'Pulse', value: checkup.pulse != null ? `${checkup.pulse}/min` : null },
  ].filter((fact) => fact.value);

  return (
    <li>
      <Card>
        <CardContent className="space-y-3 p-4">
          <div className="flex flex-wrap items-center gap-3">
            <p className="font-medium">{formatDate(checkup.checked_on)}</p>
            {grew !== null && grew !== 0 && (
              <Badge variant="secondary">
                {grew > 0 ? `+${grew}` : grew} cm since the last checkup
              </Badge>
            )}
            {checkup.examined_by && (
              <span className="text-xs text-muted-foreground">
                Examined by {checkup.examined_by}
              </span>
            )}

            {canEdit && (
              <div className="ml-auto">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setConfirming(true)}
                  aria-label={`Delete the checkup of ${formatDate(checkup.checked_on)}`}
                >
                  <Trash2 className="size-3.5" aria-hidden />
                </Button>
                <ConfirmDialog
                  open={confirming}
                  onOpenChange={setConfirming}
                  title="Delete this checkup?"
                  description="It goes off the child's health history. Anything measured on that day is lost with it."
                  confirmLabel="Delete"
                  destructive
                  onConfirm={async () => {
                    const done = toastResult(
                      await removeHealthCheckup(checkup.id),
                      'Checkup deleted.',
                    );
                    if (done) router.refresh();
                  }}
                />
              </div>
            )}
          </div>

          {facts.length > 0 && (
            <dl className="grid gap-x-6 gap-y-2 sm:grid-cols-3 2xl:grid-fill-3 lg:grid-cols-5">
              {facts.map((fact) => (
                <div key={fact.label} className="text-sm">
                  <dt className="text-xs text-muted-foreground">{fact.label}</dt>
                  <dd className="font-medium">{fact.value}</dd>
                </div>
              ))}
            </dl>
          )}

          {checkup.remarks && <p className="text-sm text-muted-foreground">{checkup.remarks}</p>}
        </CardContent>
      </Card>
    </li>
  );
}

/**
 * The one checkup form, in both the places a checkup gets recorded.
 *
 * `studentId` given — opened from a child's own file. Omitted — opened from the
 * Health workspace, where a school medical or a dental camp is written for one
 * child after another and nobody wants to walk back out to the student list
 * between each. Same component, same action; the child is an input rather than
 * an assumption. See `features/health/student-field.tsx`.
 */
export function CheckupDialog({
  studentId,
  trigger,
}: {
  studentId?: string;
  /** Overrides the default outline button — the workspace wants a primary one. */
  trigger?: React.ReactNode;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [picked, setPicked] = useState<HealthStudent | null>(null);

  // Whoever the caller named wins; otherwise it is whoever was searched for.
  const targetId = studentId ?? picked?.id ?? null;

  const today = new Date().toISOString().slice(0, 10);
  const [checkedOn, setCheckedOn] = useState(today);
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [visionLeft, setVisionLeft] = useState('');
  const [visionRight, setVisionRight] = useState('');
  const [hearingLeft, setHearingLeft] = useState('');
  const [hearingRight, setHearingRight] = useState('');
  const [usesGlasses, setUsesGlasses] = useState(false);
  const [usesHearingAid, setUsesHearingAid] = useState(false);
  const [dental, setDental] = useState('');
  const [ent, setEnt] = useState('');
  const [bp, setBp] = useState('');
  const [pulse, setPulse] = useState('');
  const [examinedBy, setExaminedBy] = useState('');
  const [remarks, setRemarks] = useState('');

  function reset() {
    setCheckedOn(today);
    setHeight('');
    setWeight('');
    setVisionLeft('');
    setVisionRight('');
    setHearingLeft('');
    setHearingRight('');
    setUsesGlasses(false);
    setUsesHearingAid(false);
    setDental('');
    setEnt('');
    setBp('');
    setPulse('');
    setExaminedBy('');
    setRemarks('');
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
            Record a checkup
          </Button>
        )}
      </DialogTrigger>

      <DialogContent className="max-h-[85vh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Record a checkup</DialogTitle>
          <DialogDescription>
            Everything except the date is optional. A dental camp records teeth and
            nothing else, and should not have to invent a pulse to be saved.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          {!studentId && <StudentField student={picked} onChange={setPicked} disabled={pending} />}

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="checked-on">
                Date<span className="text-destructive"> *</span>
              </Label>
              <Input
                id="checked-on"
                type="date"
                value={checkedOn}
                onChange={(event) => setCheckedOn(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="examined-by">Examined by</Label>
              <Input
                id="examined-by"
                value={examinedBy}
                maxLength={120}
                onChange={(event) => setExaminedBy(event.target.value)}
                placeholder="Dr Meera Rao"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="height-cm">Height (cm)</Label>
              <Input
                id="height-cm"
                type="number"
                step="0.1"
                min="1"
                max="299"
                value={height}
                onChange={(event) => setHeight(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="weight-kg">Weight (kg)</Label>
              <Input
                id="weight-kg"
                type="number"
                step="0.1"
                min="1"
                max="499"
                value={weight}
                onChange={(event) => setWeight(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="vision-left">Vision (left)</Label>
              <Input
                id="vision-left"
                value={visionLeft}
                maxLength={40}
                onChange={(event) => setVisionLeft(event.target.value)}
                placeholder="6/6"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="vision-right">Vision (right)</Label>
              <Input
                id="vision-right"
                value={visionRight}
                maxLength={40}
                onChange={(event) => setVisionRight(event.target.value)}
                placeholder="6/9 with glasses"
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="hearing-left">Hearing (left)</Label>
              <Input
                id="hearing-left"
                value={hearingLeft}
                maxLength={40}
                onChange={(event) => setHearingLeft(event.target.value)}
                placeholder="Normal"
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="hearing-right">Hearing (right)</Label>
              <Input
                id="hearing-right"
                value={hearingRight}
                maxLength={40}
                onChange={(event) => setHearingRight(event.target.value)}
                placeholder="Normal"
              />
            </div>
          </div>

          <div className="flex flex-wrap gap-4">
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={usesGlasses}
                onChange={(event) => setUsesGlasses(event.target.checked)}
              />
              Uses glasses
            </label>
            <label className="flex items-center gap-2 text-sm">
              <input
                type="checkbox"
                checked={usesHearingAid}
                onChange={(event) => setUsesHearingAid(event.target.checked)}
              />
              Uses a hearing aid
            </label>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="dental">Dental</Label>
              <Input
                id="dental"
                value={dental}
                maxLength={120}
                onChange={(event) => setDental(event.target.value)}
              />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="ent">Ear, nose and throat</Label>
              <Input
                id="ent"
                value={ent}
                maxLength={120}
                onChange={(event) => setEnt(event.target.value)}
              />
            </div>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="bp">Blood pressure</Label>
              <Input
                id="bp"
                value={bp}
                maxLength={20}
                onChange={(event) => setBp(event.target.value)}
                placeholder="110/70"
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
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="health-remarks">Remarks</Label>
            <Textarea
              id="health-remarks"
              rows={3}
              maxLength={500}
              value={remarks}
              onChange={(event) => setRemarks(event.target.value)}
              placeholder="Advised spectacles; parents informed at the camp."
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || !checkedOn || !targetId}
            onClick={() =>
              startTransition(async () => {
                if (!targetId) return;
                const done = toastResult(
                  await saveHealthCheckup({
                    student_id: targetId,
                    checked_on: checkedOn,
                    height_cm: height,
                    weight_kg: weight,
                    vision_left: visionLeft.trim(),
                    vision_right: visionRight.trim(),
                    hearing_left: hearingLeft.trim(),
                    hearing_right: hearingRight.trim(),
                    uses_glasses: usesGlasses,
                    uses_hearing_aid: usesHearingAid,
                    dental: dental.trim(),
                    ear_nose_throat: ent.trim(),
                    bp: bp.trim(),
                    pulse,
                    remarks: remarks.trim(),
                    examined_by: examinedBy.trim(),
                  }),
                  'Checkup recorded.',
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
            Save checkup
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
