'use client';

import { Loader2, Save } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { saveMarks } from '@/features/exams/actions';
import { useTabDirty } from '@/features/exams/marks-tabs';
import {
  advanceOnEnter,
  Kbd,
  KeyingHint,
  MarksViewToggle,
  markStop,
  MarkTile,
  TileDock,
  TileField,
  TileGrid,
  TileScore,
  TileToolbar,
  useMarksView,
  useTileFilter,
  type TileState,
} from '@/features/exams/marks-tiles';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export interface MarkRow {
  studentId: string;
  name: string;
  rollNo: number | null;
  admissionNo: string | null;
  /** A signed photograph for the tile view, when the school holds one. */
  photoUrl?: string | null;
  /** Null means nothing has been keyed for this child yet. */
  marks: number | null;
  isAbsent: boolean;
}

/**
 * Keying a class's marks.
 *
 * ── Why a blank box is not a zero ───────────────────────────────────────────
 * Most of a register is blank most of the time — a teacher keys the sheet they
 * have in front of them and comes back for the rest. Saving blanks as 0 would
 * fail every child not yet reached, and the failure would look like a result.
 * A blank is skipped on save, and clearing a saved mark withdraws it.
 *
 * ── Why absent is a tick and not a value ────────────────────────────────────
 * "Did not sit the paper" is not a score. It is stored as no mark at all with a
 * flag, so an average can exclude the child and a report card prints AB rather
 * than a nought that reads as a failure.
 *
 * ── Why there is a TICK here and six statuses in the column grid ────────────
 * Because the two write to different tables, and this one has nowhere to put
 * the difference. A whole-paper subject is a row in `exam_marks`, whose only
 * presence column is the boolean `is_absent`; 0201's six statuses — present,
 * absent, exempt, medical, malpractice, not applicable — live on
 * `exam_activity_marks`, which is why `ActivityMarksGrid` offers them and this
 * grid does not.
 *
 * That distinction is not cosmetic, and any other client keying a whole-paper
 * subject has to respect it rather than collapse it. The six are not five
 * flavours of absent: `presenceScoresZero` keeps absent and malpractice in the
 * denominator scoring nothing, and takes exempt, medical and not-applicable
 * OUT of it altogether. Offering them over storage that holds one boolean
 * means a child excused from a paper is filed as having sat it and scored
 * nought — and the percentage, the pass/fail and the rank all follow that
 * nought. If a surface cannot store the distinction, it must not offer it.
 *
 * ── Two views of one draft ──────────────────────────────────────────────────
 * The table and the tiles (`marks-tiles.tsx`) edit the same `draft` through the
 * same `update()`, so switching between them mid-sheet loses nothing.
 */
export function MarksGrid({
  examId,
  classSubjectId,
  maxMarks,
  passMarks,
  rows,
  canEdit,
  locked,
  tabKey,
}: {
  examId: string;
  classSubjectId: string;
  maxMarks: number;
  passMarks: number | null;
  rows: MarkRow[];
  canEdit: boolean;
  locked: boolean;
  /** Which tab this grid sits in on the board, so the tab can count what is
      unsaved inside it. Absent on the single-subject doors. */
  tabKey?: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<MarkRow[]>(rows);
  const [view, setView] = useMarksView();

  const readOnly = !canEdit || locked;

  const keyed = draft.filter((row) => row.isAbsent || row.marks !== null).length;

  /** Rows that differ from what the server last handed us. */
  const dirtyRows = useMemo(() => {
    const original = new Map(rows.map((row) => [row.studentId, row]));
    return new Set(
      draft
        .filter((row) => {
          const before = original.get(row.studentId);
          return (
            (before?.marks ?? null) !== row.marks || (before?.isAbsent ?? false) !== row.isAbsent
          );
        })
        .map((row) => row.studentId),
    );
  }, [rows, draft]);
  const dirty = dirtyRows.size;

  useTabDirty(tabKey ?? `${examId}:${classSubjectId}`, dirty);
  const over = draft.filter((row) => row.marks !== null && row.marks > maxMarks).length;
  const failing =
    passMarks === null
      ? 0
      : draft.filter((row) => row.marks !== null && row.marks < passMarks).length;

  function stateOf(row: MarkRow): TileState {
    if (row.marks !== null && row.marks > maxMarks) return 'over';
    if (row.isAbsent) return 'away';
    return row.marks === null ? 'empty' : 'done';
  }

  const tiles = useTileFilter(draft, stateOf);

  function update(studentId: string, patch: Partial<MarkRow>) {
    setDraft((current) =>
      current.map((row) => (row.studentId === studentId ? { ...row, ...patch } : row)),
    );
  }

  function setAbsent(row: MarkRow, absent: boolean) {
    update(row.studentId, {
      isAbsent: absent,
      // Ticking absent withdraws whatever was keyed: a child who did not sit
      // the paper has no score at all.
      marks: absent ? null : row.marks,
    });
  }

  function save() {
    startTransition(async () => {
      const done = toastResult(
        await saveMarks({
          exam_id: examId,
          class_subject_id: classSubjectId,
          rows: draft.map((row) => ({
            student_id: row.studentId,
            marks: row.isAbsent ? null : row.marks,
            is_absent: row.isAbsent,
          })),
        }),
        'Marks saved.',
      );
      if (done) router.refresh();
    });
  }

  /** The mark box, in either view — see `ActivityMarksGrid.control`. */
  function markInput(row: MarkRow, rowIndex: number, variant: 'table' | 'tile') {
    const tooHigh = row.marks !== null && row.marks > maxMarks;
    return (
      <input
        {...markStop(rowIndex, 0)}
        type="number"
        inputMode="decimal"
        min={0}
        max={maxMarks}
        step="0.5"
        autoComplete="off"
        disabled={readOnly || row.isAbsent}
        value={row.marks === null ? '' : String(row.marks)}
        placeholder={variant === 'tile' ? '—' : undefined}
        onChange={(event) =>
          update(row.studentId, {
            marks: event.target.value === '' ? null : Number(event.target.value),
          })
        }
        // Enter moves on, but not past a mark over the maximum.
        onKeyDown={(event) => advanceOnEnter(event, { hold: tooHigh })}
        className={cn(
          variant === 'tile'
            ? 'h-11 w-full min-w-0 flex-1 rounded-md border bg-background px-3 text-center text-lg font-semibold tabular-nums shadow-xs transition-colors placeholder:text-muted-foreground/40 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none'
            : 'h-8 w-24 rounded-md border bg-background px-2 text-sm tabular-nums',
          tooHigh ? 'border-destructive text-destructive' : 'border-input',
          // Stays red while focused, which is when Enter is holding it here.
          variant === 'tile' &&
            tooHigh &&
            'focus-visible:border-destructive focus-visible:ring-destructive/30',
          row.isAbsent && 'opacity-40',
        )}
        aria-label={`Marks for ${row.name}`}
        aria-invalid={tooHigh || undefined}
      />
    );
  }

  const saveButton = !readOnly && (
    <Button data-mark-save onClick={save} disabled={pending || over > 0 || dirty === 0}>
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Save className="size-4" aria-hidden />
      )}
      {dirty > 0 ? `Save ${dirty} row${dirty === 1 ? '' : 's'}` : 'Saved'}
    </Button>
  );

  return (
    /* The bounds of the Enter path — see `advanceOnEnter`. */
    <div className="space-y-3" data-mark-scope={view}>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface/60 p-3 text-sm">
        <span>
          Out of <strong className="tabular-nums">{maxMarks}</strong>
          {passMarks !== null && (
            <>
              {' · pass at '}
              <strong className="tabular-nums">{passMarks}</strong>
            </>
          )}
        </span>
        <span className="text-muted-foreground">
          {keyed} of {draft.length} keyed
          {failing > 0 && ` · ${failing} below pass`}
        </span>

        {over > 0 && (
          <span className="rounded-md bg-destructive-subtle px-2 py-1 text-xs text-destructive">
            {over} above the maximum — these will be refused
          </span>
        )}

        {dirty > 0 && (
          <span className="rounded-md bg-amber-100 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
            {dirty} unsaved
          </span>
        )}

        <div className="ml-auto flex flex-wrap items-center gap-2">
          {locked && (
            <span className="text-xs text-muted-foreground">
              Entry is closed for this exam, so marks are read-only.
            </span>
          )}
          <MarksViewToggle view={view} onChange={setView} />
          {/* In tiles, Save lives in the dock at the foot of the screen. */}
          {view === 'table' && saveButton}
        </div>
      </div>

      {view === 'tiles' ? (
        <>
          <TileToolbar
            filter={tiles.filter}
            counts={tiles.counts}
            onChoose={tiles.choose}
            search={tiles.search}
            onSearch={tiles.setSearch}
          />

          {!readOnly && (
            <KeyingHint>
              Type a mark and press <Kbd>Enter</Kbd> — the next child&rsquo;s box opens.{' '}
              <Kbd>Shift</Kbd> + <Kbd>Enter</Kbd> goes back. Press <strong className="text-foreground">Absent</strong>{' '}
              on a card for a child who did not sit the paper. A blank box is &ldquo;not keyed
              yet&rdquo;, never a nought.
            </KeyingHint>
          )}

          {tiles.shown.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
              No child matches the search or the filter.
            </p>
          ) : (
            <TileGrid fields={1}>
              {tiles.shown.map((row, rowIndex) => {
                const tooHigh = row.marks !== null && row.marks > maxMarks;
                const below = passMarks !== null && row.marks !== null && row.marks < passMarks;
                return (
                  <MarkTile
                    key={row.studentId}
                    name={row.name}
                    rollNo={row.rollNo}
                    admissionNo={row.admissionNo}
                    photoUrl={row.photoUrl}
                    state={stateOf(row)}
                    unsaved={dirtyRows.has(row.studentId)}
                    footer={
                      <TileScore
                        obtained={row.isAbsent ? null : row.marks}
                        outOf={maxMarks}
                        empty={row.isAbsent ? 'Absent — no mark' : 'Not keyed yet'}
                        tone={
                          tooHigh || below
                            ? 'destructive'
                            : passMarks !== null && row.marks !== null
                              ? 'success'
                              : 'primary'
                        }
                      />
                    }
                  >
                    <TileField
                      label={passMarks !== null ? `Marks · pass at ${passMarks}` : 'Marks'}
                      outOf={`/ ${maxMarks}`}
                      error={tooHigh ? `Over the maximum of ${maxMarks}` : null}
                    >
                      <div className="flex gap-2">
                        {row.isAbsent ? (
                          <span className="flex h-11 min-w-0 flex-1 items-center justify-center gap-1.5 rounded-md border border-dashed border-border bg-surface text-sm font-semibold text-foreground">
                            <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden />
                            Absent
                          </span>
                        ) : (
                          markInput(row, rowIndex, 'tile')
                        )}
                        <button
                          type="button"
                          aria-pressed={row.isAbsent}
                          disabled={readOnly}
                          onClick={() => setAbsent(row, !row.isAbsent)}
                          title={
                            row.isAbsent
                              ? `${row.name} sat the paper after all — key a mark`
                              : `${row.name} did not sit the paper`
                          }
                          className={cn(
                            'h-11 shrink-0 rounded-md border border-border px-3 text-xs font-semibold transition-colors',
                            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                            row.isAbsent
                              ? 'bg-surface text-foreground hover:bg-muted'
                              : 'bg-paper text-muted-foreground hover:bg-muted hover:text-foreground',
                            readOnly && 'cursor-not-allowed opacity-60',
                          )}
                        >
                          {row.isAbsent ? 'Undo' : 'Absent'}
                        </button>
                      </div>
                    </TileField>
                  </MarkTile>
                );
              })}
            </TileGrid>
          )}

          {saveButton && (
            <TileDock keyed={keyed} total={draft.length} unsaved={dirty}>
              {saveButton}
            </TileDock>
          )}
        </>
      ) : (
        <>
          <div className="overflow-x-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="bg-muted/60">
                <tr className="text-left">
                  <th className="px-4 py-2.5 font-medium">Student</th>
                  <th className="w-32 px-4 py-2.5 font-medium">Marks</th>
                  <th className="w-28 px-4 py-2.5 font-medium">Absent</th>
                  <th className="w-24 px-4 py-2.5 text-right font-medium">%</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {draft.map((row, rowIndex) => {
                  const percent =
                    row.marks === null || row.isAbsent ? null : (row.marks / maxMarks) * 100;
                  const below = passMarks !== null && row.marks !== null && row.marks < passMarks;

                  return (
                    <tr key={row.studentId} className={cn(row.isAbsent && 'bg-muted/30')}>
                      <td className="px-4 py-1.5">
                        {row.rollNo !== null && (
                          <span className="mr-2 text-xs text-muted-foreground tabular-nums">
                            {row.rollNo}
                          </span>
                        )}
                        {row.name}
                        <span className="ml-2 text-xs text-muted-foreground">
                          {row.admissionNo ?? ''}
                        </span>
                      </td>

                      <td className="px-4 py-1.5">{markInput(row, rowIndex, 'table')}</td>

                      <td className="px-4 py-1.5">
                        <Checkbox
                          checked={row.isAbsent}
                          disabled={readOnly}
                          onCheckedChange={(value) => setAbsent(row, value === true)}
                          aria-label={`${row.name} was absent`}
                        />
                      </td>

                      <td
                        className={cn(
                          'px-4 py-1.5 text-right tabular-nums',
                          below && 'text-destructive',
                        )}
                      >
                        {row.isAbsent ? (
                          <span className="text-muted-foreground">AB</span>
                        ) : percent === null ? (
                          <span className="text-muted-foreground/40">—</span>
                        ) : (
                          `${percent.toFixed(1)}%`
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="text-xs text-muted-foreground">
            An empty box means “not keyed in yet”, not zero. It is skipped when saving,
            and clearing a mark that was already saved withdraws it. Absent is
            stored as no mark at all, so it never counts as a nought against an
            average. Press Enter to move down to the next child.
          </p>
        </>
      )}
    </div>
  );
}
