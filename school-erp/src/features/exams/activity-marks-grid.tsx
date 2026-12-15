'use client';

import { ChevronDown, Loader2, Save, X } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { customSubjectTotal } from '@/features/exams/formula';
import { saveActivityMarks } from '@/features/exams/marks-actions';
import {
  EXAM_PRESENCE_CODES,
  EXAM_PRESENCE_LABELS,
  EXAM_PRESENCES,
  presenceFromCode,
  presenceScoresZero,
} from '@/features/exams/marks-schema';
import { type ExamEntryMode, isNumericEntryMode } from '@/features/exams/masters-schema';
import { MarksImportDialog } from '@/features/exams/marks-import-dialog';
import { useTabDirty } from '@/features/exams/marks-tabs';
import {
  advanceFrom,
  advanceOnEnter,
  Kbd,
  KeyingHint,
  MarksViewToggle,
  markStop,
  MarkTile,
  TileDock,
  TileField,
  TileFields,
  TileGrid,
  TileScore,
  TileToolbar,
  useMarksView,
  useTileFilter,
  type TileState,
} from '@/features/exams/marks-tiles';
import { MarksWorkflowBar } from '@/features/exams/marks-workflow-bar';
import { toast } from 'sonner';

import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ExamApprovalMode, ExamBatchStatus, ExamPresence } from '@/types/database';

export interface GridActivity {
  id: string;
  /** "Theory · Paper 1" — a leaf's own name repeats across parents (0194). */
  path: string;
  name: string;
  serialNo: number;
  maxMarks: number;
  convertsTo: number | null;
  calcIncluded: boolean;
  /** 0192 — resolved from the activity, or the subject it sits under. */
  entryMode: ExamEntryMode;
  /** What a graded component will accept. Empty on a numeric one. */
  grades: string[];
}

/** One node of the activity tree, parents included — see `MarkContextNode`. */
export interface GridNode {
  id: string;
  parentId: string | null;
  /** `a3` in a custom formula is the component whose `serial_no` is 3. */
  serialNo: number;
  maxMarks: number;
  convertsTo: number | null;
  calcIncluded: boolean;
}

export interface GridCell {
  marks: number | null;
  presence: ExamPresence;
  grade: string | null;
}

export interface GridRow {
  studentId: string;
  name: string;
  rollNo: number | null;
  admissionNo: string | null;
  /** A signed photograph for the tile view, when the school holds one. */
  photoUrl?: string | null;
  cells: Record<string, GridCell>;
}

/** A box someone has answered: a mark, a grade, or a reason there is none. */
function answered(cell: GridCell | undefined): boolean {
  return Boolean(cell && (cell.presence !== 'present' || cell.marks !== null || cell.grade !== null));
}

function overMax(cell: GridCell | undefined, activity: GridActivity): boolean {
  return cell?.presence === 'present' && cell.marks !== null && cell.marks > activity.maxMarks;
}

/**
 * Keying one subject's activities for one class, §4.1.
 *
 * ── Why a blank box is not a zero ──────────────────────────────────────────
 * 0071's grid learned this and it is no less true a level down: most of a
 * register is blank most of the time, and saving blanks as 0 would fail every
 * child the teacher has not reached. A blank REMOVES whatever was there, which
 * is also how a mistake is withdrawn.
 *
 * ── Why the subject total is shown but not editable ───────────────────────
 * It is computed by the database from these cells (0105), so an editable box
 * would be a second opinion about the same number. It updates live here from
 * the same arithmetic the engine uses, and the saved value comes back from the
 * server on refresh — if the two ever disagreed, this column is where it would
 * show.
 */
export function ActivityMarksGrid({
  subjectMapId,
  sectionId,
  subjectLabel,
  activities,
  nodes,
  rows,
  batchStatus,
  reviewNote,
  calcMethod,
  bestOfN,
  canEdit,
  canApprove,
  examOpen,
  examId,
  examStatus,
  approvalMode,
  customFormula,
  customOutOf,
  tabKey,
}: {
  subjectMapId: string;
  sectionId: string | null;
  subjectLabel: string;
  activities: GridActivity[];
  /** The whole tree, so the preview totals the way the database does. */
  nodes: GridNode[];
  rows: GridRow[];
  batchStatus: ExamBatchStatus;
  reviewNote: string | null;
  calcMethod: string;
  /** How many components count, when `calcMethod` is `best_of`. */
  bestOfN?: number | null;
  canEdit: boolean;
  canApprove: boolean;
  examOpen: boolean;
  /**
   * The assessment this grid belongs to, so the bar above can answer the
   * exam-level lock as well as the batch one — see `MarksWorkflowBar`. Optional
   * only so an older caller still compiles; both doors pass it.
   */
  examId?: string;
  examStatus?: string;
  /** 0563 — the school's approval policy. Absent reads as `none`. */
  approvalMode?: ExamApprovalMode;
  /** Set only when `calcMethod` is `custom` — 0194's formula and the range it is out of. */
  customFormula?: string | null;
  customOutOf?: number | null;
  /**
   * Which tab this grid sits in on the mark-entry board, so the tab can carry
   * a count of what is unsaved inside it. Absent on the single-subject doors,
   * where there is no tab and nothing to tell.
   */
  tabKey?: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  /*
    Seeded from the server's rows and NOT re-seeded when they change. A refresh
    after a save brings back what was just written, so re-seeding would be a
    no-op in the common case and would silently discard a teacher's typing in
    every other one.
  */
  const [draft, setDraft] = useState<GridRow[]>(rows);

  /**
   * The boxes this teacher has actually been in — and the only ones Save posts.
   *
   * ── The save that deleted a colleague's column ────────────────────────────
   * Save used to map EVERY row × EVERY activity into the payload, and
   * `writeActivityMarks` turns a present-with-null cell into a DELETE (that is
   * how a mark is withdrawn). So a grid left open on the Written column while
   * another teacher keyed Oral in the staff room posted a blank Oral cell for
   * every child — and deleted the lot. Two teachers keying different columns of
   * the same subject is ordinary in an exam week, and the only thing that
   * noticed was a toast AFTER the delete telling them to reload.
   *
   * A touched set rather than a diff against `rows`: `draft` is deliberately
   * not re-seeded when the server's copy changes, so a cell a colleague filled
   * after this grid loaded reads as "blank here, filled there" — which a diff
   * cannot tell apart from a box this teacher just emptied, and would clear all
   * over again on the next Save. Only a key the `update()` below has seen can
   * be a cell somebody at THIS keyboard decided about. It is the phone's rule
   * (`exam_entry.dart` keeps `_drafts` as "only what has been TOUCHED"), and it
   * is the safer of the two.
   *
   * Emptying a box deliberately still clears it: that cell is touched.
   */
  const [touched, setTouched] = useState<ReadonlySet<string>>(new Set<string>());
  const cellKey = (studentId: string, activityId: string) => `${studentId}\u0000${activityId}`;

  /**
   * Frozen — and `submitted` belongs here.
   *
   * It did not, so a batch sent for approval stayed fully writable: the
   * teacher who submitted it could go on changing marks while it sat in the
   * approver's queue, and the approver signed a sheet that was not the one
   * they had read. Send-back exists precisely so that changing a submitted
   * batch is a thing somebody asks for.
   */
  const frozen =
    batchStatus === 'approved' || batchStatus === 'locked' || batchStatus === 'submitted';
  const readOnly = !canEdit || frozen || !examOpen;

  const childrenOf = useMemo(() => {
    const map = new Map<string, GridNode[]>();
    for (const node of nodes) {
      if (!node.parentId) continue;
      map.set(node.parentId, [...(map.get(node.parentId) ?? []), node]);
    }
    return map;
  }, [nodes]);

  /**
   * The cells over their component's maximum — NAMED, not counted.
   *
   * One typo disables Save for the whole subject, which is right: a mark that
   * cannot exist must not be written. What was wrong is that the refusal said
   * "1 mark is over the maximum" about a grid of seventy-eight boxes, with a
   * red border somewhere in it and no way to jump to it. On a scrolled table
   * the offending cell is usually off-screen when the button you pressed is
   * not.
   */
  const over = draft.flatMap((row) =>
    activities
      .filter((activity) => {
        const cell = row.cells[activity.id];
        return cell?.presence === 'present' && cell.marks !== null && cell.marks > activity.maxMarks;
      })
      .map((activity) => ({
        who: row.name,
        what: activity.name,
        typed: row.cells[activity.id]?.marks ?? 0,
        max: activity.maxMarks,
      })),
  );

  const keyed = draft.filter((row) =>
    activities.some((activity) => answered(row.cells[activity.id])),
  ).length;

  /**
   * How many boxes differ from what the server last handed us.
   *
   * Counted against `rows` — the server's copy — rather than tracked by a
   * "touched" flag, because typing a 7 over a 7 is not a change and a teacher
   * correcting a typo back to where it started should not be warned about it.
   */
  const { dirty, dirtyRows } = useMemo(() => {
    const original = new Map(rows.map((row) => [row.studentId, row.cells]));
    let count = 0;
    /* Which children carry a difference — the tile view dots their cards. */
    const changed = new Set<string>();
    for (const row of draft) {
      const before = original.get(row.studentId) ?? {};
      for (const activity of activities) {
        const a = before[activity.id];
        const b = row.cells[activity.id];
        const same =
          (a?.marks ?? null) === (b?.marks ?? null) &&
          (a?.grade ?? null) === (b?.grade ?? null) &&
          (a?.presence ?? 'present') === (b?.presence ?? 'present');
        if (!same) {
          count += 1;
          changed.add(row.studentId);
        }
      }
    }
    return { dirty: count, dirtyRows: changed };
  }, [rows, draft, activities]);

  useTabDirty(tabKey ?? `${subjectMapId}:${sectionId ?? ''}`, dirty);

  const [view, setView] = useMarksView();

  /** Where one child's card stands — see `TileState`. */
  function stateOf(row: GridRow): TileState {
    if (activities.some((activity) => overMax(row.cells[activity.id], activity))) return 'over';
    const done = activities.filter((activity) => answered(row.cells[activity.id])).length;
    if (done === 0) return 'empty';
    if (done < activities.length) return 'partial';
    return activities.every((activity) => row.cells[activity.id]?.presence !== 'present')
      ? 'away'
      : 'done';
  }

  const tiles = useTileFilter(draft, stateOf);

  /* A subject made only of graded components has no number to total, so its
     cards carry no score bar rather than one that says "not keyed" forever. */
  const scored = calcMethod === 'custom' || activities.some((a) => isNumericEntryMode(a.entryMode));

  /**
   * The same arithmetic `exam_activity_score` runs, including through a level
   * of components (0194): conversion applied at each level, exempt out of the
   * denominator, absent left in it, unkeyed components ignored.
   *
   * It is deliberately a second implementation of the database's rule rather
   * than a reading of its answer — if the two ever disagreed, this column is
   * where a teacher would see it, which is the whole reason it is here.
   * `custom` is not computed anywhere on the client, so it is not guessed at.
   */
  function scoreNode(
    node: GridNode,
    row: GridRow,
  ): { value: number | null; weight: number; keyed: boolean; allAbsent: boolean } {
    const kids = (childrenOf.get(node.id) ?? []).filter((child) => child.calcIncluded);

    if (kids.length === 0) {
      const activity = activities.find((candidate) => candidate.id === node.id);
      const weight = node.convertsTo ?? node.maxMarks;
      const cell = activity ? row.cells[activity.id] : undefined;

      // A graded component carries no number, and the database keeps it out of
      // the total by CHECK — so it is not counted here either (0192).
      if (!activity || !isNumericEntryMode(activity.entryMode)) {
        return { value: null, weight, keyed: false, allAbsent: false };
      }
      // 0197: the statuses that come out of the denominator, and the two that
      // score nothing and stay in it. Same rule as the engine, deliberately.
      if (!cell || (cell.presence !== 'present' && !presenceScoresZero(cell.presence))) {
        return { value: null, weight, keyed: false, allAbsent: false };
      }
      if (presenceScoresZero(cell.presence)) {
        return { value: 0, weight, keyed: true, allAbsent: true };
      }
      if (cell.marks === null) return { value: null, weight, keyed: false, allAbsent: false };
      return {
        value: (cell.marks * weight) / node.maxMarks,
        weight,
        keyed: true,
        allAbsent: false,
      };
    }

    let value = 0;
    let weight = 0;
    let counted = 0;
    let absent = 0;
    for (const kid of kids) {
      const score = scoreNode(kid, row);
      if (!score.keyed) continue;
      value += score.value ?? 0;
      weight += score.weight;
      counted += 1;
      if (score.allAbsent) absent += 1;
    }

    if (counted === 0 || weight <= 0) {
      return { value: null, weight: node.convertsTo ?? node.maxMarks, keyed: false, allAbsent: false };
    }
    if (node.convertsTo !== null) {
      return {
        value: (value * node.convertsTo) / weight,
        weight: node.convertsTo,
        keyed: true,
        allAbsent: absent === counted,
      };
    }
    return { value, weight, keyed: true, allAbsent: absent === counted };
  }

  function totalFor(row: GridRow): { obtained: number; outOf: number } | null {
    /*
      0194 has totalled a custom-formula subject in the database since it
      landed; this column had never caught up, and printed an em-dash for every
      child beside a badge saying the total "is not computed yet". The same
      three rules the engine applies — every component keyed, an answerless
      formula produces nothing, clamp to what the school said it is out of —
      are in `customSubjectTotal`, and `ci:formula` holds the two together.
    */
    if (calcMethod === 'custom') {
      if (!customFormula || !customOutOf) return null;
      const answer = customSubjectTotal({
        formula: customFormula,
        outOf: customOutOf,
        components: nodes
          .filter((node) => node.parentId === null && node.calcIncluded)
          .map((node) => {
            const score = scoreNode(node, row);
            return {
              serialNo: node.serialNo,
              value: score.allAbsent ? 0 : score.value,
              weight: score.weight,
              keyed: score.keyed,
            };
          }),
      });
      return answer === null
        ? null
        : { obtained: Math.round(answer * 100) / 100, outOf: customOutOf };
    }

    const scored = nodes
      .filter((n) => n.parentId === null && n.calcIncluded)
      .map((node) => scoreNode(node, row))
      .filter((score) => score.keyed);

    /**
     * Best of N — the one method this column could not do.
     *
     * It fell through to the sum below, so a subject configured "best two of
     * three unit tests" showed the total of all three in the column whose
     * entire purpose is to let a teacher check the figure before it is
     * committed. The engine then wrote something else, and the disagreement
     * surfaced weeks later on a report card.
     *
     * Ranked by the converted score — the same thing `exam_recalc_subject`
     * ranks by — and the denominator is the N components kept, not all of
     * them, or "best 2 of 3" would be marked out of three papers.
     */
    const counting =
      calcMethod === 'best_of' && (bestOfN ?? 0) > 0
        ? [...scored]
            .sort((a, b) => (b.value ?? 0) - (a.value ?? 0))
            .slice(0, bestOfN as number)
        : scored;

    let obtained = 0;
    let outOf = 0;
    for (const score of counting) {
      obtained += score.value ?? 0;
      outOf += score.weight;
    }
    if (outOf <= 0) return null;
    if (calcMethod === 'weighted_average') {
      return { obtained: Math.round(((obtained * 100) / outOf) * 100) / 100, outOf: 100 };
    }
    return { obtained: Math.round(obtained * 100) / 100, outOf: Math.round(outOf * 100) / 100 };
  }

  function update(studentId: string, activityId: string, patch: Partial<GridCell>) {
    // Every box on this grid is edited through here — the mark field, the
    // presence code and the grade picker all call it — so this is the one place
    // that can record what Save is allowed to write.
    setTouched((current) => {
      const next = new Set(current);
      next.add(cellKey(studentId, activityId));
      return next;
    });
    setDraft((current) =>
      current.map((row) =>
        row.studentId === studentId
          ? {
              ...row,
              cells: {
                ...row.cells,
                [activityId]: {
                  ...(row.cells[activityId] ?? { marks: null, presence: 'present' as const, grade: null }),
                  ...patch,
                },
              },
            }
          : row,
      ),
    );
  }

  function display(cell: GridCell | undefined): string {
    if (!cell) return '';
    if (cell.presence !== 'present') return EXAM_PRESENCE_CODES[cell.presence];
    return cell.marks === null ? '' : String(cell.marks);
  }

  /**
   * The box for one child and one component, in either view.
   *
   * One function, so the table and the cards cannot drift apart on what a box
   * accepts or what it writes. `rowIndex` and `colIndex` place it on the Enter
   * path — see `advanceOnEnter`.
   */
  function control(
    row: GridRow,
    rowIndex: number,
    activity: GridActivity,
    colIndex: number,
    variant: 'table' | 'tile',
  ) {
    const cell = row.cells[activity.id];

    /**
     * A graded component is chosen, not typed — §41's "allow configured
     * grades only", made true by there being nothing else to pick. AB and EX
     * stay available, because a child can be away from a skill assessment too.
     */
    if (!isNumericEntryMode(activity.entryMode)) {
      const value = cell && cell.presence !== 'present' ? cell.presence : (cell?.grade ?? '');
      return (
        <select
          {...markStop(rowIndex, colIndex)}
          className={cn(
            variant === 'tile'
              ? 'h-11 w-full rounded-md border border-input bg-background px-2 text-base font-semibold focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none'
              : 'h-8 w-32 rounded-md border border-input bg-background px-2 text-sm',
            cell && cell.presence !== 'present' && 'font-medium text-warning-strong',
          )}
          value={value}
          disabled={readOnly}
          aria-label={`${row.name} — ${activity.name}`}
          onKeyDown={(event) => advanceOnEnter(event)}
          onChange={(event) => {
            const picked = event.target.value;
            const status = EXAM_PRESENCES.find((key) => key === picked);
            if (status && status !== 'present') {
              update(row.studentId, activity.id, {
                presence: status,
                marks: null,
                grade: null,
              });
              return;
            }
            update(row.studentId, activity.id, {
              presence: 'present',
              marks: null,
              grade: picked || null,
            });
          }}
        >
          <option value="">—</option>
          {activity.grades.map((grade) => (
            <option key={grade} value={grade}>
              {grade}
            </option>
          ))}
          {EXAM_PRESENCES.filter((key) => key !== 'present').map((key) => (
            <option key={key} value={key}>
              {EXAM_PRESENCE_LABELS[key]}
            </option>
          ))}
        </select>
      );
    }

    return (
      <MarkCell
        /* Remounts when the presence changes, which re-seeds the box from the
           authoritative value. Within `present` the LOCAL text wins — see
           MarkCell. */
        key={cell?.presence ?? 'present'}
        variant={variant}
        stop={markStop(rowIndex, colIndex)}
        value={display(cell)}
        presence={cell?.presence ?? 'present'}
        over={overMax(cell, activity)}
        readOnly={readOnly}
        label={`${row.name} — ${activity.name}`}
        onType={(text) => {
          const parsed = parseCell(text);
          /* `pending` and `invalid` both leave the model alone; the BOX keeps
             what was typed either way, because it holds its own text. */
          if (parsed === 'invalid' || 'pending' in parsed) return;
          update(row.studentId, activity.id, parsed);
        }}
        onPick={(status) =>
          update(row.studentId, activity.id, {
            presence: status,
            marks: null,
            grade: null,
          })
        }
        onClear={() =>
          update(row.studentId, activity.id, {
            presence: 'present',
            marks: null,
            grade: null,
          })
        }
      />
    );
  }

  function save() {
    /*
      Only the touched cells, and only the children that have one. A full-grid
      payload is what let a stale tab clear another teacher's column; it also
      put every child in the class on the wire for a one-mark correction, and
      the action's own schema caps that at 250 rows.
    */
    const payload = draft
      .map((row) => ({
        student_id: row.studentId,
        cells: activities
          .filter((activity) => touched.has(cellKey(row.studentId, activity.id)))
          .map((activity) => {
            const cell = row.cells[activity.id] ?? { marks: null, presence: 'present' as const, grade: null };
            return {
              activity_id: activity.id,
              marks: cell.presence === 'present' ? cell.marks : null,
              grade: cell.presence === 'present' ? cell.grade : null,
              presence: cell.presence,
            };
          }),
      }))
      .filter((row) => row.cells.length > 0);

    /*
      Nothing was typed here, yet Save was offered: `dirty` is measured against
      the server's CURRENT rows, so a mark a colleague keyed since this grid
      loaded reads as an unsaved difference on a grid nobody has touched.
      Posting that would be a write of nothing; saying so names the real state.
    */
    if (payload.length === 0) {
      toast.info(
        'No box on this grid has been changed here. Reload to pick up marks keyed elsewhere.',
      );
      return;
    }

    start(async () => {
      const done = toastResult(
        await saveActivityMarks({
          subject_map_id: subjectMapId,
          section_id: sectionId,
          rows: payload,
        }),
        'Marks saved.',
      );
      /*
        A cleared mark is a DELETE, and it used to be invisible: the toast said
        only "Marks saved", so a blank that withdrew a mark looked identical to
        one that changed nothing. Saying the number is the cheapest honest
        signal.

        It no longer warns about somebody else's work, because it no longer
        can: the payload carries only boxes somebody emptied at this keyboard,
        so a cleared count is this teacher's own doing and a line telling them
        to reload would be an accusation about a save that was correct.
      */
      if (done?.cleared) {
        toast.info(
          `${done.cleared} mark${done.cleared === 1 ? '' : 's'} ${done.cleared === 1 ? 'was' : 'were'} removed — ` +
            'the boxes you emptied. Keying a blank withdraws a mark rather than storing a nought.',
        );
      }
      if (done) {
        /* The server's copy is now the baseline again, so nothing is
           outstanding at this keyboard. Left uncleared, a cell saved once would
           go on being posted by every later Save — including after a colleague
           had changed it. */
        setTouched(new Set<string>());
        router.refresh();
      }
    });
  }

  const saveButton = !readOnly && (
    <Button data-mark-save onClick={save} disabled={pending || over.length > 0 || dirty === 0}>
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Save className="size-4" aria-hidden />
      )}
      {/* Not "Saved" where nothing has ever been keyed — that is a claim about
          work that was never done. */}
      {dirty > 0
        ? `Save ${dirty} mark${dirty === 1 ? '' : 's'}`
        : keyed > 0
          ? 'Saved'
          : 'Nothing to save yet'}
    </Button>
  );

  return (
    /* The bounds of the Enter path: it never walks out of this subject into
       the next tab's grid. */
    <div className="space-y-3" data-mark-scope={view}>
      <MarksWorkflowBar
        subjectMapId={subjectMapId}
        sectionId={sectionId}
        status={batchStatus}
        reviewNote={reviewNote}
        canEdit={canEdit}
        canApprove={canApprove}
        examId={examId}
        examStatus={examStatus}
        approvalMode={approvalMode}
        unsaved={dirty}
      />

      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface/60 p-3 text-sm">
        <span className="font-medium">{subjectLabel}</span>
        <span className="text-muted-foreground">
          {keyed} of {draft.length} keyed
        </span>
        {dirty > 0 && (
          <span className="rounded-md bg-amber-100 px-2 py-1 text-xs font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-200">
            {dirty} unsaved
          </span>
        )}
        {/*
          This said "the subject total is not computed yet", which stopped being
          true at 0194 and stayed on screen for every custom subject since. It
          names the formula instead, which is the thing a teacher looking at an
          unexpected total actually wants to see.
        */}
        {calcMethod === 'custom' && customFormula && (
          <Badge variant="outline" className="font-mono text-[11px]">
            {customFormula}
            {customOutOf ? ` — out of ${customOutOf}` : ''}
          </Badge>
        )}
        {over.length > 0 && (
          <span className="rounded-md bg-destructive-subtle px-2 py-1 text-xs text-destructive">
            {over.length === 1
              ? `${over[0].who} — ${over[0].what} is ${over[0].typed}, out of ${over[0].max}. Save is held until it is fixed.`
              : `${over.length} marks are above their maximum, starting with ${over[0].who} — ${over[0].what} (${over[0].typed} out of ${over[0].max}). Save is held until they are fixed.`}
          </span>
        )}

        <div className="ml-auto flex items-center gap-2">
          {/*
            Only on the single-subject doors. Inside a tab on the mark-entry
            board there is already a Bulk upload button in the page header, and
            it covers every open subject in one workbook — two importers on one
            screen is a choice between two things that sound identical, where
            picking the narrower one silently costs you the other seven sheets.
          */}
          {!tabKey && (
            <MarksImportDialog
              subjectMapId={subjectMapId}
              sectionId={sectionId}
              disabled={readOnly}
            />
          )}
          <MarksViewToggle view={view} onChange={setView} />
          {/* In tiles, Save lives in the dock at the foot of the screen
              instead — one Save on screen, and it is the one within reach. */}
          {view === 'table' && saveButton}
        </div>
      </div>

      {view === 'tiles' && (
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
              <Kbd>Shift</Kbd> + <Kbd>Enter</Kbd> goes back
              {activities.length > 1 && (
                <>
                  , <Kbd>Tab</Kbd> moves across a card
                </>
              )}
              . For a child who did not sit it, type{' '}
              {EXAM_PRESENCES.filter((key) => key !== 'present').map((key, index) => (
                <span key={key}>
                  {index > 0 && ', '}
                  <strong className="text-foreground">{EXAM_PRESENCE_CODES[key]}</strong>
                </span>
              ))}{' '}
              or pick from the ▾ in the box. A blank box is &ldquo;not keyed yet&rdquo;, never a
              nought.
            </KeyingHint>
          )}

          {tiles.shown.length === 0 ? (
            <p className="rounded-lg border border-dashed border-border px-4 py-10 text-center text-sm text-muted-foreground">
              No child matches the search or the filter.
            </p>
          ) : (
            <TileGrid fields={activities.length}>
              {tiles.shown.map((row, rowIndex) => {
                const state = stateOf(row);
                const total = scored ? totalFor(row) : null;
                const done = activities.filter((activity) => answered(row.cells[activity.id]));
                return (
                  <MarkTile
                    key={row.studentId}
                    name={row.name}
                    rollNo={row.rollNo}
                    admissionNo={row.admissionNo}
                    photoUrl={row.photoUrl}
                    state={state}
                    progress={`${done.length}/${activities.length}`}
                    unsaved={dirtyRows.has(row.studentId)}
                    footer={
                      scored && (
                        <TileScore
                          obtained={total?.obtained ?? null}
                          outOf={total?.outOf ?? null}
                          tone={
                            state === 'over' ? 'destructive' : state === 'away' ? 'muted' : 'primary'
                          }
                        />
                      )
                    }
                  >
                    <TileFields count={activities.length}>
                      {activities.map((activity, colIndex) => (
                        <TileField
                          key={activity.id}
                          label={activity.path}
                          title={activity.path}
                          outOf={
                            isNumericEntryMode(activity.entryMode)
                              ? `/ ${activity.maxMarks}`
                              : 'grade'
                          }
                          error={
                            overMax(row.cells[activity.id], activity)
                              ? `Over the maximum of ${activity.maxMarks}`
                              : null
                          }
                        >
                          {control(row, rowIndex, activity, colIndex, 'tile')}
                        </TileField>
                      ))}
                    </TileFields>
                  </MarkTile>
                );
              })}
            </TileGrid>
          )}

          {saveButton && (
            <TileDock
              keyed={tiles.counts.done}
              total={draft.length}
              noun={activities.length > 1 ? 'fully keyed' : 'keyed'}
              unsaved={dirty}
            >
              {saveButton}
            </TileDock>
          )}
        </>
      )}

      {view === 'table' && (
        <>
          {/*
            The headings stick, and so does the child's name.

            A roll is forty rows and a subject can be six columns. Keying row
            thirty-two, the headings — "Written / out of 80", "Oral / out of 20" —
            have been off the top of the screen for a while, and horizontally the
            name scrolls away from the box being typed into. Both are the only
            things that say WHAT is being keyed and FOR WHOM.
          */}
          <div className="max-h-[70vh] overflow-auto rounded-lg border border-border">
            <table className="w-full text-sm">
              <thead className="sticky top-0 z-10 bg-muted">
                <tr className="text-left">
                  <th className="px-3 py-2 font-medium">Roll</th>
                  <th className="px-3 py-2 font-medium">Student</th>
                  {activities.map((activity) => (
                    <th key={activity.id} className="px-3 py-2 text-right font-medium">
                      <span className="block">{activity.path}</span>
                      <span className="block text-xs font-normal text-muted-foreground">
                        {isNumericEntryMode(activity.entryMode) ? (
                          <>
                            out of {activity.maxMarks}
                            {activity.convertsTo !== null && ` → ${activity.convertsTo}`}
                            {!activity.calcIncluded && ' · not in total'}
                          </>
                        ) : (
                          <>grade · not in total</>
                        )}
                      </span>
                    </th>
                  ))}
                  <th className="px-3 py-2 text-right font-medium">Subject total</th>
                </tr>
              </thead>
              <tbody>
                {draft.map((row, rowIndex) => {
                  const total = totalFor(row);
                  return (
                    <tr key={row.studentId} className="border-t border-border">
                      <td className="px-3 py-1.5 tabular-nums text-muted-foreground">
                        {row.rollNo ?? '—'}
                      </td>
                      <td className="px-3 py-1.5">
                        <span className="block font-medium">{row.name}</span>
                        {row.admissionNo && (
                          <span className="block font-mono text-xs text-muted-foreground">
                            {row.admissionNo}
                          </span>
                        )}
                      </td>

                      {activities.map((activity, colIndex) => (
                        <td
                          key={activity.id}
                          className={cn(
                            'px-3 py-1.5',
                            !isNumericEntryMode(activity.entryMode) && 'text-right',
                          )}
                        >
                          {control(row, rowIndex, activity, colIndex, 'table')}
                        </td>
                      ))}

                      <td className="px-3 py-1.5 text-right tabular-nums">
                        {total ? (
                          <span>
                            {total.obtained}
                            <span className="text-muted-foreground"> / {total.outOf}</span>
                          </span>
                        ) : (
                          <span className="text-muted-foreground">—</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          <p className="text-xs text-muted-foreground">
            Type a mark and press Enter to move down to the next child, or pick a status
            from the cell’s own menu — the codes still work if you know them ({' '}
            {EXAM_PRESENCES.filter((key) => key !== 'present').map((key, index) => (
              <span key={key}>
                {index > 0 && ', '}
                <strong>{EXAM_PRESENCE_CODES[key]}</strong>
              </span>
            ))}
            ). An empty box means “not marked yet”, and clearing a saved mark withdraws it.
            Absent and malpractice score nothing and still count towards the total; the others
            come out of it.
          </p>
        </>
      )}
    </div>
  );
}


/* -------------------------------------------------------------------------- */
/* What one box may contain                                                   */
/* -------------------------------------------------------------------------- */

/**
 * A typed cell: a number, a status, or empty.
 *
 * ── Two things this could not do, both measured ───────────────────────────
 * The old version was `Number(text)`, and anything that was not finite and
 * non-negative returned `'invalid'` — whereupon the caller simply returned,
 * discarding the keystroke. Nothing told the person. The consequences:
 *
 * 1. **A half mark could not be typed.** Typing "7.5" goes through "7." on the
 *    way, and `Number('7.')` is 7 — so the model took 7, the box was redrawn
 *    as "7", the dot was gone, and the next keystroke made it **75**. A
 *    teacher keying a subject marked out of ten got seventy-five, over the
 *    maximum, and the only sign was a red border.
 * 2. **The status codes could not be typed either** — the ones the footnote
 *    told you to type. "AB" goes through "A", which is neither a number nor a
 *    code, so it was discarded and the B never arrived.
 *
 * So the states are three, not two. `pending` means "this is on its way to
 * being something" — a bare minus or decimal point, or a prefix of a code —
 * and the box keeps the characters while the model waits.
 */
type Parsed = GridCell | { pending: true } | 'invalid';

/**
 * A number still being typed — and ONLY that.
 *
 * The dot is required. `/^\d*\.?$/` looks right and is not: it matches "999"
 * as well as "999.", because `\d*` takes the digits and `\.?` is happy with
 * nothing — so every complete number was treated as half-finished and never
 * committed. Caught by typing 999 into a box marked out of 80 and getting no
 * refusal, because the model had never heard the keystroke.
 */
const PENDING_NUMBER = /^\d*\.$/;

function parseCell(text: string): Parsed {
  const trimmed = text.trim();
  if (trimmed === '') return { marks: null, presence: 'present', grade: null };

  const status = presenceFromCode(trimmed);
  if (status) return { marks: null, presence: status, grade: null };

  /* Halfway to a code: "A" on the way to "AB", "M" on the way to MC or MP. */
  const upper = trimmed.toUpperCase();
  if (
    /^[A-Z]{1,2}$/.test(upper) &&
    EXAM_PRESENCES.some(
      (key) => EXAM_PRESENCE_CODES[key] !== '' && EXAM_PRESENCE_CODES[key].startsWith(upper),
    )
  ) {
    return { pending: true };
  }

  /* Halfway to a number: "7." on the way to "7.5". */
  if (PENDING_NUMBER.test(trimmed)) return { pending: true };

  const value = Number(trimmed);
  if (!Number.isFinite(value) || value < 0) return 'invalid';
  return { marks: value, presence: 'present', grade: null };
}

/* -------------------------------------------------------------------------- */
/* One cell                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * A mark, or a reason there is no mark.
 *
 * ── Why the status is now picked and not typed ────────────────────────────
 * It was one text box with three meanings: a number, or one of five
 * two-letter codes — AB, EX, MC, MP, NA — or empty. The codes were explained
 * in a footnote under the table, which is the only place in the product they
 * appeared at all. So a teacher marking a child who missed the paper had to
 * know, from a line of small print read once, that the word for it was "EX"
 * and not "exempt", "Ex", or "absent". And `parseCell` returns `'invalid'`
 * for anything else and the caller simply returns — so typing "A" did not
 * warn, it did nothing, and the keystroke vanished.
 *
 * The box still takes a number, because that is what nearly every cell is and
 * a teacher keying thirteen children should never leave the keyboard. What is
 * new is a menu on the cell itself holding the five statuses by NAME, so the
 * vocabulary is discoverable where it is used rather than in a footnote.
 *
 * ── Why a native <select> ─────────────────────────────────────────────────
 * This is rendered once per child per column — thirteen rows by six columns is
 * seventy-eight of them on one screen. A popover component each would be
 * seventy-eight portals and listeners for a control that is used perhaps twice
 * a sheet. The platform's own menu costs nothing until it is opened, and the
 * grade cells beside it already use one, so the two kinds of column behave the
 * same way.
 *
 * It sits BESIDE the box rather than replacing it, and only shows its hand on
 * hover or focus — a column of six dropdown arrows down every row is a lot of
 * furniture for the exception.
 */
function MarkCell({
  value,
  presence,
  over,
  readOnly,
  label,
  onType,
  onPick,
  onClear,
  variant = 'table',
  stop,
}: {
  value: string;
  presence: (typeof EXAM_PRESENCES)[number];
  /** Over the component's maximum — Save is disabled while any cell is. */
  over: boolean;
  readOnly: boolean;
  label: string;
  onType: (text: string) => void;
  onPick: (status: (typeof EXAM_PRESENCES)[number]) => void;
  onClear: () => void;
  /** A narrow right-aligned box in a table row, or a large one filling a card. */
  variant?: 'table' | 'tile';
  /** Its place on the Enter path — see `markStop`. */
  stop?: ReturnType<typeof markStop>;
}) {
  const marked = presence !== 'present';
  const tile = variant === 'tile';

  /**
   * The box's own text, seeded once.
   *
   * It has to be local, because what is ON SCREEN and what the model holds are
   * legitimately different halfway through a keystroke: "7." means 7 so far,
   * and a box redrawn from the model would erase the dot the person is about
   * to put a 5 after. That erasure is the half-mark bug.
   *
   * Safe to seed once and never resync: within one presence the only thing
   * that writes this cell is this input. Picking a status or clearing one
   * changes `presence`, and the parent keys this component on that — so those
   * remount and re-seed.
   */
  const [text, setText] = useState(value);
  /** The box, so picking a status from the menu beside it can move on from it. */
  const inputRef = useRef<HTMLInputElement>(null);

  /*
    A cell carrying a status shows the WORD, not the code. "Absent" is what
    the person chose and what the report card will say; "AB" is a spelling
    they should never need to learn to read their own screen.
  */
  if (marked && tile) {
    return (
      <span className="flex h-11 w-full items-center justify-between gap-1 rounded-md border border-dashed border-border bg-surface pr-1 pl-3 text-sm font-semibold text-foreground">
        <span className="flex min-w-0 items-center gap-1.5">
          <span className="size-1.5 shrink-0 rounded-full bg-warning" aria-hidden />
          <span className="truncate">{EXAM_PRESENCE_LABELS[presence]}</span>
        </span>
        {!readOnly && (
          <button
            type="button"
            onClick={onClear}
            title={`Clear — ${label} goes back to not marked`}
            className="flex size-8 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <X className="size-4" aria-hidden />
            <span className="sr-only">Clear</span>
          </button>
        )}
      </span>
    );
  }

  if (marked) {
    return (
      <span className="flex items-center justify-end gap-1">
        <span className="inline-flex h-8 items-center rounded-md bg-warning/15 px-2 text-xs font-medium text-warning-strong">
          {EXAM_PRESENCE_LABELS[presence]}
        </span>
        {!readOnly && (
          <button
            type="button"
            onClick={onClear}
            title={`Clear — ${label} goes back to not marked`}
            className="flex size-6 shrink-0 items-center justify-center rounded text-muted-foreground transition-colors hover:bg-muted hover:text-foreground"
          >
            <X className="size-3.5" aria-hidden />
            <span className="sr-only">Clear</span>
          </button>
        )}
      </span>
    );
  }

  return (
    <span
      className={cn(
        'group/cell flex items-center gap-1',
        tile ? 'relative w-full' : 'justify-end',
      )}
    >
      <input
        {...stop}
        ref={inputRef}
        className={cn(
          tile
            ? 'h-11 w-full rounded-md border bg-background px-8 text-center text-lg font-semibold tabular-nums shadow-xs transition-colors placeholder:text-muted-foreground/40 focus-visible:border-primary focus-visible:ring-2 focus-visible:ring-primary/30 focus-visible:outline-none'
            : 'h-8 w-20 rounded-md border bg-background px-2 text-right text-sm tabular-nums',
          over ? 'border-destructive text-destructive' : 'border-input',
          /* Typed but not yet meaning anything — "7." or "A". Quiet, because
             it is the ordinary middle of typing and not a mistake. */
          text !== '' && parseCell(text) === 'invalid' && 'border-destructive text-destructive',
          /* Over the maximum stays red while focused — that is exactly when
             Enter is holding the caret here, and the brand ring would hide
             the reason. */
          tile && over && 'focus-visible:border-destructive focus-visible:ring-destructive/30',
        )}
        value={text}
        disabled={readOnly}
        inputMode="decimal"
        autoComplete="off"
        placeholder={tile ? '—' : undefined}
        aria-label={label}
        aria-invalid={over || undefined}
        onChange={(event) => {
          setText(event.target.value);
          /* A finished code ("AB") turns this box into a label — move on
             first, while the box is still here. See `advanceFrom`. */
          if (presenceFromCode(event.target.value)) advanceFrom(event.currentTarget);
          onType(event.target.value);
        }}
        /* Enter moves on — but not past a mark over its maximum, which is
           caught on the box it was typed into. */
        onKeyDown={(event) => advanceOnEnter(event, { hold: over })}
        /* What could not be made sense of goes back to what is on file,
           rather than sitting in the box looking saved. */
        onBlur={() => {
          if (text !== '' && parseCell(text) === 'invalid') setText(value);
        }}
      />

      {!readOnly && (
        <span
          className={cn(
            'size-6 shrink-0',
            tile ? 'absolute top-1/2 right-1.5 -translate-y-1/2' : 'relative',
          )}
        >
          <select
            value=""
            aria-label={`${label} — mark a status instead`}
            title="Absent, exempt, medical, malpractice, not applicable"
            onChange={(event) => {
              const picked = event.target.value as (typeof EXAM_PRESENCES)[number];
              if (!picked) return;
              // The box is about to become a label; carry the caret on first.
              advanceFrom(inputRef.current);
              onPick(picked);
            }}
            /* Transparent and stretched over the glyph: a styled <select> is
               the one control this theme cannot make small and quiet, and the
               native menu is the part worth keeping. */
            className="absolute inset-0 w-full cursor-pointer opacity-0"
          >
            <option value="">Status…</option>
            {EXAM_PRESENCES.filter((key) => key !== 'present').map((key) => (
              <option key={key} value={key}>
                {EXAM_PRESENCE_LABELS[key]}
              </option>
            ))}
          </select>
          <span
            className="pointer-events-none flex size-6 items-center justify-center rounded text-muted-foreground/40 transition-colors group-hover/cell:text-muted-foreground group-focus-within/cell:text-muted-foreground"
            aria-hidden
          >
            <ChevronDown className="size-3.5" />
          </span>
        </span>
      )}
    </span>
  );
}
