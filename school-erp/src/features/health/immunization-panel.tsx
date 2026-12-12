'use client';

import { Loader2, Plus, Syringe, Trash2 } from '@/components/icon-set';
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
import { removeImmunization, saveImmunization, type HealthStudent } from '@/features/health/actions';
import { StudentField } from '@/features/health/student-field';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import type { ImmunizationScheduleRow, StudentImmunizationRow } from '@/types/database';

/**
 * A child's vaccination history, checked against the school's configurable
 * `immunization_schedule` master. See 0164 and §2.3/§5 of the PDF spec.
 */
export function ImmunizationPanel({
  studentId,
  records,
  scheduleOptions,
  canEdit,
}: {
  studentId: string;
  records: StudentImmunizationRow[];
  scheduleOptions: ImmunizationScheduleRow[];
  canEdit: boolean;
}) {
  const today = new Date().toISOString().slice(0, 10);

  return (
    <section>
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="font-semibold">Immunisations</h3>
          <p className="text-xs text-muted-foreground">
            {records.length === 0 ? 'Nothing recorded yet.' : `${records.length} recorded.`}
          </p>
        </div>
        {canEdit && <ImmunizationDialog studentId={studentId} scheduleOptions={scheduleOptions} />}
      </div>

      {records.length === 0 ? (
        <EmptyState
          icon={Syringe}
          title="No immunisations on file"
          description="Record each vaccine given, with its next due date if there is one, and it feeds the Immunisation Due Report school-wide."
        />
      ) : (
        <ul className="space-y-3">
          {records.map((record) => (
            <li key={record.id}>
              <Card>
                <CardContent className="flex flex-wrap items-center gap-3 p-4">
                  <div className="flex-1">
                    <p className="font-medium">{record.vaccine_name}</p>
                    <p className="text-xs text-muted-foreground">
                      Given {formatDate(record.date_given)}
                      {record.notes ? ` — ${record.notes}` : ''}
                    </p>
                  </div>
                  {record.next_due_date && (
                    <Badge variant={record.next_due_date < today ? 'destructive' : 'secondary'}>
                      Next dose {formatDate(record.next_due_date)}
                    </Badge>
                  )}
                  {canEdit && <RemoveButton id={record.id} vaccineName={record.vaccine_name} />}
                </CardContent>
              </Card>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function RemoveButton({ id, vaccineName }: { id: string; vaccineName: string }) {
  const router = useRouter();
  const [confirming, setConfirming] = useState(false);

  return (
    <>
      <Button size="sm" variant="ghost" onClick={() => setConfirming(true)} aria-label={`Delete ${vaccineName}`}>
        <Trash2 className="size-3.5" aria-hidden />
      </Button>
      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Delete this record?"
        description="It comes off the child's immunisation history."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          const done = toastResult(await removeImmunization(id), 'Immunisation record deleted.');
          if (done !== undefined) router.refresh();
        }}
      />
    </>
  );
}

/**
 * The one vaccine form, in both the places a vaccine gets recorded.
 *
 * `studentId` given — opened from a child's own file. Omitted — opened from the
 * Health workspace's Immunizations tab, which is where somebody works through a
 * vaccination drive one child at a time. Same component, same action; the child
 * is an input rather than an assumption.
 */
export function ImmunizationDialog({
  studentId,
  scheduleOptions,
  trigger,
}: {
  studentId?: string;
  scheduleOptions: ImmunizationScheduleRow[];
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
  const [scheduleId, setScheduleId] = useState<string>('');
  const [vaccineName, setVaccineName] = useState('');
  const [dateGiven, setDateGiven] = useState(today);
  const [nextDueDate, setNextDueDate] = useState('');
  const [notes, setNotes] = useState('');

  function reset() {
    setScheduleId('');
    setVaccineName('');
    setDateGiven(today);
    setNextDueDate('');
    setNotes('');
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
            Record a vaccine
          </Button>
        )}
      </DialogTrigger>

      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record a vaccine</DialogTitle>
          <DialogDescription>
            Choose one from the school&rsquo;s schedule, or type a name for a one-off vaccine.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4">
          {!studentId && <StudentField student={picked} onChange={setPicked} disabled={pending} />}

          {scheduleOptions.length > 0 && (
            <div className="space-y-1.5">
              <Label>From the schedule</Label>
              <Select
                value={scheduleId}
                onValueChange={(value) => {
                  setScheduleId(value);
                  const match = scheduleOptions.find((option) => option.id === value);
                  if (match) setVaccineName(match.vaccine_name);
                }}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose a vaccine (optional)" />
                </SelectTrigger>
                <SelectContent>
                  {scheduleOptions.map((option) => (
                    <SelectItem key={option.id} value={option.id}>
                      {option.vaccine_name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="vaccine-name">
              Vaccine name<span className="text-destructive"> *</span>
            </Label>
            <Input
              id="vaccine-name"
              value={vaccineName}
              maxLength={160}
              onChange={(event) => setVaccineName(event.target.value)}
            />
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="date-given">
                Date given<span className="text-destructive"> *</span>
              </Label>
              <Input id="date-given" type="date" value={dateGiven} onChange={(event) => setDateGiven(event.target.value)} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="next-due">Next due date</Label>
              <Input
                id="next-due"
                type="date"
                value={nextDueDate}
                onChange={(event) => setNextDueDate(event.target.value)}
              />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="immunization-notes">Notes</Label>
            <Textarea
              id="immunization-notes"
              rows={2}
              maxLength={1000}
              value={notes}
              onChange={(event) => setNotes(event.target.value)}
            />
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || !vaccineName.trim() || !dateGiven || !targetId}
            onClick={() =>
              startTransition(async () => {
                if (!targetId) return;
                const done = toastResult(
                  await saveImmunization({
                    student_id: targetId,
                    schedule_id: scheduleId || null,
                    vaccine_name: vaccineName.trim(),
                    date_given: dateGiven,
                    next_due_date: nextDueDate,
                    notes: notes.trim(),
                  }),
                  'Immunisation recorded.',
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
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
