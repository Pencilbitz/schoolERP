'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { useRouter } from 'next/navigation';
import { useState } from 'react';
import { useForm, useWatch, type Control } from 'react-hook-form';

import { BarChart3, ChartLine, Loader2, Ruler, Shapes, Trash2 } from '@/components/icons';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, SwitchField, TextField } from '@/components/shared/form-fields';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Form, FormDescription, FormField, FormItem, FormMessage } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import { RadioGroup, RadioGroupItem } from '@/components/ui/radio-group';
import { Crown, PanelHead } from '@/features/exams/grading-ui';
import { GRAPH_SERIES_SLOT, GraphShape } from '@/features/exams/graph-shape';
import { createGraphConfig, deleteGraphConfig, updateGraphConfig } from '@/features/exams/graph-actions';
import {
  EXAM_GRAPH_CHART_HINTS,
  EXAM_GRAPH_CHART_LABELS,
  EXAM_GRAPH_CHART_TYPES,
  EXAM_GRAPH_LEVELS,
  EXAM_GRAPH_LEVEL_LABELS,
  EXAM_GRAPH_MEASURES,
  EXAM_GRAPH_MEASURE_HINTS,
  EXAM_GRAPH_MEASURE_LABELS,
  EXAM_GRAPH_SERIES,
  EXAM_GRAPH_SERIES_HINTS,
  EXAM_GRAPH_SERIES_LABELS,
  EXAM_GRAPH_SUBJECT_GROUPS,
  EXAM_GRAPH_X_BASES,
  EXAM_GRAPH_X_BASIS_LABELS,
  graphConfigSchema,
  type GraphConfigInput,
} from '@/features/exams/graph-schema';
import { vizColor } from '@/components/dashboard/palette';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ExamGraphConfigRow, ExamGraphSeries } from '@/types/database';

/**
 * The graph builder — 0349.
 *
 * ── Why the whole definition is one form and not a wizard ──────────────────
 * Every decision on this page changes the meaning of another one: an x-axis of
 * subjects makes the term list a filter rather than an axis, a measure of
 * marks makes a graph across differently-marked papers meaningless. A wizard
 * would hide the half you need to see to answer the half you are on. So it is
 * one page, in the order the sentence reads — WHAT is drawn, over WHAT SPAN,
 * along the BOTTOM, up the SIDE — and the fields that have stopped applying
 * disappear rather than sitting there disabled and wrong.
 */

export interface GraphFormOption {
  id: string;
  name: string;
  /** The term an assessment belongs to, so two "Unit Test 1"s are tellable apart. */
  note?: string;
}

export function GraphForm({
  config,
  classes,
  terms,
  exams,
  canEdit,
}: {
  config: ExamGraphConfigRow | null;
  classes: GraphFormOption[];
  terms: GraphFormOption[];
  exams: GraphFormOption[];
  canEdit: boolean;
}) {
  const router = useRouter();
  /*
    A plain pending flag, not `useTransition`. A transition is already spent by
    the time an awaited server action resolves, so a `router.push` scheduled
    inside one is dropped: the graph is created and the page never moves. And
    the flag deliberately stays true after a successful create — a button that
    springs back while the navigation compiles invites a second click and a
    second graph.
  */
  const [pending, setPending] = useState(false);

  const form = useForm<GraphConfigInput>({
    resolver: zodResolver(graphConfigSchema),
    defaultValues: {
      name: config?.name ?? '',
      class_id: config?.class_id ?? '',
      chart_type: config?.chart_type ?? 'column',
      level: config?.level ?? 'terms',
      term_ids: config?.term_ids ?? [],
      exam_ids: config?.exam_ids ?? [],
      include_total: config?.include_total ?? false,
      x_label: config?.x_label ?? '',
      x_basis: config?.x_basis ?? 'subjects',
      subject_types: config?.subject_types ?? ['core', 'elective', 'language'],
      y_label: config?.y_label ?? '',
      y_measure: config?.y_measure ?? 'percent',
      series: config?.series ?? ['student', 'average'],
      is_active: config?.is_active ?? true,
      sort_order: config?.sort_order ?? 0,
    },
  });

  const level = useWatch({ control: form.control, name: 'level' });
  const basis = useWatch({ control: form.control, name: 'x_basis' });
  const measure = useWatch({ control: form.control, name: 'y_measure' });
  const drawnSeries = useWatch({ control: form.control, name: 'series' });

  const onSubmit = form.handleSubmit(async (values) => {
    setPending(true);
    const result = config
      ? await updateGraphConfig(config.id, values)
      : await createGraphConfig(values);
    handleActionResult(form, result, { successMessage: 'Graph saved.' });

    if (!result.ok) {
      setPending(false);
      return;
    }

    if (config) {
      router.refresh();
      setPending(false);
      return;
    }

    router.push(`/exams/graphs/${result.data.id}`);
  });

  return (
    <Form {...form}>
      <form onSubmit={onSubmit} className="space-y-5">
        <section className="panel">
          <Crown tone="violet" />
          <PanelHead
            tone="violet"
            icon={Shapes}
            title="The graph"
            hint="What it is called, which classes it belongs to, and the shape it is drawn in."
          />
          <div className="space-y-4 p-4">
            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                control={form.control}
                name="name"
                label="Graph name"
                placeholder="Term comparison"
                required
                disabled={!canEdit}
              />
              <SelectField
                control={form.control}
                name="class_id"
                label="Class"
                options={classes.map((row) => ({ value: row.id, label: row.name }))}
                allowClear
                clearLabel="Every class"
                description="One graph definition is drawn for whichever class you are viewing."
                disabled={!canEdit}
              />
            </div>

            <TileGroup
              control={form.control}
              name="chart_type"
              label="Type of graph"
              options={EXAM_GRAPH_CHART_TYPES.map((value) => ({
                value,
                label: EXAM_GRAPH_CHART_LABELS[value],
                hint: EXAM_GRAPH_CHART_HINTS[value],
                /* The shape, in the colours of the lines currently ticked — the
                   question "which of these three" is a question about a picture
                   and was being asked in three sentences. */
                preview: (
                  <GraphShape
                    chart={value}
                    series={(drawnSeries ?? []) as ExamGraphSeries[]}
                    className="h-10 w-full"
                  />
                ),
              }))}
              columns={3}
              disabled={!canEdit}
            />
          </div>
        </section>

        <section className="panel">
          <Crown tone="sky" />
          <PanelHead
            tone="sky"
            icon={ChartLine}
            title="What it covers"
            hint="The span of the picture. Nothing outside it is read."
          />
          <div className="space-y-4 p-4">
            <TileGroup
              control={form.control}
              name="level"
              label="Graph level"
              options={EXAM_GRAPH_LEVELS.map((value) => ({
                value,
                label: EXAM_GRAPH_LEVEL_LABELS[value],
              }))}
              columns={3}
              disabled={!canEdit}
            />

            {level === 'terms' && (
              <>
                <CheckList
                  control={form.control}
                  name="term_ids"
                  label="Terms"
                  options={terms}
                  empty="This year has no terms yet — they are made in Academic Structure."
                  disabled={!canEdit}
                />
                <SwitchField
                  control={form.control}
                  name="include_total"
                  label="Draw the year’s total as well"
                  description="One extra column at the end, covering every assessment in the terms you choose. It is not an average of the columns next to it."
                  disabled={!canEdit}
                />
              </>
            )}

            {level === 'assessments' && (
              <CheckList
                control={form.control}
                name="exam_ids"
                label="Assessments"
                options={exams}
                empty="This year has no assessments yet."
                disabled={!canEdit}
              />
            )}

            {level === 'session' && (
              <p className="rounded-card border border-border bg-surface/60 px-3 py-2 text-sm text-muted-foreground">
                Every assessment this year, whichever term it sits in.
              </p>
            )}
          </div>
        </section>

        <section className="panel">
          <Crown tone="emerald" />
          <PanelHead
            tone="emerald"
            icon={BarChart3}
            title="Along the bottom"
            hint="What one position on the x-axis is, and which subjects are in the picture."
          />
          <div className="space-y-4 p-4">
            <TextField
              control={form.control}
              name="x_label"
              label="X-axis name"
              placeholder={EXAM_GRAPH_X_BASIS_LABELS[basis ?? 'subjects']}
              description="Left blank, the axis is named after what is on it."
              disabled={!canEdit}
            />
            <TileGroup
              control={form.control}
              name="x_basis"
              label="Positions are"
              options={EXAM_GRAPH_X_BASES.map((value) => ({
                value,
                label: EXAM_GRAPH_X_BASIS_LABELS[value],
                disabled: value === 'terms' && level === 'assessments',
              }))}
              columns={3}
              disabled={!canEdit}
            />

            {basis === 'subjects' && (
              <FormField
                control={form.control}
                name="subject_types"
                render={({ field }) => {
                  const chosen: string[] = Array.isArray(field.value) ? field.value : [];
                  const toggle = (value: string, on: boolean) =>
                    field.onChange(
                      on ? [...chosen, value] : chosen.filter((entry) => entry !== value),
                    );
                  return (
                    <FormItem>
                      <Label className="text-sm font-medium">Subjects drawn</Label>
                      <div className="grid gap-3 sm:grid-cols-2">
                        {EXAM_GRAPH_SUBJECT_GROUPS.map((group) => {
                          const values = group.types.map((type) => type.value as string);
                          const all = values.every((value) => chosen.includes(value));
                          return (
                            <div
                              key={group.label}
                              className="space-y-2 rounded-card border border-border bg-surface/60 p-3"
                            >
                              <div className="flex items-start gap-3">
                                <Checkbox
                                  id={`group-${group.label}`}
                                  checked={all}
                                  disabled={!canEdit}
                                  onCheckedChange={(next) =>
                                    field.onChange(
                                      next
                                        ? [...new Set([...chosen, ...values])]
                                        : chosen.filter((entry) => !values.includes(entry)),
                                    )
                                  }
                                  className="mt-0.5"
                                />
                                <div className="space-y-0.5 leading-none">
                                  <Label htmlFor={`group-${group.label}`} className="cursor-pointer">
                                    {group.label}
                                  </Label>
                                  <FormDescription>{group.hint}</FormDescription>
                                </div>
                              </div>
                              <div className="space-y-2 pl-7">
                                {group.types.map((type) => (
                                  <div key={type.value} className="flex items-center gap-3">
                                    <Checkbox
                                      id={`type-${type.value}`}
                                      checked={chosen.includes(type.value)}
                                      disabled={!canEdit}
                                      onCheckedChange={(next) => toggle(type.value, next === true)}
                                    />
                                    <Label htmlFor={`type-${type.value}`} className="cursor-pointer">
                                      {type.label}
                                    </Label>
                                  </div>
                                ))}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                      <FormMessage />
                    </FormItem>
                  );
                }}
              />
            )}
          </div>
        </section>

        <section className="panel">
          <Crown tone="amber" />
          <PanelHead
            tone="amber"
            icon={Ruler}
            title="Up the side"
            hint="What the height of a mark means, and whose figures are drawn."
          />
          <div className="space-y-4 p-4">
            <TextField
              control={form.control}
              name="y_label"
              label="Y-axis name"
              placeholder={EXAM_GRAPH_MEASURE_LABELS[measure ?? 'percent']}
              disabled={!canEdit}
            />
            <TileGroup
              control={form.control}
              name="y_measure"
              label="Heights are"
              options={EXAM_GRAPH_MEASURES.map((value) => ({
                value,
                label: EXAM_GRAPH_MEASURE_LABELS[value],
                hint: EXAM_GRAPH_MEASURE_HINTS[value],
              }))}
              columns={3}
              disabled={!canEdit}
            />

            <FormField
              control={form.control}
              name="series"
              render={({ field }) => {
                const chosen: string[] = Array.isArray(field.value) ? field.value : [];
                return (
                  <FormItem>
                    <Label className="text-sm font-medium">Lines drawn</Label>
                    <div className="grid gap-2 sm:grid-cols-2">
                      {EXAM_GRAPH_SERIES.map((name) => (
                        <div
                          key={name}
                          className="flex items-start gap-3 rounded-card border border-border bg-surface/60 p-3"
                        >
                          <Checkbox
                            id={`series-${name}`}
                            checked={chosen.includes(name)}
                            disabled={!canEdit}
                            onCheckedChange={(next) =>
                              field.onChange(
                                next === true
                                  ? [...chosen, name]
                                  : chosen.filter((entry) => entry !== name),
                              )
                            }
                            className="mt-0.5"
                          />
                          <div className="space-y-0.5 leading-none">
                            <Label
                              htmlFor={`series-${name}`}
                              className="cursor-pointer items-center gap-1.5"
                            >
                              {/* The colour it will be drawn in. The slot follows
                                  the series name for ever, so this swatch is a
                                  promise the chart keeps. */}
                              <span
                                className="size-2.5 shrink-0 rounded-[3px]"
                                style={{ background: vizColor(GRAPH_SERIES_SLOT[name]) }}
                                aria-hidden
                              />
                              {EXAM_GRAPH_SERIES_LABELS[name]}
                            </Label>
                            <FormDescription>{EXAM_GRAPH_SERIES_HINTS[name]}</FormDescription>
                          </div>
                        </div>
                      ))}
                    </div>
                    <FormMessage />
                  </FormItem>
                );
              }}
            />

            <div className="grid gap-4 md:grid-cols-2">
              <TextField
                control={form.control}
                name="sort_order"
                label="Order"
                type="number"
                description="Its position in the list of graphs."
                disabled={!canEdit}
              />
              <SwitchField
                control={form.control}
                name="is_active"
                label="In use"
                description="Off keeps the definition and stops it being drawn."
                disabled={!canEdit}
              />
            </div>
          </div>
        </section>

        {canEdit && (
          <div className="flex flex-wrap items-center gap-2">
            <Button type="submit" disabled={pending}>
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {config ? 'Save graph' : 'Create graph'}
            </Button>
            {config && (
              <span className="ml-auto">
                <ConfirmDialog
                  trigger={
                    <Button type="button" variant="ghost" size="sm">
                      <Trash2 className="size-4" aria-hidden />
                      Delete
                    </Button>
                  }
                  title="Delete this graph?"
                  description="The definition goes. No marks or results are touched."
                  confirmLabel="Delete"
                  destructive
                  onConfirm={async () => {
                    const result = await deleteGraphConfig(config.id);
                    toastResult(result, 'Graph deleted.');
                    if (result.ok) router.push('/exams/graphs');
                  }}
                />
              </span>
            )}
          </div>
        )}
      </form>
    </Form>
  );
}

/** A radio group drawn as tiles — the shape the decision deserves on this page. */
function TileGroup({
  control,
  name,
  label,
  options,
  columns,
  disabled,
}: {
  control: Control<GraphConfigInput>;
  name: 'chart_type' | 'level' | 'x_basis' | 'y_measure';
  label: string;
  options: {
    value: string;
    label: string;
    hint?: string;
    disabled?: boolean;
    /** Drawn above the label — for a choice whose answer is a shape. */
    preview?: React.ReactNode;
  }[];
  columns: 2 | 3;
  disabled?: boolean;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => (
        <FormItem>
          <Label className="text-sm font-medium">{label}</Label>
          <RadioGroup
            value={String(field.value ?? '')}
            onValueChange={field.onChange}
            disabled={disabled}
            className={cn('grid gap-2', columns === 3 ? 'sm:grid-cols-3 2xl:grid-fill-3' : 'sm:grid-cols-2')}
          >
            {/* The tile is a <div> and its wording a SIBLING <label htmlFor>.
                It used to be a <label> that both wrapped the RadioGroupItem and
                named it by id: Radix renders that as a <button>, a <label>
                forwards activation to the control it wraps, and the two re-fire
                at each other until the main thread stops answering. */}
            {options.map((option) => (
              <div
                key={option.value}
                className={cn(
                  'flex items-start gap-3 rounded-card border p-3 transition-colors',
                  field.value === option.value
                    ? 'border-primary/50 bg-primary/5'
                    : 'border-border hover:bg-muted/40',
                  (disabled || option.disabled) && 'opacity-60 hover:bg-transparent',
                )}
              >
                <RadioGroupItem
                  value={option.value}
                  id={`${name}-${option.value}`}
                  disabled={option.disabled}
                  className="mt-0.5"
                />
                <label
                  htmlFor={`${name}-${option.value}`}
                  className={cn(
                    'min-w-0 flex-1 space-y-0.5',
                    disabled || option.disabled ? 'cursor-not-allowed' : 'cursor-pointer',
                  )}
                >
                  <span className="block text-sm font-medium">{option.label}</span>
                  {option.preview && <span className="block py-1.5">{option.preview}</span>}
                  {option.hint && (
                    <span className="block text-xs text-muted-foreground">{option.hint}</span>
                  )}
                </label>
              </div>
            ))}
          </RadioGroup>
          <FormMessage />
        </FormItem>
      )}
    />
  );
}

/** A list of things to tick — terms, assessments. */
function CheckList({
  control,
  name,
  label,
  options,
  empty,
  disabled,
}: {
  control: Control<GraphConfigInput>;
  name: 'term_ids' | 'exam_ids';
  label: string;
  options: GraphFormOption[];
  empty: string;
  disabled?: boolean;
}) {
  return (
    <FormField
      control={control}
      name={name}
      render={({ field }) => {
        const chosen: string[] = Array.isArray(field.value) ? field.value : [];
        if (options.length === 0) {
          return (
            <FormItem>
              <Label className="text-sm font-medium">{label}</Label>
              <p className="rounded-card border border-border bg-surface/60 px-3 py-2 text-sm text-muted-foreground">
                {empty}
              </p>
              <FormMessage />
            </FormItem>
          );
        }
        return (
          <FormItem>
            <Label className="text-sm font-medium">{label}</Label>
            <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3">
              {options.map((option) => (
                <div
                  key={option.id}
                  className="flex items-start gap-3 rounded-card border border-border bg-surface/60 p-3"
                >
                  <Checkbox
                    id={`${name}-${option.id}`}
                    checked={chosen.includes(option.id)}
                    disabled={disabled}
                    onCheckedChange={(next) =>
                      field.onChange(
                        next === true
                          ? [...chosen, option.id]
                          : chosen.filter((entry) => entry !== option.id),
                      )
                    }
                    className="mt-0.5"
                  />
                  <div className="space-y-0.5 leading-none">
                    <Label htmlFor={`${name}-${option.id}`} className="cursor-pointer">
                      {option.name}
                    </Label>
                    {option.note && <FormDescription>{option.note}</FormDescription>}
                  </div>
                </div>
              ))}
            </div>
            <FormMessage />
          </FormItem>
        );
      }}
    />
  );
}
