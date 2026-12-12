'use client';

import { HeartPulse, Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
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
import { saveStudentMedicalFacts, type HealthStudent } from '@/features/health/actions';
import { MEDICAL_FIELDS } from '@/features/health/medical-facts';
import { StudentField } from '@/features/health/student-field';
import { BLOOD_GROUP_OPTIONS } from '@/features/students/fields';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';

/** Radix Select cannot hold an empty string, so "not asked" needs a token. */
const UNSET = '__unset__';

/**
 * The child's standing medical facts, editable from the clinic.
 *
 * ── Why this exists ─────────────────────────────────────────────────────────
 * Every health screen showed these facts and then said "change them on the
 * Record tab". The Record tab is a sixty-field form belonging to the office,
 * and the person who actually learns that a child carries an inhaler is the
 * nurse, at the moment they are told. A read-only fact with its edit door on
 * another screen is a fact that stops being kept up to date.
 *
 * ── Why the inputs are not written out here ─────────────────────────────────
 * `MEDICAL_FIELDS` is the Medical section of `STUDENT_DETAIL_SECTIONS` — the
 * same declaration the student Record tab and the admission form render. The
 * eleven inputs below are generated from it, so this dialog cannot ask a
 * different set of questions, spell a label differently, or miss a field a
 * school adds later. That is the whole point: one set of answers, two doors.
 *
 * `initial` is what the record already holds. Passing it means opening this on
 * a child who has answers shows them, so the reader is editing a record rather
 * than being handed a blank form that will wipe one.
 */
export function MedicalDetailsDialog({
  student,
  initialBloodGroup,
  initial,
  lastMeasurement,
  trigger,
  onSaved,
}: {
  /** Omit to make the child the first field — the clinic's way in. */
  student?: { id: string; name: string } | null;
  initialBloodGroup?: string | null;
  /** The `details` values already on the record, keyed as the section declares. */
  initial?: Record<string, string | null | undefined>;
  /**
   * The most recent measurement on file, shown as a hint under the boxes.
   *
   * Shown rather than pre-filled, deliberately: a height is true on a date, so
   * pre-filling March's figure into today's form and pressing Save would record
   * a measurement nobody took. The hint answers "has this child been measured
   * lately" without putting last term's number into this term's row.
   */
  lastMeasurement?: { heightCm: number | null; weightKg: number | null; measuredOn: string } | null;
  trigger?: ReactNode;
  onSaved?: () => void;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [picked, setPicked] = useState<HealthStudent | null>(null);

  const [bloodGroup, setBloodGroup] = useState(initialBloodGroup ?? '');
  const today = new Date().toISOString().slice(0, 10);
  const [height, setHeight] = useState('');
  const [weight, setWeight] = useState('');
  const [measuredOn, setMeasuredOn] = useState(today);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(MEDICAL_FIELDS.map((field) => [field.key, initial?.[field.key] ?? ''])),
  );

  const targetId = student?.id ?? picked?.id ?? null;

  function reset() {
    setPicked(null);
    setBloodGroup(initialBloodGroup ?? '');
    setHeight('');
    setWeight('');
    setMeasuredOn(today);
    setValues(Object.fromEntries(MEDICAL_FIELDS.map((field) => [field.key, initial?.[field.key] ?? ''])));
  }

  /*
   * Opened without a named child, the form starts empty and would overwrite
   * whatever the record holds with blanks. So a search only sets who — the
   * answers stay the reader's to type, and the action writes only the keys it
   * is sent. Clearing a box is still a real edit; not touching one is not.
   */
  const editingKnownChild = Boolean(student);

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
            <HeartPulse className="size-4" aria-hidden />
            Health details
          </Button>
        )}
      </DialogTrigger>

      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {student ? `Health details — ${student.name}` : 'Health details'}
          </DialogTitle>
          <DialogDescription>
            Blood group, height, weight, and the standing facts somebody needs at once
            without reading a history. The same answers the student&rsquo;s Record tab holds.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          {!editingKnownChild && (
            <>
              <StudentField student={picked} onChange={setPicked} disabled={pending} />
              {picked && (
                <p className="rounded-md border border-warning/40 bg-warning-subtle/40 px-3 py-2 text-xs text-warning-foreground">
                  Anything left blank below is saved as blank. Open this child&rsquo;s Health tab
                  instead if you only mean to change one answer.
                </p>
              )}
            </>
          )}

          {/* Blood group, height and weight first, because they are what a
              school means by "the health details" and what everything else on
              this form is asked around. */}
          <div className="grid gap-4 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="medical-blood-group">Blood group</Label>
              <Select
                value={bloodGroup || UNSET}
                onValueChange={(value) => setBloodGroup(value === UNSET ? '' : value)}
              >
                <SelectTrigger id="medical-blood-group" className="w-full">
                  <SelectValue placeholder="Not asked" />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={UNSET}>Not asked</SelectItem>
                  {BLOOD_GROUP_OPTIONS.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="medical-height">Height (cm)</Label>
              <Input
                id="medical-height"
                type="number"
                step="0.1"
                min="1"
                max="299"
                value={height}
                onChange={(event) => setHeight(event.target.value)}
              />
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="medical-weight">Weight (kg)</Label>
              <Input
                id="medical-weight"
                type="number"
                step="0.1"
                min="1"
                max="499"
                value={weight}
                onChange={(event) => setWeight(event.target.value)}
              />
            </div>
          </div>

          {(height || weight) && (
            <div className="grid gap-4 sm:grid-cols-3">
              <div className="space-y-1.5">
                <Label htmlFor="medical-measured-on">Measured on</Label>
                <Input
                  id="medical-measured-on"
                  type="date"
                  value={measuredOn}
                  onChange={(event) => setMeasuredOn(event.target.value)}
                />
              </div>
              <p className="self-end pb-2 text-xs text-muted-foreground sm:col-span-2">
                Saved to the checkup register for that date, not onto the record. A height is
                true on a day, and keeping the date is what makes the growth
                series work. Measuring twice on one date updates that
                day&rsquo;s figures instead of adding a second row.
              </p>
            </div>
          )}

          {lastMeasurement && (lastMeasurement.heightCm != null || lastMeasurement.weightKg != null) && (
            <p className="text-xs text-muted-foreground">
              Last measured {formatDate(lastMeasurement.measuredOn)} —{' '}
              {lastMeasurement.heightCm ?? '—'} cm / {lastMeasurement.weightKg ?? '—'} kg. Leave the
              boxes empty to keep that as the latest.
            </p>
          )}

          <div className="grid gap-4 sm:grid-cols-2">
            {MEDICAL_FIELDS.map((field) => {
              const id = `medical-${field.key}`;
              const value = values[field.key] ?? '';
              const set = (next: string) => setValues((prev) => ({ ...prev, [field.key]: next }));

              return (
                <div
                  key={field.key}
                  className={`space-y-1.5 ${field.wide || field.type === 'multiline' ? 'sm:col-span-2' : ''}`}
                >
                  <Label htmlFor={id}>{field.label}</Label>

                  {field.type === 'multiline' ? (
                    <Textarea
                      id={id}
                      rows={2}
                      maxLength={2000}
                      value={value}
                      placeholder={field.placeholder}
                      onChange={(event) => set(event.target.value)}
                    />
                  ) : field.type === 'select' ? (
                    <Select value={value || UNSET} onValueChange={(next) => set(next === UNSET ? '' : next)}>
                      <SelectTrigger id={id} className="w-full">
                        <SelectValue placeholder="Not asked" />
                      </SelectTrigger>
                      <SelectContent>
                        {/* "Not asked" is a real third answer here, and the one
                            an unfilled form should keep saying. */}
                        <SelectItem value={UNSET}>Not asked</SelectItem>
                        {(field.options ?? []).map((option) => (
                          <SelectItem key={option.value} value={option.value}>
                            {option.label}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  ) : (
                    <Input
                      id={id}
                      type={field.type === 'tel' ? 'tel' : 'text'}
                      maxLength={500}
                      value={value}
                      placeholder={field.placeholder}
                      onChange={(event) => set(event.target.value)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || !targetId}
            onClick={() =>
              startTransition(async () => {
                if (!targetId) return;
                const done = toastResult(
                  await saveStudentMedicalFacts({
                    student_id: targetId,
                    blood_group: bloodGroup,
                    details: values,
                    height_cm: height,
                    weight_kg: weight,
                    measured_on: measuredOn,
                  }),
                  'Health details saved.',
                );
                if (done !== undefined) {
                  setOpen(false);
                  reset();
                  onSaved?.();
                  router.refresh();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save details
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
