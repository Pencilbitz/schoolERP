'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  Bus,
  GraduationCap,
  Hash,
  Info,
  Loader2,
  Receipt,
  UserRoundCheck,
  Wallet,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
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
import { AutoNumberField, type NumberingMode } from '@/components/shared/auto-number-field';
import { SelectField, TextField } from '@/components/shared/form-fields';
import {
  confirmAdmission,
  peekNextAdmissionNo,
  previewSeatForClass,
} from '@/features/admission/actions';
import { confirmAdmissionSchema, type ConfirmAdmissionInput } from '@/features/admission/schema';
import type { SeatOptions } from '@/features/admission/seat-data';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { handleActionResult } from '@/lib/forms';
import type { AdmissionEnquiryRow } from '@/types/database';

/**
 * The conversion step: create the student record and finalise the enquiry.
 *
 * Runs through the `confirm_admission` RPC so everything happens in one
 * transaction — the student, the documents, the fee category, the optional
 * heads and the bus seat. There is no window in which an enquiry points at a
 * student that failed to insert, and none in which a student is on the roll
 * with no price list against their name.
 *
 * ── What blocks the button, and what only says something ───────────────────
 * A section BLOCKS it, always (0534), and a fee category blocks it wherever the
 * school has one configured. Both are decisions with a consequence that is
 * invisible afterwards: a child with no section is on no roll, and a child with
 * no fee category is billed nothing — which reads as owing nothing on every
 * screen in the fee module, for however many months it takes somebody to notice.
 *
 * The section used to be conditional on the class having any, like the category.
 * It is not any more: a section is required of every school on the student form
 * too, so a class nobody has divided blocks admission until somebody divides it,
 * and the dialog says which screen to do that on.
 *
 * Optional heads and transport only INFORM. "This family did not take the bus"
 * is a complete answer, and a dialog that refuses to proceed without one would
 * be demanding an answer to a question that has already been answered by
 * silence. The notice exists so the silence is deliberate rather than an
 * oversight — which is the whole difference between the two.
 *
 * ── Why the dialog does not close on success ────────────────────────────────
 * It used to push straight to the student record. The clerk standing at the
 * counter with the family in front of them then had to find the fee counter
 * from scratch to take the first instalment, which is the very next thing that
 * happens in an admission. So the dialog stays, says what was created, and
 * offers the two places to go next.
 */
export function ConfirmAdmissionDialog({
  open,
  enquiry,
  sessions,
  sections,
  classes,
  sectionsByClass,
  seat,
  onClose,
}: {
  open: boolean;
  enquiry: AdmissionEnquiryRow;
  sessions: { id: string; name: string; is_active: boolean }[];
  sections: string[];
  /** Every class the school keeps, so the seat can be corrected here (0504). */
  classes: { id: string; name: string; admission_open: boolean }[];
  /** Class name → its sections, already loaded for the whole school. */
  sectionsByClass: Record<string, string[]>;
  /** The price lists and stops this class is offered — see `loadSeatOptions`. */
  seat: SeatOptions;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [admitted, setAdmitted] = useState<{ studentId: string; admissionNo: string } | null>(
    null,
  );

  /**
   * The seat as currently priced, and whether the class is being changed.
   *
   * ── Why the class is shown at all ──────────────────────────────────────────
   * It is the one field every other answer on this dialog depends on. The
   * section list is the class's sections; the price lists are the class's; the
   * admission number comes from the class's own register where a school keeps
   * one per class; the bus fare is priced per class. A wrong class therefore
   * makes every other answer wrong — and the clerk could not see the field to
   * check it.
   *
   * ── Why it opens read-only ─────────────────────────────────────────────────
   * Because it is almost always right, and a picker invites a change nobody
   * came here to make. It reads as a statement of fact with one quiet way to
   * correct it, which is the shape of the decision: confirm what the record
   * says, or say it is wrong.
   */
  const [seatNow, setSeatNow] = useState(seat);
  const [changingClass, setChangingClass] = useState(false);
  const [repricing, setRepricing] = useState(false);

  /**
   * The number the school's own register would give this child next.
   *
   * `undefined` while it is being asked for, `null` once we know the school has
   * no admission series configured at all. The difference decides whether this
   * dialog offers a choice or a plain box: a school that numbers its register
   * by hand should not be shown an Automatic button that has nothing to put in
   * the field, and a school that has set a series up should not have to retype
   * what the series already knows.
   */
  const [series, setSeries] = useState<string | null | undefined>(undefined);
  const [numbering, setNumbering] = useState<NumberingMode>('auto');

  /**
   * The record as it stands, which is what an opening dialog must show.
   *
   * ── Why this is a function and not the `values` prop ────────────────────
   * It used to be `values`, which react-hook-form re-syncs only when the object
   * it is handed actually changes. Rebuilt from the same `enquiry` on every
   * render, it never did — so an edit made INSIDE the dialog outlived the
   * dialog. A clerk who opened it, moved the child to another class, thought
   * better of it and pressed Cancel came back to a dialog still showing the
   * other class, with nothing on screen saying the record had not been changed.
   * The record never had been — nothing here writes until Confirm, and the
   * class preview is a read — but a dialog that shows a change it did not make
   * is indistinguishable from one that made it.
   *
   * So the dialog is reset from the record every time it opens, below.
   */
  const recordedValues = useCallback(
    (): ConfirmAdmissionInput => ({
      enquiryId: enquiry.id,
      admissionNo: enquiry.admission_no ?? '',
      section: enquiry.section ?? '',
      sessionId: enquiry.academic_session_id ?? '',
      dateOfAdmission: enquiry.date_of_admission ?? new Date().toISOString().slice(0, 10),
      feeCategoryId: enquiry.fee_category_id ?? '',
      classApplied: enquiry.class_applied ?? '',
    }),
    [
      enquiry.id,
      enquiry.admission_no,
      enquiry.section,
      enquiry.academic_session_id,
      enquiry.date_of_admission,
      enquiry.fee_category_id,
      enquiry.class_applied,
    ],
  );

  const form = useForm<ConfirmAdmissionInput>({
    resolver: zodResolver(confirmAdmissionSchema),
    defaultValues: recordedValues(),
  });

  /*
   * Everything the dialog holds goes back to the record when it opens: the
   * class, the section and the fee category on the form, and the seat pricing
   * and the "changing the class" state beside it. Without this the SECOND
   * opening is the first one's leftovers.
   */
  useEffect(() => {
    if (!open) return;
    form.reset(recordedValues());
    setChangingClass(false);
    setRepricing(false);
    setSeatNow(seat);
    setSeries(undefined);
    setNumbering('auto');
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, recordedValues]);

  const chosenSession = form.watch('sessionId');

  /** The number already on the record, if any — what "Enter manually" restores. */
  const recorded = enquiry.admission_no ?? '';

  /*
   * Ask the school's register what this child's number would be.
   *
   * Asked whenever the dialog opens, even when the record already carries a
   * number, because the ANSWER is what tells this dialog whether a series
   * exists — and that is what decides between a read-only field with a
   * generated number in it and a box the clerk fills in.
   *
   * The class goes with the request: a school that keeps one admission register
   * per class has a different next number for each, and offering the school's
   * would hand this child a number out of another class's book. So does the
   * year — a run can be claimed by one (0241) — which is why changing the
   * session picker re-asks rather than leaving the earlier year's number on
   * screen.
   */
  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    peekNextAdmissionNo(
      form.getValues('classApplied') || enquiry.class_applied,
      chosenSession || enquiry.academic_session_id,
    ).then((result) => {
      if (cancelled) return;
      const next = result.ok ? result.data : '';
      setSeries(next || null);

      if (!next) {
        // Nothing configured — there is nothing to be automatic about, and
        // whatever the record carries is all there is.
        form.setValue('admissionNo', recorded, { shouldValidate: true });
        setNumbering('manual');
        return;
      }

      /*
       * Automatic wins, even over a number already on the record.
       *
       * This used to open in MANUAL whenever the record carried anything, on
       * the reasoning that a number somebody typed should not be quietly
       * replaced. That reasoning broke the screen the moment a school gave a
       * class its own register: an enquiry carrying a stale ADM0001 opened with
       * ADM0001 in the box and stayed there while the clerk switched the child
       * to Class 2 — and Class 2's register says ADMEW0001. The clerk was
       * looking at a number from no register at all, right at the point of
       * confirming it.
       *
       * So the register answers by default and the record's own number is one
       * press away, named in the note under the box so nothing is lost
       * silently. The register is the safe default now in a way it was not
       * before: the number is taken inside the insert, so Automatic can no
       * longer hand the same number to two children (0505).
       */
      form.setValue('admissionNo', next, { shouldValidate: true });
      setNumbering('auto');
    });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, enquiry.class_applied, chosenSession]);

  const section = form.watch('section');
  const feeCategoryId = form.watch('feeCategoryId');
  const classApplied = form.watch('classApplied') ?? '';

  /* The sections of the class being joined, not of the record's original. */
  const classSections = changingClass
    ? (sectionsByClass[classApplied] ?? [])
    : sections;

  /**
   * Move the seat to another class.
   *
   * The section and the fee category are cleared rather than carried over, and
   * that is the point of the whole change: they were chosen from the OLD
   * class's lists. "A" on a Grade 6 that runs Alpha and Beta puts a child on a
   * roll that does not exist, and a category from another class's price list
   * bills them against a structure that was never written for this class. The
   * RPC refuses both now (0504), but a dialog that let somebody get that far
   * would be showing them two stale answers as though they were current.
   */
  function moveTo(name: string) {
    form.setValue('classApplied', name, { shouldValidate: true });
    form.setValue('section', '');
    form.setValue('feeCategoryId', '');

    setRepricing(true);
    void previewSeatForClass(enquiry.id, name).then((result) => {
      setRepricing(false);
      if (result.ok) setSeatNow(result.data);
    });

    // A school with one admission register per class has a different next
    // number for each, and the one on screen belongs to the class just left.
    void peekNextAdmissionNo(name, chosenSession || enquiry.academic_session_id).then((result) => {
      const next = result.ok ? result.data : '';
      setSeries(next || null);
      if (next && numbering === 'auto') {
        form.setValue('admissionNo', next, { shouldValidate: true });
      }
    });
  }

  /*
   * The two gates.
   *
   * The section is no longer conditional on the school having divided its
   * classes (0534). It is required of every school now — the student form and
   * `studentSchema` refuse a child without one — so a class nobody has divided
   * is something to go and fix rather than a reason to skip the question.
   * Admitting through this dialog was the one door left into a sectionless
   * child, and `confirm_admission` refuses it too; that is the enforcing copy.
   *
   * The fee category IS still conditional, and deliberately: a school that has
   * not set up fees has nothing to answer with and no screen that would be wrong
   * because of it.
   */
  const needsSection = !section;
  const needsCategory = seatNow.categoriesConfigured && !feeCategoryId;

  const category = seatNow.categories.find((row) => row.id === feeCategoryId) ?? null;
  const stop = seatNow.stops.find((row) => row.id === enquiry.transport_stop_id) ?? null;
  const headCount = (enquiry.optional_fee_type_ids ?? []).length;

  function onSubmit(values: ConfirmAdmissionInput) {
    startTransition(async () => {
      const result = await confirmAdmission({ ...values, numbering });
      const data = handleActionResult(form, result, {
        successMessage: 'Admission confirmed — student record created.',
      });
      if (!data) return;
      // Held open on purpose: the next act is collecting money, and it happens
      // while the family is still standing there. See the note above.
      setAdmitted({ studentId: data.studentId, admissionNo: data.admissionNo });
      router.refresh();
    });
  }

  if (admitted) {
    return (
      <Dialog open onOpenChange={(next) => !next && onClose()}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader icon={UserRoundCheck}>
            <DialogTitle>
              {enquiry.student_name} is admitted
            </DialogTitle>
            <DialogDescription>
              The student record is created
              {admitted.admissionNo ? ` as ${admitted.admissionNo}` : ''}
              {category ? `, on the ${category.name} price list` : ''}
              {stop ? `, with a seat from ${stop.name}` : ''}
              {headCount > 0 ? `, and ${headCount} optional head${headCount === 1 ? '' : 's'}` : ''}
              . The first instalment can be taken now.
            </DialogDescription>
          </DialogHeader>

          <div className="flex flex-col gap-2">
            <Button asChild>
              <Link href={`/fees/collect/${admitted.studentId}`}>
                <Receipt className="size-4" aria-hidden />
                Collect the first instalment
              </Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/students/${admitted.studentId}`}>Open the student record</Link>
            </Button>
            <Button variant="ghost" onClick={onClose}>
              Stay on this record
            </Button>
          </div>
        </DialogContent>
      </Dialog>
    );
  }

  return (
    /* `sm:max-w-xl` and not a bare `max-w-xl`: the dialog's own base style sets
       `sm:max-w-lg`, which wins over an unprefixed class at every width the
       dialog is ever seen at. Three screens in this product shipped at 512px
       before anybody noticed. */
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader icon={UserRoundCheck}>
          <DialogTitle>
            Confirm admission
          </DialogTitle>
          <DialogDescription>
            This creates a student record for <strong>{enquiry.student_name}</strong> and finalises
            the enquiry. A confirmed admission can no longer be edited or deleted.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            {/*
              ── The seat ────────────────────────────────────────────────────
              First, and on its own, because everything below it is priced and
              listed per class: the sections offered, the price lists, the
              admission register a number comes out of, the bus fare.
            */}
            <Group icon={GraduationCap} title="The seat">
              {changingClass ? (
                <SelectField
                  control={form.control}
                  name="classApplied"
                  label="Class"
                  required
                  options={classes.map((row) => ({
                    label: row.admission_open ? row.name : `${row.name} · admissions closed`,
                    value: row.name,
                  }))}
                  onValueChange={(value) => value && moveTo(value)}
                  description="Changing the class clears the section and the fee category, because both belong to the previous class."
                />
              ) : (
                <div className="flex items-center justify-between gap-3 rounded-md border bg-background px-3 py-2">
                  <div className="min-w-0">
                    <p className="text-xs text-muted-foreground">Class</p>
                    <p className="truncate font-medium">
                      {classApplied || 'No class on this record'}
                    </p>
                  </div>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pending}
                    onClick={() => setChangingClass(true)}
                  >
                    Change
                  </Button>
                </div>
              )}

              <div className="grid gap-4 sm:grid-cols-2">
                {/*
                  No "Assign later", and no escape for a class with no sections
                  either (0534). A child admitted without a section is on no
                  roll: they do not appear on an attendance register, a mark sheet
                  or a class list, and nothing anywhere says why.

                  Left enabled with an empty list rather than disabled, for the
                  reason the student form's own section box is: a disabled box
                  says "not your decision" where the truth is "add one first".
                */}
                <SelectField
                  control={form.control}
                  name="section"
                  label="Section"
                  required
                  options={classSections.map((name) => ({ label: name, value: name }))}
                  description={
                    classSections.length === 0
                      ? `${classApplied || 'This class'} has no sections yet — add one under Settings → Classes.`
                      : undefined
                  }
                />
                <SelectField
                  control={form.control}
                  name="sessionId"
                  label="Academic session"
                  options={sessions.map((s) => ({
                    label: s.is_active ? `${s.name} · Active` : s.name,
                    value: s.id,
                  }))}
                />
              </div>
            </Group>

            <Group icon={Hash} title="The register">
              {/*
                ── Automatic or by hand, one child at a time ─────────────────
                A school that has set up an admission series should not be
                retyping what the series already knows. But the exception is
                real and common: a sibling who must carry a family block, a
                child slotted into a number left free by a withdrawal, a
                transfer joining mid-year on the leaver's number. So Automatic
                is the default and Enter manually is one press away, and
                pressing it overrides the series for THIS child only — the
                register's own counter is untouched and the next admission is
                offered the same number as before.

                Under Automatic the box is a PREVIEW and the confirmation sends
                no number at all: the register issues one inside the insert, so
                two clerks confirming at the same moment get two numbers rather
                than one number and a collision. See 0505.
              */}
              <AutoNumberField
                control={form.control}
                name="admissionNo"
                label="Admission number"
                register="admission register"
                series={series}
                mode={numbering}
                disabled={pending}
                required
                onModeChange={(next) => {
                  setNumbering(next);
                  if (next === 'auto' && series) {
                    form.setValue('admissionNo', series, { shouldValidate: true });
                  }
                  // Going the other way puts the record's own number back, which
                  // is the reason most clerks press this button at all.
                  if (next === 'manual' && recorded) {
                    form.setValue('admissionNo', recorded, { shouldValidate: true });
                  }
                }}
                autoNote={
                  `The next number in ${classApplied || 'this class'}\u2019s admission register. ` +
                  'It is taken when the admission is confirmed, so if another clerk uses it ' +
                  'first this child gets the one after it rather than a duplicate.' +
                  (recorded && recorded !== series
                    ? ` This record was carrying ${recorded} \u2014 press Enter manually to keep it.`
                    : '')
                }
              />
              <TextField
                control={form.control}
                name="dateOfAdmission"
                label="Date of admission"
                type="date"
              />
            </Group>

            <Group icon={Wallet} title="The money">
            <SelectField
              control={form.control}
              name="feeCategoryId"
              label="Fee category"
              required={seatNow.categoriesConfigured}
              options={seatNow.categories.map((row) => ({
                label: row.unstructured
                  ? `${row.name} · not priced`
                  : `${row.name} · ${formatCurrency(row.perAnnum)} a year`,
                value: row.id,
              }))}
              disabled={seatNow.categories.length === 0}
              description={
                seatNow.categories.length === 0
                  ? 'No fee category is offered to this class.'
                  : repricing
                    ? 'Re-pricing for the class you just chose\u2026'
                    : 'The price list this child is billed on from day one.'
              }
            />
            </Group>

            {/*
              What was NOT decided, said plainly and blocking nothing.

              Both are legitimate answers — plenty of children do not take the
              bus and plenty of families take no optional head — so this is a
              statement of consequence, not a warning about a mistake.
            */}
            {(headCount === 0 || !enquiry.transport_stop_id) && (
              <div className="rounded-md border border-info/40 bg-info-subtle/40 p-3 text-xs">
                <p className="flex items-center gap-1.5 font-medium">
                  <Info className="size-3.5" aria-hidden />
                  For the record, before this is final
                </p>
                <ul className="mt-1.5 space-y-1 text-muted-foreground">
                  {!enquiry.transport_stop_id && (
                    <li className="flex items-start gap-1.5">
                      <Bus className="mt-0.5 size-3 shrink-0" aria-hidden />
                      No bus stop was chosen, so this child will not be billed for transport and
                      will not appear on any route list.
                    </li>
                  )}
                  {headCount === 0 && seatNow.optionalHeads.length > 0 && (
                    <li className="flex items-start gap-1.5">
                      <Receipt className="mt-0.5 size-3 shrink-0" aria-hidden />
                      No optional fee was taken up, out of {seatNow.optionalHeads.length} offered to
                      this class.
                    </li>
                  )}
                </ul>
                <p className="mt-1.5 text-muted-foreground">
                  Both can be added later from the student record. Close this and use the fees and
                  transport panel if they should be set now.
                </p>
              </div>
            )}

            {(needsSection || needsCategory) && (
              <p className="text-xs text-destructive">
                {classSections.length === 0
                  ? `${classApplied || 'This class'} has no sections, so nobody can be admitted to it yet — ` +
                    'add one under Settings → Classes.'
                  : needsSection && needsCategory
                    ? 'Choose a section and a fee category before confirming.'
                    : needsSection
                      ? 'Choose a section before confirming — without one this child joins no roll.'
                      : 'Choose a fee category before confirming — without one this child is billed nothing.'}
              </p>
            )}

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending || needsSection || needsCategory}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Confirm &amp; create student
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

/**
 * One titled band of the form.
 *
 * The dialog asks six questions that belong to three different decisions — the
 * seat this child takes, the number the register gives them, and the price list
 * they are billed on — and it asked all six as one undifferentiated column of
 * inputs. A clerk confirming an admission with a family across the desk was
 * reading a form rather than checking three facts.
 *
 * The bands are what make the class legible as the heading of everything under
 * it, which is what it actually is: the section, the price list and the
 * register a number comes from are all the CLASS's.
 */
function Group({
  icon: Icon,
  title,
  children,
}: {
  icon: typeof Hash;
  title: string;
  children: React.ReactNode;
}) {
  return (
    <section className="space-y-3 rounded-lg border border-border bg-muted/30 p-3">
      <h3 className="flex items-center gap-1.5 text-[11px] font-semibold tracking-wide text-muted-foreground uppercase">
        <Icon className="size-3.5" aria-hidden />
        {title}
      </h3>
      {children}
    </section>
  );
}
