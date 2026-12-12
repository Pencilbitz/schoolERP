'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useMemo } from 'react';
import { useForm } from 'react-hook-form';
import type { Resolver } from 'react-hook-form';
import type { z } from 'zod';

import { Loader2 } from '@/components/icons';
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
import { ManagedFields, type ManagedField } from '@/components/shared/managed-fields';
import { subjectFieldsIn } from '@/features/academic-setup/subject-fields';
import { addSubjectFromWizard } from '@/features/exams/wizard-actions';
import { wizardNewSubjectSchema } from '@/features/exams/wizard-schema';
import type { Allocation } from '@/features/exams/wizard-draft';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

/**
 * Adding a subject the school has not got, without leaving the assessment.
 *
 * ── Why this is here and not a link to Settings ───────────────────────────
 * The step said "Add a new one in Settings › Subjects first", which is three
 * screens and a lost place: go to Settings, add it, come back, find the
 * assessment, find the class, re-open the picker. The person who discovers a
 * subject is missing is the person setting the exam up, and they discover it
 * with the picker open in front of them.
 *
 * ── Why it asks the SAME six questions ────────────────────────────────────
 * Because it writes the same row. `subjects` is one list — 0126 removed the
 * exam module's parallel copy precisely so that a subject means the same thing
 * on a timetable, in an exam and on a report card — so a subject added here
 * that carried fewer answers than one added in Settings would be a second-class
 * row in the school's only list. The field descriptors come from
 * `subject-fields.ts`, which is also what Settings › Subjects renders, so the
 * two cannot drift apart by a field.
 *
 * What is asked ON TOP of them is the allocation: which section, and whether
 * this class takes it as an elective. Those are not properties of the subject —
 * French is an elective in class 9 and compulsory in class 6 — so they live on
 * `class_subjects` and are asked under their own heading.
 *
 * ── Why the class is not asked ────────────────────────────────────────────
 * The step is already looking at one class's subjects. Offering a picker would
 * let somebody add Computer Science to class 7 while reading class 5's list and
 * then wonder why it did not appear.
 */

type Values = z.input<typeof wizardNewSubjectSchema>;

export function AddSubjectDialog({
  open,
  onOpenChange,
  classId,
  className,
  sections,
  onAdded,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  classId: string;
  className: string;
  /** The sections of THIS class. Empty means the class is not sectioned. */
  sections: { id: string; name: string }[];
  /** The new allocation, so the board can show it without a round trip. */
  onAdded: (allocation: Allocation) => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const form = useForm<Values>({
    resolver: zodResolver(wizardNewSubjectSchema) as unknown as Resolver<Values>,
    defaultValues: {
      name: '',
      code: '',
      subject_type: 'core',
      is_graded: true,
      is_active: true,
      sort_order: 0,
      class_id: classId,
      section_id: '',
      is_elective: false,
    },
  });

  const fields = useMemo<ManagedField<Values>[]>(() => {
    const allocation: ManagedField<Values>[] = [
      {
        name: 'section_id',
        label: 'Section',
        type: 'select',
        options: sections.map((row) => ({ value: row.id, label: row.name })),
        allowClear: true,
        clearLabel: 'The whole class',
        description:
          sections.length === 0
            ? `${className} has no sections, so this is taught to the whole class.`
            : 'Leave it on the whole class unless only one section takes it.',
        section: `Where ${className} takes it`,
      },
      {
        name: 'is_elective',
        label: 'Optional for this class',
        type: 'switch',
        description:
          'This applies to the class studying the subject, not to the subject itself. French can be optional in one class and compulsory in another.',
        wide: true,
        section: `Where ${className} takes it`,
      },
    ];
    return [...subjectFieldsIn<Values>('The subject itself'), ...allocation];
  }, [sections, className]);

  const submit = form.handleSubmit((values) =>
    start(async () => {
      const result = await addSubjectFromWizard({ ...values, class_id: classId });

      const done = toastResult(
        result,
        result.ok && result.data.reused
          ? `That subject already existed — ${className} now takes it.`
          : `Added to the school's subject list and to ${className}.`,
      );

      if (!done || !result.ok) return;

      const sectionId = values.section_id ? String(values.section_id) : null;
      const type = values.subject_type ?? 'core';

      onAdded({
        id: result.data.classSubjectId,
        classId,
        sectionId,
        sectionName: sections.find((row) => row.id === sectionId)?.name ?? null,
        name: String(values.name).trim(),
        code: values.code ? String(values.code).trim() || null : null,
        group:
          type === 'co_scholastic'
            ? 'co_scholastic'
            : type === 'non_scholastic'
              ? 'non_scholastic'
              : 'scholastic',
        /*
         * What was ASKED, not what the subject type implies.
         *
         * `subject_type = 'elective'` is a property of the school's subject;
         * `is_elective` is a property of this class taking it. Deriving one
         * from the other showed a compulsory subject as optional whenever the
         * school had filed it under Elective, and hid the flag just set.
         */
        isElective: Boolean(values.is_elective),
        sortOrder: 999,
      });

      form.reset();
      onOpenChange(false);
      /* The board has the row already; this is so the rest of the page — the
         other classes' counts, the review step — agrees with it. */
      router.refresh();
    }),
  );

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Add a subject</DialogTitle>
          <DialogDescription>
            It joins the school&apos;s subject list — the same list Settings › Subjects keeps — and
            {' '}
            {className} straight away. If the school already has this subject, only the class gets
            it.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={submit} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <ManagedFields control={form.control} fields={fields} />
            </div>

            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                onClick={() => onOpenChange(false)}
                disabled={pending}
              >
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Add subject
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
