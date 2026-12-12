'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useEffect } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { addManualPunch } from '@/features/attendance/staff-actions';
import { manualPunchSchema, type ManualPunchInput } from '@/features/attendance/schema';
import { handleActionResult } from '@/lib/forms';

/**
 * A punch keyed by hand — for a teacher or for a child.
 *
 * ── Why one dialog and not two ─────────────────────────────────────────────
 * The two punch tables were deliberately shaped alike in 0086 so that recording
 * a correction would not need two implementations that drift. A second copy of
 * this form is how the staff side ends up requiring a reason and the student
 * side quietly stops, six months from now, because somebody fixed one of them.
 *
 * ── Why a punch and not a status ───────────────────────────────────────────
 * Both registers already let the office state a status. This is for the other
 * case: somebody who genuinely WAS here on a day the terminal missed. A status
 * says what the office concluded; a punch says the person was at this place at
 * this time, carries an author and a required reason, and sits in the same
 * append-only table as the hardware's own claims — where it can be read back
 * beside them rather than replacing them.
 */
export function ManualPunchDialog({
  subject,
  person,
  date,
  onSaved,
  onOpenChange,
}: {
  subject: 'staff' | 'student';
  /** Null closes the dialog — the person being corrected IS the open state. */
  person: { id: string; name: string } | null;
  /** The day being looked at, so a correction cannot land on today by accident. */
  date: string;
  onSaved: () => void;
  onOpenChange: (open: boolean) => void;
}) {
  const form = useForm<ManualPunchInput>({
    resolver: zodResolver(manualPunchSchema),
    defaultValues: { subject, person_id: '', punched_at: '', punch_type: 'in', note: '' },
  });

  /**
   * Reset when the dialog opens on somebody new.
   *
   * In an effect rather than in the click handler because both callers open it
   * from a row, and a handler that forgot to reset would carry the previous
   * person's reason onto the next correction — filing a note about the gate
   * terminal against a child it had nothing to do with.
   */
  useEffect(() => {
    if (!person) return;
    form.reset({
      subject,
      person_id: person.id,
      punched_at: `${date}T09:00`,
      // The staff form's default and, since that field is not rendered
      // for a child, the student form's only value.
      punch_type: 'in',
      note: '',
    });
  }, [person, subject, date, form]);

  function submit(values: ManualPunchInput) {
    void addManualPunch(values).then((result) => {
      if (handleActionResult(form, result, { successMessage: 'Punch recorded' }) !== undefined) {
        onOpenChange(false);
        onSaved();
      }
    });
  }

  return (
    <Dialog open={Boolean(person)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record a punch for {person?.name}</DialogTitle>
          <DialogDescription>
            Filed as a claim like any other, marked as keyed by hand and carrying your name. It does
            not replace anything — it is added to the day.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(submit)} className="space-y-4">
            <TextField
              control={form.control}
              name="punched_at"
              label={subject === 'staff' ? 'When' : 'When they arrived'}
              type="datetime-local"
              required
            />
            {/*
              Which kind of punch is a staffroom question.

              A staff day is a shift: it opens, it breaks for lunch, it closes,
              and which of those four a correction is changes what the day rolls
              up to. A child's does none of that. The register offers this form
              only against a name the terminals never saw at all, so the punch
              being keyed is always the arrival — and asking anyway invited an
              office to file a child's morning as a break, which nothing on the
              student side would ever read back.
            */}
            {subject === 'staff' && (
              <SelectField
                control={form.control}
                name="punch_type"
                label="Kind"
                options={[
                  { value: 'in', label: 'In' },
                  { value: 'out', label: 'Out' },
                  { value: 'break_out', label: 'Break out' },
                  { value: 'break_in', label: 'Break in' },
                  { value: 'unknown', label: 'Not stated' },
                ]}
              />
            )}
            <TextAreaField
              control={form.control}
              name="note"
              label="Why this is being entered by hand"
              required
              placeholder="Platform at the gate was down all morning"
              description="Required. A manually entered punch with no reason cannot be told apart from one that was made up."
            />

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
                Cancel
              </Button>
              <Button type="submit" disabled={form.formState.isSubmitting}>
                Record punch
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
