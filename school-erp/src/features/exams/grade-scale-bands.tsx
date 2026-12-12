'use client';

import { useId, useState } from 'react';

import { ArrowDown, ArrowUp, Plus, TriangleAlert, Trash2, Wand2, X } from '@/components/icons';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  bandForPercent,
  checkScale,
  closeGaps,
  liveBands,
  orderedBands,
  type ScaleIssue,
} from '@/features/exams/grade-scale-check';
import { FILTER_SELECT } from '@/features/exams/grading-ui';
import { roundPercent } from '@/features/exams/rule-cascade';
import { cn } from '@/lib/utils';
import type { GradeScaleKind } from '@/types/database';

/**
 * Drawing bands — the table, what is wrong with it, and a mark to try against it.
 *
 * ── Why this is shared rather than written twice ──────────────────────────
 * Two screens draw bands: the create-a-scale wizard's third step and the band
 * editor on a scale's own page. They were different tables with different rules
 * — the editor warned about gaps and overlaps, the wizard about nothing at all
 * — so the same scale was sound on one screen and refused on the other, and the
 * refusal arrived from Postgres with a constraint name in it. One table now,
 * one set of sentences, and `grade-scale-check.ts` behind both.
 *
 * ── Why a mark can be typed in ────────────────────────────────────────────
 * The question somebody drawing a scale is actually asking is "what does 87
 * get?", and eight rows of ranges is a slow way to answer it. The box answers
 * it with the same arithmetic `grade_for()` uses in the database, so the screen
 * cannot promise a grade the results engine would not give.
 */

/** A band as the editing screens hold it. Strings, because they are inputs. */
export interface BandRow {
  /** Stable across reorders, so React keeps the focused input focused. */
  key: string;
  grade: string;
  min: string;
  max: string;
  point: string;
  remark: string;
  isPass: boolean;
  description: string;
  color: string;
}

let counter = 0;
export const bandKey = () => `band-${(counter += 1)}`;

export const emptyBand = (): BandRow => ({
  key: bandKey(),
  grade: '',
  min: '',
  max: '',
  point: '',
  remark: '',
  isPass: true,
  description: '',
  color: '',
});

/** A preset's bands in this shape. */
export const rowsFromPreset = (
  bands: { grade: string; from: string; to: string; point: string; remark: string; isPass: boolean }[],
): BandRow[] =>
  bands.map((band) => ({
    key: bandKey(),
    grade: band.grade,
    min: band.from,
    max: band.to,
    point: band.point,
    remark: band.remark,
    isPass: band.isPass,
    description: '',
    color: '',
  }));

/**
 * What a save sends. `min_percent`/`max_percent` are null on a list scale —
 * which is what 0192's shape guard requires, and not a nought, which would
 * claim the band covers 0%.
 */
export function bandsForSave(kind: GradeScaleKind, rows: BandRow[]) {
  const ordinal = kind === 'ordinal';
  return orderedBands(kind, rows)
    .filter((row) => row.grade.trim() !== '')
    .map((row) => ({
      grade: row.grade.trim(),
      min_percent: ordinal ? null : Number(row.min) || 0,
      max_percent: ordinal ? null : Number(row.max) || 0,
      grade_point: row.point.trim() === '' ? null : Number(row.point),
      remark: row.remark.trim(),
      is_pass: row.isPass,
      description: row.description.trim(),
      color: row.color.trim(),
    }));
}

/* -------------------------------------------------------------------------- */
/* What is wrong with it                                                      */
/* -------------------------------------------------------------------------- */

export function IssueList({ issues }: { issues: ScaleIssue[] }) {
  if (issues.length === 0) return null;
  const errors = issues.filter((issue) => issue.level === 'error');
  const warnings = issues.filter((issue) => issue.level === 'warning');

  return (
    <div className="space-y-2">
      {errors.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-destructive/40 bg-destructive-subtle/40 p-3 text-sm text-destructive">
          {errors.map((issue) => (
            <li key={issue.key} className="flex items-start gap-2">
              <X className="mt-0.5 size-3.5 shrink-0" aria-hidden />
              <span>{issue.message}</span>
            </li>
          ))}
          <li className="pt-1 font-medium">
            These have to be fixed before the scale can be saved. A mark must land in
            exactly one band, and a grade may appear only once.
          </li>
        </ul>
      )}

      {warnings.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
          {warnings.map((issue) => (
            <li key={issue.key} className="flex items-start gap-2">
              <TriangleAlert className="mt-0.5 size-3.5 shrink-0 text-warning-strong" aria-hidden />
              <span className="text-muted-foreground">{issue.message}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Trying a mark against it                                                   */
/* -------------------------------------------------------------------------- */

export function MarkTester({ rows }: { rows: BandRow[] }) {
  const [typed, setTyped] = useState('');
  const id = useId();

  const percent = typed.trim() === '' ? null : Number(typed);
  const valid = percent !== null && Number.isFinite(percent) && percent >= 0 && percent <= 100;
  const hit = valid ? bandForPercent(rows, percent) : null;

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface/60 px-3 py-2.5">
      <Label htmlFor={id} className="text-xs font-medium whitespace-nowrap">
        Try a mark
      </Label>
      <Input
        id={id}
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        inputMode="decimal"
        placeholder="87"
        className="h-8 w-20 tabular-nums"
        aria-describedby={`${id}-answer`}
      />
      <p id={`${id}-answer`} className="min-w-0 flex-1 text-xs" aria-live="polite">
        {typed.trim() === '' ? (
          <span className="text-muted-foreground">
            Type a percentage and this says which band it lands in.
          </span>
        ) : !valid ? (
          <span className="text-muted-foreground">A percentage between 0 and 100.</span>
        ) : hit ? (
          <span>
            <span className="font-semibold">{percent}%</span> prints{' '}
            <span
              className={cn(
                'rounded px-1.5 py-0.5 font-semibold',
                hit.isPass
                  ? 'bg-success-subtle text-success-strong'
                  : 'bg-destructive/10 text-destructive',
              )}
            >
              {hit.grade}
            </span>
            {hit.remark && <span className="text-muted-foreground"> — {hit.remark}</span>}
            {!hit.isPass && <span className="text-muted-foreground"> (printed as a fail)</span>}
          </span>
        ) : (
          <span className="font-medium text-warning-strong">
            {percent}% falls in no band, so the report card prints a dash.
          </span>
        )}
      </p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The table                                                                  */
/* -------------------------------------------------------------------------- */

export function BandTable({
  rows,
  kind,
  canEdit,
  onChange,
}: {
  rows: BandRow[];
  kind: GradeScaleKind;
  canEdit: boolean;
  onChange: (rows: BandRow[]) => void;
}) {
  const ordinal = kind === 'ordinal';

  const update = (key: string, patch: Partial<BandRow>) =>
    onChange(rows.map((row) => (row.key === key ? { ...row, ...patch } : row)));

  /** A list's order IS its meaning, so it can be moved; a percentage scale's order is its ranges. */
  const move = (index: number, by: -1 | 1) => {
    const target = index + by;
    if (target < 0 || target >= rows.length) return;
    const next = [...rows];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2">
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() => onChange([...rows, emptyBand()])}
          >
            <Plus className="size-4" aria-hidden />
            Add band
          </Button>

          {!ordinal && rows.length > 0 && (
            <>
              <Button
                type="button"
                size="sm"
                variant="outline"
                title="Pull every band's top down to just below the band above it, and set the ends to 0 and 100. The bottoms are left unchanged, because they are the boundaries you chose."
                onClick={() => onChange(closeGaps(rows))}
              >
                <Wand2 className="size-4" aria-hidden />
                Close the gaps
              </Button>
              <Button
                type="button"
                size="sm"
                variant="ghost"
                onClick={() => onChange(orderedBands('percent', rows))}
              >
                Sort top first
              </Button>
            </>
          )}
        </div>
      )}

      {rows.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border px-4 py-8 text-center text-sm text-muted-foreground">
          No bands yet. A report card on this scale prints a dash where the grade goes.
        </p>
      ) : (
      <div className="overflow-x-auto rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="bg-muted/60">
            <tr className="text-left">
              {ordinal && canEdit && <th className="w-16 px-2 py-2 font-medium">Order</th>}
              <th className="px-3 py-2 font-medium">{ordinal ? 'Choice' : 'Grade'}</th>
              {!ordinal && (
                <>
                  <th className="px-3 py-2 font-medium">From %</th>
                  <th className="px-3 py-2 font-medium">To %</th>
                </>
              )}
              <th className="px-3 py-2 font-medium">Point</th>
              <th className="px-3 py-2 font-medium">Remark</th>
              <th className="px-3 py-2 font-medium">Pass</th>
              <th className="px-3 py-2 font-medium">Colour</th>
              <th className="w-10 px-3 py-2" />
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row, index) => (
              <tr key={row.key}>
                {ordinal && canEdit && (
                  <td className="px-2 py-1.5">
                    <span className="flex items-center">
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        disabled={index === 0}
                        onClick={() => move(index, -1)}
                      >
                        <ArrowUp className="size-3.5" aria-hidden />
                        <span className="sr-only">Move {row.grade || `band ${index + 1}`} up</span>
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        disabled={index === rows.length - 1}
                        onClick={() => move(index, 1)}
                      >
                        <ArrowDown className="size-3.5" aria-hidden />
                        <span className="sr-only">Move {row.grade || `band ${index + 1}`} down</span>
                      </Button>
                    </span>
                  </td>
                )}

                <td className="px-3 py-1.5">
                  <Cell
                    value={row.grade}
                    onChange={(value) => update(row.key, { grade: value })}
                    disabled={!canEdit}
                    width={ordinal ? 'w-40' : 'w-20'}
                    label={`${ordinal ? 'Choice' : 'Grade'} ${index + 1}`}
                  />
                </td>

                {!ordinal && (
                  <>
                    <td className="px-3 py-1.5">
                      <Cell
                        value={row.min}
                        onChange={(value) => update(row.key, { min: value })}
                        disabled={!canEdit}
                        numeric
                        label={`From percent ${index + 1}`}
                      />
                    </td>
                    <td className="px-3 py-1.5">
                      <Cell
                        value={row.max}
                        onChange={(value) => update(row.key, { max: value })}
                        disabled={!canEdit}
                        numeric
                        label={`To percent ${index + 1}`}
                      />
                    </td>
                  </>
                )}

                <td className="px-3 py-1.5">
                  <Cell
                    value={row.point}
                    onChange={(value) => update(row.key, { point: value })}
                    disabled={!canEdit}
                    numeric
                    width="w-16"
                    label={`Grade point ${index + 1}`}
                  />
                </td>

                <td className="px-3 py-1.5">
                  <Cell
                    value={row.remark}
                    onChange={(value) => update(row.key, { remark: value })}
                    disabled={!canEdit}
                    width="w-full min-w-32"
                    label={`Remark ${index + 1}`}
                  />
                </td>

                <td className="px-3 py-1.5">
                  <input
                    type="checkbox"
                    checked={row.isPass}
                    disabled={!canEdit}
                    aria-label={`${row.grade || `Band ${index + 1}`} is a pass`}
                    onChange={(event) => update(row.key, { isPass: event.target.checked })}
                    className="size-4 accent-primary"
                  />
                </td>

                <td className="px-3 py-1.5">
                  <span className="flex items-center gap-1">
                    <input
                      type="color"
                      value={row.color || '#94a3b8'}
                      disabled={!canEdit}
                      aria-label={`Colour for ${row.grade || `band ${index + 1}`}`}
                      onChange={(event) => update(row.key, { color: event.target.value })}
                      className={cn(
                        'h-8 w-10 cursor-pointer rounded-md border border-input bg-background p-1',
                        row.color === '' && 'opacity-50',
                      )}
                    />
                    {canEdit && row.color !== '' && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-6"
                        onClick={() => update(row.key, { color: '' })}
                      >
                        <X className="size-3" aria-hidden />
                        <span className="sr-only">
                          Clear the colour on {row.grade || `band ${index + 1}`}
                        </span>
                      </Button>
                    )}
                  </span>
                </td>

                <td className="px-3 py-1.5">
                  {canEdit && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-8"
                      onClick={() => onChange(rows.filter((other) => other.key !== row.key))}
                    >
                      <Trash2 className="size-3.5" aria-hidden />
                      <span className="sr-only">Remove band {index + 1}</span>
                    </Button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      )}

      {rows.length > 0 && (
      <p className="text-xs text-muted-foreground">
        The pass tick is what the band is <em>called</em>. Whether a child passes is still decided by
        the school&rsquo;s pass rule, which knows about aggregates, grace marks and compartments.
        {ordinal
          ? ' A list is read in the order above, top choice first. That order is what prints, and what the teacher scrolls through.'
          : ' A colour is optional, and is what the report card and the graphs tint the band with.'}
      </p>
      )}
    </div>
  );
}

function Cell({
  value,
  onChange,
  disabled,
  numeric,
  width = 'w-20',
  label,
}: {
  value: string;
  onChange: (value: string) => void;
  disabled: boolean;
  numeric?: boolean;
  width?: string;
  label: string;
}) {
  return (
    <>
      <Label className="sr-only">{label}</Label>
      <input
        value={value}
        onChange={(event) => onChange(event.target.value)}
        disabled={disabled}
        inputMode={numeric ? 'decimal' : undefined}
        aria-label={label}
        className={cn(
          'h-8 rounded-md border border-input bg-background px-2 text-sm',
          'outline-none focus-visible:ring-2 focus-visible:ring-ring/40',
          'disabled:cursor-not-allowed disabled:opacity-60',
          numeric && 'tabular-nums',
          width,
        )}
      />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* What it will print                                                         */
/* -------------------------------------------------------------------------- */

/**
 * The scale as a report card will read it — the answer to every choice made on
 * the screens above, drawn rather than described.
 */
export function BandPreviewList({ rows, kind }: { rows: BandRow[]; kind: GradeScaleKind }) {
  const live = orderedBands(kind, rows).filter((row) => row.grade.trim() !== '');

  if (live.length === 0) {
    return (
      <p className="px-4 py-8 text-center text-sm text-muted-foreground">
        An empty scale. It grades nothing until its bands are drawn, and a report card on it prints
        a dash where the grade goes.
      </p>
    );
  }

  return (
    <ul className="divide-y divide-border">
      {live.map((row, index) => (
        <li key={row.key} className="flex items-center gap-2.5 px-4 py-2 text-sm">
          <span
            className={cn(
              'flex min-w-10 shrink-0 items-center justify-center gap-1 rounded px-1.5 py-0.5 text-xs font-semibold',
              row.isPass
                ? 'bg-success-subtle text-success-strong'
                : 'bg-destructive/10 text-destructive',
            )}
          >
            {row.color && (
              <span
                className="size-2 shrink-0 rounded-full ring-1 ring-black/10"
                style={{ backgroundColor: row.color }}
                aria-hidden
              />
            )}
            {row.grade}
          </span>

          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">
            {row.remark || (kind === 'ordinal' ? `Choice ${index + 1}` : row.isPass ? 'Pass' : 'Below the pass mark')}
          </span>

          {row.point.trim() !== '' && (
            <span className="shrink-0 rounded bg-muted px-1 text-[11px] tabular-nums text-muted-foreground">
              {row.point} pt
            </span>
          )}

          {kind === 'percent' && row.min !== '' && (
            <span className="shrink-0 text-xs tabular-nums text-muted-foreground">
              {row.min}–{row.max}%
            </span>
          )}
        </li>
      ))}
    </ul>
  );
}

/** The one-line verdict on a scale, for a wizard's step rail or a panel hint. */
export function scaleSummary(kind: GradeScaleKind, rows: BandRow[]): string {
  const issues = checkScale(kind, rows);
  const errors = issues.filter((issue) => issue.level === 'error').length;
  const live = rows.filter((row) => row.grade.trim() !== '').length;
  if (live === 0) return 'Nothing drawn yet.';
  if (errors > 0) return `${live} bands, ${errors === 1 ? 'one problem' : `${errors} problems`} to fix.`;
  return `${live} bands, in report-card order.`;
}

/* -------------------------------------------------------------------------- */
/* Rounding — 0573                                                            */
/* -------------------------------------------------------------------------- */

/**
 * What a mark becomes before it is matched against these bands.
 *
 * ── Why this question is asked here and ONLY here ─────────────────────────
 * It was asked on Result rules, three screens away from the bands, and it is
 * the question the bands cannot answer without it. A CBSE scale cuts A1 at 91 —
 * so whether 90.6% prints A1 or A2 is decided entirely by the rounding, and
 * somebody drawing those eight boundaries had no way to ask it or to see the
 * answer.
 *
 * 0573 put `round_mode` and `round_decimals` on `grade_scales`; 0574 made them
 * the only columns `exam_results_all()` reads and took the Result rules panel
 * away. Leaving that panel as a "fallback" was two controls governing the same
 * marks, and the one somebody finds first could not show what it did.
 *
 * Null still means something — the engine's own default, half up to two
 * decimals — so the first option says that rather than naming another screen.
 *
 * ── Why the worked example names a BAND ───────────────────────────────────
 * "Round half up to nought decimals" means nothing as a sentence. 90.6 → 91 →
 * A1 is the whole decision in six characters, and it is the one thing the
 * Result rules panel — which has no scale in front of it — could never print.
 */
export function RoundingField({
  rows,
  mode,
  decimals,
  canEdit,
  onChange,
}: {
  rows: BandRow[];
  /** `''` is the engine default — a select cannot hold a null. */
  mode: string;
  decimals: string;
  canEdit: boolean;
  onChange: (next: { mode: string; decimals: string }) => void;
}) {
  const own = mode !== '';
  // What the engine coalesces to when this scale states nothing (0574).
  const liveMode = own ? mode : 'half_up';
  const liveDecimals = own ? Number(decimals || 0) : 2;

  /*
    Marks chosen off the SCALE rather than fixed, so the example is about these
    bands: each one sits a shade under a boundary, which is exactly where
    rounding changes the grade. A scale with no boundaries to sit under (a list,
    an empty draft) gets the three marks that separate the four rules.
  */
  const boundaries = orderedBands('percent', liveBands(rows))
    .map((row) => Number(row.min))
    .filter((value) => Number.isFinite(value) && value > 0);

  const samples =
    boundaries.length > 0
      ? [...new Set(boundaries.slice(0, 3).map((edge) => Number((edge - 0.4).toFixed(2))))]
      : [89.5, 89.01, 89.456];

  return (
    <div className="rounded-lg border border-border bg-surface/60 p-3">
      <p className="text-xs font-medium tracking-wide text-muted-foreground uppercase">
        What a mark becomes before it is graded
      </p>

      <div className="mt-2 flex flex-wrap items-end gap-3">
        <label className="min-w-0 flex-1">
          <span className="mb-1 block text-xs font-medium">Rounding rule</span>
          <select
            value={mode}
            disabled={!canEdit}
            onChange={(event) =>
              onChange({
                mode: event.target.value,
                // Dropped with the mode: the database refuses decimals that
                // have no mode beside them, because the engine reads the pair.
                decimals: event.target.value === '' ? '' : decimals || '2',
              })
            }
            className={FILTER_SELECT}
          >
            <option value="">The standard — round half up, two decimals</option>
            {Object.entries(ROUND_WORDS).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </select>
        </label>

        <label className="min-w-0 flex-1">
          <span className="mb-1 block text-xs font-medium">Kept to</span>
          <select
            value={own ? decimals || '2' : '2'}
            disabled={!canEdit || !own || mode === 'none'}
            onChange={(event) => onChange({ mode, decimals: event.target.value })}
            className={FILTER_SELECT}
          >
            <option value="0">Whole numbers — 90%</option>
            <option value="1">One decimal — 89.5%</option>
            <option value="2">Two decimals — 89.46%</option>
          </select>
        </label>
      </div>

      <ul className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1">
        {samples.map((value) => {
          const out = roundPercent(value, liveMode, liveDecimals);
          const before = bandForPercent(rows, value);
          const after = bandForPercent(rows, out);
          const moved = before?.grade !== after?.grade;
          return (
            <li key={value} className="flex items-center gap-1.5 text-sm tabular-nums">
              <span className="text-muted-foreground">{value}%</span>
              <span className="text-border" aria-hidden>
                →
              </span>
              <span className="font-semibold">
                {out.toFixed(liveMode === 'none' ? 2 : liveDecimals)}%
              </span>
              {after && (
                <>
                  <span className="text-border" aria-hidden>
                    →
                  </span>
                  <span
                    className={cn(
                      'rounded px-1.5 py-0.5 text-xs font-semibold',
                      moved
                        ? 'bg-sky-100 text-sky-700 dark:bg-sky-500/20 dark:text-sky-200'
                        : after.isPass
                          ? 'bg-success-subtle text-success-strong'
                          : 'bg-destructive/10 text-destructive',
                    )}
                    title={moved ? `Without rounding this would be ${before?.grade ?? 'no grade'}` : undefined}
                  >
                    {after.grade}
                  </span>
                </>
              )}
            </li>
          );
        })}
      </ul>

      <p className="mt-2 text-xs text-muted-foreground">
        {own
          ? 'This scale rounds its own way. Every other scale in the school is unaffected.'
          : 'The standard rounding. Choose a rule here and this scale alone rounds that way — which is what a school whose report card prints whole numbers and whose unit tests print two decimals needs.'}
        {' '}
        Rounding is set here and nowhere else. It is applied once, to the aggregate: the subject
        columns keep the marks that were entered, and a paper’s own pass mark is unaffected.
      </p>
    </div>
  );
}

const ROUND_WORDS: Record<string, string> = {
  none: 'Do not round',
  half_up: 'Round half up',
  up: 'Always round up',
  down: 'Always round down',
};
