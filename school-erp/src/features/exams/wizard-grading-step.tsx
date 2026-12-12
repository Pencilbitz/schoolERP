'use client';

import { useMemo, useState } from 'react';

import { Check, Loader2, Plus, Sparkles, TriangleAlert } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { createGradeScaleFromWizard } from '@/features/exams/wizard-actions';
import {
  BandTable,
  IssueList,
  bandsForSave,
  rowsFromPreset,
  type BandRow,
} from '@/features/exams/grade-scale-bands';
import { blocking, checkScale, liveBands } from '@/features/exams/grade-scale-check';
import {
  GRADE_SCALE_KINDS,
  GRADE_SCALE_KIND_HINTS,
  GRADE_SCALE_KIND_LABELS,
} from '@/features/exams/masters-schema';
import { presetByKey, presetsFor } from '@/features/exams/scale-presets';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Step 2 — the letters this assessment prints, and where they come from.
 *
 * ── Why grading is a step and not a dropdown ──────────────────────────────
 * It was a dropdown: one `<select>` per subject and one per column in the marks
 * table, listing the school's scales by name. That works for somebody who knows
 * which scale is which, and for nobody else — the names are "CBSE 2023" and
 * "Primary", the bands are on another screen, and the choice is made forty
 * times by a person who has never seen what they are choosing between.
 *
 * So it is asked once, here, with the bands visible. What is picked becomes the
 * default every subject starts from, and step 4 can still overrule it for the
 * one subject that is different.
 *
 * ── Why a scale drawn here is saved rather than held ──────────────────────
 * The school asked for it: draw it once, use it next term. A scale that existed
 * only inside this wizard would have to be re-drawn for every assessment, and
 * two hand-drawn scales that were meant to be identical are the shape that
 * grades 87% as B on one report card and B+ on another. So the custom builder
 * writes a real `grade_scales` row — it turns up on Settings › Examinations and
 * in the next wizard's list.
 */

export interface ScaleBand {
  grade: string;
  minPercent: number | null;
  maxPercent: number | null;
  isPass: boolean;
  color: string | null;
}

export interface ScaleOption {
  id: string;
  name: string;
  description: string | null;
  kind: 'percent' | 'ordinal';
  isDefault: boolean;
  bands: ScaleBand[];
}

export function WizardGradingStep({
  scales,
  selected,
  onSelect,
  onCreated,
  /** Whether anything in this assessment is actually graded. */
  gradesUsed,
  canCreate,
}: {
  scales: ScaleOption[];
  selected: string;
  onSelect: (id: string) => void;
  onCreated: (scale: ScaleOption) => void;
  gradesUsed: boolean;
  canCreate: boolean;
}) {
  const [drawing, setDrawing] = useState(false);

  return (
    <div className="space-y-4">
      {/*
        The guidance, stated once and in the terms the decision is actually
        made in — not "select a grade scale", which is the sentence somebody
        who already knows the answer would write.
      */}
      <div className="rounded-lg border border-info/40 bg-info-subtle/40 p-3 text-sm">
        <p className="font-medium text-info-strong">What a scale does here</p>
        <p className="mt-1 text-muted-foreground">
          {gradesUsed
            ? 'Every subject in this assessment starts on the scale you pick, and step 4 can change it for any subject that is different. A percentage scale turns a mark into a letter. A list scale is chosen by the teacher and is not worked out from a mark.'
            : 'This assessment is keyed as marks, so nothing here is needed. But a scale is still what turns 78% into a B on the report card, and co-scholastic subjects are graded whatever the rest of the assessment does.'}
        </p>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {scales.map((scale) => {
          const on = scale.id === selected;
          return (
            <button
              key={scale.id}
              type="button"
              onClick={() => onSelect(on ? '' : scale.id)}
              aria-pressed={on}
              className={cn(
                'rounded-xl border p-3 text-left transition-all',
                on
                  ? 'border-info/60 bg-info-subtle/40 shadow-sm'
                  : 'border-border bg-card hover:border-info/40 hover:shadow-sm',
              )}
            >
              <span className="flex items-center gap-2">
                <span
                  className={cn(
                    'flex size-4 shrink-0 items-center justify-center rounded-full border',
                    on ? 'border-info bg-info text-info-foreground' : 'border-input',
                  )}
                >
                  {on && <Check className="size-3" aria-hidden />}
                </span>
                <span className="min-w-0 flex-1 truncate font-medium">{scale.name}</span>
                {scale.isDefault && (
                  <Badge variant="secondary" className="text-[10px]">
                    school default
                  </Badge>
                )}
              </span>

              <span className="mt-2 flex flex-wrap gap-1">
                {scale.bands.length === 0 ? (
                  <span className="text-xs text-warning-strong">
                    No bands drawn yet — this scale grades nothing.
                  </span>
                ) : (
                  scale.bands.slice(0, 9).map((band, index) => (
                    <span
                      key={`${scale.id}:${band.grade}:${index}`}
                      title={
                        band.minPercent === null
                          ? band.grade
                          : `${band.grade} · ${band.minPercent}–${band.maxPercent}%`
                      }
                      className={cn(
                        'rounded px-1.5 py-0.5 text-[11px] font-medium tabular-nums',
                        band.isPass
                          ? 'bg-success-subtle text-success-strong'
                          : 'bg-destructive/10 text-destructive',
                      )}
                    >
                      {band.grade}
                      {band.minPercent !== null && (
                        <span className="ml-1 font-normal opacity-70">{band.minPercent}+</span>
                      )}
                    </span>
                  ))
                )}
              </span>

              <span className="mt-1.5 block text-xs text-muted-foreground">
                {scale.kind === 'ordinal'
                  ? 'Chosen by the teacher — no percentage behind it.'
                  : 'Worked out from the percentage.'}
                {scale.description ? ` ${scale.description}` : ''}
              </span>
            </button>
          );
        })}

        {canCreate && !drawing && (
          <button
            type="button"
            onClick={() => setDrawing(true)}
            className="flex min-h-24 flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border p-3 text-sm text-muted-foreground transition-colors hover:border-primary/50 hover:text-foreground"
          >
            <Plus className="size-4" aria-hidden />
            Build a custom scale
            <span className="text-xs">Saved to the school — usable next term</span>
          </button>
        )}
      </div>

      {scales.length === 0 && !drawing && (
        <p className="text-sm text-muted-foreground">
          This school has no grading scale yet. Marks still work without one, but a grade needs one.
        </p>
      )}

      {drawing && (
        <ScaleBuilder
          onCancel={() => setDrawing(false)}
          onCreated={(scale) => {
            setDrawing(false);
            onCreated(scale);
            onSelect(scale.id);
          }}
        />
      )}

      {selected === '' && gradesUsed && (
        <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
          <TriangleAlert className="size-4 shrink-0 text-warning-strong" aria-hidden />
          Nothing picked — graded subjects will fall back to whichever scale the school has marked
          as its default.
        </p>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */

/**
 * The custom scale, drawn in the wizard and saved to the school.
 *
 * ── Why the table and the warnings are not written here ───────────────────
 * They were, and they were a THIRD copy. This screen checked for overlaps and
 * gaps in its own arithmetic, the band editor checked in its own, and the
 * create-a-scale page checked for nothing — so the same scale was sound here
 * and refused there, and the refusal that mattered arrived from Postgres with
 * `uq_grade_bands_scale_grade` in it. The copy here also capped a grade at
 * eight characters, which silently truncated every band of the rating preset it
 * offered on the line above ("Needs improvemen").
 *
 * `grade-scale-bands.tsx` draws the table and `grade-scale-check.ts` says what
 * is wrong with it, for this screen and for both of the others.
 *
 * ── Why the shapes are filtered by kind ───────────────────────────────────
 * The catalogue covers the country now — CBSE, ICSE and ISC, state divisions,
 * Cambridge, the IB, NEP's holistic levels — which is twenty shapes, and a flat
 * row of twenty chips above a table is not a choice anybody makes. The kind
 * already narrows it by half; the full set, with the board asked for first,
 * lives on the create-a-scale wizard.
 */
function ScaleBuilder({
  onCancel,
  onCreated,
}: {
  onCancel: () => void;
  onCreated: (scale: ScaleOption) => void;
}) {
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState('');
  const [kind, setKind] = useState<(typeof GRADE_SCALE_KINDS)[number]>('percent');
  const [makeDefault, setMakeDefault] = useState(false);
  const [rows, setRows] = useState<BandRow[]>(() =>
    rowsFromPreset(presetByKey('cbse')?.bands ?? []),
  );

  const ordinal = kind === 'ordinal';
  const shapes = useMemo(() => presetsFor({ kind }), [kind]);
  const issues = useMemo(() => checkScale(kind, rows), [kind, rows]);
  const broken = blocking(issues);
  const live = liveBands(rows).length;

  return (
    <section className="space-y-3 rounded-xl border border-primary/40 bg-primary-subtle/20 p-3">
      <header className="flex flex-wrap items-center gap-2">
        <Sparkles className="size-4 text-primary-strong" aria-hidden />
        <h3 className="font-medium">A scale of your own</h3>
        <p className="w-full text-xs text-muted-foreground sm:w-auto sm:flex-1">
          Start from one of these and change what you need. It is saved to the school, so next
          term&rsquo;s assessment can pick it by name.
        </p>
      </header>

      <div className="flex flex-wrap gap-2">
        {shapes.map((preset) => (
          <button
            key={preset.key}
            type="button"
            title={`${preset.hint} ${preset.note}`}
            onClick={() => {
              setRows(rowsFromPreset(preset.bands));
              setKind(preset.kind);
              if (name.trim() === '') setName(preset.label);
            }}
            className="rounded-full border border-input bg-background px-3 py-1.5 text-xs transition-colors hover:border-primary/50 hover:text-foreground"
          >
            {preset.label}
            <span className="ml-1.5 tabular-nums text-muted-foreground">
              {preset.bands.length}
            </span>
          </button>
        ))}
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        <label className="block">
          <span className="mb-1 block text-sm font-medium">
            Name<span className="ml-0.5 text-destructive">*</span>
          </span>
          <input
            value={name}
            maxLength={60}
            placeholder="Primary grades"
            onChange={(event) => setName(event.target.value)}
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          />
          <span className="mt-1 block text-xs text-muted-foreground">
            What it is called in every picker afterwards.
          </span>
        </label>

        <label className="block">
          <span className="mb-1 block text-sm font-medium">Kind</span>
          <select
            value={kind}
            onChange={(event) =>
              setKind(event.target.value as (typeof GRADE_SCALE_KINDS)[number])
            }
            className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
          >
            {GRADE_SCALE_KINDS.map((value) => (
              <option key={value} value={value}>
                {GRADE_SCALE_KIND_LABELS[value]}
              </option>
            ))}
          </select>
          <span className="mt-1 block text-xs text-muted-foreground">
            {GRADE_SCALE_KIND_HINTS[kind]}
          </span>
        </label>
      </div>

      <BandTable rows={rows} kind={kind} canEdit onChange={setRows} />

      <label className="flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={makeDefault}
          onChange={(event) => setMakeDefault(event.target.checked)}
          className="size-4 accent-primary"
        />
        Make this the school&apos;s default scale
      </label>

      <IssueList issues={issues} />

      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={onCancel}>
          Cancel
        </Button>
        <Button
          type="button"
          size="sm"
          className="ml-auto"
          disabled={pending || broken || name.trim().length < 2 || live < 2}
          title={
            broken
              ? 'Fix the problems above first.'
              : live < 2
                ? 'A scale needs at least two bands.'
                : undefined
          }
          onClick={() =>
            startTransition(async () => {
              const bands = bandsForSave(kind, rows);
              const result = await createGradeScaleFromWizard({
                name: name.trim(),
                description: '',
                scale_kind: kind,
                make_default: makeDefault,
                bands,
              });
              const made = toastResult(result, 'Scale saved to the school.');
              if (made) {
                onCreated({
                  id: made.id,
                  name: made.name,
                  description: null,
                  kind,
                  isDefault: makeDefault,
                  // Built from what was SAVED rather than from the draft rows,
                  // so the chip row the caller draws is in the order the
                  // report card will read — the save sorts a percentage scale.
                  bands: bands.map((band) => ({
                    grade: band.grade,
                    minPercent: ordinal ? null : band.min_percent,
                    maxPercent: ordinal ? null : band.max_percent,
                    isPass: band.is_pass,
                    color: band.color || null,
                  })),
                });
              }
            })
          }
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <Check className="size-4" aria-hidden />
          )}
          Save the scale
        </Button>
      </div>
    </section>
  );
}
