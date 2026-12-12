'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState, type ReactNode } from 'react';
import { useForm } from 'react-hook-form';

import { SelectField, TextAreaField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { saveCustomField } from '@/features/custom-fields/actions';
import {
  FIELD_TYPES,
  FORMS,
  formsCarryingAnswer,
  formsForStakeholders,
  STAKEHOLDERS,
} from '@/features/custom-fields/constants';
import {
  customFieldSchema,
  formatOptionLines,
  parseOptionLines,
  type CustomFieldInput,
} from '@/features/custom-fields/schema';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type {
  CustomFieldCatalogRow,
  CustomFieldPlacementInput,
  FormKey,
  Stakeholder,
} from '@/types/database';

/**
 * Defining one custom field — the question, who it is about, and which forms
 * ask it.
 *
 * Lives here rather than inside the custom-fields workbench because it is
 * reached from two places now: that list, and the arrange-a-form screen, where
 * "add a field" has to mean *define one and place it* rather than "go to another
 * page and come back". Both doors open the same dialog, so a field created from
 * either is the same field with the same placements.
 */

/**
 * Three questions in three steps, in the order somebody actually answers them:
 * what are you asking, who is it about, and which forms ask it. The middle step
 * decides what the last one may offer, so they are numbered rather than merely
 * separated — the forms list is empty until somebody has said who.
 */
function Step({
  number,
  title,
  hint,
  children,
}: {
  number: number;
  title: string;
  hint: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-3">
      <div className="flex items-start gap-3">
        <span
          className="mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground"
          aria-hidden
        >
          {number}
        </span>
        <div className="min-w-0">
          <h3 className="text-sm font-semibold">{title}</h3>
          <p className="text-xs text-muted-foreground">{hint}</p>
        </div>
      </div>
      <div className="space-y-4 sm:pl-9">{children}</div>
    </section>
  );
}

/** A tickable card — used for both "who is it about" and "which forms". */
function OptionCard({
  id,
  checked,
  title,
  description,
  onCheckedChange,
  children,
}: {
  id: string;
  checked: boolean;
  title: string;
  description: string;
  onCheckedChange: (checked: boolean) => void;
  children?: ReactNode;
}) {
  return (
    <div
      className={cn(
        'rounded-lg border p-3 transition-colors',
        checked ? 'border-primary/40 bg-primary-subtle/40' : 'hover:bg-muted/40',
      )}
    >
      <div className="flex items-start gap-3">
        <Checkbox
          id={id}
          checked={checked}
          onCheckedChange={(next) => onCheckedChange(next === true)}
          className="mt-0.5"
        />
        <div className="min-w-0 flex-1">
          <Label htmlFor={id} className="cursor-pointer font-medium">
            {title}
          </Label>
          <p className="mt-0.5 text-xs leading-relaxed text-muted-foreground">{description}</p>
          {children}
        </div>
      </div>
    </div>
  );
}

export function FieldDialog({
  open,
  record,
  defaultPlacements = [],
  onClose,
}: {
  open: boolean;
  record: CustomFieldCatalogRow | null;
  /**
   * The forms a NEW field starts out placed on.
   *
   * Empty from the custom-fields list, where the question is "what do you want
   * to ask" and no form is implied. Populated when the dialog is opened from a
   * form's own arrange screen: somebody adding a field while arranging the
   * online admission form means it to be asked there — and, because the answer
   * has to reach the office, on the counter's forms too. Every tick is still
   * shown and still removable; this only saves the common case from being
   * assembled by hand, and from the mistake it invites, which is a question
   * parents answer that nobody in the school can see.
   */
  defaultPlacements?: FormKey[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [optionText, setOptionText] = useState(record ? formatOptionLines(record.options) : '');

  const form = useForm<CustomFieldInput>({
    resolver: zodResolver(customFieldSchema),
    defaultValues: {
      field_key: record?.field_key ?? '',
      label: record?.label ?? '',
      field_type: record?.field_type ?? 'text',
      options: record?.options ?? [],
      help_text: record?.help_text ?? '',
      stakeholders: record?.stakeholders ?? ['student'],
      is_active: record?.is_active ?? true,
      placements:
        record?.placements ??
        defaultPlacements.map((form_key, index) => ({
          form_key,
          // Never required by default. A field invented while arranging a form
          // and silently made compulsory would start refusing submissions —
          // including the public form's, where the person it refuses cannot ask
          // anyone what went wrong.
          is_required: false,
          sort_order: index * 10,
        })),
    },
  });

  const fieldType = form.watch('field_type');
  const stakeholders = form.watch('stakeholders') ?? [];
  const placements = form.watch('placements');
  const isActive = form.watch('is_active');
  const label = form.watch('label');

  const allowedForms = formsForStakeholders(stakeholders as Stakeholder[]);
  const placementError = form.formState.errors.placements?.message;
  const stakeholderError = form.formState.errors.stakeholders?.message;

  /** Suggest a key from the label while creating, so it is rarely typed. */
  function syncKeyFromLabel() {
    if (record || form.getValues('field_key')) return;
    const suggested = String(label ?? '')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 40);
    if (suggested) form.setValue('field_key', suggested, { shouldValidate: true });
  }

  /**
   * Unticking a person drops any form the remaining ones cannot use. Silently
   * keeping them would fail on save with a rule the user never chose.
   */
  function toggleStakeholder(value: Stakeholder, checked: boolean) {
    const next = checked
      ? (STAKEHOLDERS.map((s) => s.value).filter(
          (s) => s === value || stakeholders.includes(s),
        ) as Stakeholder[])
      : (stakeholders.filter((s) => s !== value) as Stakeholder[]);

    const allowed = formsForStakeholders(next);
    form.setValue('stakeholders', next, { shouldValidate: form.formState.isSubmitted });
    form.setValue(
      'placements',
      (form.getValues('placements') ?? []).filter((p) => allowed.includes(p.form_key)),
      { shouldValidate: form.formState.isSubmitted },
    );
  }

  function setPlacement(formKey: FormKey, next: Partial<CustomFieldPlacementInput> | null) {
    const current = form.getValues('placements') ?? [];
    const updated =
      next === null
        ? current.filter((p) => p.form_key !== formKey)
        : current.some((p) => p.form_key === formKey)
          ? current.map((p) => (p.form_key === formKey ? { ...p, ...next } : p))
          : [
              ...current,
              { form_key: formKey, is_required: false, sort_order: current.length * 10, ...next },
            ];

    form.setValue('placements', updated, { shouldValidate: form.formState.isSubmitted });
  }

  /**
   * Ticking a form ticks the forms its answer travels to as well.
   *
   * Placing a question on the online form alone is the mistake this dialog was
   * quietest about: the parent answers it, `confirm_admission()` copies the
   * answer onto the student row, and no screen in the school can show it,
   * because a value is only ever displayed where its field is placed. Ticking
   * the rest of the chain is what makes the answer readable on the record it is
   * about — see `CARRIES_ANSWER_TO`.
   *
   * Only additive, and only for forms not already ticked: unticking one form
   * leaves the others alone, since the school has by then said something about
   * each of them. Nothing is ever made compulsory this way.
   */
  function toggleForm(formKey: FormKey, checked: boolean) {
    if (!checked) {
      setPlacement(formKey, null);
      return;
    }

    const current = form.getValues('placements') ?? [];
    const wanted = [formKey, ...formsCarryingAnswer(formKey, stakeholders as Stakeholder[])].filter(
      (key) => !current.some((p) => p.form_key === key),
    );

    form.setValue(
      'placements',
      [
        ...current,
        ...wanted.map((key, index) => ({
          form_key: key,
          is_required: false,
          sort_order: (current.length + index) * 10,
        })),
      ],
      { shouldValidate: form.formState.isSubmitted },
    );
  }

  function onSubmit(values: CustomFieldInput) {
    startTransition(async () => {
      const result = await saveCustomField(record?.id ?? null, values);
      if (handleActionResult(form, result, { successMessage: 'Field saved.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="max-h-[92dvh] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden p-0 sm:max-w-2xl">
        <DialogHeader className="px-6 py-4 pr-12 text-left">
          <DialogTitle>{record ? 'Edit field' : 'Add a custom field'}</DialogTitle>
          <DialogDescription>
            Write the question once, say who it is about, and choose the forms that ask it. The
            answer is the same answer on every one of them.
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form
            onSubmit={form.handleSubmit(onSubmit)}
            className="flex min-h-0 flex-col"
            noValidate
          >
            <div className="min-h-0 flex-1 space-y-6 overflow-y-auto px-6 py-5">
              <Step
                number={1}
                title="What are you asking?"
                hint="The wording people will see on the form, and the kind of answer you expect."
              >
                <div className="grid gap-4 sm:grid-cols-2">
                  <div onBlur={syncKeyFromLabel}>
                    <TextField
                      control={form.control}
                      name="label"
                      label="Question"
                      placeholder="Bus route"
                      required
                    />
                  </div>

                  <TextField
                    control={form.control}
                    name="field_key"
                    label="Short name"
                    placeholder="bus_route"
                    required
                    description="Lowercase letters, numbers and underscores. Answers are saved under this name, so it can only be changed before the first answer is received."
                  />
                </div>

                <SelectField
                  control={form.control}
                  name="field_type"
                  label="Type of answer"
                  required
                  options={FIELD_TYPES.map((type) => ({
                    label: type.label,
                    value: type.value,
                  }))}
                  description={FIELD_TYPES.find((type) => type.value === fieldType)?.hint}
                />

                {fieldType === 'dropdown' && (
                  <div className="space-y-1.5 rounded-lg border bg-muted/30 p-3">
                    <Label htmlFor="cf-options">Options to choose from</Label>
                    <textarea
                      id="cf-options"
                      rows={4}
                      value={optionText}
                      onChange={(event) => {
                        setOptionText(event.target.value);
                        form.setValue('options', parseOptionLines(event.target.value), {
                          shouldValidate: form.formState.isSubmitted,
                        });
                      }}
                      placeholder={'Route 1\nRoute 2\nRoute 3'}
                      className={cn(
                        'w-full rounded-md border bg-background px-3 py-2 text-sm shadow-xs',
                        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                      )}
                    />
                    <p className="text-xs text-muted-foreground">
                      One option per line. Repeated and blank lines are ignored.
                    </p>
                    {form.formState.errors.options && (
                      <p className="text-xs text-destructive">
                        {form.formState.errors.options.message}
                      </p>
                    )}
                  </div>
                )}

                <TextAreaField
                  control={form.control}
                  name="help_text"
                  label="Help text (optional)"
                  rows={2}
                  placeholder="As printed on the birth certificate"
                  description="Shown under the box while it is being filled in. The place to prevent a mistake instead of correcting it later."
                />
              </Step>

              <Step
                number={2}
                title="Who is it about?"
                hint="Tick everyone the question is asked about. Choose more than one when the same question applies to each of them, because the child and the parent both have a blood group."
              >
                <div className="grid gap-2 sm:grid-cols-3">
                  {STAKEHOLDERS.map((option) => (
                    <OptionCard
                      key={option.value}
                      id={`about-${option.value}`}
                      checked={stakeholders.includes(option.value)}
                      title={option.label}
                      description={option.description}
                      onCheckedChange={(checked) => toggleStakeholder(option.value, checked)}
                    />
                  ))}
                </div>
                {stakeholderError && <p className="text-xs text-destructive">{stakeholderError}</p>}
              </Step>

              <Step
                number={3}
                title="Which forms should ask it?"
                hint="Ticking an admission form also ticks the forms its answer travels on to. So what a family answers once can be read on the record it becomes. Untick any you do not want. Must be answered is set for each form, so a question can be optional at enquiry and compulsory on the application."
              >
                {allowedForms.length === 0 ? (
                  <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                    Choose who the question is about first — that decides which forms can hold the
                    answer.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {allowedForms.map((formKey) => {
                      const placement = placements?.find((p) => p.form_key === formKey);
                      const meta = FORMS.find((f) => f.value === formKey)!;
                      return (
                        <OptionCard
                          key={formKey}
                          id={`form-${formKey}`}
                          checked={Boolean(placement)}
                          title={meta.label}
                          description={meta.description}
                          onCheckedChange={(checked) => toggleForm(formKey, checked)}
                        >
                          {placement && (
                            <div className="mt-3 flex flex-wrap items-center gap-x-6 gap-y-3 border-t pt-3">
                              <div className="flex items-center gap-2">
                                <Switch
                                  id={`required-${formKey}`}
                                  checked={placement.is_required}
                                  onCheckedChange={(checked) =>
                                    setPlacement(formKey, { is_required: checked })
                                  }
                                />
                                <Label htmlFor={`required-${formKey}`} className="text-xs">
                                  Must be answered on this form
                                </Label>
                              </div>
                              <div className="flex items-center gap-2">
                                <Label htmlFor={`order-${formKey}`} className="text-xs">
                                  Position
                                </Label>
                                <Input
                                  id={`order-${formKey}`}
                                  type="number"
                                  min={0}
                                  max={999}
                                  value={placement.sort_order}
                                  onChange={(event) =>
                                    setPlacement(formKey, {
                                      sort_order: Number(event.target.value) || 0,
                                    })
                                  }
                                  className="h-8 w-20"
                                />
                                <span className="text-xs text-muted-foreground">
                                  lower shows first
                                </span>
                              </div>
                            </div>
                          )}
                        </OptionCard>
                      );
                    })}
                  </div>
                )}

                {placementError && <p className="text-xs text-destructive">{placementError}</p>}
              </Step>
            </div>

            <DialogFooter className="flex-row items-center justify-between gap-4 border-t bg-muted/30 px-6 py-4 sm:justify-between">
              {/*
                The words are a sibling `<label>` pointing at the switch, not a
                `<label>` around it: Radix renders a button, a wrapping label
                forwards activation back to the control it contains, and the two
                loop until the tab stops answering. See `board-atoms.tsx`.
              */}
              <div
                className="flex items-center gap-2 text-sm"
                title="Switch off to stop asking the question everywhere at once. Answers already given are kept."
              >
                <Switch
                  id="cf-active"
                  checked={Boolean(isActive)}
                  onCheckedChange={(checked) =>
                    form.setValue('is_active', checked, { shouldDirty: true })
                  }
                />
                <label htmlFor="cf-active" className="cursor-pointer">
                  {isActive ? 'In use' : 'Switched off'}
                </label>
              </div>

              <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                  Cancel
                </Button>
                <Button type="submit" disabled={pending}>
                  {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                  Save field
                </Button>
              </div>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
