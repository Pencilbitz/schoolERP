'use client';

import {
  CalendarClock,
  CalendarDays,
  Copy,
  FileText,
  Layers,
  Loader2,
  Lock,
  MoreHorizontal,
  Pencil,
  Plus,
  RotateCcw,
  Search,
  Send,
  Sigma,
  Sparkles,
  TriangleAlert,
  X,
} from '@/components/icons';
import type { LucideIcon } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useMemo, useRef, useState } from 'react';

import { ChipStrip, Meter, Tickable } from '@/components/shared/board-atoms';
import { EmptyState } from '@/components/shared/states';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Label } from '@/components/ui/label';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { saveExam, setExamStatus } from '@/features/exams/actions';
import { ExamCardDialog } from '@/features/exams/exam-card-dialog';
import { cloneExam } from '@/features/exams/masters-actions';
import {
  EXAM_ASSESSMENT_TYPES,
  EXAM_ASSESSMENT_TYPE_LABELS,
} from '@/features/exams/masters-schema';
import { STATUS, STATUS_ORDER, type Tone, toneOf } from '@/features/exams/exam-tones';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ExamAssessmentType, ExamStatus } from '@/types/database';

export interface ExamTerm {
  id: string;
  name: string;
  code: string | null;
  startDate: string | null;
  endDate: string | null;
  weightage: number;
  /** Off keeps the term for history and takes it out of this year's result. */
  isActive: boolean;
  /** The order the session lists its terms in — the list is filed by it. */
  order: number;
}

export interface ExamClass {
  id: string;
  name: string;
}

export interface ExamListRow {
  id: string;
  name: string;
  code: string | null;
  startsOn: string | null;
  endsOn: string | null;
  weightage: number;
  status: ExamStatus;
  publishedOn: string | null;
  termId: string;
  termName: string;
  termIsActive: boolean;
  assessmentType: ExamAssessmentType | null;
  /** Its place within the term — Unit Test 1 before Unit Test 2. */
  sortOrder: number;
  /** Every class this assessment examines, in the school's class order. */
  classIds: string[];
  /**
   * The three answers the create screen asked for and nothing since has shown.
   *
   * Carried because the hierarchy's panel edits this row through
   * `updateAssessmentBasics`, which writes the WHOLE set — a form that posted
   * only the boxes it draws would blank the school's remark voices and its
   * 0341 defaults the first time anybody corrected a spelling.
   */
  remarkTypes: string[];
  defaultEntryMode: string | null;
  defaultGradeScaleId: string | null;
  /** How many subject-classes already have at least one mark. */
  subjectsEntered: number;
  /** How many it was BUILT to examine — the denominator of the one above. */
  subjectsPlanned: number;
  marks: number;
}

/**
 * Where each stage can go, and what the button says.
 *
 * `short` is what a table cell has room for and `label` is the sentence — the
 * cell wears the short one and states the long one on hover, because "Lock" in
 * a 90px column and "Close entry so the marks can be checked" are the same act
 * and a screen has room for exactly one of them.
 */
const NEXT: Record<
  ExamStatus,
  { to: ExamStatus; label: string; short: string; icon: LucideIcon; destructive?: boolean }[]
> = {
  draft: [{ to: 'open', label: 'Open for mark entry', short: 'Open', icon: Pencil }],
  open: [{ to: 'locked', label: 'Lock mark entry', short: 'Lock', icon: Lock }],
  /*
    ── Why this step is no longer called "Publish results" ───────────────────
    It writes one column: `exams.status = 'published'`. Whether a FAMILY can
    see a card is decided somewhere else entirely — `exam_result_published()`
    reads `exam_publications`, a row per class-section written by the release
    screen, and never looks at `exams.status` at all.

    So a school that pressed a button marked "Publish results", watched the
    chip turn green and read "Out to families" on the tile had released
    precisely nothing, and no parent could see a mark. The words now describe
    the column this actually writes; the release itself is a door in the row
    menu, which is where the act lives.
  */
  /*
    No forward step out of `locked`.

    It was "Publish results", which released nothing — `exam_result_published()`
    reads `exam_publications`, never `exams.status`. It then became "Mark
    results final", which was at least true. Both are gone from this screen on
    request: releasing belongs to the release page, and that is where the
    journey strip points. A locked assessment's only move from here is back.
  */
  locked: [
    { to: 'open', label: 'Re-open entry', short: 'Re-open', icon: RotateCcw, destructive: true },
  ],
  published: [
    { to: 'open', label: 'Re-open entry', short: 'Re-open', icon: RotateCcw, destructive: true },
  ],
};

/** The one input class the whole screen types into, so the toolbar lines up. */
const CONTROL =
  'h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40';

type SortKey = 'order' | 'date' | 'name' | 'progress' | 'stage';

/**
 * How the list may be ordered, said in as few words as a one-line toolbar has
 * room for.
 *
 * Lower case and no leading noun, because both readings of each value prefix
 * it themselves: the select renders "Sort: least entered first" (there is no
 * caption above the box any more, so the value has to say what axis it is),
 * and the list head renders "Sorted by least entered first".
 */
const SORTS: Record<SortKey, string> = {
  order: 'term order',
  date: 'start date',
  name: 'name, A–Z',
  progress: 'least entered first',
  stage: 'stage reached',
};

/**
 * What an assessment is still missing, in the order somebody would fix it.
 *
 * ── Why this is a list and not a flag ─────────────────────────────────────
 * "Incomplete" is not actionable: an assessment with no classes needs the
 * build screen, one with no marks needs the entry grid, and one locked with
 * three subjects unkeyed needs a person told. Naming the gap is what turns the
 * filter from a count into a worklist.
 *
 * A draft with nothing built is NOT a fault — it is an assessment somebody
 * named this morning — so the words are "still to do" wherever they are shown,
 * and the tone is the warning one only once entry has been opened.
 */
function gapsOf(exam: ExamListRow): string[] {
  const gaps: string[] = [];
  if (exam.classIds.length === 0) gaps.push('No class on it yet');
  if (exam.subjectsPlanned === 0) gaps.push('No subjects built');
  else if (exam.subjectsEntered === 0 && exam.status !== 'draft') gaps.push('Nothing keyed yet');
  else if (
    (exam.status === 'locked' || exam.status === 'published') &&
    exam.subjectsEntered < exam.subjectsPlanned
  ) {
    const short = exam.subjectsPlanned - exam.subjectsEntered;
    gaps.push(`${short} subject${short === 1 ? '' : 's'} unkeyed`);
  }
  return gaps;
}

/**
 * The dates, short enough for a cell that may not grow a second line.
 *
 * The column printed "13 Jul 2026" above "to 17 Jul 2026" — two lines and the
 * year twice to say one week. The repeated parts are dropped from the left end
 * instead: same month and year gives "13 – 17 Jul 2026", same year gives
 * "13 Jul – 17 Aug 2026", and anything else is spelt out in full. A single
 * date stays a single date, and `title` always carries the unabbreviated pair
 * so nothing is only readable by inference.
 */
function windowOf(exam: ExamListRow): { short: string; full: string } | null {
  if (!exam.startsOn) return null;

  const from = formatDate(exam.startsOn);
  if (!exam.endsOn || exam.endsOn === exam.startsOn) return { short: from, full: from };

  const to = formatDate(exam.endsOn);
  const full = `${from} — ${to}`;
  /* Compared on the formatted tail rather than on the ISO string: that is the
     text actually being dropped, so the two can never disagree about whether
     it was safe to drop it. */
  const sameMonth = from.slice(3) === to.slice(3);
  const sameYear = from.slice(7) === to.slice(7);

  if (sameMonth) return { short: `${from.slice(0, 2)} – ${to}`, full };
  if (sameYear) return { short: `${from.slice(0, 6)} – ${to}`, full };
  return { short: full, full };
}

/**
 * Where the row MENU goes — the marks board, never `/exams/<id>`.
 *
 * ── Why nothing on this list points at the assessment page ────────────────
 * `/exams/<id>` is the exam-first door: it opens on a summary and asks "pick a
 * class and subject…" before it will show a single mark, so it was a page with
 * no marks on it and one more question than the board asks.
 *
 * The page itself stays. It is the parent of `/exams/<id>/setup`, `/build`,
 * `/publish`, `/remarks` and `/rubrics`, whose breadcrumbs and tab strip point
 * at it, so deleting the route would break five working screens. Nothing on
 * this list reaches it, which is what was asked.
 *
 * ── And why the NAME is no longer a link at all ───────────────────────────
 * It was one, and then it was this href. Removed on request: a name that
 * navigates means every attempt to read a row — or to drag-select its text —
 * is one slip away from losing the screen, and this list is read far more
 * often than it is drilled into. The row's doors are the three dots, which is
 * one place rather than two and says what each one does.
 *
 * The CLASS rides along when the assessment examines exactly one, because then
 * it is not a question — the board would ask it, wait, and compile a second
 * time to be told the only possible answer. With two or more there is nothing
 * honest to send, so the board asks.
 */
function marksHref(exam: ExamListRow): string {
  const only = exam.classIds.length === 1 ? `&class=${exam.classIds[0]}` : '';
  return `/exams/marks?exam=${exam.id}${only}`;
}

/** How far entry has got, as a fraction a bar can draw. */
function entryOf(exam: ExamListRow) {
  return {
    done: Math.min(exam.subjectsEntered, exam.subjectsPlanned),
    total: exam.subjectsPlanned,
    pct: exam.subjectsPlanned === 0 ? 0 : exam.subjectsEntered / exam.subjectsPlanned,
  };
}

export function ExamManager({
  exams,
  terms,
  classes,
  sessionName,
  sessions,
  currentSessionId,
  canEdit,
  canApprove,
}: {
  exams: ExamListRow[];
  /** The session's terms, in the order the year runs them. */
  terms: ExamTerm[];
  /** The session's classes, in the school's own order. */
  classes: ExamClass[];
  sessionName: string;
  /** Every session, so an assessment can be copied into next year. §55. */
  sessions: { id: string; name: string }[];
  currentSessionId: string;
  canEdit: boolean;
  canApprove: boolean;
}) {
  const [creating, setCreating] = useState(false);
  /** Which rows are ticked, by assessment id. One list, one selection. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  /**
   * The row whose details are being changed.
   *
   * Nothing on this screen sets it any more: "Edit the details" was removed
   * from the row menu on request, and it was the only way in. The state and
   * `CreateDialog`'s edit mode are kept because they are the ONLY path in the
   * product to rename an assessment or change its dates, weight, kind or term
   * — restoring an entry point is one menu item, and rebuilding the dialog is
   * not. Say so here rather than leave a reader to find the dialog unreachable
   * and assume it was never finished.
   */
  const [editingExam, setEditingExam] = useState<ExamListRow | null>(null);
  const [copying, setCopying] = useState<ExamListRow | null>(null);
  /**
   * The row whose report card mapping is open.
   *
   * The menu item used to be a link to /settings/report-card/mapping — the
   * whole year's board, with nothing said about which row you arrived from.
   * It is a dialog over this list now; see `ExamCardDialog`.
   */
  const [carding, setCarding] = useState<ExamListRow | null>(null);

  /* --------------------------------------------------------------- Filters */
  const [query, setQuery] = useState('');
  const [termId, setTermId] = useState('all');
  const [classId, setClassId] = useState('all');
  const [status, setStatus] = useState<'all' | ExamStatus>('all');
  const [kind, setKind] = useState<'all' | ExamAssessmentType | 'none'>('all');
  const [sort, setSort] = useState<SortKey>('order');
  const [todoOnly, setTodoOnly] = useState(false);
  /**
   * ── Why this defaults to on ──────────────────────────────────────────────
   * A term switched off is one the school has closed: 0126 keeps it for
   * history and takes it out of this year's result. Its assessments are not
   * work anybody is doing, and listing them beside the live ones is what makes
   * a nine-row screen read as fourteen. It is a filter and not a deletion, so
   * the count of what it hides is printed on the tick and one press undoes it.
   */
  const [activeOnly, setActiveOnly] = useState(true);

  const termById = useMemo(() => new Map(terms.map((term) => [term.id, term])), [terms]);
  const classById = useMemo(() => new Map(classes.map((row) => [row.id, row.name])), [classes]);

  /**
   * What each term's assessments carry between them.
   *
   * ── Why the share and not the raw weightage ───────────────────────────────
   * The row said "30% of the term", which is not what the number means. 0134's
   * term aggregate is a weighted MEAN — `sum(percent × weight) / sum(weight)` —
   * so the weights are relative: three assessments at 100 each are a third of
   * the term apiece, and the old row called every one of them 100%. The share
   * is computed from the term's whole set, not from the filtered rows, because
   * a denominator that moved when somebody typed in the search box would be a
   * different lie.
   *
   * A weightage of nought is excluded by the aggregate (`where weightage > 0`),
   * so it is left out of the denominator and the row says so in words.
   */
  const termWeight = useMemo(() => {
    const total = new Map<string, number>();
    for (const exam of exams) {
      if (exam.weightage <= 0) continue;
      total.set(exam.termId, (total.get(exam.termId) ?? 0) + exam.weightage);
    }
    return total;
  }, [exams]);

  const shareOf = (exam: ExamListRow): number | null => {
    const total = termWeight.get(exam.termId) ?? 0;
    if (exam.weightage <= 0 || total <= 0) return null;
    return Math.round((exam.weightage / total) * 100);
  };

  /**
   * Assessments sitting under a term the school has closed.
   *
   * This used to be nought whenever `activeOnly` was off — it counted what was
   * HIDDEN rather than what was hideable. The tick is labelled with it now, so
   * switching the tick off would have turned "Hide 4" into "there are none"
   * while all four sat in the list below. It counts the population either way;
   * whether they are hidden is what the tick says.
   */
  const inClosedTerms = useMemo(
    () => exams.filter((exam) => !exam.termIsActive).length,
    [exams],
  );

  const outstanding = useMemo(
    () => exams.filter((exam) => (activeOnly ? exam.termIsActive : true) && gapsOf(exam).length > 0),
    [exams, activeOnly],
  );

  /**
   * Everything the filters say EXCEPT the stage — the population each Stage
   * option would land on if you clicked it.
   *
   * The option counts used to come off `exams`, the whole session, while the
   * list and the tiles count `filtered`. With `activeOnly` on by default, a
   * session whose drafts all sit under a closed term offered "Draft (2)" and
   * answered with "Nothing matches those filters": a number you are invited to
   * click that yields nothing reads as a broken list rather than as two
   * different populations.
   */
  const beforeStatus = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return exams.filter((exam) => {
      if (activeOnly && !exam.termIsActive) return false;
      if (termId !== 'all' && exam.termId !== termId) return false;
      if (classId !== 'all' && !exam.classIds.includes(classId)) return false;
      if (kind === 'none' && exam.assessmentType !== null) return false;
      if (kind !== 'all' && kind !== 'none' && exam.assessmentType !== kind) return false;
      if (todoOnly && gapsOf(exam).length === 0) return false;
      if (!needle) return true;
      return (
        exam.name.toLowerCase().includes(needle) ||
        (exam.code ?? '').toLowerCase().includes(needle) ||
        exam.termName.toLowerCase().includes(needle)
      );
    });
  }, [exams, query, termId, classId, kind, todoOnly, activeOnly]);

  const filtered = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return exams.filter((exam) => {
      if (activeOnly && !exam.termIsActive) return false;
      if (termId !== 'all' && exam.termId !== termId) return false;
      /* An assessment with no class on it at all — named on Monday, subjects
         not mapped yet — is not "in Grade 6", so a class filter has to drop it
         rather than let it match everything. */
      if (classId !== 'all' && !exam.classIds.includes(classId)) return false;
      if (status !== 'all' && exam.status !== status) return false;
      if (kind === 'none' && exam.assessmentType !== null) return false;
      if (kind !== 'all' && kind !== 'none' && exam.assessmentType !== kind) return false;
      if (todoOnly && gapsOf(exam).length === 0) return false;
      if (!needle) return true;
      return (
        exam.name.toLowerCase().includes(needle) ||
        (exam.code ?? '').toLowerCase().includes(needle) ||
        exam.termName.toLowerCase().includes(needle)
      );
    });
  }, [exams, query, termId, classId, status, kind, todoOnly, activeOnly]);

  /** Sorting is a view of the same rows, so it is applied after the filter. */
  const ordered = useMemo(() => {
    const byName = (a: ExamListRow, b: ExamListRow) => a.name.localeCompare(b.name);
    const compare: Record<SortKey, (a: ExamListRow, b: ExamListRow) => number> = {
      order: (a, b) =>
        a.sortOrder - b.sortOrder ||
        (a.startsOn ?? '9999').localeCompare(b.startsOn ?? '9999') ||
        byName(a, b),
      date: (a, b) => (a.startsOn ?? '9999').localeCompare(b.startsOn ?? '9999') || byName(a, b),
      name: byName,
      progress: (a, b) => entryOf(a).pct - entryOf(b).pct || byName(a, b),
      stage: (a, b) =>
        STATUS_ORDER.indexOf(a.status) - STATUS_ORDER.indexOf(b.status) || byName(a, b),
    };

    const termOrder = (exam: ExamListRow) => termById.get(exam.termId)?.order ?? 999;
    return [...filtered].sort(
      (a, b) =>
        /*
          The term leads the sort for "term order" and for nothing else.

          It used to lead every sort in the flat view, because the grouped view
          was the one drawing term heads and the flat one had to put the terms
          in the year's order itself. There is only one view now, and a list
          asked for "least entered first" that restarts the ordering four times
          — once per term — has four answers to one question. So the term leads
          where it is the axis asked for, and otherwise does not.
        */
        (sort === 'order' ? termOrder(a) - termOrder(b) : 0) || compare[sort](a, b),
    );
  }, [filtered, sort, termById]);

  const dirty =
    query.trim() !== '' ||
    termId !== 'all' ||
    classId !== 'all' ||
    status !== 'all' ||
    kind !== 'all' ||
    todoOnly;

  function clearFilters() {
    setQuery('');
    setTermId('all');
    setClassId('all');
    setStatus('all');
    setKind('all');
    setTodoOnly(false);
  }

  /** The props every drawing of the rows needs, gathered so they cannot drift. */
  const rowProps = {
    toneFor: (exam: ExamListRow) => toneOf(termById.get(exam.termId)),
    classNamesFor: (exam: ExamListRow) => exam.classIds.map((id) => classById.get(id) ?? 'Class'),
    shareOf,
    canEdit,
    canApprove,
    onCopy: setCopying,
    onCardMapping: setCarding,
    picked,
    onPick: (id: string) =>
      setPicked((current) => {
        const next = new Set(current);
        if (next.has(id)) next.delete(id);
        else next.add(id);
        return next;
      }),
  };

  return (
    <>
      {/*
        ── No figure band ────────────────────────────────────────────────────
        Four tiles counting the stages of the list directly beneath them, on a
        screen whose job is the list. Removed on request: this page shows the
        assessments a school has created, and the Stage filter already carries
        a count per stage that is honest about what clicking it gives.
      */}

      {/*
        ── What the ticks are for ────────────────────────────────────────────
        Closing a term was seven separate clicks and seven full refreshes on
        the screen that holds the whole year. The stage move is the one act
        worth doing to several assessments at once, and it is the one the
        ticks offer: every picked row that CAN take the same step takes it.

        Rows that cannot are counted rather than hidden — a bar that says
        "Lock 3" while five are ticked has to say what happened to the other
        two, or it reads as two failures nobody was told about.
      */}
      {picked.size > 0 && (
        <BulkBar
          picked={[...picked].map((id) => exams.find((row) => row.id === id)).filter(Boolean) as ExamListRow[]}
          canApprove={canApprove}
          onDone={() => setPicked(new Set())}
        />
      )}

      {/* ------------------------------------------------------- The toolbar */}
      <section className="surface-card overflow-hidden">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
          aria-hidden
        />

        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-gradient-to-br from-primary-subtle/50 to-transparent px-4 py-3.5 sm:px-5">
          <span
            className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground"
            aria-hidden
          >
            <CalendarClock className="size-4.5" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold">Assessments in {sessionName}</p>
            <p className="text-xs text-muted-foreground">
              One list. Narrow it by term, class, stage or kind — and read each row for what it
              examines, how much of it is keyed and where it has got to.
            </p>
          </div>

          {canEdit && (
            <div className="ml-auto flex flex-wrap items-center gap-2">
              {/*
                Two doors to the same thing, and the guided one is the default.
                Setting an assessment up means naming it, picking classes, picking
                subjects and saying what each is out of — the plain dialog does
                only the first of those and leaves the rest to a screen somebody
                has to know to visit. `Quick add` stays for a school that wants the
                row and nothing else, e.g. before its subjects are entered.
              */}
              <Button asChild size="sm">
                <Link href="/exams/new">
                  <Sparkles className="size-4" aria-hidden />
                  Set up an assessment
                </Link>
              </Button>
              <Button size="sm" variant="outline" onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden />
                Quick add
              </Button>
            </div>
          )}
        </div>

        {/*
          ── One line, and no captions ─────────────────────────────────────
          Six captioned boxes in a grid were two rows tall at every width
          below 1280px and three below 1024 — a third of the screen spent
          saying "TERM", "CLASS", "STAGE" above boxes that were about to say
          it themselves. Compacted on request.

          What replaces the caption is the option label. A select at rest
          reads "Every term (4)", "Any stage", "Sort: term order" — each
          names its own axis — and a select in use reads a term name, a class
          name or a stage, which are self-evident. `aria-label` carries the
          caption for anybody not reading the box, and `title` brings it back
          on hover.

          Search takes the slack (`flex-1`) so the five pickers stay at their
          own text width; below `sm` the row wraps rather than squeezing, and
          search goes full width on its own line.
        */}
        <div className="flex flex-wrap items-center gap-2 border-y border-border bg-surface/40 px-4 py-2.5 sm:px-5">
          <span className="relative block min-w-0 flex-1 basis-full sm:basis-48">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              value={query}
              aria-label="Search"
              title="Search by name, code or term"
              placeholder="Name, code or term…"
              onChange={(event) => setQuery(event.target.value)}
              className={cn(CONTROL, 'pl-9')}
            />
          </span>

          <FilterSelect
            label="Term"
            value={termId}
            onChange={setTermId}
            options={[
              { value: 'all', label: `Every term (${terms.length})` },
              ...terms.map((term) => ({
                value: term.id,
                label: `${term.name}${term.code ? ` · ${term.code}` : ''}${term.isActive ? '' : ' · closed'}`,
              })),
            ]}
          />

          <FilterSelect
            label="Class"
            value={classId}
            onChange={setClassId}
            options={[
              { value: 'all', label: `Every class (${classes.length})` },
              ...classes.map((row) => ({ value: row.id, label: row.name })),
            ]}
          />

          <FilterSelect
            label="Stage"
            value={status}
            onChange={(next) => setStatus(next as 'all' | ExamStatus)}
            options={[
              { value: 'all', label: 'Any stage' },
              ...STATUS_ORDER.map((key) => {
                const n = beforeStatus.filter((row) => row.status === key).length;
                return {
                  value: key,
                  label: `${STATUS[key].label} (${n})`,
                  /* A stage the other filters have already emptied is offered
                     as "(0)" and refused, rather than offered as a number
                     that lands on an empty list. */
                  disabled: n === 0 && status !== key,
                };
              }),
            ]}
          />

          <FilterSelect
            label="Kind"
            value={kind}
            onChange={(next) => setKind(next as 'all' | ExamAssessmentType | 'none')}
            options={[
              { value: 'all', label: 'Any kind' },
              ...EXAM_ASSESSMENT_TYPES.map((key) => ({
                value: key,
                label: EXAM_ASSESSMENT_TYPE_LABELS[key],
              })),
              { value: 'none', label: 'Kind not stated' },
            ]}
          />

          <FilterSelect
            label="Order by"
            value={sort}
            onChange={(next) => setSort(next as SortKey)}
            options={(Object.keys(SORTS) as SortKey[]).map((key) => ({
              value: key,
              label: `Sort: ${SORTS[key]}`,
            }))}
          />
        </div>

        {/*
          ── Two ticks, and both of them say what they do ───────────────────
          They read "Only terms the school still runs" and "Something still to
          do", and neither said what it was for: the first describes the TERM
          when the thing being hidden is the assessment, and the second names
          no gap, so there was no way to know what either press would remove
          without pressing it. Both are now written as the act — "Hide" /
          "Show only" — with the number they act on printed beside them and
          the test spelled out in the words rather than in a tooltip.

          The sentence that used to sit here ("N hidden under a closed term.
          Show them") is gone with them: the first tick carries that count and
          is the same undo, so it was the same fact twice on one line.
        */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-2.5 text-xs sm:px-5">
          <Tickable
            on={activeOnly}
            onToggle={() => setActiveOnly((on) => !on)}
            disabled={inClosedTerms === 0}
            className="w-auto text-xs text-muted-foreground"
            title="A closed term is kept for history and left out of this year's result. So its assessments are hidden unless you ask for them."
          >
            {inClosedTerms > 0 ? (
              <>
                Hide assessments in closed terms
                <Flag className="ml-1">{inClosedTerms}</Flag>
              </>
            ) : (
              'Hide assessments in closed terms — there are none'
            )}
          </Tickable>

          <Tickable
            on={todoOnly}
            onToggle={() => setTodoOnly((on) => !on)}
            disabled={outstanding.length === 0 && !todoOnly}
            className="w-auto text-xs text-muted-foreground"
            title="Shows only the assessments that are not ready. They have no class, no subjects built, or no marks entered."
          >
            {outstanding.length > 0 ? (
              <>
                Show only unfinished ones, meaning those missing a class, subjects or marks
                <Flag className="ml-1">{outstanding.length}</Flag>
              </>
            ) : (
              'Show only unfinished ones — none are unfinished'
            )}
          </Tickable>

          {dirty && (
            <button
              type="button"
              onClick={clearFilters}
              className="ml-auto inline-flex cursor-pointer items-center gap-1 rounded-full border border-border px-2.5 py-1 font-medium text-muted-foreground transition-colors hover:bg-surface"
            >
              <X className="size-3" aria-hidden />
              Clear filters
            </button>
          )}
        </div>
      </section>

      {/* --------------------------------------------------------- The list */}
      {exams.length === 0 ? (
        <EmptyState
          icon={CalendarClock}
          title="No exams this session"
          description="An exam is a named assessment, such as Term 1, Half Yearly or Annual, that marks are entered against."
          action={
            canEdit ? (
              <Button asChild size="sm">
                <Link href="/exams/new">Set up the first one</Link>
              </Button>
            ) : undefined
          }
        />
      ) : filtered.length === 0 ? (
        <EmptyState
          icon={Search}
          title="Nothing matches those filters"
          description={
            activeOnly && inClosedTerms > 0
              ? `This session has ${exams.length} assessment${exams.length === 1 ? '' : 's'}, and ${inClosedTerms} of them sit under a closed term — hidden by the tick above.`
              : `This session has ${exams.length} assessment${exams.length === 1 ? '' : 's'} — none of them under those.`
          }
          action={
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                clearFilters();
                setActiveOnly(false);
              }}
            >
              Clear every filter
            </Button>
          }
        />
      ) : (
        /*
          ── One list, always ──────────────────────────────────────────────
          There were two drawings of these rows — folded under collapsible
          term heads, or flat — behind a "By term / One list" toggle. The
          toggle is gone on request, and the flat one is what stayed: the
          term is a column on every row, the Term filter is how you narrow to
          one, and a screen that reads top to bottom needs no heads to open.

          That takes the fold state and `TermHead` with it. Nothing is lost
          that the row does not already say — the head carried the term's
          dates and its share of the year, which belong to the term and are
          at /settings/examinations, not to a list of assessments.
        */
        <section className="surface-card overflow-hidden">
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-border bg-surface/40 px-4 py-2.5 sm:px-5">
            <p className="text-sm font-semibold tabular-nums">
              {ordered.length} assessment{ordered.length === 1 ? '' : 's'}
            </p>
            <p className="text-xs text-muted-foreground">Sorted by {SORTS[sort]}.</p>
          </div>
          <ExamRows rows={ordered} showTerm {...rowProps} />
        </section>
      )}

      <CreateDialog
        open={creating || editingExam !== null}
        onClose={() => {
          setCreating(false);
          setEditingExam(null);
        }}
        terms={terms}
        exams={exams}
        termWeight={termWeight}
        editing={editingExam}
      />
      {/* Keyed on the row, so a second opening starts from nothing rather
          than from the last row's answer — see the effect inside it. */}
      <ExamCardDialog
        /* `card-` prefixed: `DuplicateDialog` is its sibling and falls back to
           the same `'none'`, so two keyless-at-rest dialogs collided and React
           warned about duplicate keys on every close. */
        key={`card-${carding?.id ?? 'none'}`}
        exam={carding}
        onClose={() => setCarding(null)}
      />
      <DuplicateDialog
        key={copying?.id ?? 'none'}
        exam={copying}
        sessions={sessions}
        currentSessionId={currentSessionId}
        takenNames={exams.map((item) => item.name)}
        onClose={() => setCopying(null)}
      />
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* One term's head                                                            */
/* -------------------------------------------------------------------------- */


/**
 * The bar that appears once rows are ticked.
 *
 * One act: move every picked assessment one stage forward. Grouped by the step
 * they can take, because "Open for marks" and "Lock mark entry" are different
 * sentences and a single "Advance" button would hide which one a row got.
 */
function BulkBar({
  picked,
  canApprove,
  onDone,
}: {
  picked: ExamListRow[];
  canApprove: boolean;
  onDone: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  /** The forward step each picked row can take, bucketed by that step. */
  const buckets = new Map<ExamStatus, { label: string; rows: ExamListRow[] }>();
  for (const exam of picked) {
    const step = NEXT[exam.status].find((option) => !option.destructive);
    if (!step) continue;
    const bucket = buckets.get(step.to) ?? { label: step.label, rows: [] };
    bucket.rows.push(exam);
    buckets.set(step.to, bucket);
  }

  const movable = [...buckets.values()].reduce((n, b) => n + b.rows.length, 0);

  const run = (to: ExamStatus, rows: ExamListRow[], label: string) =>
    startTransition(async () => {
      let moved = 0;
      let refused = 0;
      let firstError: string | null = null;

      for (const exam of rows) {
        const result = await setExamStatus({ id: exam.id, status: to });
        if (result.ok) moved += 1;
        else {
          refused += 1;
          firstError ??= result.error;
        }
      }

      /* Said as one sentence, including what did NOT move. A bulk act that
         reports only its successes is how a school finds out in March. */
      if (moved > 0) {
        toastResult(
          { ok: true, data: null },
          refused === 0
            ? `${label} — ${moved} assessment${moved === 1 ? '' : 's'}.`
            : `${label} — ${moved} done, ${refused} refused. ${firstError ?? ''}`,
        );
        onDone();
        router.refresh();
      } else {
        toastResult({ ok: false, error: firstError ?? 'Nothing could be moved.' });
      }
    });

  return (
    <section className="surface-card flex flex-wrap items-center gap-3 px-4 py-3">
      <span className="text-sm font-medium">
        {picked.length} picked
      </span>
      {movable < picked.length && (
        <span className="text-xs text-muted-foreground">
          {picked.length - movable} of them have no next stage
        </span>
      )}

      <div className="ml-auto flex flex-wrap items-center gap-2">
        {canApprove &&
          [...buckets.entries()].map(([to, bucket]) => (
            <Button
              key={to}
              size="sm"
              variant="outline"
              disabled={pending}
              onClick={() => run(to, bucket.rows, bucket.label)}
            >
              {pending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />}
              {bucket.label} ({bucket.rows.length})
            </Button>
          ))}
        <Button size="sm" variant="ghost" onClick={onDone} disabled={pending}>
          Clear
        </Button>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* The rows — a table where there is room, a stack where there is not         */
/* -------------------------------------------------------------------------- */

interface RowProps {
  rows: ExamListRow[];
  showTerm?: boolean;
  toneFor: (exam: ExamListRow) => Tone;
  classNamesFor: (exam: ExamListRow) => string[];
  shareOf: (exam: ExamListRow) => number | null;
  canEdit: boolean;
  canApprove: boolean;
  onCopy: (exam: ExamListRow) => void;
  /** Opens the report card mapping for one row, over this list. */
  onCardMapping: (exam: ExamListRow) => void;
  /** Ticked rows. */
  picked: Set<string>;
  onPick: (id: string) => void;
}

function ExamRows(props: RowProps) {
  const { rows, showTerm } = props;

  return (
    <>
      {/* ── Wide: a table ────────────────────────────────────────────────
          Four stacked lines per assessment was 140px a row, so nine of them
          were a screen and a half and no two figures lined up down the page.
          The same facts in columns are 56px and comparable by eye, which is
          what a list of assessments is opened to do. */}
      <div className="hidden xl:block">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10 pl-4 sm:pl-5">
                <span className="sr-only">Pick</span>
              </TableHead>
              {/*
                Its place within its TERM, not within the list — so a flat run
                of seven reads 1 2 3 4 5 1 2, which is correct and looks like a
                fault for exactly as long as it takes to notice the Term column
                beside it. The chip wears the term's colour for the same
                reason, and the header says so on hover.
              */}
              <TableHead className="w-10" title="Its place within its term">
                #
              </TableHead>
              {/* Capped, and the cap is on the HEAD too — a column in an auto
                  layout is as wide as the widest thing in it, header included,
                  so a `max-w` on the cells alone is only half the constraint.
                  Without it the assessment column took 404px of a 1286px table
                  and pushed the row menu off the right edge. */}
              <TableHead className="max-w-80">Assessment</TableHead>
              {showTerm && <TableHead>Term</TableHead>}
              {/*
                `w-full` and no `max-w-0`.

                The pair was tried — it is the auto-layout idiom for "take the
                slack, and be squeezable below your contents" — and at 1280 it
                squeezed this column to 65px, which rendered as `Grac`: half a
                word, mid-badge, with the "+5 more" clipped off the end. A
                reader cannot tell that from a broken render.

                So the column keeps a floor of two chips and its count, and
                below about 1370px the table scrolls sideways inside its own
                card (`Table` is wrapped in `overflow-x-auto`). The page never
                scrolls sideways, and under 1280 the stacked layout takes over
                entirely. A scrollbar is honest; a half-drawn word is not.
              */}
              <TableHead className="w-full">Classes</TableHead>
              <TableHead>Window</TableHead>
              <TableHead>Weight</TableHead>
              {/* No `min-w-40` any more: the cell's own parts are fixed
                  widths now (a 36px figure, a 64px bar), so the floor it used
                  to need to stop the bar collapsing is built into the cell. */}
              <TableHead>Entry</TableHead>
              <TableHead>Stage</TableHead>
              <TableHead className="pr-4 text-right sm:pr-5">
                <span className="sr-only">Actions</span>
              </TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {rows.map((exam) => (
              <ExamTableRow key={exam.id} exam={exam} {...props} />
            ))}
          </TableBody>
        </Table>
      </div>

      {/* ── Narrow: the same row, stacked ────────────────────────────────── */}
      <ul className="divide-y divide-border xl:hidden">
        {rows.map((exam) => (
          <ExamCard key={exam.id} exam={exam} {...props} />
        ))}
      </ul>
    </>
  );
}

function ExamTableRow({
  exam,
  showTerm,
  toneFor,
  classNamesFor,
  shareOf,
  canEdit,
  canApprove,
  onCopy,
  onCardMapping,
  picked,
  onPick,
}: { exam: ExamListRow } & RowProps) {
  const tone = toneFor(exam);
  const status = STATUS[exam.status];
  const StatusIcon = status.icon;
  const entry = entryOf(exam);
  const share = shareOf(exam);
  const classNames = classNamesFor(exam);
  const gaps = gapsOf(exam);

  const window = windowOf(exam);

  /*
    ── One line per assessment ──────────────────────────────────────────────
    Every cell below is a single line, and the row is as tall as its tallest
    chip. It used to stack: the name over the kind, the start date over the
    end date, the weight over its share, and three lines of entry. Seven rows
    filled a screen and a half, and the figures a reader is comparing — the
    percentages, the weights — sat at seven different heights down the page.

    What was on the second line is not dropped, it is folded onto the first:
    `20 · 7%`, `13 – 17 Jul 2026`, `67%` beside its own bar. The one thing
    that genuinely did not fit is the release date, which is on the stage
    chip's `title` and in the Window column's hover.
  */
  return (
    <TableRow className={cn('border-l-[3px]', status.rail)}>
      <TableCell className="py-1.5 pl-4 sm:pl-5">
        {/*
          `Tickable` rather than `<label><Checkbox/></label>`: Radix renders a
          button, a label forwards activation to the control it wraps, and the
          two loop until the tab stops answering. See `board-atoms.tsx`.
        */}
        <Tickable
          on={picked.has(exam.id)}
          onToggle={() => onPick(exam.id)}
          title={`Pick ${exam.name}`}
          className="w-auto p-0"
        >
          <span className="sr-only">{exam.name}</span>
        </Tickable>
      </TableCell>
      <TableCell className="py-1.5 text-xs tabular-nums">
        {/* The number within the term — the one thing that tells Unit Test 1
            from Unit Test 2 when both are called the same on a narrow report.
            It wears the term's colour because the list is one flat run with no
            term heads in it, so the colour and the Term column are the only
            things saying which block a row belongs to. */}
        {exam.sortOrder > 0 ? (
          <span
            className={cn(
              'flex size-6 items-center justify-center rounded-md font-semibold',
              tone.chip,
            )}
            title={`Number ${exam.sortOrder} within ${exam.termName}`}
          >
            {exam.sortOrder}
          </span>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </TableCell>

      {/* Name, code, kind and what is missing — one line, and the name is
          plain text: see `marksHref`. The name is the only part that gives
          way: `truncate` on it inside a capped cell, so a long one shortens
          rather than pushing the row's figures off their columns. */}
      <TableCell className="max-w-80 py-1.5">
        <span className="flex items-center gap-1.5">
          <span className="truncate font-medium" title={exam.name}>
            {exam.name}
          </span>
          {exam.code && (
            <span className="shrink-0 rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
              {exam.code}
            </span>
          )}
          <KindChip type={exam.assessmentType} />
          {/*
            The COUNT, not the sentence.

            "16 subjects unkeyed" beside a name and two chips was 130px of a
            row that has eight other columns to fit, and it is the row's least
            urgent fact — the Classes column already says "No class" and the
            Entry column already says 33/49. The sentences are on the hover,
            and the narrow stack below still prints them in full, because it
            has the width this does not.
          */}
          {gaps.length > 0 && (
            <span
              className="inline-flex shrink-0 items-center gap-0.5 rounded bg-warning/10 px-1 py-0.5 text-[11px] font-semibold text-warning-strong tabular-nums"
              title={`Still to do — ${gaps.join(' · ')}`}
            >
              <TriangleAlert className="size-3" aria-hidden />
              {gaps.length}
            </span>
          )}
        </span>
      </TableCell>

      {showTerm && (
        <TableCell className="py-1.5">
          <span
            className={cn(
              'rounded px-1.5 py-0.5 text-xs font-medium whitespace-nowrap',
              tone.chip,
            )}
          >
            {exam.termName}
          </span>
        </TableCell>
      )}

      {/* The chips stay on the line and the overflow is clipped, rather than
          wrapping to a second row — the whole set is on the title. Two chips
          rather than three, because with `flex-nowrap` each one drawn is a
          floor under the column: see `ChipStrip`'s `limit`. */}
      <TableCell className="py-1.5">
        {classNames.length === 0 ? (
          <Flag icon>No class</Flag>
        ) : (
          <span className="block min-w-0" title={classNames.join(', ')}>
            <ChipStrip
              items={classNames}
              empty="—"
              limit={2}
              className="flex-nowrap overflow-hidden"
            />
          </span>
        )}
      </TableCell>

      <TableCell className="py-1.5 text-xs whitespace-nowrap text-muted-foreground">
        {window ? (
          <span className="tabular-nums" title={window.full}>
            {window.short}
          </span>
        ) : (
          <span className="italic">No dates</span>
        )}
      </TableCell>

      <TableCell className="py-1.5 text-xs whitespace-nowrap">
        <WeightCell weightage={exam.weightage} share={share} />
      </TableCell>

      <TableCell className="py-1.5">
        <EntryCell exam={exam} entry={entry} />
      </TableCell>

      {/* The release date was a second line under the chip. It is on the
          chip's own hover now — it is the one fact here that belongs to a
          stage rather than to the assessment, and it reads for one row in
          seven. */}
      <TableCell className="py-1.5">
        <span
          className={cn(
            'inline-flex items-center gap-1 rounded-full px-2 py-1 text-xs font-medium whitespace-nowrap ring-1 ring-inset',
            status.tone,
          )}
          title={
            exam.publishedOn
              ? `${status.hint} · out ${formatDate(exam.publishedOn)}`
              : status.hint
          }
        >
          <StatusIcon className="size-3.5" aria-hidden />
          {status.label}
        </span>
      </TableCell>

      <TableCell className="py-1.5 pr-4 text-right sm:pr-5">
        <div className="flex items-center justify-end gap-0.5">
          {/* One control per row. The stage button and the two icon links are
              in the menu now — see `RowMenu`. */}
          <RowMenu
            exam={exam}
            canEdit={canEdit}
            canApprove={canApprove}
            onCopy={onCopy}
            onCardMapping={onCardMapping}
          />
        </div>
      </TableCell>
    </TableRow>
  );
}

function ExamCard({
  exam,
  showTerm,
  toneFor,
  classNamesFor,
  shareOf,
  canEdit,
  canApprove,
  onCopy,
  onCardMapping,
}: { exam: ExamListRow } & RowProps) {
  const tone = toneFor(exam);
  const status = STATUS[exam.status];
  const StatusIcon = status.icon;
  const classNames = classNamesFor(exam);
  const gaps = gapsOf(exam);

  return (
    <li className={cn('border-l-[3px] px-4 py-3 sm:px-5', status.rail)}>
      <div className="flex items-start gap-3">
        {exam.sortOrder > 0 && (
          <span
            className={cn(
              'mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-md text-xs font-semibold tabular-nums',
              tone.chip,
            )}
            title={`Number ${exam.sortOrder} within ${exam.termName}`}
          >
            {exam.sortOrder}
          </span>
        )}

        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-1.5">
            {/* Plain text here too — see `marksHref`. */}
            <span className="font-medium">{exam.name}</span>
            {exam.code && (
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                {exam.code}
              </span>
            )}
            <KindChip type={exam.assessmentType} />
            {showTerm && (
              <span className={cn('rounded px-1.5 py-0.5 text-[11px] font-medium', tone.chip)}>
                {exam.termName}
              </span>
            )}
          </p>

          <p className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-xs text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="size-3.5" aria-hidden />
              {exam.startsOn
                ? `${formatDate(exam.startsOn)}${exam.endsOn ? ` — ${formatDate(exam.endsOn)}` : ''}`
                : 'No dates set'}
            </span>
            <WeightCell weightage={exam.weightage} share={shareOf(exam)} inline />
            {exam.publishedOn && (
              <span className="inline-flex items-center gap-1">
                <Send className="size-3.5" aria-hidden />
                out {formatDate(exam.publishedOn)}
              </span>
            )}
          </p>

          <div className="mt-2 flex flex-wrap items-center gap-2">
            {classNames.length === 0 ? (
              <Flag icon>No class on it yet</Flag>
            ) : (
              <ChipStrip items={classNames} empty="—" />
            )}
          </div>

          <div className="mt-2 max-w-xs">
            <EntryCell exam={exam} entry={entryOf(exam)} />
          </div>

          {gaps.length > 0 && (
            <p className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-warning-strong">
              <TriangleAlert className="size-3" aria-hidden />
              {gaps.join(' · ')}
            </p>
          )}
        </div>

        {/* Only the stage badge sits beside the text. The controls get their
            own line below: sharing the row with them left a 150px column for
            the name, and "Half-Yearly Examination" wrapped onto three lines on
            every phone while a strip of icons kept the width it wanted. */}
        <span
          className={cn(
            'shrink-0 inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset',
            status.tone,
          )}
          title={status.hint}
        >
          <StatusIcon className="size-3.5" aria-hidden />
          {status.label}
        </span>
      </div>

      <div className="mt-2.5 flex flex-wrap items-center gap-1">
        <RowMenu
          exam={exam}
          canEdit={canEdit}
          canApprove={canApprove}
          onCopy={onCopy}
          onCardMapping={onCardMapping}
        />
      </div>
    </li>
  );
}

/* -------------------------------------------------------------------------- */
/* The cells                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * The amber chip, for anything a clerk has to read at a glance.
 *
 * Not `Badge variant="warning"`: that one is `--warning-foreground` on
 * `--warning-subtle`, and in the night theme the foreground is near-black —
 * legible on its own ground and unreadable the moment the chip is the thing
 * you are scanning a column for. The palette amber reads in both themes.
 */
function Flag({
  icon,
  className,
  children,
}: {
  icon?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-500/20 dark:text-amber-200',
        className,
      )}
    >
      {icon && <TriangleAlert className="size-3" aria-hidden />}
      {children}
    </span>
  );
}

function KindChip({ type }: { type: ExamAssessmentType | null }) {
  if (!type) {
    return <span className="text-[11px] text-muted-foreground italic">Kind not stated</span>;
  }
  return (
    <span
      className={cn(
        'rounded-full px-2 py-0.5 text-[11px] font-medium',
        type === 'summative'
          ? 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200'
          : 'bg-teal-100 text-teal-700 dark:bg-teal-500/20 dark:text-teal-200',
      )}
    >
      {EXAM_ASSESSMENT_TYPE_LABELS[type]}
    </span>
  );
}

/**
 * What the assessment is worth, and what that means.
 *
 * The raw weightage on its own is unreadable — 30 is a third of a term of three
 * and a thirtieth of a term of ten — so the share it works out to is printed
 * beside it. A nought says what a nought does rather than drawing an empty bar.
 */
function WeightCell({
  weightage,
  share,
  inline,
}: {
  weightage: number;
  share: number | null;
  inline?: boolean;
}) {
  if (weightage <= 0) {
    return (
      <span
        className={cn(
          'inline-flex items-center gap-1 text-[11px] font-medium text-warning-strong',
          inline && 'gap-1',
        )}
        title="A weightage of nought leaves it out of the term's combined result."
      >
        <TriangleAlert className="size-3" aria-hidden />
        Not counted
      </span>
    );
  }

  if (inline) {
    return (
      <span className="inline-flex items-center gap-1">
        <Sigma className="size-3.5" aria-hidden />
        weight {weightage}
        {share !== null && ` · ${share}% of the term`}
      </span>
    );
  }

  /* `20 · 7%`, not 20 over "7% of term". The column is headed Weight and the
     share is the only other number it could be showing, so the word was two
     lines of height spent saying what the header says. It is on the hover. */
  return (
    <span className="tabular-nums" title={share !== null ? `${share}% of the term` : undefined}>
      <span className="font-medium">{weightage}</span>
      {share !== null && <span className="text-muted-foreground"> · {share}%</span>}
    </span>
  );
}

/**
 * How much of the assessment is keyed.
 *
 * ── Why the denominator had to be found ──────────────────────────────────
 * The row said "214 marks in 6 subjects", which cannot be acted on: six of
 * eight is a morning's work and six of eighteen is a fortnight's, and the row
 * read identically either way. `subjectsPlanned` is what the assessment was
 * built to examine, so the two divide — and an assessment with nothing built
 * says that instead of drawing a bar at nought, because "not started" and
 * "not set up" are different jobs for different people.
 */
function EntryCell({
  exam,
  entry,
}: {
  exam: ExamListRow;
  entry: { done: number; total: number; pct: number };
}) {
  if (entry.total === 0) {
    return (
      <span className="inline-flex items-center gap-1 text-xs text-muted-foreground">
        <Layers className="size-3.5" aria-hidden />
        Nothing built yet
      </span>
    );
  }

  /*
    The percentage, said as a number rather than only drawn as a bar.

    The bar ranks rows at a glance, which is what it is for, but "how much of
    this assessment is keyed" is a figure a school reports upward and reads off
    a screen — and reading it off a bar means dividing two numbers in your head
    for every row. Rounded, because 32.6% of a subject is not a thing.
  */
  const percent = Math.round(entry.pct * 100);

  /*
    The figure, the bar and the fraction on ONE line.

    All three were stacked, which is 44px a row for a column somebody scans
    rather than reads. The bar keeps a fixed width so the fills line up down
    the page — that is the entire reason a bar beats two numbers here, and a
    bar whose TRACK changes width from row to row ranks nothing. The words
    ("entered", "subjects", "marks") are on the hover; the column is headed
    Entry and the fraction is self-evidently of subjects.
  */
  return (
    <span
      className="flex items-center gap-2 whitespace-nowrap"
      title={`${entry.done} of ${entry.total} subject${entry.total === 1 ? '' : 's'} entered · ${exam.marks.toLocaleString('en-IN')} mark${exam.marks === 1 ? '' : 's'}`}
    >
      <span className="w-9 shrink-0 text-right text-sm font-semibold tabular-nums">
        {percent}%
      </span>
      <Meter done={entry.done} total={entry.total} className="w-16 shrink-0" />
      <span className="text-[11px] text-muted-foreground tabular-nums">
        {entry.done}/{entry.total}
      </span>
    </span>
  );
}

/* -------------------------------------------------------------------------- */
/* Row controls                                                               */
/* -------------------------------------------------------------------------- */

function RowMenu({
  exam,
  canEdit,
  canApprove,
  onCopy,
  onCardMapping,
}: {
  exam: ExamListRow;
  canEdit: boolean;
  canApprove: boolean;
  onCopy: (exam: ExamListRow) => void;
  onCardMapping: (exam: ExamListRow) => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  /*
    The whole stage move lives here now — the row has no buttons of its own.
    `step` is the forward one (open for marks, lock mark entry); `rest` is the
    re-open, which stays destructive and stays last, because it is the act that
    lets a checked number move again.
  */
  const step = canApprove ? NEXT[exam.status].find((option) => !option.destructive) : undefined;
  const rest = canApprove ? NEXT[exam.status].filter((option) => option.destructive) : [];

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground hover:text-foreground"
          disabled={pending}
          aria-label={`More for ${exam.name}`}
        >
          {pending ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <MoreHorizontal className="size-4" aria-hidden />
          )}
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-56">
        <DropdownMenuLabel className="truncate">{exam.name}</DropdownMenuLabel>
        <DropdownMenuSeparator />

        {/*
          ── Four acts, and the stage step ─────────────────────────────────
          Everything a row offers is here now; the inline buttons beside it are
          gone. What this menu does NOT carry is as deliberate:

          * Releasing results. It lived here as a link to the release screen,
            and before that as a stage button labelled "Publish results" that
            released nothing. Releasing is that screen's act, and it is the
            step the journey strip points at.
          * "Edit the details" and "Rank, pass and rounding". Removed on
            request. The second is still at /settings/exams; the FIRST is now
            reachable from nowhere, which takes renaming an assessment with it.
        */}
        <DropdownMenuItem asChild>
          {/*
            The entry board for every stage, not only for `open` — see
            `marksHref`. A locked or published assessment opens it read-only
            (the board lists a closed subject so its marks can still be read),
            which is what "Marks and results" has always meant; it used to mean
            the summary page, and that is the page this list no longer visits.
          */}
          <Link href={marksHref(exam)}>
            <FileText className="size-4 text-muted-foreground" aria-hidden />
            {exam.status === 'open' ? 'Enter marks' : 'Marks and results'}
          </Link>
        </DropdownMenuItem>

        {/*
          Report card mapping, in a dialog over this list.

          It was a link to /settings/report-card/mapping — the whole year's
          board, which says nothing about which row you came from, so the
          question "what will THIS print?" was answered by making somebody
          find their own row among sixty. `ExamCardDialog` answers it for the
          one assessment and carries the two acts that change the answer.
        */}
        <DropdownMenuItem onSelect={() => onCardMapping(exam)}>
          <Layers className="size-4 text-muted-foreground" aria-hidden />
          Report card mapping
        </DropdownMenuItem>

        {/*
          The stage step, as words rather than a button in the row. `draft` is
          the only one that opens; `open` is the only one that locks. A stage
          with no forward step simply shows none.
        */}
        {canApprove && step && (
          <DropdownMenuItem
            onSelect={() =>
              startTransition(async () => {
                if (
                  toastResult(
                    await setExamStatus({ id: exam.id, status: step.to }),
                    `${step.label} — done.`,
                  )
                ) {
                  router.refresh();
                }
              })
            }
          >
            <step.icon className="size-4 text-muted-foreground" aria-hidden />
            {step.label}
          </DropdownMenuItem>
        )}

        {canEdit && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem onSelect={() => onCopy(exam)}>
              <Copy className="size-4 text-muted-foreground" aria-hidden />
              Duplicate
            </DropdownMenuItem>
          </>
        )}

        {rest.length > 0 && (
          <>
            <DropdownMenuSeparator />
            {rest.map((step) => {
              const Icon = step.icon;
              return (
                <DropdownMenuItem
                  key={step.to}
                  variant="destructive"
                  onSelect={() =>
                    startTransition(async () => {
                      if (
                        toastResult(
                          await setExamStatus({ id: exam.id, status: step.to }),
                          `${step.label} — done.`,
                        )
                      ) {
                        router.refresh();
                      }
                    })
                  }
                >
                  <Icon className="size-4" aria-hidden />
                  {step.label}
                </DropdownMenuItem>
              );
            })}
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/* -------------------------------------------------------------------------- */
/* Chrome                                                                     */
/* -------------------------------------------------------------------------- */

/**
 * One of the toolbar's pickers.
 *
 * ── Where the caption went ────────────────────────────────────────────────
 * It used to be drawn above the box by a `Filter` wrapper, which cost the
 * toolbar a whole row of its own. The label is now the accessible name and
 * the hover text, and the OPTIONS say the axis out loud instead — "Every term
 * (4)", "Any stage", "Sort: term order". Nothing is captioned on screen, so
 * nothing may be left unsaid in its options.
 *
 * The box sizes to its own widest option (`w-auto`, not `CONTROL`'s `w-full`)
 * so five of them and a search field fit on one line.
 */
function FilterSelect({
  label,
  value,
  onChange,
  options,
}: {
  /** The caption this would have worn — the accessible name, and the tooltip. */
  label: string;
  value: string;
  onChange: (value: string) => void;
  /** `disabled` is for an option whose count the other filters have emptied. */
  options: { value: string; label: string; disabled?: boolean }[];
}) {
  return (
    <select
      value={value}
      aria-label={label}
      title={label}
      onChange={(event) => onChange(event.target.value)}
      className={cn(CONTROL, 'w-auto max-w-full px-2')}
    >
      {options.map((option) => (
        <option key={option.value} value={option.value} disabled={option.disabled}>
          {option.label}
        </option>
      ))}
    </select>
  );
}

/* -------------------------------------------------------------------------- */
/* Duplicate                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * §55's "Copy Previous Exam", §57's clone.
 *
 * The copy takes the SETUP — subjects, calculation rules, activities and their
 * components, rank and pass/fail rules — and never the marks, and it always
 * arrives as a draft whatever the source was (0196).
 *
 * Copying into another session re-resolves every allocation by class name,
 * subject and section name, because `class_subjects` belongs to the year it was
 * built in. Anything with no allocation in the target year comes back by name
 * and is shown here — a copy that quietly dropped three subjects looks exactly
 * like one that worked.
 */
function DuplicateDialog({
  exam,
  sessions,
  currentSessionId,
  takenNames,
  onClose,
}: {
  exam: ExamListRow | null;
  sessions: { id: string; name: string }[];
  currentSessionId: string;
  takenNames: string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState(exam ? `${exam.name} (copy)` : '');
  const [sessionId, setSessionId] = useState(currentSessionId);
  const [skipped, setSkipped] = useState<string[] | null>(null);

  const trimmed = name.trim();
  /* The unique index is on (session, name), so a clash only matters when the
     copy is staying in the year the taken names came from. */
  const problem =
    trimmed.length < 2
      ? 'Give the copy a name.'
      : trimmed.length > 80
        ? 'A name can be 80 characters at most.'
        : sessionId === currentSessionId &&
            takenNames.some((taken) => taken.toLowerCase() === trimmed.toLowerCase())
          ? 'This session already has an assessment with that name.'
          : null;

  if (!exam) return null;

  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Duplicate “{exam.name}”</DialogTitle>
          <DialogDescription>
            Copies the subjects, calculation rules, activities and pass rules — not the marks. The
            copy starts as a draft.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <Field label="Name for the copy" error={trimmed.length > 0 ? problem : null}>
            <input
              value={name}
              onChange={(event) => setName(event.target.value)}
              maxLength={80}
              className={cn(CONTROL, problem && trimmed.length > 0 && 'border-destructive')}
            />
          </Field>
          <Field
            label="Into which year"
            hint="Copying into another year re-matches each class and subject by name."
          >
            <select
              value={sessionId}
              onChange={(event) => setSessionId(event.target.value)}
              className={CONTROL}
            >
              {sessions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.name}
                </option>
              ))}
            </select>
          </Field>
        </div>

        {skipped && skipped.length > 0 && (
          <div className="rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
            <p className="font-medium">These subjects were not copied</p>
            <p className="mt-1 text-muted-foreground">
              {skipped.join(', ')} — that year has no allocation for them. Map them in Academic
              Structure and add them to the copy by hand.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button variant="ghost" onClick={onClose}>
            {skipped ? 'Close' : 'Cancel'}
          </Button>
          <Button
            disabled={pending || Boolean(problem)}
            onClick={() =>
              startTransition(async () => {
                const result = await cloneExam({
                  examId: exam.id,
                  name,
                  sessionId,
                });
                const done = toastResult(
                  result,
                  result.ok
                    ? `Copied ${result.data.subjects} subject${result.data.subjects === 1 ? '' : 's'} and ${result.data.activities} activit${result.data.activities === 1 ? 'y' : 'ies'}.`
                    : 'Copied.',
                );
                if (!done || !result.ok) return;

                router.refresh();
                // Left open when something could not be carried over, because
                // that is the one outcome nobody should be able to miss.
                if (result.data.skipped.length > 0) setSkipped(result.data.skipped);
                else onClose();
              })
            }
          >
            {pending && <Loader2 className="mr-1.5 size-4 animate-spin" aria-hidden />}
            Duplicate
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* The plain create                                                           */
/* -------------------------------------------------------------------------- */

/**
 * ── Why this dialog checks anything at all ───────────────────────────────
 * It used to check one thing: that the name was two characters. Everything
 * else it collected went to the server unread — a weightage of 400, an exam
 * ending the week before it started, a name this session already carries.
 * Each of those came back as a toast with a constraint's words in it, after
 * the dialog had closed over the boxes that would have to be corrected.
 *
 * ── Errors and warnings are different things ─────────────────────────────
 * An error is a save the database will refuse, and it holds the button. A
 * warning is a save that will work and probably is not what was meant — an
 * assessment sat outside its own term's dates, a closed term, a weightage of
 * nought — and it says so beside the box and then gets out of the way. Making
 * those errors would stop schools recording what actually happened; leaving
 * them unsaid is how the first of them gets found in a report card in March.
 */
function CreateDialog({
  open,
  onClose,
  terms,
  exams,
  termWeight,
  editing,
}: {
  open: boolean;
  onClose: () => void;
  terms: ExamTerm[];
  exams: ExamListRow[];
  termWeight: Map<string, number>;
  /**
   * The assessment being changed, or null to make a new one.
   *
   * ── Why this dialog grew a second mode rather than a second screen ────────
   * `saveExam` has taken an optional `examId` and run an UPDATE since it was
   * written, and nothing ever passed one — the whole branch was dead. Meanwhile
   * the row menu's "Edit the details" pointed at `/exams/<id>/edit`, which is a
   * bare `redirect()` to the build flow's SUBJECTS step: the item did not edit
   * any detail, and it opened the same screen as "Subjects and structure"
   * directly above it. So the list offered the act twice and performed it
   * never, and an assessment named in a hurry could not be renamed anywhere in
   * the product.
   *
   * These are the same seven fields either way, with the same validation, so
   * one dialog answers both. A second screen would be a second copy of the
   * weight arithmetic, which is the part that is easy to get wrong.
   */
  editing: ExamListRow | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [name, setName] = useState('');
  const [code, setCode] = useState('');
  const [termId, setTermId] = useState('');
  const [type, setType] = useState<ExamAssessmentType | ''>('');
  const [startsOn, setStartsOn] = useState('');
  const [endsOn, setEndsOn] = useState('');
  const [weightage, setWeightage] = useState('100');

  /*
    Seeded when the dialog opens on a row, and re-seeded when it opens on a
    DIFFERENT row — keyed on the id rather than on `open`, so reopening the same
    assessment keeps whatever was half-typed, and switching to another one does
    not show the previous one's name.
  */
  const seeded = useRef<string | null>(null);
  useEffect(() => {
    if (!open) {
      seeded.current = null;
      return;
    }
    const key = editing?.id ?? 'new';
    if (seeded.current === key) return;
    seeded.current = key;

    setName(editing?.name ?? '');
    setCode(editing?.code ?? '');
    setTermId(editing?.termId ?? '');
    setType(editing?.assessmentType ?? '');
    setStartsOn(editing?.startsOn ?? '');
    setEndsOn(editing?.endsOn ?? '');
    setWeightage(editing ? String(editing.weightage) : '100');
  }, [open, editing]);

  const trimmed = name.trim();
  const trimmedCode = code.trim();
  const weight = Number(weightage);
  /* The first term the school still runs, which is the right guess far more
     often than "whichever one the session happens to call default". */
  const fallbackTerm = terms.find((term) => term.isActive) ?? terms[0];
  const chosenTerm = termId || fallbackTerm?.id || '';
  const term = terms.find((row) => row.id === chosenTerm);

  const errors = {
    name:
      trimmed.length === 0
        ? 'An assessment needs a name.'
        : trimmed.length < 2
          ? 'Two characters at least.'
          : /* The row being renamed is not its own clash. */
            exams.some(
                (row) =>
                  row.id !== editing?.id &&
                  row.name.toLowerCase() === trimmed.toLowerCase(),
              )
            ? 'This session already has an assessment with that name.'
            : null,
    code: /\s/.test(code)
      ? 'A code cannot contain spaces.'
      : trimmedCode.length > 0 &&
          exams.some((row) => (row.code ?? '').toLowerCase() === trimmedCode.toLowerCase())
        ? `“${trimmedCode}” is already on ${exams.find((row) => (row.code ?? '').toLowerCase() === trimmedCode.toLowerCase())?.name}.`
        : null,
    weightage:
      weightage.trim() === ''
        ? 'Say what it is worth — 100 if it stands alone.'
        : Number.isNaN(weight)
          ? 'Use a number.'
          : weight < 0 || weight > 100
            ? 'Between 0 and 100 per cent.'
            : null,
    endsOn: startsOn && endsOn && endsOn < startsOn ? 'It cannot end before it starts.' : null,
  };

  /* Things that will save and are probably not meant. They never hold the
     button — see the head of this component. */
  const outsideTerm =
    term && startsOn && term.startDate && term.endDate
      ? startsOn < term.startDate || startsOn > term.endDate
      : false;

  const warnings = {
    term:
      term && !term.isActive
        ? 'This term is closed — its assessments are kept for history and left out of the year’s result.'
        : null,
    weightage:
      !errors.weightage && weight === 0
        ? 'A weightage of nought leaves it out of the term’s combined result.'
        : null,
    startsOn: outsideTerm
      ? `${term?.name} runs ${formatDate(term?.startDate)} — ${formatDate(term?.endDate)}.`
      : null,
  };

  /**
   * What the weight will actually come to.
   *
   * The number in the box is relative, so on its own it says nothing: 30 is a
   * third of a term of three and a thirtieth of a term of ten. The share is
   * worked out against what the chosen term already carries, which is the
   * question the person typing is really answering.
   */
  const share = (() => {
    if (!term || errors.weightage || weight <= 0) return null;
    const already = termWeight.get(term.id) ?? 0;
    return Math.round((weight / (already + weight)) * 100);
  })();

  const blocked = Object.values(errors).some(Boolean);

  function reset() {
    setName('');
    setCode('');
    setTermId('');
    setType('');
    setStartsOn('');
    setEndsOn('');
    setWeightage('100');
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Quick add an assessment</DialogTitle>
          <DialogDescription>
            The row and nothing else. It starts as a draft, and no mark can be entered against it
            until its subjects are built and somebody opens it — “Set up an assessment” does both.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3">
          <div className="grid gap-3 sm:grid-cols-[2fr_1fr]">
            <Field
              label="Name"
              hint="Term 1, Half Yearly, Annual"
              error={trimmed.length > 0 ? errors.name : null}
            >
              <input
                value={name}
                onChange={(event) => setName(event.target.value)}
                maxLength={80}
                className={cn(CONTROL, trimmed.length > 0 && errors.name && 'border-destructive')}
              />
            </Field>
            <Field label="Code (optional)" hint="UT1, HY, ANN" error={errors.code}>
              <input
                value={code}
                onChange={(event) => setCode(event.target.value)}
                maxLength={20}
                className={cn(CONTROL, errors.code && 'border-destructive')}
              />
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Term" warning={warnings.term} hint="Which block of the year it sits in">
              {terms.length === 0 ? (
                /* An option-less select is a control that cannot be operated.
                   The save path tolerates the absence (the session default is
                   filled in), so say that instead of rendering a dead box. */
                <p className="text-sm text-muted-foreground">
                  This academic year has no terms yet, so the assessment uses the year default.
                  Terms are set up under Settings, then Result rules.
                </p>
              ) : (
                <select
                  value={chosenTerm}
                  onChange={(event) => setTermId(event.target.value)}
                  className={cn(CONTROL, warnings.term && 'border-warning')}
                >
                  {terms.map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.name}
                      {option.code ? ` · ${option.code}` : ''}
                      {option.isActive ? '' : ' · closed'}
                    </option>
                  ))}
                </select>
              )}
            </Field>

            <Field label="Kind" hint="What the result treats it as. It can be left unsaid.">
              <select
                value={type}
                onChange={(event) => setType(event.target.value as ExamAssessmentType | '')}
                className={CONTROL}
              >
                <option value="">Not stated</option>
                {EXAM_ASSESSMENT_TYPES.map((key) => (
                  <option key={key} value={key}>
                    {EXAM_ASSESSMENT_TYPE_LABELS[key]}
                  </option>
                ))}
              </select>
            </Field>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Starts on" warning={warnings.startsOn}>
              <input
                type="date"
                value={startsOn}
                onChange={(event) => setStartsOn(event.target.value)}
                className={cn(CONTROL, warnings.startsOn && 'border-warning')}
              />
            </Field>
            <Field label="Ends on" error={errors.endsOn}>
              <input
                type="date"
                value={endsOn}
                onChange={(event) => setEndsOn(event.target.value)}
                className={cn(CONTROL, errors.endsOn && 'border-destructive')}
              />
            </Field>
            <Field
              label="Weight"
              error={errors.weightage}
              warning={warnings.weightage}
              hint={
                share === null
                  ? 'Relative to the term’s other assessments'
                  : `About ${share}% of ${term?.name ?? 'the term'}`
              }
            >
              <input
                type="number"
                min={0}
                max={100}
                value={weightage}
                onChange={(event) => setWeightage(event.target.value)}
                className={cn(
                  CONTROL,
                  errors.weightage && 'border-destructive',
                  !errors.weightage && warnings.weightage && 'border-warning',
                )}
              />
            </Field>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || blocked}
            onClick={() =>
              startTransition(async () => {
                const done = toastResult(
                  await saveExam({
                    name: trimmed,
                    code: trimmedCode,
                    starts_on: startsOn,
                    ends_on: endsOn,
                    weightage: weight || 0,
                    /* Omitted rather than nulled when the school has no terms
                       at all: `term_id` is not-null, and the trigger fills it. */
                    ...(chosenTerm ? { term_id: chosenTerm } : {}),
                    ...(type ? { assessment_type: type } : {}),
                  }, editing?.id),
                  editing ? 'Assessment updated.' : 'Assessment created.',
                );
                if (done) {
                  reset();
                  onClose();
                  router.refresh();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {editing ? 'Save changes' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  hint,
  error,
  warning,
  children,
}: {
  label: string;
  hint?: string;
  error?: string | null;
  /** Saves fine, probably not meant. Amber, and it never holds the button. */
  warning?: string | null;
  children: React.ReactNode;
}) {
  return (
    <div className="space-y-1">
      <Label className="text-xs text-muted-foreground">{label}</Label>
      {children}
      {error ? (
        <p className="text-xs font-medium text-destructive">{error}</p>
      ) : warning ? (
        <p className="flex items-start gap-1 text-xs font-medium text-warning-strong">
          <TriangleAlert className="mt-0.5 size-3 shrink-0" aria-hidden />
          <span>{warning}</span>
        </p>
      ) : (
        hint && <p className="text-xs text-muted-foreground">{hint}</p>
      )}
    </div>
  );
}
