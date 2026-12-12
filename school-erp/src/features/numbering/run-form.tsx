'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import { Loader2, RotateCcw, Save, Trash2 } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useId, useMemo } from 'react';
import { useForm, type UseFormReturn } from 'react-hook-form';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { FieldGroup, SelectField, TextField } from '@/components/shared/form-fields';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Form } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import { deleteNumberSeries, saveNumberSeries } from '@/features/numbering/actions';
import {
  DIMENSIONS,
  DIMENSION_HINTS,
  DIMENSION_LABELS,
  DIMENSION_UNAVAILABLE,
  RESET_LABELS,
  TARGET_LABELS,
  type SeriesDefinition,
} from '@/features/numbering/catalogue';
import { formatSeriesNo } from '@/features/numbering/format';
import type { SeriesRun, SeriesState, TargetOption } from '@/features/numbering/queries';
import { numberSeriesSchema, type NumberSeriesInput } from '@/features/numbering/schema';
import { TEMPLATE_GALLERY } from '@/features/templates/routes';
import { useTransition } from '@/hooks/use-transition';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type {
  NumberSeriesDimension,
  NumberSeriesReset,
  NumberSeriesTargetKind,
  TemplateKind,
} from '@/types/database';

/**
 * The editor for one run of one document's numbering, and the two panels that
 * explain it.
 *
 * ── Why this is not inside the screen that first drew it ────────────────────
 * It was, and then a second screen needed it. The fee module keeps its own
 * numbering page — every number the office puts on a fee document, on the page
 * the bursar already has open — and a run edited there must be the same run,
 * saved by the same action, guarded the same way. A copy of this form would be
 * two forms drifting apart over a table where drift means a school issues a
 * number twice. So the form lives here and both screens render it.
 */

const RESET_OPTIONS = (Object.keys(RESET_LABELS) as NumberSeriesReset[]).map((value) => ({
  value,
  label: RESET_LABELS[value],
}));

/** A blank named run, ready to be filled in under this document type. */
export function newRun(definition: SeriesDefinition, existing: number): SeriesRun {
  return {
    id: null,
    name: '',
    prefix: definition.fallback.prefix,
    suffix: definition.fallback.suffix,
    padding: definition.fallback.padding,
    next_number: 1,
    dimensions: [],
    reset_period: definition.fallback.reset_period,
    sort_order: existing,
    targets: [],
    preview: '',
    sampled: false,
    builtIn: false,
  };
}
/**
 * One run — the default one, or a named one.
 *
 * The two are the same form with three differences, all of them consequences of
 * one fact: the default run is what a document falls back to. So it has no name
 * to type, nothing to claim (a target on it would make it compete with the runs
 * it backs up), and no delete, because a document type without one would
 * silently drop back to the built-in shape.
 */
export function RunForm({
  definition,
  run,
  targetOptions,
  sessionToken,
  canEdit,
  onCancel,
}: {
  definition: SeriesDefinition;
  run: SeriesRun;
  targetOptions: TargetOption[];
  sessionToken: string;
  canEdit: boolean;
  /** Present only while a new run is being added. */
  onCancel?: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const isDefault = run.name === null;

  const form = useForm<NumberSeriesInput>({
    resolver: zodResolver(numberSeriesSchema),
    values: {
      id: run.id,
      doc_type: definition.key,
      name: run.name,
      prefix: run.prefix,
      suffix: run.suffix,
      padding: run.padding,
      next_number: run.next_number,
      by_template: run.dimensions.includes('template'),
      by_class: run.dimensions.includes('class'),
      by_fee_type: run.dimensions.includes('fee_type'),
      by_fee_category: run.dimensions.includes('fee_category'),
      reset_period: run.reset_period,
      sort_order: run.sort_order,
      targets: run.targets,
    },
  });

  const values = form.watch();
  const dirty = form.formState.isDirty;

  // Named from the options rather than the ids, because a badge reading
  // "2026-27" is the answer and a uuid is not.
  const years = (values.targets ?? [])
    .filter((target) => target.kind === 'academic_session')
    .map(
      (target) =>
        targetOptions.find(
          (option) => option.kind === 'academic_session' && option.id === target.ref_id,
        )?.name ?? '',
    )
    .filter(Boolean);

  const on = (dimension: NumberSeriesDimension) => Boolean(values[DIMENSION_FIELD[dimension]]);
  const countsOnce = !DIMENSIONS.some(on);

  // A saved run shows the database's own answer; one being edited shows the
  // mirror, against the same samples the server previews with.
  const unsaved = run.id === null && !run.builtIn;
  const preview =
    dirty || unsaved
      ? formatSeriesNo(
          values.prefix ?? '',
          values.suffix ?? '',
          values.padding,
          values.next_number,
          {
            session: sessionToken,
            template: on('template') ? (definition.sample?.template ?? null) : null,
            className: on('class') ? (definition.sample?.scoped ?? null) : null,
            feeType: on('fee_type') ? 'Transport Fee' : null,
            feeCategory: on('fee_category') ? 'RTE' : null,
          },
        )
      : run.preview;

  function onSubmit(input: NumberSeriesInput) {
    startTransition(async () => {
      const result = await saveNumberSeries(input);
      if (handleActionResult(form, result, { successMessage: `${definition.label} saved.` })) {
        onCancel?.();
        router.refresh();
      }
    });
  }

  return (
    <div className="rounded-md border p-3">
      <Form {...form}>
        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-3" noValidate>
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-0.5">
              <p className="flex flex-wrap items-center gap-2 text-[0.8125rem] font-medium">
                {isDefault ? 'Main series' : (run.name || 'New series')}
                {isDefault && <Badge variant="outline">Used by default</Badge>}
                {run.builtIn && <Badge variant="outline">Not set up yet</Badge>}
                {/* Which year this series belongs to, stated on the series
                    rather than left inside the picker — "which year is this
                    one for" is the question somebody opens this card to
                    answer, and every year is the answer for most of them. */}
                {definition.byYear && !isDefault && (
                  <span
                    className={cn(
                      'rounded-md px-2 py-0.5 text-xs font-medium',
                      years.length > 0
                        ? 'bg-chart-4/15 text-chart-4'
                        : 'bg-muted text-muted-foreground',
                    )}
                  >
                    {years.length > 0 ? years.join(', ') : 'All years'}
                  </span>
                )}
              </p>
              <p className="text-xs text-muted-foreground">
                {isDefault
                  ? 'Used for every document that no other series below covers.'
                  : 'Used only by what you tick below. If two series cover the same document, the more exact one wins.'}
              </p>
            </div>
            <div className="shrink-0 text-right">
              <Badge variant="secondary" className="font-mono">
                {preview || '—'}
              </Badge>
              <p className="mt-1 text-[0.65rem] text-muted-foreground">
                {dirty || unsaved ? 'after you save' : run.sampled ? 'example' : 'next number'}
              </p>
            </div>
          </div>

          {!isDefault && (
            <TextField
              control={form.control}
              name="name"
              label="Series name"
              disabled={!canEdit}
              placeholder="Transport desk"
              description="Your own name for it. Changing the name starts its counting again from the first number."
            />
          )}

          <FieldGroup columns={4}>
            <TextField
              control={form.control}
              name="prefix"
              label="Start text"
              disabled={!canEdit}
              placeholder="ADM/"
              description="Comes before the number."
            />
            <TextField
              control={form.control}
              name="padding"
              label="Digits"
              type="number"
              min={1}
              max={10}
              disabled={!canEdit}
              description="4 gives 0001."
            />
            <TextField
              control={form.control}
              name="next_number"
              label={countsOnce ? 'Next number' : 'New counters start at'}
              type="number"
              min={1}
              disabled={!canEdit}
              description={
                countsOnce
                  ? 'The next document gets this one.'
                  : 'Counting already started stays where it is.'
              }
            />
            <TextField
              control={form.control}
              name="suffix"
              label="End text"
              disabled={!canEdit}
              placeholder="optional"
              description="Comes after the number."
            />
          </FieldGroup>

          <FieldGroup columns={2}>
            <SelectField
              control={form.control}
              name="reset_period"
              label="Start again from 1"
              options={RESET_OPTIONS}
              disabled={!canEdit}
              description={
                values.reset_period === 'yearly'
                  ? `Goes back to 1 on the first document of a new session. Add {session} to the start text, or ${
                      sessionToken || 'this year'
                    } will repeat last year's numbers.`
                  : undefined
              }
            />
          </FieldGroup>

          <DimensionPicker definition={definition} form={form} canEdit={canEdit} />

          {!isDefault && (
            <TargetPicker
              definition={definition}
              form={form}
              options={targetOptions}
              canEdit={canEdit}
            />
          )}

          {canEdit && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {!isDefault && run.id && (
                <ConfirmDialog
                  trigger={
                    <Button type="button" variant="ghost" className="mr-auto text-destructive">
                      <Trash2 className="size-4" aria-hidden />
                      Remove
                    </Button>
                  }
                  title={`Remove “${run.name}”?`}
                  description="Documents that used it fall back to the default series. Its counter is kept, so if you create it again later it continues from where it stopped, instead of reusing numbers that were already issued."
                  confirmLabel="Remove run"
                  destructive
                  onConfirm={async () => {
                    toastResult(await deleteNumberSeries({ id: run.id }), 'Run removed.');
                    router.refresh();
                  }}
                />
              )}
              {onCancel && (
                <Button type="button" variant="ghost" onClick={onCancel}>
                  Cancel
                </Button>
              )}
              {dirty && !onCancel && (
                <Button type="button" variant="ghost" onClick={() => form.reset()}>
                  <RotateCcw className="size-4" aria-hidden />
                  Undo
                </Button>
              )}
              <Button type="submit" disabled={pending || (!dirty && run.id !== null)}>
                {pending ? (
                  <Loader2 className="size-4 animate-spin" aria-hidden />
                ) : (
                  <Save className="size-4" aria-hidden />
                )}
                Save
              </Button>
            </div>
          )}
        </form>
      </Form>
    </div>
  );
}

type RunFormApi = UseFormReturn<NumberSeriesInput>;

const DIMENSION_FIELD: Record<NumberSeriesDimension, keyof NumberSeriesInput> = {
  template: 'by_template',
  class: 'by_class',
  fee_type: 'by_fee_type',
  fee_category: 'by_fee_category',
};

/**
 * How finely this run counts.
 *
 * Four independent switches rather than 0089's one-of-three, which could not
 * say "per class whatever the design" and had nowhere to put a fee head at all.
 *
 * A document is only offered what its issuing path can actually supply — see
 * `dimensions` in the catalogue. Where a school would reasonably expect a
 * switch that is missing, the reason is printed rather than left to be guessed
 * at: "why can I number challans per fee head but not receipts" has a real
 * answer, and it is about when the number is stamped.
 */
function DimensionPicker({
  definition,
  form,
  canEdit,
}: {
  definition: SeriesDefinition;
  form: RunFormApi;
  canEdit: boolean;
}) {
  const available = new Set(definition.dimensions);
  const explained = DIMENSION_UNAVAILABLE[definition.key] ?? {};
  // Several runs of the same series render side by side, so the dimension name
  // alone is not a unique id — a duplicate would point every book's label at
  // the first book's tick.
  const idPrefix = useId();

  if (available.size === 0) {
    return (
      <p className="rounded-md border bg-muted/30 p-2.5 text-xs text-muted-foreground">
        {definition.noCounterSplit ??
          'One count, for the whole school. When this number is given out, the system does not ' +
            'yet know the class, the design or the fee head — so it cannot count them apart.'}
      </p>
    );
  }

  return (
    <div className="rounded-md border bg-muted/30 p-2.5">
      <Label className="text-[0.8125rem] font-medium">Count separately for</Label>
      <p className="mt-0.5 text-xs text-muted-foreground">
        All off = one count for everything. Each tick starts a separate count.
      </p>
      <div className="mt-2 grid gap-2 sm:grid-cols-2">
        {DIMENSIONS.filter((dimension) => available.has(dimension)).map((dimension) => {
          const field = DIMENSION_FIELD[dimension];
          const checked = Boolean(form.watch(field));
          return (
            /*
              The words are a sibling `<label>` pointing at the tick, not a
              `<label>` around it: Radix renders a button, a wrapping label
              forwards activation back to the control it contains, and the two
              loop until the tab stops answering. See `board-atoms.tsx`.
            */
            <div key={dimension} className="flex items-start gap-2.5 text-sm">
              <Checkbox
                id={`${idPrefix}-${dimension}`}
                checked={checked}
                disabled={!canEdit}
                onCheckedChange={(next) =>
                  form.setValue(field, next === true, { shouldDirty: true })
                }
                className="mt-0.5"
              />
              <label htmlFor={`${idPrefix}-${dimension}`}>
                <span className="font-medium">{DIMENSION_LABELS[dimension]}</span>
                <span className="block text-xs text-muted-foreground">
                  {DIMENSION_HINTS[dimension]}
                </span>
              </label>
            </div>
          );
        })}
      </div>

      {DIMENSIONS.filter((dimension) => !available.has(dimension) && explained[dimension]).map(
        (dimension) => (
          <p key={dimension} className="mt-2.5 text-xs text-muted-foreground">
            <span className="font-medium">{DIMENSION_LABELS[dimension]}</span> is not offered here.{' '}
            {explained[dimension]}
          </p>
        ),
      )}
    </div>
  );
}

/**
 * Which documents a named run claims.
 *
 * ── The rule, said on the screen ────────────────────────────────────────────
 * Within a list it is an OR — pick two classes and both are claimed. Across
 * lists it is an AND — pick a class and a fee head and only that head, in that
 * class, is claimed. That is what makes "senior school transport" expressible,
 * and it is not guessable, so the panel says it.
 */
function TargetPicker({
  definition,
  form,
  options,
  canEdit,
}: {
  definition: SeriesDefinition;
  form: RunFormApi;
  options: TargetOption[];
  canEdit: boolean;
}) {
  const selected: { kind: NumberSeriesTargetKind; ref_id: string }[] = form.watch('targets') ?? [];

  // The academic year is a claim, not a way of counting, so it is offered here
  // and nowhere else — and only for the documents whose issuing path knows the
  // year when the number is taken (0241).
  // `targetKinds` where a document may be CLAIMED BY something it may not be
  // COUNTED BY — the admission number since 0505. Everywhere else the two are
  // the same list and `dimensions` answers both.
  const kinds: NumberSeriesTargetKind[] = [
    ...(definition.targetKinds ?? definition.dimensions),
    ...(definition.byYear ? (['academic_session'] as NumberSeriesTargetKind[]) : []),
  ];

  // A design is only offerable from the galleries this document is printed
  // from: a bonafide design has no business claiming a fee challan.
  const designKinds = useMemo(
    () => new Set<string>(definition.templateKinds as string[]),
    [definition.templateKinds],
  );

  const optionsFor = (kind: NumberSeriesTargetKind) =>
    options.filter(
      (option) =>
        option.kind === kind && (kind !== 'template' || designKinds.has(option.detail ?? '')),
    );

  function toggle(kind: NumberSeriesTargetKind, refId: string, next: boolean) {
    const without = selected.filter((row) => !(row.kind === kind && row.ref_id === refId));
    form.setValue('targets', next ? [...without, { kind, ref_id: refId }] : without, {
      shouldDirty: true,
    });
  }

  const usable = kinds.filter((kind) => optionsFor(kind).length > 0);

  return (
    <div className="rounded-md border bg-muted/30 p-2.5">
      <Label className="text-[0.8125rem] font-medium">Where this series is used</Label>
      <p className="mt-0.5 text-xs text-muted-foreground">
        Tick two classes → both use it. Tick one class <em>and</em> one fee head → only that fee
        head, in that class. Tick nothing at all → nothing uses it.
      </p>

      {usable.length === 0 ? (
        <p className="mt-2.5 text-xs text-muted-foreground">
          Nothing to tick yet. Add classes, designs or fee heads first.
        </p>
      ) : (
        <div className="mt-2.5 space-y-3">
          {usable.map((kind) => (
            <div key={kind}>
              <p className="text-xs font-medium text-muted-foreground">
                {TARGET_LABELS[kind]}
                {kind === 'academic_session' && (
                  <span className="ml-1.5 font-normal">
                    — tick none for every year
                  </span>
                )}
              </p>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {optionsFor(kind).map((option) => {
                  const checked = selected.some(
                    (row) => row.kind === kind && row.ref_id === option.id,
                  );
                  return (
                    <button
                      key={option.id}
                      type="button"
                      disabled={!canEdit}
                      onClick={() => toggle(kind, option.id, !checked)}
                      className={
                        checked
                          ? 'rounded-md border border-primary bg-primary/10 px-2 py-1 text-xs font-medium'
                          : 'rounded-md border bg-background px-2 py-1 text-xs hover:bg-accent'
                      }
                    >
                      {option.name}
                    </button>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

/**
 * Which papers this series comes out on, and the word that puts it there.
 *
 * ── Why a settings screen names designs ─────────────────────────────────────
 * Changing a prefix is not an abstract act — it changes what the office hands
 * over next week — and until this panel existed the only way to know which
 * documents a series touched was to have written the catalogue. A school that
 * cannot see FDC belongs to its fee due certificate will either not change it
 * or change it in the dark, and both are the same failure.
 *
 * The token is the other half, and the half with a silent failure mode: the
 * number is allocated as the document is issued whether or not the design
 * prints it, so a design that never mentions `{{certificate_no}}` burns the
 * series and shows nothing. Nothing errors, and there is no screen that would
 * have said so. This one does.
 */
export function SeriesMapping({ state }: { state: SeriesState }) {
  const { definition, designs } = state;
  if (definition.templateKinds.length === 0 && !definition.token) return null;

  return (
    <div className="rounded-md border bg-muted/30 p-2.5 text-xs">
      <p className="text-[0.8125rem] font-medium">Where this number is printed</p>
      <div className="mt-1.5 space-y-1.5 text-muted-foreground">
        {definition.templateKinds.length > 0 &&
          (designs.length > 0 ? (
            <p className="flex flex-wrap items-center gap-1.5">
              {designs.map((design) => (
                <Link
                  key={`${design.kind}-${design.name}`}
                  href={design.href}
                  className="inline-flex items-center gap-1 rounded-md border bg-background px-2 py-0.5 text-xs hover:bg-accent"
                >
                  {design.name}
                  {design.inactive && <span className="text-muted-foreground">(off)</span>}
                </Link>
              ))}
            </p>
          ) : (
            <p>
              No design made yet, so this number is not printed anywhere.{' '}
              <Link
                href={TEMPLATE_GALLERY[definition.templateKinds[0] as TemplateKind]}
                className="underline underline-offset-4"
              >
                Design one
              </Link>
              .
            </p>
          ))}

        {definition.token && (
          <p>
            Put{' '}
            <code className="rounded bg-background px-1 py-0.5 font-mono text-xs">
              {`{{${definition.token}}}`}
            </code>{' '}
            in a design to print it. The number is still used up even if no design shows it.
          </p>
        )}
      </div>
    </div>
  );
}
