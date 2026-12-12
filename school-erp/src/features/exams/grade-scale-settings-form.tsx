'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm } from 'react-hook-form';

import { Loader2, Star, Trash2 } from '@/components/icons';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SwitchField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Form } from '@/components/ui/form';
import {
  deleteGradeScaleMaster,
  setDefaultGradeScale,
  updateGradeScaleMaster,
} from '@/features/exams/masters-actions';
import {
  gradeScaleMasterSchema,
  type GradeScaleMasterInput,
} from '@/features/exams/masters-schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import type { GradeScaleRow } from '@/types/database';

/**
 * Everything about one scale except its bands.
 *
 * ── Why the kind is not editable here ─────────────────────────────────────
 * Percentage-or-list decides what a band is allowed to carry, and 0192's
 * trigger checks every band against it — so changing the kind is changing the
 * bands, and the bands editor is where that happens, in one save that rewrites
 * both. This form still carries the current kind through `scale_kind`, because
 * the schema defaults it to `percent` and a rename that omitted it would
 * quietly convert a rating scale into a percentage one.
 */
export function GradeScaleSettingsForm({
  scale,
  usedBy,
  canEdit,
}: {
  scale: GradeScaleRow;
  /** Subjects and columns naming this scale — a used scale cannot be deleted. */
  usedBy: number;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [defaulting, startDefault] = useTransition();
  const [removing, setRemoving] = useState(false);

  const form = useForm<GradeScaleMasterInput>({
    resolver: zodResolver(gradeScaleMasterSchema),
    defaultValues: {
      name: scale.name,
      description: scale.description ?? '',
      scale_kind: scale.scale_kind,
      is_active: scale.is_active,
      sort_order: scale.sort_order,
    },
  });

  const onSubmit = form.handleSubmit((values) => {
    start(async () => {
      const result = await updateGradeScaleMaster(scale.id, {
        ...values,
        scale_kind: scale.scale_kind,
      });
      handleActionResult(form, result, { successMessage: 'Scale saved.' });
      if (result.ok) router.refresh();
    });
  });

  const makeDefault = () =>
    startDefault(async () => {
      const result = await setDefaultGradeScale(scale.id);
      toastResult(result, `${scale.name} is now the school default.`);
      if (result.ok) router.refresh();
    });

  const blockedReason = scale.is_default
    ? 'This is the school default. Hand the default to another scale first.'
    : usedBy > 0
      ? `${usedBy === 1 ? 'One subject names' : `${usedBy} subjects name`} this scale. Retire it instead — the assessments already graded against it keep their letters.`
      : null;

  return (
    <Form {...form}>
      <form onSubmit={onSubmit} className="space-y-4 p-4">
        <TextField control={form.control} name="name" label="Scale name" required disabled={!canEdit} />

        <TextAreaField
          control={form.control}
          name="description"
          label="Description"
          description="Which classes or subjects this is for."
          disabled={!canEdit}
        />

        <TextField
          control={form.control}
          name="sort_order"
          label="Order"
          type="number"
          min={0}
          description="Its position in every list. Lowest number first."
          disabled={!canEdit}
        />

        <SwitchField
          control={form.control}
          name="is_active"
          label="In use"
          description="Turn this off to retire a scale. Report cards already printed with it keep their grades, and new assessments are no longer offered it."
          disabled={!canEdit}
        />

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2 border-t border-border pt-4">
            <Button type="submit" size="sm" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save details
            </Button>

            {!scale.is_default && scale.is_active && (
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={defaulting}
                onClick={makeDefault}
              >
                {defaulting ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Star className="size-4" aria-hidden />
                )}
                Make default
              </Button>
            )}

            <ConfirmDialog
              open={removing}
              onOpenChange={setRemoving}
              title={`Delete “${scale.name}”?`}
              description="The scale and every band inside it go. Anything graded against it loses the letters it printed."
              confirmLabel="Delete scale"
              destructive
              onConfirm={async () => {
                const result = await deleteGradeScaleMaster(scale.id);
                toastResult(result, 'Grading scale deleted.');
                if (result.ok) router.push('/exams/masters');
              }}
            />

            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="ml-auto text-destructive hover:text-destructive"
              disabled={blockedReason !== null}
              title={blockedReason ?? undefined}
              onClick={() => setRemoving(true)}
            >
              <Trash2 className="size-4" aria-hidden />
              Delete
            </Button>
          </div>
        )}

        {canEdit && blockedReason && (
          <p className="text-xs text-muted-foreground">{blockedReason}</p>
        )}
      </form>
    </Form>
  );
}
