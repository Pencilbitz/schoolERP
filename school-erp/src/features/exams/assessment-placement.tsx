'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useForm } from 'react-hook-form';
import type { z } from 'zod';

import { Loader2 } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import { SelectField, TextField } from '@/components/shared/form-fields';
import {
  EXAM_ASSESSMENT_TYPES,
  EXAM_ASSESSMENT_TYPE_LABELS,
  assessmentPlacementSchema,
} from '@/features/exams/masters-schema';
import { placeAssessment } from '@/features/exams/masters-actions';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import type { ExamAssessmentType } from '@/types/database';

type PlacementInput = z.input<typeof assessmentPlacementSchema>;

const TYPE_OPTIONS = EXAM_ASSESSMENT_TYPES.map((value) => ({
  value,
  label: EXAM_ASSESSMENT_TYPE_LABELS[value],
}));

/**
 * Which term this assessment belongs to. §2.2.
 *
 * Every exam already has a term — 0104 adopts the ones that predate the idea
 * into the session's default — so this screen moves an exam rather than
 * assigning it, and can never leave one unparented.
 */
export function AssessmentPlacement({
  examId,
  termId,
  assessmentType,
  sortOrder,
  terms,
  canEdit,
}: {
  examId: string;
  termId: string;
  assessmentType: ExamAssessmentType | null;
  sortOrder: number;
  terms: { value: string; label: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const form = useForm<PlacementInput>({
    resolver: zodResolver(assessmentPlacementSchema),
    defaultValues: {
      exam_id: examId,
      term_id: termId,
      assessment_type: assessmentType ?? '',
      sort_order: sortOrder,
    },
  });

  const onSubmit = form.handleSubmit((values) => {
    start(async () => {
      const result = await placeAssessment(values);
      handleActionResult(form, result, { successMessage: 'Assessment moved.' });
      if (result.ok) router.refresh();
    });
  });

  return (
    <Form {...form}>
      <form
        onSubmit={onSubmit}
        className="grid gap-4 rounded-lg border border-border bg-surface/60 p-4 sm:grid-cols-4 2xl:grid-fill-4"
      >
        <SelectField
          control={form.control}
          name="term_id"
          label="Term"
          options={terms}
          disabled={!canEdit}
        />
        <SelectField
          control={form.control}
          name="assessment_type"
          label="Type"
          options={TYPE_OPTIONS}
          allowClear
          clearLabel="Not set"
          disabled={!canEdit}
        />
        <TextField
          control={form.control}
          name="sort_order"
          label="Order within the term"
          type="number"
          min={0}
          disabled={!canEdit}
        />
        {canEdit && (
          <div className="flex items-end">
            <Button type="submit" size="sm" disabled={pending}>
              {pending && <Loader2 className="mr-1.5 size-4 animate-spin" />}
              Save
            </Button>
          </div>
        )}
      </form>
    </Form>
  );
}
