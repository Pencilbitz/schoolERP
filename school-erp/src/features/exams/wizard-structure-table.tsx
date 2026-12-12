'use client';

import { Fragment, memo, useState } from 'react';

import {
  ChevronRight,
  Columns2,
  Copy,
  CornerDownRight,
  Plus,
  Trash2,
  Undo2,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  EXAM_ENTRY_MODES,
  EXAM_ENTRY_MODE_HINTS,
  EXAM_ENTRY_MODE_LABELS,
  type ExamEntryMode,
} from '@/features/exams/masters-schema';
import {
  MAX_COLUMN_DEPTH,
  blankColumn,
  canCountTowardsTotal,
  columnMax,
  subjectTotal,
  type Allocation,
  type DraftColumn,
  type DraftSubject,
} from '@/features/exams/wizard-draft';
import { cn } from '@/lib/utils';

/**
 * Step 3 — what each subject is made of.
 *
 * ── Why this is a table and not the accordion the setup screen uses ───────
 * A school setting up an assessment is doing the SAME thing twelve times: every
 * subject gets the same three columns out of the same marks with the same
 * conversion. The setup screen models one subject at a time — open the
 * accordion, open a dialog per activity, save, close, repeat — which is right
 * for changing one thing later and wrong for describing twelve at once. It
 * hides the only comparison that matters, which is whether the twelve agree.
 *
 * A table shows all of them, so a subject out of 90 among eleven out of 100 is
 * visible rather than discovered on a printed card. And once every subject is
 * a row, "make them all like this one" is a button rather than an hour.
 */

const ENTRY_MODES = EXAM_ENTRY_MODES;

interface StructureTableProps {
  subjects: DraftSubject[];
  allocations: Map<string, Allocation>;
  scales: { id: string; name: string }[];
  onChange: (next: DraftSubject[]) => void;
  /** Allocation ids with something wrong, so the row can be marked. */
  flagged: Set<string>;
  disabled?: boolean;

  /* ---- Editing an assessment that already has marks in it ---------------- */
  /**
   * Subjects and columns a teacher has already keyed into.
   *
   * Empty on the create side, where nothing can have marks yet. On the edit
   * side these are the rows 0327's triggers refuse to delete — so the buttons
   * that would delete them are not offered rather than offered and failing.
   */
  lockedSubjects?: Set<string>;
  lockedColumns?: Set<string>;
  /** Present only when a subject can be dropped from the assessment at all. */
  onRemoveSubject?: (allocationId: string) => void;
}

/**
 * Memoised: the table is the most expensive thing the wizard renders — eleven
 * rows of selects and inputs — and it is redrawn by every keystroke anywhere on
 * the step, including in the class chips and the footer above it. Its props are
 * now stable identities (see the empties in `exam-wizard.tsx`), so this
 * actually bites.
 */
/**
 * A subject's entry mode, pushed down every column and component.
 *
 * `calc_included` goes with it: `exam_activities_graded_not_included` refuses a
 * grade or rating column that is added into a total, so switching a subject to
 * grade-only used to arm a CHECK on rows the screen had just rewritten — the
 * save then failed partway through, having already written the subjects above
 * it, and the screen still read "unsaved changes".
 */
function mapModeThrough(columns: DraftColumn[], mode: ExamEntryMode): DraftColumn[] {
  return columns.map((column) => ({
    ...column,
    entryMode: mode,
    calcIncluded: column.calcIncluded && canCountTowardsTotal(mode),
    parts: mapModeThrough(column.parts, mode),
  }));
}

export const WizardStructureTable = memo(function WizardStructureTable({
  subjects,
  allocations,
  scales,
  onChange,
  flagged,
  disabled,
  lockedSubjects,
  lockedColumns,
  onRemoveSubject,
}: StructureTableProps) {
  const [expanded, setExpanded] = useState<string | null>(null);

  const patch = (allocationId: string, change: Partial<DraftSubject>) =>
    onChange(
      subjects.map((subject) =>
        subject.allocationId === allocationId ? { ...subject, ...change } : subject,
      ),
    );

  /**
   * Change one column, wherever it is in the tree.
   *
   * Every edit below goes through this rather than through `columns.map`,
   * because a column is no longer necessarily a member of that array — it may
   * be a component of one, or a paper of a component. `mapTree` rebuilds the
   * spine down to the row that changed and shares everything else, so React
   * still sees a new array only where one is needed.
   */
  const mapTree = (
    columns: DraftColumn[],
    key: string,
    change: (column: DraftColumn) => DraftColumn,
  ): DraftColumn[] =>
    columns.map((column) =>
      column.key === key
        ? change(column)
        : column.parts.length > 0
          ? { ...column, parts: mapTree(column.parts, key, change) }
          : column,
    );

  /** Drop one column, wherever it is. Its own components go with it. */
  const dropFromTree = (columns: DraftColumn[], key: string): DraftColumn[] =>
    columns
      .filter((column) => column.key !== key)
      .map((column) =>
        column.parts.length > 0 ? { ...column, parts: dropFromTree(column.parts, key) } : column,
      );

  const findColumn = (columns: DraftColumn[], key: string): DraftColumn | null => {
    for (const column of columns) {
      if (column.key === key) return column;
      const deeper = findColumn(column.parts, key);
      if (deeper) return deeper;
    }
    return null;
  };

  const patchColumn = (allocationId: string, key: string, change: Partial<DraftColumn>) =>
    onChange(
      subjects.map((subject) =>
        subject.allocationId === allocationId
          ? {
              ...subject,
              columns: mapTree(subject.columns, key, (column) => ({ ...column, ...change })),
            }
          : subject,
      ),
    );

  /**
   * Split one column into components — the same act as splitting the subject,
   * one level down.
   *
   * The halves are named after the column rather than "Part 1, Part 2", because
   * the heading a school reads on a report card is "Theory · Paper 1" and a
   * column called "Part 1" under three different parents is three boxes nobody
   * can tell apart on the entry grid.
   *
   * The parent's own maximum stops being editable at this point — 0194 derives
   * it from the components — so the marks it was carrying are handed to the
   * components rather than thrown away: a column out of 80 splits into 40 and
   * 40, and the subject is still out of what it was.
   */
  const splitColumn = (allocationId: string, key: string) => {
    const subject = subjects.find((row) => row.allocationId === allocationId);
    if (!subject) return;
    const column = findColumn(subject.columns, key);
    if (!column || column.parts.length > 0) return;

    const whole = Number(column.maxMarks);
    const half = Number.isFinite(whole) && whole > 0 ? whole / 2 : 50;
    const share = Number.isInteger(half) ? String(half) : half.toFixed(2);
    const stem = column.name.trim() || 'Part';

    patchColumn(allocationId, key, {
      parts: [
        { ...blankColumn(`${stem} 1`, share), entryMode: column.entryMode },
        { ...blankColumn(`${stem} 2`, share), entryMode: column.entryMode },
      ],
    });
    setExpanded(allocationId);
  };

  /** One more component under a column that is already split. */
  const addPart = (allocationId: string, key: string) => {
    const subject = subjects.find((row) => row.allocationId === allocationId);
    if (!subject) return;
    const column = findColumn(subject.columns, key);
    if (!column) return;

    const stem = column.name.trim() || 'Part';
    patchColumn(allocationId, key, {
      parts: [...column.parts, blankColumn(`${stem} ${column.parts.length + 1}`, '')],
    });
  };

  /**
   * Put a split column back together.
   *
   * The components' marks go with them, so it is refused for a component that
   * has any — the same rule the Remove button follows, said once here because
   * "unsplit" is a delete of every row underneath.
   */
  const unsplitColumn = (allocationId: string, key: string) => {
    const subject = subjects.find((row) => row.allocationId === allocationId);
    if (!subject) return;
    const column = findColumn(subject.columns, key);
    if (!column || column.parts.length === 0) return;

    const derived = columnMax(column);
    patchColumn(allocationId, key, {
      parts: [],
      // It keeps the maximum its components added up to, so the subject total
      // does not move when the split is undone.
      maxMarks: derived === null ? column.maxMarks : String(derived),
    });
  };

  /**
   * "Make every subject look like this one."
   *
   * The HEADINGS and the marks copy; the subject's own settings do not. A
   * co-scholastic subject that is graded and sits out of the aggregate must
   * stay that way when the school copies Maths's three columns across, or the
   * button silently adds Art to the percentage — which is the mistake this
   * screen exists to make visible.
   */
  const applyToAll = (allocationId: string) => {
    const source = subjects.find((subject) => subject.allocationId === allocationId);
    if (!source) return;

    onChange(
      subjects.map((subject) => {
        if (subject.allocationId === allocationId) return subject;

        const numeric = subject.entryMode === 'marks' || subject.entryMode === 'marks_and_grade';
        return {
          ...subject,
          columns: source.columns.map((column) => ({
            ...column,
            key: `${subject.allocationId}:${column.key}`,
            // A grade-keyed subject keeps its own mode on every copied column.
            entryMode: numeric ? column.entryMode : subject.entryMode,
            gradeScaleId: numeric ? column.gradeScaleId : subject.gradeScaleId,
          })),
        };
      }),
    );
  };

  /**
   * The presets, and why they are not equal shares.
   *
   * Splitting three ways equally gives 33 + 33 + 33, and a subject that reads
   * "out of 99" is a defensible number nobody meant — it prints, it totals, and
   * it is quietly wrong on every card. These add to exactly 100 and follow what
   * a school usually does anyway; the marks are editable the moment they land.
   */
  const PRESETS: Record<number, [string, string][]> = {
    1: [['Total', '100']],
    2: [
      ['Written', '80'],
      ['Internal', '20'],
    ],
    3: [
      ['Written', '60'],
      ['Practical', '20'],
      ['Internal', '20'],
    ],
  };

  const split = (allocationId: string, into: number) => {
    const subject = subjects.find((row) => row.allocationId === allocationId);
    if (!subject) return;

    const preset = PRESETS[into] ?? PRESETS[1];
    patch(allocationId, {
      columns: preset.map(([name, max]) => blankColumn(name, max)),
    });
    if (into > 1) setExpanded(allocationId);
  };

  const addColumn = (allocationId: string) => {
    const subject = subjects.find((row) => row.allocationId === allocationId);
    if (!subject) return;
    patch(allocationId, {
      columns: [...subject.columns, blankColumn(`Part ${subject.columns.length + 1}`, '')],
    });
    setExpanded(allocationId);
  };

  const removeColumn = (allocationId: string, key: string) => {
    const subject = subjects.find((row) => row.allocationId === allocationId);
    if (!subject) return;
    // Belt and braces: the button is already hidden for a marked column.
    if (lockedColumns?.has(key)) return;

    const top = subject.columns.some((column) => column.key === key);
    // A subject must keep one column; a component list may empty out, and the
    // column simply becomes a leaf again holding its derived maximum.
    if (top && subject.columns.length <= 1) return;

    patch(allocationId, { columns: dropFromTree(subject.columns, key) });
  };

  /**
   * "Make every subject look like this one" replaces the column list, which
   * would delete a marked column as surely as the Remove button. Refused for a
   * subject that has any, and the button says why.
   */
  const canApplyToAll = (allocationId: string) =>
    subjects
      .filter((subject) => subject.allocationId !== allocationId)
      .every((subject) => !subject.columns.some((column) => lockedColumns?.has(column.key)));

  if (subjects.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-border px-3 py-8 text-center text-sm text-muted-foreground">
        No subjects picked for this class yet. Go back a step.
      </p>
    );
  }

  return (
    <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      {/*
        ── Why a legend and not tooltips ───────────────────────────────────
        Every head on this table is a term of art — "Keyed as", "Pass at",
        "In total" — and the row under it is a control the reader is expected
        to set. A tooltip answers one head at a time to the one person who
        thinks to hover; the question here is what the WHOLE row means, and
        that is a sentence, once, where it cannot be missed.
      */}
      <dl className="flex flex-wrap gap-x-5 gap-y-1 border-b border-border bg-surface/40 px-3 py-2 text-xs text-muted-foreground">
        {[
          ['Structure', 'one mark for the paper, or column by column'],
          ['Keyed as', 'what the teacher types into the grid'],
          ['Pass at', 'the mark a child has to reach'],
          ['Out of', 'the subject’s maximum, added up from its columns'],
          ['In total', 'whether it adds into the class total'],
        ].map(([term, meaning]) => (
          <span key={term} className="inline-flex items-baseline gap-1.5">
            <dt className="font-medium text-foreground">{term}</dt>
            <dd>{meaning}</dd>
          </span>
        ))}
      </dl>

      <div className="overflow-x-auto">
      <table className="w-full min-w-[54rem] text-sm">
        <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-3 py-2 text-left font-medium">Subject</th>
            <th className="px-3 py-2 text-left font-medium">Structure</th>
            <th className="px-3 py-2 text-left font-medium">Keyed as</th>
            <th className="px-3 py-2 text-left font-medium">Grading scale</th>
            <th className="px-3 py-2 text-right font-medium">Pass at</th>
            <th className="px-3 py-2 text-right font-medium">Out of</th>
            <th className="px-3 py-2 text-center font-medium">In total</th>
            <th className="px-3 py-2" />
          </tr>
        </thead>

        <tbody className="divide-y divide-border">
          {subjects.map((subject) => {
            const allocation = allocations.get(subject.allocationId);
            const name = allocation?.name ?? 'Subject';
            const total = subjectTotal(subject);
            const open = expanded === subject.allocationId;
            const numeric =
              subject.entryMode === 'marks' || subject.entryMode === 'marks_and_grade';

            return (
              <Fragment key={subject.allocationId}>
                <tr
                  className={cn(
                    'align-middle transition-colors',
                    open ? 'bg-surface/40' : 'hover:bg-surface/30',
                    // Amber, not red: these are things still to fill in on a
                    // form somebody is halfway through, not errors they made.
                    flagged.has(subject.allocationId) &&
                      'bg-warning-subtle/50 hover:bg-warning-subtle/60',
                  )}
                >
                  <td className="px-3 py-2">
                    <button
                      type="button"
                      onClick={() => setExpanded(open ? null : subject.allocationId)}
                      className="flex items-center gap-1.5 text-left"
                    >
                      <ChevronRight
                        className={cn(
                          'size-4 shrink-0 text-muted-foreground transition-transform',
                          open && 'rotate-90',
                        )}
                        aria-hidden
                      />
                      <span className="font-medium">{name}</span>
                    </button>
                    {allocation?.code && (
                      <span className="ml-[1.375rem] font-mono text-xs text-muted-foreground">
                        {allocation.code}
                      </span>
                    )}
                  </td>

                  {/* Total or split — the two words a school actually uses. */}
                  <td className="px-3 py-2">
                    <div className="inline-flex items-center rounded-lg border border-input bg-background p-0.5">
                      <SegButton
                        active={subject.columns.length === 1}
                        disabled={disabled}
                        onClick={() => split(subject.allocationId, 1)}
                      >
                        Total
                      </SegButton>
                      <SegButton
                        active={subject.columns.length > 1}
                        disabled={disabled}
                        onClick={() =>
                          subject.columns.length > 1
                            ? setExpanded(open ? null : subject.allocationId)
                            : split(subject.allocationId, 2)
                        }
                      >
                        <Columns2 className="mr-1 size-3.5" aria-hidden />
                        Split
                        {subject.columns.length > 1 && ` (${subject.columns.length})`}
                      </SegButton>
                    </div>
                  </td>

                  <td className="px-3 py-2">
                    <select
                      value={subject.entryMode}
                      disabled={disabled}
                      title={EXAM_ENTRY_MODE_HINTS[subject.entryMode]}
                      onChange={(event) => {
                        const mode = event.target.value as ExamEntryMode;
                        const stillNumeric = mode === 'marks' || mode === 'marks_and_grade';
                        patch(subject.allocationId, {
                          entryMode: mode,
                          // 0192 refuses a grade that counts towards a total,
                          // so the switch clears itself rather than saving a
                          // combination the database will reject.
                          countsToTotal: stillNumeric ? subject.countsToTotal : false,
                          columns: mapModeThrough(subject.columns, mode),
                        });
                      }}
                      className="h-8 w-40 rounded-md border border-input bg-background px-2 text-sm"
                    >
                      {ENTRY_MODES.map((mode) => (
                        <option key={mode} value={mode}>
                          {EXAM_ENTRY_MODE_LABELS[mode]}
                        </option>
                      ))}
                    </select>
                  </td>

                  <td className="px-3 py-2">
                    <select
                      value={subject.gradeScaleId}
                      disabled={disabled}
                      onChange={(event) =>
                        patch(subject.allocationId, { gradeScaleId: event.target.value })
                      }
                      className="h-8 w-44 rounded-md border border-input bg-background px-2 text-sm"
                    >
                      <option value="">School default</option>
                      {scales.map((scale) => (
                        <option key={scale.id} value={scale.id}>
                          {scale.name}
                        </option>
                      ))}
                    </select>
                  </td>

                  <td className="px-3 py-2 text-right">
                    <input
                      inputMode="decimal"
                      value={subject.passMarks}
                      disabled={disabled || !numeric}
                      placeholder="—"
                      onChange={(event) =>
                        patch(subject.allocationId, { passMarks: event.target.value })
                      }
                      className="h-8 w-20 rounded-md border border-input bg-background px-2 text-right text-sm disabled:opacity-40"
                    />
                  </td>

                  <td className="px-3 py-2 text-right">
                    <span
                      className={cn(
                        'inline-flex min-w-10 justify-end rounded-md px-1.5 py-0.5 font-semibold tabular-nums',
                        total === null && 'font-normal text-muted-foreground',
                        total === 0 && numeric && 'bg-warning-subtle text-warning-strong',
                      )}
                    >
                      {total === null ? '—' : total}
                    </span>
                  </td>

                  <td className="px-3 py-2 text-center">
                    <input
                      type="checkbox"
                      checked={subject.countsToTotal}
                      disabled={disabled || !numeric}
                      onChange={(event) =>
                        patch(subject.allocationId, { countsToTotal: event.target.checked })
                      }
                      aria-label={`${name} counts towards the total`}
                      className="size-4 accent-primary disabled:opacity-40"
                    />
                  </td>

                  <td className="px-3 py-2 text-right">
                    <div className="flex items-center justify-end gap-1">
                      {/* Icon only. The words were printed once per subject —
                          six identical links down the right edge of a table
                          whose actual content is the numbers to their left. */}
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-8 text-muted-foreground hover:text-foreground"
                        disabled={
                          disabled || subjects.length < 2 || !canApplyToAll(subject.allocationId)
                        }
                        onClick={() => applyToAll(subject.allocationId)}
                        aria-label={`Give every other subject the same columns as ${name}`}
                        title={
                          canApplyToAll(subject.allocationId)
                            ? `Give every other subject in this class ${name}’s columns`
                            : 'Another subject has marks keyed against its columns, which this would replace'
                        }
                      >
                        <Copy className="size-4" aria-hidden />
                      </Button>

                      {onRemoveSubject &&
                        (lockedSubjects?.has(subject.allocationId) ? (
                          <span
                            className="px-1 text-[10px] uppercase tracking-wide text-muted-foreground"
                            title="This subject has marks in it, so it cannot be removed from the assessment."
                          >
                            marked
                          </span>
                        ) : (
                          <Button
                            type="button"
                            size="icon"
                            variant="ghost"
                            className="size-7"
                            disabled={disabled}
                            onClick={() => onRemoveSubject(subject.allocationId)}
                            aria-label={`Remove ${name} from the assessment`}
                          >
                            <Trash2 className="size-3.5" aria-hidden />
                          </Button>
                        ))}
                    </div>
                  </td>
                </tr>

                {open && (
                  <tr className="bg-surface/30">
                    <td colSpan={8} className="px-3 py-3">
                      <ColumnEditor
                        subject={subject}
                        disabled={disabled}
                        lockedColumns={lockedColumns}
                        onPatch={(key, change) => patchColumn(subject.allocationId, key, change)}
                        onAdd={() => addColumn(subject.allocationId)}
                        onRemove={(key) => removeColumn(subject.allocationId, key)}
                        onPreset={(into) => split(subject.allocationId, into)}
                        onSplit={(key) => splitColumn(subject.allocationId, key)}
                        onUnsplit={(key) => unsplitColumn(subject.allocationId, key)}
                        onAddPart={(key) => addPart(subject.allocationId, key)}
                      />
                    </td>
                  </tr>
                )}
              </Fragment>
            );
          })}
        </tbody>
      </table>
      </div>
    </div>
  );
});

/* -------------------------------------------------------------------------- */

/**
 * One level of a subject's columns, and every level under it.
 *
 * ── Why a component may be split again ────────────────────────────────────
 * Because a school's papers are shaped that way and the database has always
 * modelled it: 0194 put `parent_id` on `exam_activities` for "Theory → Paper 1"
 * and made the parent's maximum the sum of its components. What was missing was
 * anywhere to say so — this table showed one flat list, so a school describing
 * Science as Theory (Paper 1 + Paper 2) and Practical had to either flatten it
 * into three unrelated columns, losing the Theory subtotal the card prints, or
 * go and build it in the older setup screen and then never press Save here.
 *
 * ── Why a split column's maximum is not typeable ──────────────────────────
 * `exam_sync_parent_max` overwrites it on every write with the sum of the
 * components. A box that accepts a number the database is about to replace is
 * worse than no box, so the cell shows the sum and says where it comes from.
 */
function ColumnRows({
  columns,
  depth,
  trail,
  onlyOne,
  disabled,
  lockedColumns,
  onPatch,
  onRemove,
  onSplit,
  onUnsplit,
  onAddPart,
}: {
  columns: DraftColumn[];
  depth: number;
  /** The numbering above this level — "2." makes its components 2.1, 2.2. */
  trail: string;
  /** Whether the level above has a single column, which may not be removed. */
  onlyOne: boolean;
  disabled?: boolean;
  lockedColumns?: Set<string>;
  onPatch: (key: string, change: Partial<DraftColumn>) => void;
  onRemove: (key: string) => void;
  onSplit: (key: string) => void;
  onUnsplit: (key: string) => void;
  onAddPart: (key: string) => void;
}) {
  return (
    <>
      {columns.map((column, index) => {
        const number = trail ? `${trail}${index + 1}` : String(index + 1);
        const split = column.parts.length > 0;
        const derived = split ? columnMax(column) : null;
        const marked = lockedColumns?.has(column.key) ?? false;
        /* A component whose own component carries marks cannot be put back
           together either — unsplitting deletes every row underneath. */
        const anyMarked =
          marked ||
          column.parts.some(function deep(part): boolean {
            return (lockedColumns?.has(part.key) ?? false) || part.parts.some(deep);
          });

        return (
          <Fragment key={column.key}>
            <tr className={cn(depth > 1 && 'bg-surface/40')}>
              <td className="px-2 py-1 align-middle text-xs tabular-nums text-muted-foreground">
                <span style={{ paddingLeft: `${(depth - 1) * 0.875}rem` }} className="inline-flex items-center gap-1">
                  {depth > 1 && <CornerDownRight className="size-3 opacity-50" aria-hidden />}
                  {number}
                </span>
              </td>

              <td className="px-2 py-1">
                <input
                  value={column.name}
                  disabled={disabled}
                  maxLength={60}
                  placeholder={depth === 1 ? 'Written' : 'Paper 1'}
                  onChange={(event) => onPatch(column.key, { name: event.target.value })}
                  className="h-8 w-full min-w-40 rounded-md border border-input bg-background px-2 text-sm"
                  style={{ marginLeft: `${(depth - 1) * 0.875}rem`, width: `calc(100% - ${(depth - 1) * 0.875}rem)` }}
                />
              </td>

              <td className="w-24 px-2 py-1 text-right">
                {split ? (
                  <span
                    className="ml-auto flex h-8 w-20 items-center justify-end rounded-md border border-dashed border-border px-2 text-sm font-medium tabular-nums text-muted-foreground"
                    title={`Added up from its ${column.parts.length} parts. Change a part to change this.`}
                  >
                    {derived ?? '—'}
                  </span>
                ) : (
                  <input
                    inputMode="decimal"
                    value={column.maxMarks}
                    disabled={disabled}
                    placeholder="100"
                    onChange={(event) => onPatch(column.key, { maxMarks: event.target.value })}
                    className="h-8 w-20 rounded-md border border-input bg-background px-2 text-right text-sm"
                  />
                )}
              </td>

              <td className="w-24 px-2 py-1 text-right">
                <input
                  inputMode="decimal"
                  value={column.minPassMarks}
                  disabled={disabled}
                  placeholder="—"
                  onChange={(event) => onPatch(column.key, { minPassMarks: event.target.value })}
                  className="h-8 w-20 rounded-md border border-input bg-background px-2 text-right text-sm"
                />
              </td>

              <td className="w-24 px-2 py-1 text-right">
                <input
                  inputMode="decimal"
                  value={column.convertsTo}
                  disabled={disabled}
                  placeholder={(split ? String(derived ?? '') : column.maxMarks) || '—'}
                  onChange={(event) => onPatch(column.key, { convertsTo: event.target.value })}
                  className={cn(
                    'h-8 w-20 rounded-md border border-input bg-background px-2 text-right text-sm',
                    column.convertsTo.trim() !== '' && 'border-primary/50 font-medium',
                  )}
                />
              </td>

              <td className="w-20 px-2 py-1 text-center">
                <input
                  type="checkbox"
                  checked={column.calcIncluded}
                  disabled={disabled}
                  onChange={(event) => onPatch(column.key, { calcIncluded: event.target.checked })}
                  aria-label={`${column.name || 'This column'} is added into the subject total`}
                  className="size-4 accent-primary"
                />
              </td>

              <td className="px-2 py-1">
                <div className="flex items-center justify-end gap-0.5">
                  {!disabled && split && (
                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="h-7 px-1.5 text-xs"
                      onClick={() => onAddPart(column.key)}
                      title={`Add another part to ${column.name || 'this column'}`}
                    >
                      <Plus className="size-3.5" aria-hidden />
                      Part
                    </Button>
                  )}

                  {/* Split is offered while there is a level left to put one
                      on — 0194 refuses a fourth, so the button stops at three
                      rather than raising an exception about a table. */}
                  {!disabled && !split && depth < MAX_COLUMN_DEPTH && !marked && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      onClick={() => onSplit(column.key)}
                      aria-label={`Split ${column.name || 'this column'} into parts`}
                      title={`Split ${column.name || 'this column'} into parts`}
                    >
                      <Columns2 className="size-3.5" aria-hidden />
                    </Button>
                  )}

                  {!disabled && split && !anyMarked && (
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-7"
                      onClick={() => onUnsplit(column.key)}
                      aria-label={`Put ${column.name || 'this column'} back together`}
                      title={`Put ${column.name || 'this column'} back together, out of ${derived ?? '?'}`}
                    >
                      <Undo2 className="size-3.5" aria-hidden />
                    </Button>
                  )}

                  {marked ? (
                    <span
                      className="px-1 text-[10px] uppercase tracking-wide text-muted-foreground"
                      title="Marks have been entered into this column, so it cannot be removed."
                    >
                      marked
                    </span>
                  ) : (
                    !disabled && (
                      <Button
                        type="button"
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        disabled={depth === 1 && onlyOne}
                        onClick={() => onRemove(column.key)}
                        aria-label={`Remove ${column.name || 'this column'}`}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    )
                  )}
                </div>
              </td>
            </tr>

            {split && (
              <ColumnRows
                columns={column.parts}
                depth={depth + 1}
                trail={`${number}.`}
                onlyOne={false}
                disabled={disabled}
                lockedColumns={lockedColumns}
                onPatch={onPatch}
                onRemove={onRemove}
                onSplit={onSplit}
                onUnsplit={onUnsplit}
                onAddPart={onAddPart}
              />
            )}
          </Fragment>
        );
      })}
    </>
  );
}

/**
 * The columns of one subject.
 *
 * ── The conversion, spelled out ───────────────────────────────────────────
 * "Out of 40, counts as 100" is the sentence the user described and the one
 * nobody gets right from two unlabelled boxes. It is printed under every row
 * as the row is typed, because a conversion entered backwards produces marks
 * that are internally consistent, print without complaint, and are wrong for
 * every child in the school.
 */
function ColumnEditor({
  subject,
  disabled,
  lockedColumns,
  onPatch,
  onAdd,
  onRemove,
  onPreset,
  onSplit,
  onUnsplit,
  onAddPart,
}: {
  subject: DraftSubject;
  disabled?: boolean;
  lockedColumns?: Set<string>;
  onPatch: (key: string, change: Partial<DraftColumn>) => void;
  onAdd: () => void;
  onRemove: (key: string) => void;
  onPreset: (into: number) => void;
  onSplit: (key: string) => void;
  onUnsplit: (key: string) => void;
  onAddPart: (key: string) => void;
}) {
  const total = subjectTotal(subject);

  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
          Columns
        </span>
        <span className="text-xs text-muted-foreground">
          Each one is a box on the mark-entry grid and a column on the report card.
        </span>
        {!disabled &&
          // A preset REPLACES the column list. That is a delete for every marked
          // column in it, so it is not offered where one exists.
          !subject.columns.some((column) => lockedColumns?.has(column.key)) && (
            <span className="ml-auto flex items-center gap-1">
              <Button type="button" size="sm" variant="ghost" onClick={() => onPreset(2)}>
                Written + Internal
              </Button>
              <Button type="button" size="sm" variant="ghost" onClick={() => onPreset(3)}>
                Three parts
              </Button>
            </span>
          )}
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[46rem] text-sm">
          {/*
            ── Why every numeric column is width-pinned ────────────────────
            The heads are right-aligned and the boxes under them are a fixed
            `w-20` in a cell that stretched, so the box sat at the left of its
            cell and the label at the right — "Out of" ended up over the
            heading box, "Pass at" over the out-of box, and a school reading
            down the panel was told the wrong thing about every figure it
            typed. Pinning the cell to the width of what is in it puts each
            label back over its own column.
          */}
          <thead className="text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="w-8 px-2 py-1 text-left font-medium">#</th>
              <th className="px-2 py-1 text-left font-medium">Heading</th>
              <th className="w-24 px-2 py-1 text-right font-medium">Out of</th>
              <th className="w-24 px-2 py-1 text-right font-medium">Pass at</th>
              <th className="w-24 px-2 py-1 text-right font-medium">Counts as</th>
              <th className="w-20 px-2 py-1 text-center font-medium">Added in</th>
              <th className="w-8 px-2 py-1" />
            </tr>
          </thead>
          <tbody>
            {/*
              Every level, indented. A component is the same seven answers as
              the column above it — 0194 made them one table for exactly that
              reason — so it is the same row, not a second kind of editor.
            */}
            <ColumnRows
              columns={subject.columns}
              depth={1}
              trail=""
              onlyOne={subject.columns.length <= 1}
              disabled={disabled}
              lockedColumns={lockedColumns}
              onPatch={onPatch}
              onRemove={onRemove}
              onSplit={onSplit}
              onUnsplit={onUnsplit}
              onAddPart={onAddPart}
            />
          </tbody>
        </table>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        {!disabled && (
          <Button type="button" size="sm" variant="outline" onClick={onAdd}>
            <Plus className="size-3.5" aria-hidden />
            Add a column
          </Button>
        )}

        <p className="text-xs text-muted-foreground">
          {subject.columns
            .filter((column) => column.convertsTo.trim() !== '')
            .map(
              (column) =>
                `${column.name || 'A column'} is written out of ${column.maxMarks || '?'} and counts as ${column.convertsTo}.`,
            )
            .join(' ') || 'No conversions — every column counts as the marks it is written out of.'}
        </p>

        <p className="ml-auto text-sm">
          <span className="text-muted-foreground">This subject is out of </span>
          <span className="font-medium tabular-nums">{total === null ? '—' : total}</span>
        </p>
      </div>
    </div>
  );
}

/** One half of the Total / Split switch. */
function SegButton({
  active,
  disabled,
  onClick,
  children,
}: {
  active: boolean;
  disabled?: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex h-7 items-center rounded-md px-2.5 text-xs font-medium transition-all',
        active
          ? 'bg-primary text-primary-foreground shadow-sm'
          : 'text-muted-foreground hover:text-foreground',
        disabled && 'cursor-not-allowed opacity-50',
      )}
    >
      {children}
    </button>
  );
}
