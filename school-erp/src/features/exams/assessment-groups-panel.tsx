'use client';

import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import {
  Check,
  ChevronDown,
  Combine,
  Layers,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import {
  GROUP_CALC_HINTS,
  GROUP_CALC_LABELS,
  GROUP_CALC_METHODS,
  GROUP_ROUNDINGS,
  GROUP_ROUNDING_HINTS,
  GROUP_ROUNDING_LABELS,
  type GroupCalcMethod,
  type GroupRounding,
} from '@/features/exams/group-schema';
import {
  deleteAssessmentGroup,
  saveAssessmentGroup,
} from '@/features/exams/group-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Combined columns — several assessments printed as one on a term's card.
 *
 * ── What a school is asking for ───────────────────────────────────────────
 * "Unit Test 1 is out of 50 and Unit Test 2 is out of 50. On the Term 1 report
 * card I want one row per subject: the two added together, out of 50." The
 * marks are already keyed. A group is a READING of them — nothing is
 * re-entered, and removing a group cannot lose a mark.
 *
 * ── Why the arithmetic is shown and not just configured ───────────────────
 * Every control here changes a number on a report card by an amount nobody can
 * see afterwards: sum and average agree exactly until the members are out of
 * different maxima, and the two rounding rules differ by a whole mark on every
 * subject. A form that collects those answers without showing what they do is
 * a form whose mistakes are found on paper, months later, by a parent. So the
 * editor works one example all the way through as it is filled in.
 */

export interface GroupAssessment {
  id: string;
  name: string;
  code: string | null;
  /** What a subject is typically out of in it — for the worked example. */
  outOf: number | null;
}

export interface PanelGroup {
  id: string;
  termId: string;
  name: string;
  shortName: string | null;
  convertsTo: number;
  calcMethod: GroupCalcMethod;
  bestOfN: number | null;
  rounding: GroupRounding;
  decimals: number;
  cutOffPercent: number | null;
  gradeScaleId: string | null;
  sortOrder: number;
  isActive: boolean;
  examIds: string[];
}

type Draft = {
  id: string | null;
  name: string;
  shortName: string;
  convertsTo: string;
  calcMethod: GroupCalcMethod;
  bestOfN: string;
  rounding: GroupRounding;
  decimals: string;
  cutOffPercent: string;
  gradeScaleId: string;
  sortOrder: string;
  isActive: boolean;
  examIds: string[];
};

const CONTROL =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40';

function blankDraft(nextOrder: number): Draft {
  return {
    id: null,
    name: '',
    shortName: '',
    convertsTo: '',
    calcMethod: 'sum',
    bestOfN: '',
    rounding: 'add_round',
    decimals: '2',
    cutOffPercent: '',
    gradeScaleId: '',
    sortOrder: String(nextOrder),
    isActive: true,
    examIds: [],
  };
}

function draftOf(group: PanelGroup): Draft {
  return {
    id: group.id,
    name: group.name,
    shortName: group.shortName ?? '',
    convertsTo: String(group.convertsTo),
    calcMethod: group.calcMethod,
    bestOfN: group.bestOfN === null ? '' : String(group.bestOfN),
    rounding: group.rounding,
    decimals: String(group.decimals),
    cutOffPercent: group.cutOffPercent === null ? '' : String(group.cutOffPercent),
    gradeScaleId: group.gradeScaleId ?? '',
    sortOrder: String(group.sortOrder),
    isActive: group.isActive,
    examIds: [...group.examIds],
  };
}

export function AssessmentGroupsPanel({
  termId,
  termName,
  assessments,
  groups,
  scales,
  canEdit,
}: {
  termId: string;
  termName: string;
  /** The term's own assessments — the only ones a group of it may combine. */
  assessments: GroupAssessment[];
  groups: PanelGroup[];
  scales: { id: string; name: string }[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [editing, setEditing] = useState<Draft | null>(null);
  const [removing, setRemoving] = useState<PanelGroup | null>(null);

  const nameOf = useMemo(
    () => new Map(assessments.map((row) => [row.id, row.name])),
    [assessments],
  );

  const nextOrder = groups.reduce((high, row) => Math.max(high, row.sortOrder), 0) + 1;

  return (
    <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <div className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5" aria-hidden />

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-gradient-to-br from-primary/[0.07] to-transparent px-4 py-3 dark:from-primary/10">
        <span
          className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary"
          aria-hidden
        >
          <Combine className="size-4" />
        </span>
        <span className="min-w-0">
          <span className="block text-sm leading-tight font-semibold">Combined columns</span>
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
            Several assessments printed as one row per subject. The marks are already keyed —
            this only decides how they read.
          </span>
        </span>
        <span className="ml-auto rounded-full bg-muted px-2.5 py-1 text-xs font-medium text-muted-foreground">
          {termName}
        </span>
      </div>

      {assessments.length < 2 ? (
        <p className="flex items-start gap-2 px-4 py-4 text-sm text-muted-foreground">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {termName} has {assessments.length === 0 ? 'no assessments' : 'one assessment'} — a
            combined column needs two to combine.
          </span>
        </p>
      ) : (
        <>
          {groups.length > 0 && (
            <ul className="divide-y divide-border">
              {groups.map((group) => (
                <li key={group.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-4 py-3">
                  <span
                    className="flex size-6 shrink-0 items-center justify-center rounded-full bg-muted text-xs font-bold tabular-nums text-muted-foreground"
                    aria-hidden
                  >
                    {group.sortOrder}
                  </span>
                  <span className="min-w-0">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-medium">{group.name}</span>
                      {group.shortName && (
                        <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                          {group.shortName}
                        </span>
                      )}
                      <span className="rounded-full bg-primary/10 px-2 py-0.5 text-[11px] font-medium text-primary">
                        out of {group.convertsTo}
                      </span>
                      {!group.isActive && (
                        <span className="rounded-full border border-border px-2 py-0.5 text-[11px] text-muted-foreground">
                          Off
                        </span>
                      )}
                    </span>
                    <span className="mt-0.5 block text-xs text-muted-foreground">
                      {GROUP_CALC_LABELS[group.calcMethod]}
                      {group.calcMethod === 'best_of' ? ` ${group.bestOfN}` : ''} ·{' '}
                      {GROUP_ROUNDING_LABELS[group.rounding].toLowerCase()} ·{' '}
                      {group.examIds.map((id) => nameOf.get(id) ?? 'an assessment').join(' + ')}
                    </span>
                  </span>

                  {canEdit && (
                    <span className="ml-auto flex shrink-0 gap-1">
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        onClick={() => setEditing(draftOf(group))}
                      >
                        <Pencil className="size-3.5" aria-hidden />
                        Edit
                      </Button>
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-8"
                        aria-label={`Remove ${group.name}`}
                        onClick={() => setRemoving(group)}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          )}

          {canEdit && !editing && (
            <div className="border-t border-border px-4 py-3">
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => setEditing(blankDraft(nextOrder))}
              >
                <Plus className="size-4" aria-hidden />
                Combine assessments
              </Button>
              {groups.length === 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Nothing is combined in {termName} yet — each assessment prints its own column.
                </p>
              )}
            </div>
          )}

          {editing && (
            <GroupEditor
              key={editing.id ?? 'new'}
              draft={editing}
              termId={termId}
              termName={termName}
              assessments={assessments}
              scales={scales}
              onCancel={() => setEditing(null)}
              onSaved={() => {
                setEditing(null);
                router.refresh();
              }}
            />
          )}
        </>
      )}

      {removing && (
        <ConfirmDialog
          open
          onOpenChange={(next) => !next && setRemoving(null)}
          title={`Remove “${removing.name}”?`}
          description="The column stops appearing on that term's report card. Nothing else changes. A group is only a way of reading marks, not a place where they are stored, so no mark is lost."
          confirmLabel="Remove it"
          destructive
          onConfirm={async () => {
            const done = toastResult(
              await deleteAssessmentGroup(removing.id),
              `“${removing.name}” removed.`,
            );
            setRemoving(null);
            if (done !== undefined) router.refresh();
          }}
        />
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The editor                                                                 */
/* -------------------------------------------------------------------------- */

function GroupEditor({
  draft: initial,
  termId,
  termName,
  assessments,
  scales,
  onCancel,
  onSaved,
}: {
  draft: Draft;
  termId: string;
  termName: string;
  assessments: GroupAssessment[];
  scales: { id: string; name: string }[];
  onCancel: () => void;
  onSaved: () => void;
}) {
  const [draft, setDraft] = useState<Draft>(initial);
  const [advanced, setAdvanced] = useState(false);
  const [pending, start] = useTransition();

  const set = <K extends keyof Draft>(key: K, value: Draft[K]) =>
    setDraft((was) => ({ ...was, [key]: value }));

  const chosen = assessments.filter((row) => draft.examIds.includes(row.id));

  const toggle = (id: string) =>
    setDraft((was) => ({
      ...was,
      examIds: was.examIds.includes(id)
        ? was.examIds.filter((other) => other !== id)
        : [...was.examIds, id],
    }));

  /**
   * The same sum the database will do, on the assessments actually ticked.
   *
   * A worked example rather than a description, because the description is the
   * part nobody reads and the number is the part everybody checks. It uses each
   * assessment's real maximum, so a school that groups a 50 with a 100 sees Sum
   * and Average disagree in front of them rather than on a report card.
   */
  const worked = useMemo(() => {
    const target = Number(draft.convertsTo);
    if (!Number.isFinite(target) || target <= 0 || chosen.length === 0) return null;

    const maxima = chosen.map((row) => row.outOf ?? 0).filter((value) => value > 0);
    if (maxima.length !== chosen.length) return null;

    // A full-marks child, which is the clearest way to show what the maxima do.
    const totalMax = maxima.reduce((sum, value) => sum + value, 0);
    const shares = maxima.map((max) => (max * target) / max);

    const kept =
      draft.calcMethod === 'best_of' && draft.bestOfN !== ''
        ? Math.min(Number(draft.bestOfN), maxima.length)
        : maxima.length;

    const sum = (totalMax * target) / totalMax;
    const average = shares.slice(0, kept).reduce((a, b) => a + b, 0) / Math.max(kept, 1);

    return {
      maxima,
      totalMax,
      target,
      shown: draft.calcMethod === 'sum' ? sum : average,
      kept,
      uneven: new Set(maxima).size > 1,
    };
  }, [chosen, draft.convertsTo, draft.calcMethod, draft.bestOfN]);

  const problems: string[] = [];
  if (draft.name.trim().length < 2) problems.push('Give the group a name.');
  if (draft.examIds.length < 2) problems.push('Tick two assessments at least.');
  if (draft.convertsTo.trim() === '' || Number(draft.convertsTo) <= 0)
    problems.push('Say what the combined column is out of.');
  if (draft.calcMethod === 'best_of') {
    const n = Number(draft.bestOfN);
    if (draft.bestOfN.trim() === '' || !Number.isInteger(n) || n < 1)
      problems.push('Say how many of them count.');
    else if (n > draft.examIds.length)
      problems.push('That is more assessments than the group holds.');
  }

  function save() {
    if (problems.length > 0) return;
    start(async () => {
      const done = toastResult(
        await saveAssessmentGroup({
          id: draft.id,
          term_id: termId,
          name: draft.name.trim(),
          short_name: draft.shortName.trim(),
          converts_to: draft.convertsTo,
          calc_method: draft.calcMethod,
          best_of_n: draft.calcMethod === 'best_of' ? draft.bestOfN : '',
          rounding: draft.rounding,
          decimals: draft.decimals,
          cut_off_percent: draft.cutOffPercent,
          grade_scale_id: draft.gradeScaleId,
          sort_order: draft.sortOrder,
          is_active: draft.isActive,
          exam_ids: draft.examIds,
        }),
        draft.id ? 'Combined column saved.' : 'Combined column created.',
      );
      if (done !== undefined) onSaved();
    });
  }

  return (
    <div className="space-y-5 border-t border-border bg-surface/40 px-4 py-4">
      {/* ------------------------------------------------ What it is called */}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Name" required hint="The heading on the card.">
          <input
            value={draft.name}
            maxLength={80}
            autoFocus
            placeholder="Unit Tests"
            onChange={(event) => set('name', event.target.value)}
            className={CONTROL}
          />
        </Field>

        <Field label="Short name" hint="For a narrow column.">
          <input
            value={draft.shortName}
            maxLength={20}
            placeholder="UT"
            onChange={(event) => set('shortName', event.target.value)}
            className={CONTROL}
          />
        </Field>

        <Field label="Sequence" hint="Where its column sits.">
          <input
            value={draft.sortOrder}
            inputMode="numeric"
            onChange={(event) => set('sortOrder', event.target.value.replace(/[^0-9]/g, ''))}
            className={cn(CONTROL, 'tabular-nums')}
          />
        </Field>

        <Field label="Shown out of" required hint="50 + 50 = 100, printed as this.">
          <input
            value={draft.convertsTo}
            inputMode="decimal"
            placeholder="50"
            onChange={(event) => set('convertsTo', event.target.value.replace(/[^0-9.]/g, ''))}
            className={cn(CONTROL, 'tabular-nums')}
          />
        </Field>
      </div>

      {/* ------------------------------------------------ What it combines */}
      <div>
        <p className="mb-2 flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
          <Layers className="size-3.5" aria-hidden />
          Which of {termName}&apos;s assessments
        </p>
        <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {assessments.map((row) => {
            const on = draft.examIds.includes(row.id);
            const order = draft.examIds.indexOf(row.id) + 1;
            return (
              <button
                key={row.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(row.id)}
                className={cn(
                  'flex items-start gap-2.5 rounded-lg border p-2.5 text-left transition-colors',
                  on
                    ? 'border-primary bg-primary/5'
                    : 'border-border bg-background hover:bg-surface/60',
                )}
              >
                <span
                  className={cn(
                    'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border text-[10px] font-bold tabular-nums',
                    on
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-input',
                  )}
                  aria-hidden
                >
                  {on ? order : ''}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-medium">{row.name}</span>
                  <span className="block text-xs text-muted-foreground">
                    {row.outOf === null ? 'no subjects mapped yet' : `subjects out of ${row.outOf}`}
                  </span>
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-1.5 text-xs text-muted-foreground">
          The number on a ticked card is the order it is listed in. Only {termName}&apos;s own
          assessments are offered — a group is a column on this term&apos;s card.
        </p>
      </div>

      {/* -------------------------------------------- How they are combined */}
      <div>
        <p className="mb-2 text-xs font-medium text-muted-foreground">Calculation logic</p>
        <div className="grid gap-2 sm:grid-cols-3">
          {GROUP_CALC_METHODS.map((method) => (
            <button
              key={method}
              type="button"
              aria-pressed={draft.calcMethod === method}
              onClick={() => set('calcMethod', method)}
              className={cn(
                'rounded-lg border p-2.5 text-left transition-colors',
                draft.calcMethod === method
                  ? 'border-primary bg-primary/5 ring-1 ring-primary/20'
                  : 'border-border bg-background hover:bg-surface/60',
              )}
            >
              <span className="flex items-center gap-1.5 text-sm font-medium">
                {draft.calcMethod === method && (
                  <Check className="size-3.5 text-primary" aria-hidden />
                )}
                {GROUP_CALC_LABELS[method]}
              </span>
              <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
                {GROUP_CALC_HINTS[method]}
              </span>
            </button>
          ))}
        </div>

        {draft.calcMethod === 'best_of' && (
          <div className="mt-3 max-w-xs">
            <Field label="How many count" required hint="Of the ones ticked above.">
              <input
                value={draft.bestOfN}
                inputMode="numeric"
                placeholder="3"
                onChange={(event) => set('bestOfN', event.target.value.replace(/[^0-9]/g, ''))}
                className={cn(CONTROL, 'tabular-nums')}
              />
            </Field>
          </div>
        )}
      </div>

      {/* ------------------------------------------------ The worked example */}
      {worked && (
        <div className="rounded-lg border border-primary/25 bg-primary/[0.04] px-3 py-2.5">
          <p className="text-xs font-medium text-primary">With a child who scored full marks</p>
          <p className="mt-1 font-mono text-sm">
            {worked.maxima.join(' + ')} = {worked.totalMax}
            <span className="text-muted-foreground"> → shown as </span>
            {worked.shown.toFixed(Number(draft.decimals) || 0)}
            <span className="text-muted-foreground"> out of {worked.target}</span>
          </p>
          <p className="mt-1 text-xs leading-relaxed text-muted-foreground">
            {worked.uneven
              ? 'These assessments are out of different totals, so Sum and Average give different answers. Sum lets the bigger paper count for more.'
              : 'Every assessment here is out of the same maximum, so Sum and Average give the same answer. They part company as soon as one is out of more than another.'}
            {draft.calcMethod === 'best_of' && ` Only the best ${worked.kept} count.`}
          </p>
        </div>
      )}

      {/* ------------------------------------------------------- Advanced */}
      <div>
        <button
          type="button"
          aria-expanded={advanced}
          onClick={() => setAdvanced((was) => !was)}
          className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground hover:text-foreground"
        >
          <ChevronDown
            className={cn('size-3.5 transition-transform', advanced && 'rotate-180')}
            aria-hidden
          />
          Rounding, cut-off and the grade scale
        </button>

        {advanced && (
          <div className="mt-3 space-y-4">
            <div>
              <p className="mb-2 text-xs font-medium text-muted-foreground">
                When to round — a whole mark, on every subject
              </p>
              <div className="grid gap-2 sm:grid-cols-2">
                {GROUP_ROUNDINGS.map((mode) => (
                  <button
                    key={mode}
                    type="button"
                    aria-pressed={draft.rounding === mode}
                    onClick={() => set('rounding', mode)}
                    className={cn(
                      'rounded-lg border p-2.5 text-left transition-colors',
                      draft.rounding === mode
                        ? 'border-primary bg-primary/5'
                        : 'border-border bg-background hover:bg-surface/60',
                    )}
                  >
                    <span className="flex items-center gap-1.5 text-sm font-medium">
                      {draft.rounding === mode && (
                        <Check className="size-3.5 text-primary" aria-hidden />
                      )}
                      {GROUP_ROUNDING_LABELS[mode]}
                    </span>
                    <span className="mt-0.5 block font-mono text-xs text-muted-foreground">
                      {GROUP_ROUNDING_HINTS[mode]}
                    </span>
                  </button>
                ))}
              </div>
            </div>

            <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <Field label="Decimal places" hint="0 prints whole marks.">
                <select
                  value={draft.decimals}
                  onChange={(event) => set('decimals', event.target.value)}
                  className={CONTROL}
                >
                  {['0', '1', '2', '3'].map((value) => (
                    <option key={value} value={value}>
                      {value}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Cut off %" hint="Below this the column reads as a fail.">
                <input
                  value={draft.cutOffPercent}
                  inputMode="decimal"
                  placeholder="—"
                  onChange={(event) =>
                    set('cutOffPercent', event.target.value.replace(/[^0-9.]/g, ''))
                  }
                  className={cn(CONTROL, 'tabular-nums')}
                />
              </Field>

              <Field label="Grade scale" hint="Where its letter comes from.">
                <select
                  value={draft.gradeScaleId}
                  onChange={(event) => set('gradeScaleId', event.target.value)}
                  className={CONTROL}
                >
                  <option value="">The school default</option>
                  {scales.map((row) => (
                    <option key={row.id} value={row.id}>
                      {row.name}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="In use" hint="Off keeps it without printing it.">
                <button
                  type="button"
                  aria-pressed={draft.isActive}
                  onClick={() => set('isActive', !draft.isActive)}
                  className={cn(
                    'flex h-9 w-full items-center gap-2 rounded-md border px-3 text-sm transition-colors',
                    draft.isActive
                      ? 'border-primary bg-primary/5 font-medium text-primary'
                      : 'border-input bg-background text-muted-foreground',
                  )}
                >
                  <span
                    className={cn(
                      'flex size-4 shrink-0 items-center justify-center rounded border',
                      draft.isActive
                        ? 'border-primary bg-primary text-primary-foreground'
                        : 'border-input',
                    )}
                    aria-hidden
                  >
                    {draft.isActive && <Check className="size-3" />}
                  </span>
                  {draft.isActive ? 'Printing' : 'Not printing'}
                </button>
              </Field>
            </div>
          </div>
        )}
      </div>

      {/* ----------------------------------------------------------- The foot */}
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-3">
        <p className="text-xs text-muted-foreground">
          {problems.length > 0 ? (
            <span className="text-destructive">{problems[0]}</span>
          ) : (
            'Nothing is re-entered — the marks already keyed are simply read together.'
          )}
        </p>
        <span className="ml-auto flex gap-2">
          <Button type="button" variant="ghost" onClick={onCancel} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={pending || problems.length > 0}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {draft.id ? 'Save' : 'Create the column'}
          </Button>
        </span>
      </div>
    </div>
  );
}

function Field({
  label,
  hint,
  required,
  children,
}: {
  label: string;
  hint?: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted-foreground">
        {label}
        {required && <span className="text-destructive"> *</span>}
      </span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}
