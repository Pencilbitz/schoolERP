'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import {
  BookOpen,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  FileText,
  GraduationCap,
  Hash,
  Layers,
  Loader2,
  Lock,
  Check,
  Percent,
  Plus,
  Search,
  Trash2,
  Users,
} from '@/components/icons';
import { Button } from '@/components/ui/button';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import { EmptyState } from '@/components/shared/states';
import type { ExamClass, ExamListRow, ExamTerm } from '@/features/exams/exam-manager';
import { STATUS, STATUS_ORDER, type Tone, toneOf } from '@/features/exams/exam-tones';
import { setExamStatus } from '@/features/exams/actions';
import { updateAssessmentBasics } from '@/features/exams/create-actions';
import {
  deleteActivity,
  importSubjects,
  removeSubjectMap,
  reorderSubjectMaps,
  saveActivity,
  updateSubjectMap,
} from '@/features/exams/masters-actions';
import {
  EXAM_ASSESSMENT_TYPES,
  EXAM_ASSESSMENT_TYPE_LABELS,
  EXAM_ENTRY_MODES,
  EXAM_ENTRY_MODE_LABELS,
  type ExamEntryMode,
} from '@/features/exams/masters-schema';
import type { SubjectColumn, SubjectLeaf, UnmappedSubject } from '@/features/exams/session-tree';
import { EXAM_REMARK_TYPE_LABELS } from '@/features/exams/marks-schema';
import { WIZARD_REMARK_TYPES } from '@/features/exams/wizard-schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ExamStatus } from '@/types/database';

/**
 * The examination year drawn as what it actually is: a tree.
 *
 * ── Why this is a separate page and not a toggle on the list ─────────────
 * The list answers "what is there, and what state is it in" — it is filtered,
 * sorted and acted on, and every row carries four buttons. This answers a
 * different question: how the year is SHAPED. Whether Term 2 carries three
 * assessments or eleven, whether the unit tests are spread evenly or all in
 * the first half, whether a term has nothing under it at all. Those are read
 * from the arrangement, not from any row, and the arrangement is destroyed the
 * moment the reader is offered a filter and a set of buttons per node.
 *
 * ── Why the editing is in a panel and not in the nodes ───────────────────
 * The first build of this folded an editor out of each subject card, and it
 * was wrong for the same reason: a node that grows to 300px pushes its whole
 * branch down and the shape you were reading is gone. The map has to hold
 * still. So a click on an assessment opens a panel beside it — the tree stays
 * exactly as it was, and the work happens without leaving the page.
 *
 * ── Why it is drawn left-to-right ────────────────────────────────────────
 * A top-down org chart runs out of horizontal room at the third level, and the
 * third level here is the one with the most siblings — a term with eleven
 * assessments would be eleven cards abreast. Left-to-right spends the axis that
 * scrolls on the axis that grows.
 */

const LEVELS = ['Academic year', 'Term', 'Assessment'] as const;
/** The fourth level only exists once a class is named — see `loadClassSubjects`. */
const CLASS_LEVELS = [...LEVELS, 'Subject'] as const;

export interface Scale {
  id: string;
  name: string;
  isDefault: boolean;
}

export function ExamHierarchy({
  exams,
  terms,
  classes,
  sessionName,
  sessionStart,
  sessionEnd,
  classId,
  className,
  subjects,
  unmapped,
  scales,
  canEdit,
  canApprove,
}: {
  exams: ExamListRow[];
  terms: ExamTerm[];
  classes: ExamClass[];
  sessionName: string;
  sessionStart: string | null;
  sessionEnd: string | null;
  /** The class the tree is narrowed to, or '' for the whole session. */
  classId: string;
  className: string;
  /** The fourth level, by exam id. Empty until a class is chosen. */
  subjects: Record<string, SubjectLeaf[]>;
  /** What the class takes that each assessment does not yet examine. */
  unmapped: Record<string, UnmappedSubject[]>;
  scales: Scale[];
  canEdit: boolean;
  canApprove: boolean;
}) {
  const router = useRouter();
  const [switching, startSwitching] = useTransition();

  const [query, setQuery] = useState('');
  const [status, setStatus] = useState<'all' | ExamStatus>('all');
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  /** Which assessment the side panel is open on. */
  const [openExamId, setOpenExamId] = useState<string | null>(null);

  const classById = useMemo(() => new Map(classes.map((row) => [row.id, row.name])), [classes]);

  const matching = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return exams.filter((exam) => {
      /* Narrowed to one class, the tree is that class's year: an assessment
         it does not sit is not a branch of it. An assessment with no class on
         it at all — named, subjects not mapped yet — is not "in Grade 6"
         either, so it drops out rather than matching everything. */
      if (classId && !exam.classIds.includes(classId)) return false;
      if (status !== 'all' && exam.status !== status) return false;
      if (!needle) return true;
      return (
        exam.name.toLowerCase().includes(needle) ||
        (exam.code ?? '').toLowerCase().includes(needle) ||
        exam.classIds.some((id) => (classById.get(id) ?? '').toLowerCase().includes(needle))
      );
    });
  }, [exams, query, status, classById, classId]);

  /**
   * Every term gets a branch, including the ones carrying nothing.
   *
   * That is the difference between this and the list. A list of assessments
   * cannot show you a term with no assessments in it — there is no row to draw
   * — and "Term 3 starts in five weeks and has nothing under it" is exactly the
   * sort of thing a map is read to find.
   */
  const branches = useMemo(() => {
    const byTerm = new Map<string, ExamListRow[]>();
    for (const exam of matching) {
      const bucket = byTerm.get(exam.termId);
      if (bucket) bucket.push(exam);
      else byTerm.set(exam.termId, [exam]);
    }

    const known = terms.map((term) => ({
      term,
      id: term.id,
      name: term.name,
      rows: sortRows(byTerm.get(term.id) ?? []),
    }));

    // A term id that resolves to nothing cannot happen in a healthy session —
    // `term_id` is non-null and same-session — but a row the tree cannot file
    // must still appear somewhere, or the map quietly loses an assessment.
    const orphans = [...byTerm.entries()].filter(([id]) => !terms.some((t) => t.id === id));

    return [
      ...known,
      ...orphans.map(([id, rows]) => ({
        term: undefined,
        id,
        name: rows[0].termName,
        rows: sortRows(rows),
      })),
    ];
  }, [matching, terms]);

  const shown = branches.reduce((total, branch) => total + branch.rows.length, 0);
  const filtering = query.trim() !== '' || status !== 'all';
  const openExam = exams.find((exam) => exam.id === openExamId) ?? null;

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------------------ Legend */}
      <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
          aria-hidden
        />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border bg-gradient-to-br from-primary/[0.07] to-transparent px-4 py-3 dark:from-primary/10">
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary"
            aria-hidden
          >
            <GraduationCap className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm leading-tight font-semibold">
              How {sessionName} is arranged
            </span>
            <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
              {(classId ? CLASS_LEVELS : LEVELS).join(' → ')}
              {classId
                ? ` — everything ${className} is examined on. Click an assessment to edit it.`
                : ' — and the classes each one examines. Name a class to see its subjects too.'}
            </span>
          </span>

          <span className="ml-auto flex flex-wrap items-center gap-1.5">
            {STATUS_ORDER.map((key) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatus((was) => (was === key ? 'all' : key))}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset transition-opacity',
                  STATUS[key].tone,
                  status !== 'all' && status !== key && 'opacity-35',
                )}
                title={STATUS[key].hint}
              >
                {STATUS[key].label}
                <span className="tabular-nums opacity-70">
                  {exams.filter((exam) => exam.status === key).length}
                </span>
              </button>
            ))}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-3 px-4 py-3">
          <label className="relative block w-full max-w-xs">
            <span className="sr-only">Find in the tree</span>
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <input
              value={query}
              placeholder="Assessment, code or class…"
              onChange={(event) => setQuery(event.target.value)}
              className="h-9 w-full rounded-md border border-input bg-background pr-3 pl-9 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40"
            />
          </label>

          {/* The class goes in the URL, not in state: the fourth level is
              queried per class on the server, so it has to be known before the
              page renders. A transition rather than a bare push, so the picker
              says it is working during the round trip. */}
          <label className="relative block">
            <span className="sr-only">Narrow to one class</span>
            <select
              value={classId}
              disabled={switching}
              onChange={(event) =>
                startSwitching(() => {
                  const next = event.target.value;
                  router.push(next ? `/exams/hierarchy?class=${next}` : '/exams/hierarchy');
                })
              }
              className="h-9 rounded-md border border-input bg-background px-3 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40 disabled:opacity-60"
            >
              <option value="">Every class ({classes.length})</option>
              {classes.map((row) => (
                <option key={row.id} value={row.id}>
                  Class: {row.name}
                </option>
              ))}
            </select>
          </label>

          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            {switching && <Loader2 className="size-3.5 animate-spin" aria-hidden />}
            {shown} of {exams.length} assessment{exams.length === 1 ? '' : 's'} shown across{' '}
            {terms.length} term{terms.length === 1 ? '' : 's'}
          </p>

          <div className="ml-auto flex items-center gap-2">
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setCollapsed(new Set(branches.map((branch) => branch.id)))}
            >
              Collapse all
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setCollapsed(new Set())}>
              Expand all
            </Button>
            {(filtering || classId) && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => {
                  setQuery('');
                  setStatus('all');
                  if (classId) startSwitching(() => router.push('/exams/hierarchy'));
                }}
              >
                Clear
              </Button>
            )}
          </div>
        </div>
      </section>

      {/* -------------------------------------------------------------- Tree */}
      {terms.length === 0 && exams.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="Nothing to draw yet"
          description="This academic year has no terms and no assessments, so there is nothing to show yet."
        />
      ) : (
        <section className="relative overflow-x-auto rounded-card border border-card-border bg-card p-6 shadow-[var(--card-shadow)]">
          {/* A drawing needs a drawing surface. Without this the tree floats in
              a white void and the empty half of the canvas — which is most of
              it, because a centred root leaves the top-left blank — reads as a
              page that failed to load rather than as space. `currentColor` off
              `text-border` so the dots follow the theme; `pointer-events-none`
              so the layer never eats a click meant for a node. */}
          <span
            aria-hidden
            className="pointer-events-none absolute inset-0 text-border opacity-60"
            style={{
              backgroundImage: 'radial-gradient(currentColor 1px, transparent 1px)',
              backgroundSize: '22px 22px',
              maskImage: 'radial-gradient(ellipse at center, black 55%, transparent 100%)',
              WebkitMaskImage: 'radial-gradient(ellipse at center, black 55%, transparent 100%)',
            }}
          />
          {/* `items-center` is load-bearing at every level of this tree: it puts
              a parent card at the vertical centre of its children's column, so
              the elbow drawn at each child's `top-1/2` always meets the spine
              coming out of the parent — whatever heights the children turn out
              to be. */}
          <div className="relative flex w-max items-center">
            <RootNode
              name={sessionName}
              start={sessionStart}
              end={sessionEnd}
              terms={terms.length}
              assessments={shown}
              rows={matching}
            />

            {branches.length > 0 && (
              <>
                <Stub line="bg-border" />
                <Children line="bg-border">
                  {branches.map((branch) => (
                    <TermBranch
                      key={branch.id}
                      branch={branch}
                      classById={classById}
                      subjects={subjects}
                      narrowed={Boolean(classId)}
                      openExamId={openExamId}
                      onOpen={setOpenExamId}
                      collapsed={collapsed.has(branch.id)}
                      onToggle={() =>
                        setCollapsed((was) => {
                          const next = new Set(was);
                          if (next.has(branch.id)) next.delete(branch.id);
                          else next.add(branch.id);
                          return next;
                        })
                      }
                    />
                  ))}
                </Children>
              </>
            )}
          </div>
        </section>
      )}

      <AssessmentPanel
        key={openExam?.id ?? 'none'}
        exam={openExam}
        onClose={() => setOpenExamId(null)}
        classId={classId}
        className={className}
        classNames={(openExam?.classIds ?? []).map((id) => classById.get(id) ?? 'Class')}
        subjects={openExam ? (subjects[openExam.id] ?? []) : []}
        unmapped={openExam ? (unmapped[openExam.id] ?? []) : []}
        scales={scales}
        terms={terms}
        siblings={exams
          .filter((row) => row.id !== openExam?.id)
          .map((row) => ({ name: row.name, termId: row.termId, sortOrder: row.sortOrder }))}
        canEdit={canEdit}
        canApprove={canApprove}
      />
    </div>
  );
}

const sortRows = (rows: ExamListRow[]) =>
  [...rows].sort(
    (a, b) =>
      a.sortOrder - b.sortOrder ||
      (a.startsOn ?? '9999').localeCompare(b.startsOn ?? '9999') ||
      a.name.localeCompare(b.name),
  );

/* -------------------------------------------------------------------------- */
/* Connectors                                                                 */
/* -------------------------------------------------------------------------- */

/** The line leaving a parent towards its children's spine. */
function Stub({ line }: { line: string }) {
  return <span className={cn('h-[2px] w-8 shrink-0 rounded-full', line)} aria-hidden />;
}

/**
 * The children of one node, and the spine that joins them.
 *
 * ── Why the gap is padding inside each child and not `gap` between them ───
 * The spine is drawn in pieces — the first child owns it from its own centre
 * downwards, the last from its centre up, the ones between own all of theirs —
 * because that is what makes an only child a straight line rather than a line
 * with a stub hanging off it. Pieces only read as one line if they touch, and a
 * `flex gap-3` puts 12px of nothing between every pair of them: the first draw
 * of this came out as a dotted column of fragments that looked like a rendering
 * fault. So the column is flush and each child pads itself; the segments meet.
 */
function Children({ line, children }: { line: string; children: React.ReactNode[] }) {
  return (
    <div className="flex flex-col">
      {children.map((child, index) => (
        <div key={index} className="relative flex items-center py-1.5 pl-8">
          <span
            className={cn(
              /* 2px, not 1: a hairline in a tone light enough to sit under
                 cards of the same hue disappears on a bright screen, and the
                 first draw of this read as a rendering fault rather than as a
                 tree. Thickness is what makes it a wire. */
              'absolute left-0 w-[2px]',
              line,
              children.length === 1
                ? 'hidden'
                : index === 0
                  ? 'top-1/2 bottom-0'
                  : index === children.length - 1
                    ? 'top-0 bottom-1/2'
                    : 'inset-y-0',
            )}
            aria-hidden
          />
          <span
            className={cn('absolute top-1/2 left-0 h-[2px] w-8 -translate-y-1/2', line)}
            aria-hidden
          />
          {/* The joint. An org chart reads as connected when the wire visibly
              lands on something; a line that simply stops at a card edge reads
              as a line that was cut off. */}
          <span
            className={cn(
              'absolute top-1/2 left-[26px] size-1.5 -translate-y-1/2 rounded-full',
              line,
            )}
            aria-hidden
          />
          {child}
        </div>
      ))}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Nodes                                                                      */
/* -------------------------------------------------------------------------- */

function RootNode({
  name,
  start,
  end,
  terms,
  assessments,
  rows,
}: {
  name: string;
  start: string | null;
  end: string | null;
  terms: number;
  assessments: number;
  rows: ExamListRow[];
}) {
  return (
    <div className="w-60 shrink-0 overflow-hidden rounded-xl border border-primary/30 bg-card shadow-[var(--card-shadow)]">
      <div
        className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
        aria-hidden
      />
      <div className="flex items-start gap-3 bg-gradient-to-br from-primary/[0.07] to-transparent px-3 py-3 dark:from-primary/10">
        <span
          className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary/15 text-primary"
          aria-hidden
        >
          <GraduationCap className="size-4.5" />
        </span>
        <span className="min-w-0">
          <span className="block text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
            Academic year
          </span>
          <span className="block text-sm leading-tight font-semibold">{name}</span>
          <span className="mt-1 block text-[11px] text-muted-foreground">
            {start ? `${formatDate(start)} — ${formatDate(end)}` : 'No dates set'}
          </span>
        </span>
      </div>
      <div className="space-y-2 border-t border-border px-3 py-2.5">
        <div className="flex items-center gap-3 text-[11px] text-muted-foreground">
          <span className="tabular-nums">
            <strong className="text-foreground">{terms}</strong> term{terms === 1 ? '' : 's'}
          </span>
          <span className="tabular-nums">
            <strong className="text-foreground">{assessments}</strong> assessment
            {assessments === 1 ? '' : 's'}
          </span>
        </div>
        <StageMeter rows={rows} />
      </div>
    </div>
  );
}

/**
 * How far a set of assessments has got, as one bar.
 *
 * Four stages, four hues, in the order the work runs: draft, open, locked,
 * published. A term whose bar is all blue is a term still being marked; one
 * that is all green is done. Nobody counts four numbers to learn that, and the
 * numbers are on the legend anyway — this is the shape of the pile.
 */
function StageMeter({ rows }: { rows: ExamListRow[] }) {
  if (rows.length === 0) return null;

  const counts = STATUS_ORDER.map((key) => ({
    key,
    n: rows.filter((row) => row.status === key).length,
  })).filter((slice) => slice.n > 0);

  return (
    <span className="flex h-1.5 w-full overflow-hidden rounded-full bg-muted" aria-hidden>
      {counts.map((slice) => (
        <span
          key={slice.key}
          title={`${slice.n} ${STATUS[slice.key].label}`}
          className={cn('h-full', STATUS[slice.key].bar)}
          style={{ width: `${(slice.n / rows.length) * 100}%` }}
        />
      ))}
    </span>
  );
}

function TermBranch({
  branch,
  classById,
  subjects,
  narrowed,
  openExamId,
  onOpen,
  collapsed,
  onToggle,
}: {
  branch: { term: ExamTerm | undefined; id: string; name: string; rows: ExamListRow[] };
  classById: Map<string, string>;
  subjects: Record<string, SubjectLeaf[]>;
  /** True once a class is named — the assessments then grow a subject level. */
  narrowed: boolean;
  openExamId: string | null;
  onOpen: (id: string) => void;
  collapsed: boolean;
  onToggle: () => void;
}) {
  const tone = toneOf(branch.term);

  return (
    <div className="flex items-center">
      <div
        className={cn(
          'w-56 shrink-0 overflow-hidden rounded-xl border bg-card shadow-[var(--card-shadow)]',
          tone.rim,
        )}
      >
        <div className={cn('bg-gradient-to-br to-transparent px-3 py-2.5', tone.wash)}>
          <div className="flex items-start gap-2.5">
            <span
              className={cn(
                'flex size-8 shrink-0 items-center justify-center rounded-lg',
                tone.chip,
              )}
              aria-hidden
            >
              <Layers className="size-4" />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
                Term
              </span>
              <span className={cn('flex flex-wrap items-center gap-1.5', tone.ink)}>
                <span className="text-sm leading-tight font-semibold">{branch.name}</span>
                {branch.term?.code && (
                  <span className={cn('rounded px-1 py-0.5 font-mono text-[10px]', tone.chip)}>
                    {branch.term.code}
                  </span>
                )}
              </span>
            </span>

            {branch.rows.length > 0 && (
              <button
                type="button"
                onClick={onToggle}
                aria-expanded={!collapsed}
                className="-mr-1 rounded p-1 text-muted-foreground transition-colors hover:bg-surface"
                title={collapsed ? 'Show its assessments' : 'Hide its assessments'}
              >
                {collapsed ? (
                  <ChevronRight className="size-4" aria-hidden />
                ) : (
                  <ChevronDown className="size-4" aria-hidden />
                )}
              </button>
            )}
          </div>

          <p className="mt-1.5 text-[11px] text-muted-foreground">
            {branch.term?.startDate
              ? `${formatDate(branch.term.startDate)} — ${formatDate(branch.term.endDate)}`
              : 'No dates set'}
            {branch.term ? ` · ${branch.term.weightage}% of the year` : ''}
          </p>
        </div>

        <div className="space-y-1.5 border-t border-border px-3 py-2">
          <div className="flex items-center gap-2 text-[11px]">
            <span className="text-muted-foreground tabular-nums">
              <strong className="text-foreground">{branch.rows.length}</strong> assessment
              {branch.rows.length === 1 ? '' : 's'}
            </span>
            {branch.term?.isActive === false && (
              <span className="ml-auto rounded-full bg-warning/15 px-1.5 py-0.5 font-medium text-warning-strong">
                Closed
              </span>
            )}
          </div>
          <StageMeter rows={branch.rows} />
        </div>
      </div>

      {branch.rows.length === 0 ? (
        <>
          <Stub line={tone.line} />
          {/* A term with nothing under it is the most useful thing this view
              shows, so it gets a leaf of its own rather than no branch. */}
          <span className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground italic">
            Nothing under this term
          </span>
        </>
      ) : (
        !collapsed && (
          <>
            <Stub line={tone.line} />
            <Children line={tone.line}>
              {branch.rows.map((exam) => (
                <AssessmentBranch
                  key={exam.id}
                  exam={exam}
                  tone={tone}
                  narrowed={narrowed}
                  active={openExamId === exam.id}
                  onOpen={() => onOpen(exam.id)}
                  subjects={subjects[exam.id] ?? []}
                  classNames={exam.classIds.map((id) => classById.get(id) ?? 'Class')}
                />
              ))}
            </Children>
          </>
        )
      )}
    </div>
  );
}

function AssessmentBranch({
  exam,
  tone,
  narrowed,
  active,
  onOpen,
  subjects,
  classNames,
}: {
  exam: ExamListRow;
  tone: Tone;
  narrowed: boolean;
  active: boolean;
  onOpen: () => void;
  subjects: SubjectLeaf[];
  classNames: string[];
}) {
  return (
    <div className="flex items-center">
      <AssessmentNode
        exam={exam}
        tone={tone}
        classNames={classNames}
        narrowed={narrowed}
        active={active}
        onOpen={onOpen}
      />

      {narrowed &&
        (subjects.length === 0 ? (
          <>
            <Stub line={tone.line} />
            {/* Named, and not yet described. The commonest real state of a new
                assessment, and one a tree must be able to draw. */}
            <span className="rounded-lg border border-dashed border-border px-3 py-2 text-xs text-muted-foreground italic">
              No subjects mapped for this class
            </span>
          </>
        ) : (
          <>
            <Stub line={tone.line} />
            <Children line={tone.line}>
              {subjects.map((subject) => (
                <SubjectNode key={subject.key} subject={subject} onOpen={onOpen} />
              ))}
            </Children>
          </>
        ))}
    </div>
  );
}

/**
 * One assessment. A button, not a link.
 *
 * It used to navigate to `/exams/<id>`, which is the right destination for
 * "now do the work" and the wrong one for "what is this?" — the reader is
 * holding a map, and following a link throws the map away. The panel keeps it.
 */
function AssessmentNode({
  exam,
  tone,
  classNames,
  narrowed,
  active,
  onOpen,
}: {
  exam: ExamListRow;
  tone: Tone;
  classNames: string[];
  /** In a one-class tree the class chips say the same thing on every card. */
  narrowed: boolean;
  active: boolean;
  onOpen: () => void;
}) {
  const status = STATUS[exam.status];
  const StatusIcon = status.icon;

  return (
    <button
      type="button"
      onClick={onOpen}
      className={cn(
        'w-72 shrink-0 rounded-xl border-y border-r border-l-[3px] border-card-border bg-card px-3 py-2.5 text-left shadow-[var(--card-shadow)] transition-all hover:-translate-y-px hover:bg-surface/50 hover:shadow-[var(--card-shadow-hover)]',
        status.rail,
        active && 'ring-2 ring-primary/40',
      )}
    >
      <div className="flex items-start gap-2">
        {exam.sortOrder > 0 && (
          <span
            className={cn(
              'flex size-6 shrink-0 items-center justify-center rounded-md text-[11px] font-semibold tabular-nums',
              tone.chip,
            )}
            title={`Number ${exam.sortOrder} within ${exam.termName}`}
          >
            {exam.sortOrder}
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm leading-tight font-semibold">{exam.name}</span>
            {exam.code && (
              <span className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                {exam.code}
              </span>
            )}
          </span>
          <span className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-muted-foreground">
            <span className="inline-flex items-center gap-1">
              <CalendarDays className="size-3" aria-hidden />
              {exam.startsOn ? formatDate(exam.startsOn, 'd MMM') : 'No dates'}
            </span>
            <span className="inline-flex items-center gap-1">
              <Percent className="size-3" aria-hidden />
              {exam.weightage}%
            </span>
            <span className="inline-flex items-center gap-1">
              <Hash className="size-3" aria-hidden />
              {exam.marks} mark{exam.marks === 1 ? '' : 's'}
            </span>
          </span>
        </span>

        <span
          className={cn(
            'flex size-6 shrink-0 items-center justify-center rounded-full ring-1 ring-inset',
            status.tone,
          )}
          title={`${status.label} — ${status.hint}`}
        >
          <StatusIcon className="size-3" aria-hidden />
        </span>
      </div>

      {/* In a one-class tree the class chips would say the same thing on every
          card, so the strip is dropped — and with it the border, or an
          assessment with no stated kind would carry an empty ruled band. */}
      <div
        className={cn(
          'mt-2 flex-wrap items-center gap-1.5 border-t border-border pt-2',
          narrowed && !exam.assessmentType ? 'hidden' : 'flex',
        )}
      >
        {!narrowed && <Users className="size-3 text-muted-foreground" aria-hidden />}
        {narrowed ? null : classNames.length === 0 ? (
          <span className="text-[11px] text-muted-foreground italic">No classes mapped yet</span>
        ) : (
          <>
            {classNames.slice(0, 4).map((name) => (
              <span
                key={name}
                className="rounded-full border border-indigo-200 bg-indigo-50 px-1.5 py-0.5 text-[10px] font-medium text-indigo-700 dark:border-indigo-500/30 dark:bg-indigo-500/15 dark:text-indigo-200"
              >
                {name}
              </span>
            ))}
            {classNames.length > 4 && (
              <span className="text-[10px] text-muted-foreground">+{classNames.length - 4}</span>
            )}
          </>
        )}
        {exam.assessmentType && (
          <span
            className={cn(
              'ml-auto rounded-full px-1.5 py-0.5 text-[10px] font-medium',
              exam.assessmentType === 'summative'
                ? 'bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200'
                : 'bg-teal-100 text-teal-700 dark:bg-teal-500/20 dark:text-teal-200',
            )}
          >
            {EXAM_ASSESSMENT_TYPE_LABELS[exam.assessmentType]}
          </span>
        )}
      </div>
    </button>
  );
}

/**
 * One subject, and the rubric it is marked against — read only.
 *
 * `Total only` and `Split` are the same shape underneath — a split subject is
 * one with several columns — so the node draws the columns it has and says what
 * the subject comes to. A subject known only from its marks has no columns to
 * draw and says where its total came from instead, because "out of 25, and we
 * cannot tell you how it is built" is a different fact from "out of 25 in one
 * piece".
 */
function SubjectNode({ subject, onOpen }: { subject: SubjectLeaf; onOpen: () => void }) {
  const mode = subject.entryMode as ExamEntryMode | null;

  return (
    <button
      type="button"
      onClick={onOpen}
      title="Open the assessment's panel to change this"
      className="w-64 shrink-0 rounded-xl border border-card-border bg-card px-3 py-2.5 text-left shadow-[var(--card-shadow)] transition-all hover:-translate-y-px hover:bg-surface/50 hover:shadow-[var(--card-shadow-hover)]"
    >
      <div className="flex items-start gap-2">
        <span
          className="flex size-6 shrink-0 items-center justify-center rounded-md bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200"
          aria-hidden
        >
          <BookOpen className="size-3.5" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-1.5">
            <span className="text-sm leading-tight font-semibold">{subject.name}</span>
            {subject.code && (
              <span className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                {subject.code}
              </span>
            )}
          </span>
          <span className="mt-0.5 block text-[11px] text-muted-foreground">
            {subject.outOf === null ? 'No total set' : `out of ${subject.outOf}`}
            {subject.passMarks !== null && ` · pass ${subject.passMarks}`}
            {mode && ` · ${EXAM_ENTRY_MODE_LABELS[mode] ?? mode}`}
          </span>
          <span className="mt-0.5 block text-[11px] text-muted-foreground">
            {subject.markCount > 0 ? (
              <span className="font-medium text-foreground">
                {subject.markCount} mark{subject.markCount === 1 ? '' : 's'} entered
              </span>
            ) : (
              'No marks entered'
            )}
          </span>
        </span>
      </div>

      {subject.columns.length > 0 ? (
        <div className="mt-2 flex flex-wrap gap-1 border-t border-border pt-2">
          {subject.columns.map((column, index) => (
            <span
              key={`${column.name}:${index}`}
              className="rounded border border-border bg-surface/60 px-1.5 py-0.5 text-[10px] text-muted-foreground"
              title={
                column.convertsTo === null
                  ? `${column.name} — out of ${column.maxMarks}`
                  : `${column.name} — out of ${column.maxMarks}, counted as ${column.convertsTo}`
              }
            >
              {column.name}{' '}
              <span className="font-medium text-foreground tabular-nums">/{column.maxMarks}</span>
              {column.convertsTo !== null && column.convertsTo !== column.maxMarks && (
                <span className="tabular-nums"> → {column.convertsTo}</span>
              )}
            </span>
          ))}
        </div>
      ) : (
        <p className="mt-2 border-t border-border pt-2 text-[10px] text-muted-foreground">
          {subject.source === 'marks'
            ? 'One whole paper — known from its marks, not from a structure.'
            : 'No columns drawn yet.'}
        </p>
      )}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* The side panel                                                             */
/* -------------------------------------------------------------------------- */

/**
 * One assessment's details, and what the chosen class is examined on under it.
 *
 * ── Why the editing is here and not on the structure screen ───────────────
 * `/exams/[id]/edit` edits ONE assessment's subjects for ONE class, and it is
 * the right screen for building a structure: a table with every column of every
 * subject open at once. The work this panel is for is the other kind — "LKG is
 * being graded on the wrong scale in the Half Yearly", noticed while reading
 * the year. Sending that person to a different screen loses the place they
 * found it from, and they came back to the tree to check anyway.
 *
 * So the panel offers exactly the changes that do not need the table: the
 * grading, the pass mark, whether it counts, and where it sits. Columns are
 * listed and not edited — a column carries marks, and changing what a paper is
 * out of is the structure editor's job precisely because it needs the whole
 * subject on screen.
 */
function AssessmentPanel({
  exam,
  onClose,
  classId,
  className,
  classNames,
  subjects,
  unmapped,
  scales,
  terms,
  siblings,
  canEdit,
  canApprove,
}: {
  exam: ExamListRow | null;
  onClose: () => void;
  classId: string;
  className: string;
  classNames: string[];
  subjects: SubjectLeaf[];
  unmapped: UnmappedSubject[];
  scales: Scale[];
  terms: ExamTerm[];
  /**
   * Every OTHER assessment of the session — enough of each to state the two
   * rules early: names are unique per session, and numbers are unique per term.
   */
  siblings: { name: string; termId: string; sortOrder: number }[];
  canEdit: boolean;
  canApprove: boolean;
}) {
  if (!exam) return null;

  const status = STATUS[exam.status];
  const StatusIcon = status.icon;
  /**
   * A closed assessment is genuinely not editable — 0327 makes the database
   * refuse it — so the panel says so rather than drawing controls whose every
   * save would be rejected.
   */
  const frozen = exam.status === 'locked' || exam.status === 'published';
  const editable = canEdit && !frozen;
  const mapped = subjects.filter((subject) => subject.mapId !== null);

  return (
    <Sheet
      open
      onOpenChange={(next) => {
        if (!next) onClose();
      }}
    >
      {/* `sm:max-w-2xl`, not a bare `max-w-2xl`: SheetContent's own base class
          is `sm:max-w-sm`, and an unprefixed utility loses to it at every width
          above the `sm` breakpoint — the panel silently renders at 384px. */}
      <SheetContent side="right" className="w-full gap-0 overflow-y-auto p-0 sm:max-w-3xl">
        {/* The crown, as on every other card in this module — the panel is a
            surface of the same family, not a dialog from somewhere else. */}
        <div
          className={cn('h-[3px] w-full shrink-0 bg-gradient-to-r', PANEL_CROWN[exam.status])}
          aria-hidden
        />
        <SheetHeader
          className={cn('border-b border-border px-5 py-4', frozen && 'bg-surface/50')}
        >
          <div className="flex flex-wrap items-center gap-2 pr-8">
            <SheetTitle className="text-lg">{exam.name}</SheetTitle>
            {exam.code && (
              <span className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px] text-muted-foreground">
                {exam.code}
              </span>
            )}
            <span
              className={cn(
                'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium ring-1 ring-inset',
                status.tone,
              )}
            >
              <StatusIcon className="size-3.5" aria-hidden />
              {status.label}
            </span>
          </div>
          <SheetDescription>{status.hint}</SheetDescription>
        </SheetHeader>

        {/* ------------------------------------------------------- The facts */}
        <AssessmentDetails
          key={exam.id}
          exam={exam}
          terms={terms}
          siblings={siblings}
          classNames={classNames}
          className={className}
          editable={editable}
        />

        <div className="flex flex-wrap items-center gap-2 border-b border-border px-5 py-3">
          {/* The one door that stays a door. Keying a class's marks is a grid of
              thirty rows — it is not a thing a 768px panel can hold, and it is
              the next piece of WORK rather than a correction to this one. */}
          <Button asChild size="sm" variant="outline">
            <Link href={`/exams/${exam.id}`}>
              <FileText className="size-4" aria-hidden />
              {exam.status === 'open' ? 'Enter marks' : 'View marks'}
            </Link>
          </Button>

          {canApprove &&
            (NEXT_STAGE[exam.status] ?? []).map((step) => (
              <StageButton
                key={step.to}
                examId={exam.id}
                to={step.to}
                label={step.label}
                destructive={step.to === 'open' && exam.status !== 'draft'}
              />
            ))}
        </div>

        {/* ---------------------------------------------------- The subjects */}
        <div className="px-5 py-4">
          <h3 className="text-sm font-semibold">
            {classId ? `What ${className} is examined on` : 'Subjects'}
          </h3>

          {!classId ? (
            <p className="mt-2 rounded-lg border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
              A subject is examined for one class at a time, so there is no single answer across
              the {classNames.length} class{classNames.length === 1 ? '' : 'es'} above. Name a class
              in the picker and this panel will list what it sits, and let you change it.
            </p>
          ) : (
            <>
              {frozen && (
                <p className="mt-2 flex items-start gap-1.5 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2 text-xs text-warning-strong">
                  <Lock className="mt-0.5 size-3.5 shrink-0" aria-hidden />
                  This assessment is {exam.status}, so its setup is frozen. Re-open it for marks to
                  change anything.
                </p>
              )}

              <div className="mt-3 space-y-2">
                {subjects.length === 0 ? (
                  <p className="rounded-lg border border-dashed border-border px-3 py-3 text-xs text-muted-foreground">
                    Nothing is mapped for {className} yet.
                  </p>
                ) : (
                  subjects.map((subject) => (
                    <SubjectRow
                      key={subject.key}
                      subject={subject}
                      scales={scales}
                      editable={editable}
                      siblings={mapped}
                    />
                  ))
                )}
              </div>

              {editable && unmapped.length > 0 && (
                <AddSubjects examId={exam.id} unmapped={unmapped} className={className} />
              )}
            </>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}

/** What each stage lets somebody do next — the list screen's own ladder. */
const NEXT_STAGE: Record<ExamStatus, { to: ExamStatus; label: string }[]> = {
  draft: [{ to: 'open', label: 'Open for marks' }],
  open: [{ to: 'locked', label: 'Close entry' }],
  locked: [
    { to: 'published', label: 'Publish results' },
    { to: 'open', label: 'Re-open entry' },
  ],
  published: [{ to: 'open', label: 'Re-open entry' }],
};

function StageButton({
  examId,
  to,
  label,
  destructive,
}: {
  examId: string;
  to: ExamStatus;
  label: string;
  destructive?: boolean;
}) {
  const router = useRouter();
  const [pending, startAction] = useTransition();

  return (
    <Button
      size="sm"
      variant={destructive ? 'ghost' : 'secondary'}
      disabled={pending}
      onClick={() =>
        startAction(() =>
          void (async () => {
            if (toastResult(await setExamStatus({ id: examId, status: to }), `${label} — done.`)) {
              router.refresh();
            }
          })(),
        )
      }
    >
      {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
      {label}
    </Button>
  );
}

/**
 * What the assessment IS, edited where it is read.
 *
 * ── Why this is not a link to the setup screen ───────────────────────────
 * It was, and the link was the whole problem: somebody reading the year
 * notices the Half Yearly is filed under the wrong term, and fixing it costs
 * them the map they found it from. The same eight answers the create screen
 * asked for are asked here, and `updateAssessmentBasics` — written for exactly
 * this and unused until now — takes them.
 *
 * The three fields NOT drawn here (the remark voices, and 0341's two defaults)
 * are still posted, untouched, because that action writes the whole row. Drop
 * them from the payload and a corrected spelling silently resets which
 * teachers get asked for a remark.
 */
function AssessmentDetails({
  exam,
  terms,
  siblings,
  classNames,
  className,
  editable,
}: {
  exam: ExamListRow;
  terms: ExamTerm[];
  siblings: { name: string; termId: string; sortOrder: number }[];
  classNames: string[];
  className: string;
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, startAction] = useTransition();

  const [name, setName] = useState(exam.name);
  const [code, setCode] = useState(exam.code ?? '');
  const [termId, setTermId] = useState(exam.termId);
  const [kind, setKind] = useState(exam.assessmentType ?? '');
  const [sortOrder, setSortOrder] = useState(exam.sortOrder ? String(exam.sortOrder) : '');
  const [startsOn, setStartsOn] = useState(exam.startsOn ?? '');
  const [endsOn, setEndsOn] = useState(exam.endsOn ?? '');
  const [weightage, setWeightage] = useState(String(exam.weightage));
  const [remarkTypes, setRemarkTypes] = useState<string[]>(exam.remarkTypes);

  const term = terms.find((row) => row.id === termId) ?? null;
  const trimmed = name.trim();
  const weight = Number(weightage);
  const typedOrder = sortOrder.trim();
  const order = Number(typedOrder);
  /** The number is unique per TERM, so a move to another term re-checks it. */
  const numberClash = siblings.find((row) => row.termId === termId && row.sortOrder === order);

  /* The same rules the create screen states, restated here — a name is unique
     per session, a number is unique per term and cannot be blank (`mark-ref`
     builds its key from it), a weightage is a per cent, and an assessment
     cannot fall outside the term it is filed under. */
  const problem =
    trimmed.length < 2
      ? 'An assessment needs a name of two characters or more.'
      : siblings.some((other) => other.name.toLowerCase() === trimmed.toLowerCase())
        ? 'Another assessment this session already has that name.'
        : /\s/.test(code)
          ? 'A code cannot contain spaces.'
          : typedOrder === ''
            ? 'Give it a number within the term — marks are fetched by it.'
            : !Number.isInteger(order) || order < 1 || order > 999
              ? 'Use a whole number between 1 and 999.'
              : numberClash
                ? `${order} is already “${numberClash.name}”. Two assessments in one term cannot share a number.`
                : weightage.trim() === '' || Number.isNaN(weight) || weight < 0 || weight > 100
                  ? 'The weightage is a per cent: 0 to 100.'
                  : startsOn && endsOn && endsOn < startsOn
                    ? 'It cannot end before it starts.'
                    : term?.startDate && startsOn && startsOn < term.startDate
                      ? `${term.name} does not start until ${formatDate(term.startDate)}.`
                      : term?.endDate && endsOn && endsOn > term.endDate
                        ? `${term.name} is over by ${formatDate(term.endDate)}.`
                        : null;

  const dirty =
    trimmed !== exam.name ||
    code.trim() !== (exam.code ?? '') ||
    termId !== exam.termId ||
    kind !== (exam.assessmentType ?? '') ||
    (Number(sortOrder) || 0) !== exam.sortOrder ||
    startsOn !== (exam.startsOn ?? '') ||
    endsOn !== (exam.endsOn ?? '') ||
    weight !== exam.weightage ||
    remarkTypes.join(',') !== exam.remarkTypes.join(',');

  return (
    <div className="border-b border-border px-5 py-4">
      <SectionLabel>Its details</SectionLabel>

      <div className="mt-2.5 grid gap-2.5 sm:grid-cols-3">
        <EditField label="Name" className="sm:col-span-2">
          <input
            value={name}
            maxLength={80}
            disabled={!editable}
            onChange={(event) => setName(event.target.value)}
            className={cn(FIELD, 'h-8 font-medium')}
          />
        </EditField>
        <EditField label="Short code">
          <input
            value={code}
            maxLength={20}
            disabled={!editable}
            onChange={(event) => setCode(event.target.value)}
            className={cn(FIELD, 'h-8')}
          />
        </EditField>

        <EditField label="Term">
          <select
            value={termId}
            disabled={!editable}
            onChange={(event) => setTermId(event.target.value)}
            className={cn(FIELD, 'h-8')}
          >
            {/* The term it currently sits in is always offered, even if the
                school has closed it — dropping it would leave the picker blank
                and hide where the assessment actually is. */}
            {terms
              .filter((row) => row.isActive || row.id === exam.termId)
              .map((row) => (
                <option key={row.id} value={row.id}>
                  {row.name}
                  {row.isActive ? '' : ' — closed'}
                </option>
              ))}
          </select>
        </EditField>
        <EditField label="Kind">
          <select
            value={kind}
            disabled={!editable}
            onChange={(event) => setKind(event.target.value)}
            className={cn(FIELD, 'h-8')}
          >
            <option value="">Not stated</option>
            {EXAM_ASSESSMENT_TYPES.map((key) => (
              <option key={key} value={key}>
                {EXAM_ASSESSMENT_TYPE_LABELS[key]}
              </option>
            ))}
          </select>
        </EditField>
        <EditField label="Number in the term" required>
          <input
            value={sortOrder}
            inputMode="numeric"
            placeholder="1"
            disabled={!editable}
            onChange={(event) => setSortOrder(event.target.value.replace(/[^0-9]/g, ''))}
            className={cn(FIELD, 'h-8 tabular-nums')}
          />
        </EditField>

        <EditField label="Starts on">
          <input
            type="date"
            value={startsOn}
            min={term?.startDate ?? undefined}
            max={term?.endDate ?? undefined}
            disabled={!editable}
            onChange={(event) => setStartsOn(event.target.value)}
            className={cn(FIELD, 'h-8')}
          />
        </EditField>
        <EditField label="Ends on">
          <input
            type="date"
            value={endsOn}
            min={startsOn || term?.startDate || undefined}
            max={term?.endDate ?? undefined}
            disabled={!editable}
            onChange={(event) => setEndsOn(event.target.value)}
            className={cn(FIELD, 'h-8')}
          />
        </EditField>
        <EditField label="Weightage %">
          <input
            value={weightage}
            inputMode="numeric"
            disabled={!editable}
            onChange={(event) => setWeightage(event.target.value.replace(/[^0-9.]/g, ''))}
            className={cn(FIELD, 'h-8 tabular-nums')}
          />
        </EditField>
      </div>

      <div className="mt-3">
        <SectionLabel>Whose remarks the card carries</SectionLabel>
        <div className="mt-1.5 flex flex-wrap gap-1.5">
          {WIZARD_REMARK_TYPES.map((key) => {
            const on = remarkTypes.includes(key);
            return (
              <button
                key={key}
                type="button"
                disabled={!editable}
                onClick={() =>
                  setRemarkTypes((was) =>
                    was.includes(key) ? was.filter((other) => other !== key) : [...was, key],
                  )
                }
                className={cn(
                  'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-[11px] transition-colors disabled:opacity-60',
                  on
                    ? 'border-primary bg-primary/10 font-medium text-primary'
                    : 'border-border text-muted-foreground hover:bg-surface',
                )}
              >
                {on && <Check className="size-3" aria-hidden />}
                {EXAM_REMARK_TYPE_LABELS[key]}
              </button>
            );
          })}
        </div>
      </div>

      {/* Read-only, because neither is this form's to set: marks are keyed on
          the entry grid, and a class arrives by being given a subject. */}
      <dl className="mt-3 flex flex-wrap gap-x-6 gap-y-2 border-t border-border pt-3">
        <Fact label="Marks entered">
          {exam.marks} in {exam.subjectsEntered} subject{exam.subjectsEntered === 1 ? '' : 's'}
        </Fact>
        <Fact label="Classes">
          {classNames.length === 0 ? (
            <span className="italic">None mapped yet</span>
          ) : (
            <span className="flex flex-wrap gap-1">
              {classNames.map((name) => (
                <span
                  key={name}
                  className={cn(
                    'rounded-full border px-2 py-0.5 text-[11px] font-medium',
                    name === className
                      ? 'border-indigo-300 bg-indigo-100 text-indigo-800 dark:border-indigo-500/40 dark:bg-indigo-500/20 dark:text-indigo-100'
                      : 'border-border bg-surface/60 text-muted-foreground',
                  )}
                >
                  {name}
                </span>
              ))}
            </span>
          )}
        </Fact>
      </dl>

      {editable && (
        <div className="mt-3 flex flex-wrap items-center gap-3">
          {problem ? (
            <p className="text-[11px] font-medium text-destructive">{problem}</p>
          ) : (
            dirty && <p className="text-[11px] text-muted-foreground">Unsaved changes.</p>
          )}
          <Button
            size="sm"
            disabled={pending || !dirty || Boolean(problem)}
            className="ml-auto h-8 px-3 text-xs"
            onClick={() =>
              startAction(() =>
                void (async () => {
                  const done = toastResult(
                    await updateAssessmentBasics({
                      exam_id: exam.id,
                      basics: {
                        name: trimmed,
                        code: code.trim(),
                        term_id: termId,
                        assessment_type: kind || null,
                        sort_order: sortOrder,
                        starts_on: startsOn,
                        ends_on: endsOn,
                        weightage: weight,
                      },
                      remark_types: remarkTypes,
                      // Not drawn, and posted back exactly as they were — see
                      // this component's note.
                      open_for_marks: exam.status !== 'draft',
                      default_entry_mode: exam.defaultEntryMode ?? 'marks',
                      default_grade_scale_id: exam.defaultGradeScaleId ?? '',
                    }),
                    'Saved.',
                  );
                  if (done) router.refresh();
                })(),
              )
            }
          >
            {pending && <Loader2 className="size-3 animate-spin" aria-hidden />}
            Save details
          </Button>
        </div>
      )}
    </div>
  );
}

function Fact({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('min-w-0', className)}>
      <dt className="text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className="mt-0.5 text-xs">{children}</dd>
    </div>
  );
}

/** One editable subject row inside the panel. */
/**
 * One subject inside the panel: its rule, and — folded out — its columns.
 *
 * ── Why the columns are editable here ────────────────────────────────────
 * The first cut sent anybody who wanted to change a column to
 * `/exams/[id]/edit`, on the argument that a column carries marks and needs the
 * whole subject on screen. That argument holds for BUILDING a structure and
 * not for the thing people actually arrive wanting: "Written is out of 80 and
 * it should be 70". Making that a three-screen trip is what stops it being
 * done. So the columns are here, one row each, with the two guards the
 * database enforces made visible — a marked column cannot be deleted (0327),
 * and a serial number is unique among siblings (0194).
 */
function SubjectRow({
  subject,
  scales,
  editable,
  siblings,
}: {
  subject: SubjectLeaf;
  scales: Scale[];
  editable: boolean;
  /** The mapped subjects of this assessment, in order — reordering needs them. */
  siblings: SubjectLeaf[];
}) {
  const router = useRouter();
  const [pending, startAction] = useTransition();
  const [open, setOpen] = useState(false);

  const [mode, setMode] = useState<ExamEntryMode>((subject.entryMode as ExamEntryMode) ?? 'marks');
  const [scaleId, setScaleId] = useState(subject.gradeScaleId ?? '');
  const [passMarks, setPassMarks] = useState(
    subject.passMarks === null ? '' : String(subject.passMarks),
  );
  const [countsToTotal, setCountsToTotal] = useState(subject.countsToTotal);

  const marked = subject.markCount > 0;
  const index = siblings.findIndex((row) => row.key === subject.key);

  /**
   * 0192's CHECK, said before the save rather than after it: a grade that was
   * typed has no numerator and no denominator, so a subject built out of them
   * cannot move a percentage.
   */
  const problem =
    !isNumeric(mode) && countsToTotal
      ? 'A subject entered as a grade has no marks to add to the total.'
      : passMarks !== '' && Number.isNaN(Number(passMarks))
        ? 'The pass mark has to be a number.'
        : null;

  const dirty =
    mode !== ((subject.entryMode as ExamEntryMode) ?? 'marks') ||
    scaleId !== (subject.gradeScaleId ?? '') ||
    passMarks !== (subject.passMarks === null ? '' : String(subject.passMarks)) ||
    countsToTotal !== subject.countsToTotal;

  const run = (work: () => Promise<unknown>) => startAction(() => void work());

  function save() {
    if (!subject.mapId || problem) return;
    run(async () => {
      const done = toastResult(
        await updateSubjectMap(subject.mapId!, {
          // The whole rule goes back, not just the boxes above — see
          // `SubjectLeaf.calcMethod`.
          calc_method: subject.calcMethod,
          best_of_n: subject.bestOfN,
          custom_formula: subject.customFormula ?? '',
          custom_out_of: subject.customOutOf,
          grade_scale_id: scaleId,
          pass_marks: passMarks,
          counts_to_total: countsToTotal,
          entry_mode: mode,
        }),
        `${subject.name} saved.`,
      );
      if (done) router.refresh();
    });
  }

  function move(direction: -1 | 1) {
    const next = [...siblings];
    const target = index + direction;
    if (index < 0 || target < 0 || target >= next.length) return;
    [next[index], next[target]] = [next[target], next[index]];
    run(async () => {
      const done = toastResult(
        await reorderSubjectMaps(next.map((row) => row.mapId!).filter(Boolean)),
        'Order saved.',
      );
      if (done) router.refresh();
    });
  }

  function remove() {
    if (!subject.mapId || marked) return;
    run(async () => {
      const done = toastResult(await removeSubjectMap(subject.mapId!), `${subject.name} removed.`);
      if (done) router.refresh();
    });
  }

  return (
    <div
      className={cn(
        'overflow-hidden rounded-xl border bg-card shadow-[var(--card-shadow)] transition-shadow',
        open ? 'border-primary/40 shadow-[var(--card-shadow-hover)]' : 'border-card-border',
      )}
    >
      <div className="flex flex-wrap items-start gap-2 px-3 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((was) => !was)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-start gap-2.5 text-left"
        >
          <span
            className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-indigo-100 text-indigo-700 dark:bg-indigo-500/20 dark:text-indigo-200"
            aria-hidden
          >
            <BookOpen className="size-3.5" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="flex flex-wrap items-center gap-1.5">
              <span className="text-sm font-semibold">{subject.name}</span>
              {subject.code && (
                <span className="rounded bg-muted px-1 py-0.5 font-mono text-[10px] text-muted-foreground">
                  {subject.code}
                </span>
              )}
              <span
                className={cn(
                  'rounded-full px-1.5 py-0.5 text-[10px] font-medium',
                  marked
                    ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200'
                    : 'bg-muted text-muted-foreground',
                )}
              >
                {marked
                  ? `${subject.markCount} mark${subject.markCount === 1 ? '' : 's'}`
                  : 'No marks'}
              </span>
            </span>
            <span className="mt-0.5 block text-[11px] text-muted-foreground">
              {subject.outOf === null ? 'No total set' : `out of ${subject.outOf}`}
              {subject.passMarks !== null && ` · pass ${subject.passMarks}`}
              {subject.entryMode &&
                ` · ${EXAM_ENTRY_MODE_LABELS[subject.entryMode as ExamEntryMode] ?? subject.entryMode}`}
              {` · ${subject.columns.length} column${subject.columns.length === 1 ? '' : 's'}`}
            </span>
            <RubricBar columns={subject.columns} />
          </span>
          {open ? (
            <ChevronUp className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          ) : (
            <ChevronDown className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
          )}
        </button>

        {editable && subject.mapId && (
          <div className="flex shrink-0 items-center gap-1">
            <Button
              size="sm"
              variant="ghost"
              disabled={pending || index <= 0}
              onClick={() => move(-1)}
              title="Move it earlier in the sequence"
              className="size-7 p-0"
            >
              <ChevronUp className="size-3.5" aria-hidden />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={pending || index < 0 || index >= siblings.length - 1}
              onClick={() => move(1)}
              title="Move it later in the sequence"
              className="size-7 p-0"
            >
              <ChevronDown className="size-3.5" aria-hidden />
            </Button>
            {/* 0327 makes the database refuse to delete a marked subject, so
                the button is offered disabled with the reason on it — a screen
                whose buttons fail is worse than one that explains why. */}
            <Button
              size="sm"
              variant="ghost"
              disabled={pending || marked}
              onClick={remove}
              title={
                marked
                  ? `${subject.markCount} mark(s) already entered — clear them before removing it`
                  : 'Remove this subject from the assessment'
              }
              className="size-7 p-0 text-destructive hover:text-destructive"
            >
              <Trash2 className="size-3.5" aria-hidden />
            </Button>
          </div>
        )}
      </div>

      {open &&
        (subject.source === 'marks' ? (
          <p className="border-t border-border bg-surface/40 px-3 py-3 text-[11px] text-muted-foreground">
            Known only from its marks — there is no structure row behind it, so there is nothing
            here to change. Build it on the assessment&apos;s own setup screen if it should have
            columns.
          </p>
        ) : (
          <div className="border-t border-border bg-surface/40">
            {editable && (
              <div className="px-3 py-3">
                <SectionLabel>How it is marked</SectionLabel>
                <div className="mt-2 grid gap-2 sm:grid-cols-3 2xl:grid-fill-3">
                  <EditField label="Entered as">
                    <select
                      value={mode}
                      onChange={(event) => setMode(event.target.value as ExamEntryMode)}
                      className={FIELD}
                    >
                      {EXAM_ENTRY_MODES.map((key) => (
                        <option key={key} value={key}>
                          {EXAM_ENTRY_MODE_LABELS[key]}
                        </option>
                      ))}
                    </select>
                  </EditField>

                  <EditField label="Graded on">
                    <select
                      value={scaleId}
                      onChange={(event) => setScaleId(event.target.value)}
                      className={FIELD}
                    >
                      <option value="">Inherit the rule above</option>
                      {scales.map((row) => (
                        <option key={row.id} value={row.id}>
                          {row.name}
                          {row.isDefault ? ' · school default' : ''}
                        </option>
                      ))}
                    </select>
                  </EditField>

                  <EditField label="Pass mark">
                    <input
                      value={passMarks}
                      inputMode="numeric"
                      placeholder="Follows the assessment"
                      onChange={(event) => setPassMarks(event.target.value.replace(/[^0-9.]/g, ''))}
                      className={cn(FIELD, 'tabular-nums')}
                    />
                  </EditField>
                </div>

                <div className="mt-2 flex flex-wrap items-center gap-3">
                  {/* A bare input, not the Radix checkbox: one inside a <label>
                      loops the click and freezes the page. */}
                  <label className="flex cursor-pointer items-center gap-2 text-[11px] text-muted-foreground">
                    <input
                      type="checkbox"
                      checked={countsToTotal}
                      onChange={(event) => setCountsToTotal(event.target.checked)}
                      className="size-3.5 accent-[var(--color-primary)]"
                    />
                    Counts towards the total
                  </label>

                  <Button
                    size="sm"
                    disabled={pending || !dirty || Boolean(problem)}
                    onClick={save}
                    className="ml-auto h-7 px-3 text-xs"
                  >
                    {pending && <Loader2 className="size-3 animate-spin" aria-hidden />}
                    Save
                  </Button>
                </div>

                {problem && (
                  <p className="mt-1.5 text-[11px] font-medium text-destructive">{problem}</p>
                )}
              </div>
            )}

            {/* --------------------------------------------------- Columns */}
            <div className="border-t border-border px-3 py-3">
              <SectionLabel>
                Columns
                <span className="ml-1.5 font-normal normal-case opacity-70">
                  what the paper is actually made of
                </span>
              </SectionLabel>

              <div className="mt-2 space-y-1.5">
                {subject.columns.length === 0 ? (
                  <p className="rounded-md border border-dashed border-border px-2.5 py-2 text-[11px] text-muted-foreground">
                    No columns yet. A subject with one column is a whole paper; several make a
                    split.
                  </p>
                ) : (
                  subject.columns.map((column) => (
                    <ColumnRow
                      key={column.id}
                      column={column}
                      subjectMapId={subject.mapId!}
                      editable={editable}
                    />
                  ))
                )}
              </div>

              {editable && subject.mapId && (
                <AddColumn
                  subjectMapId={subject.mapId}
                  nextSerial={
                    subject.columns.reduce((high, column) => Math.max(high, column.serialNo), 0) + 1
                  }
                />
              )}
            </div>
          </div>
        ))}
    </div>
  );
}

/**
 * The rubric as area rather than as a list.
 *
 * "Written /80, Internal /20" is read; a bar whose first segment is four times
 * the second is seen. It is the one thing about a split subject somebody wants
 * at a glance — which piece the mark actually rides on.
 */
function RubricBar({ columns }: { columns: SubjectColumn[] }) {
  if (columns.length < 2) return null;
  const total = columns.reduce((sum, column) => sum + (column.convertsTo ?? column.maxMarks), 0);
  if (total <= 0) return null;

  return (
    <span className="mt-1.5 flex h-1.5 w-full max-w-[16rem] overflow-hidden rounded-full bg-muted">
      {columns.map((column, index) => (
        <span
          key={column.id}
          title={`${column.name} — ${column.convertsTo ?? column.maxMarks} of ${total}`}
          className={cn(
            'h-full',
            RUBRIC_SEGMENTS[index % RUBRIC_SEGMENTS.length],
            index > 0 && 'border-l border-card',
          )}
          style={{ width: `${((column.convertsTo ?? column.maxMarks) / total) * 100}%` }}
        />
      ))}
    </span>
  );
}

const RUBRIC_SEGMENTS = [
  'bg-indigo-400 dark:bg-indigo-400/70',
  'bg-sky-400 dark:bg-sky-400/70',
  'bg-violet-400 dark:bg-violet-400/70',
  'bg-teal-400 dark:bg-teal-400/70',
  'bg-amber-400 dark:bg-amber-400/70',
];

/** One column of a subject — 0194's `exam_activities` row, edited in place. */
function ColumnRow({
  column,
  subjectMapId,
  editable,
}: {
  column: SubjectColumn;
  subjectMapId: string;
  editable: boolean;
}) {
  const router = useRouter();
  const [pending, startAction] = useTransition();

  const [name, setName] = useState(column.name);
  const [maxMarks, setMaxMarks] = useState(String(column.maxMarks));
  const [convertsTo, setConvertsTo] = useState(
    column.convertsTo === null ? '' : String(column.convertsTo),
  );
  const [minPass, setMinPass] = useState(
    column.minPassMarks === null ? '' : String(column.minPassMarks),
  );
  const [calcIncluded, setCalcIncluded] = useState(column.calcIncluded);

  const marked = column.markCount > 0;
  const max = Number(maxMarks);

  const problem =
    name.trim().length === 0
      ? 'Name the column.'
      : maxMarks === '' || Number.isNaN(max) || max <= 0
        ? 'A column needs a maximum above nought.'
        : minPass !== '' && Number(minPass) > max
          ? 'The pass mark cannot be above the maximum.'
          : null;

  const dirty =
    name !== column.name ||
    maxMarks !== String(column.maxMarks) ||
    convertsTo !== (column.convertsTo === null ? '' : String(column.convertsTo)) ||
    minPass !== (column.minPassMarks === null ? '' : String(column.minPassMarks)) ||
    calcIncluded !== column.calcIncluded;

  const run = (work: () => Promise<unknown>) => startAction(() => void work());

  return (
    <div className="rounded-lg border border-border bg-card px-2.5 py-2">
      <div className="flex items-center gap-2">
        <span
          className="flex size-5 shrink-0 items-center justify-center rounded bg-muted text-[10px] font-semibold text-muted-foreground tabular-nums"
          title={`Column ${column.serialNo}`}
        >
          {column.serialNo}
        </span>
        <input
          value={name}
          maxLength={60}
          disabled={!editable}
          onChange={(event) => setName(event.target.value)}
          className={cn(FIELD, 'h-7 flex-1 font-medium')}
        />
        <span
          className={cn(
            'shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium',
            marked
              ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200'
              : 'bg-muted text-muted-foreground',
          )}
        >
          {marked ? `${column.markCount}` : '0'} marks
        </span>

        {editable && (
          <>
            <Button
              size="sm"
              disabled={pending || !dirty || Boolean(problem)}
              className="h-7 shrink-0 px-2 text-[11px]"
              onClick={() =>
                run(async () => {
                  const done = toastResult(
                    await saveActivity(
                      {
                        subject_map_id: subjectMapId,
                        parent_id: '',
                        name: name.trim(),
                        serial_no: column.serialNo,
                        max_marks: maxMarks,
                        min_pass_marks: minPass,
                        converts_to: convertsTo,
                        grade_scale_id: column.gradeScaleId ?? '',
                        entry_mode: column.entryMode ?? '',
                        calc_included: calcIncluded,
                      },
                      column.id,
                    ),
                    `${name.trim()} saved.`,
                  );
                  if (done) router.refresh();
                })
              }
            >
              {pending && <Loader2 className="size-3 animate-spin" aria-hidden />}
              Save
            </Button>
            {/* 0327, one level down: a column a teacher has keyed into cannot
                be dropped, so the button says why instead of failing. */}
            <Button
              size="sm"
              variant="ghost"
              disabled={pending || marked}
              title={
                marked
                  ? `${column.markCount} mark(s) already entered in this column`
                  : 'Delete this column'
              }
              className="size-7 shrink-0 p-0 text-destructive hover:text-destructive"
              onClick={() =>
                run(async () => {
                  const done = toastResult(await deleteActivity(column.id), `${column.name} deleted.`);
                  if (done) router.refresh();
                })
              }
            >
              <Trash2 className="size-3.5" aria-hidden />
            </Button>
          </>
        )}
      </div>

      <div className="mt-1.5 grid grid-cols-2 gap-2 sm:grid-cols-4">
        <EditField label="Out of">
          <input
            value={maxMarks}
            inputMode="numeric"
            disabled={!editable}
            onChange={(event) => setMaxMarks(event.target.value.replace(/[^0-9.]/g, ''))}
            className={cn(FIELD, 'h-7 tabular-nums')}
          />
        </EditField>
        <EditField label="Counts as">
          <input
            value={convertsTo}
            inputMode="numeric"
            placeholder="itself"
            disabled={!editable}
            onChange={(event) => setConvertsTo(event.target.value.replace(/[^0-9.]/g, ''))}
            className={cn(FIELD, 'h-7 tabular-nums')}
          />
        </EditField>
        <EditField label="Pass">
          <input
            value={minPass}
            inputMode="numeric"
            placeholder="none"
            disabled={!editable}
            onChange={(event) => setMinPass(event.target.value.replace(/[^0-9.]/g, ''))}
            className={cn(FIELD, 'h-7 tabular-nums')}
          />
        </EditField>
        <label className="flex cursor-pointer items-end gap-1.5 pb-1 text-[10px] text-muted-foreground">
          <input
            type="checkbox"
            checked={calcIncluded}
            disabled={!editable}
            onChange={(event) => setCalcIncluded(event.target.checked)}
            className="size-3.5 accent-[var(--color-primary)]"
          />
          Counts in the total
        </label>
      </div>

      {problem && <p className="mt-1 text-[10px] font-medium text-destructive">{problem}</p>}
    </div>
  );
}

/** A new column on a subject that already exists. */
function AddColumn({ subjectMapId, nextSerial }: { subjectMapId: string; nextSerial: number }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [maxMarks, setMaxMarks] = useState('');
  const [pending, startAction] = useTransition();

  const max = Number(maxMarks);
  const ready = name.trim().length > 0 && maxMarks !== '' && !Number.isNaN(max) && max > 0;

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="mt-2 flex w-full items-center justify-center gap-1.5 rounded-lg border border-dashed border-border py-2 text-[11px] text-muted-foreground transition-colors hover:bg-surface"
      >
        <Plus className="size-3.5" aria-hidden />
        Add a column
      </button>
    );
  }

  return (
    <div className="mt-2 rounded-lg border border-primary/40 bg-card px-2.5 py-2">
      <div className="flex flex-wrap items-end gap-2">
        <EditField label="Name" className="min-w-0 flex-1">
          <input
            value={name}
            autoFocus
            maxLength={60}
            placeholder="Written"
            onChange={(event) => setName(event.target.value)}
            className={cn(FIELD, 'h-7')}
          />
        </EditField>
        <EditField label="Out of" className="w-20">
          <input
            value={maxMarks}
            inputMode="numeric"
            placeholder="80"
            onChange={(event) => setMaxMarks(event.target.value.replace(/[^0-9.]/g, ''))}
            className={cn(FIELD, 'h-7 tabular-nums')}
          />
        </EditField>
        <Button
          size="sm"
          disabled={pending || !ready}
          className="h-7 px-2.5 text-[11px]"
          onClick={() =>
            startAction(() =>
              void (async () => {
                const done = toastResult(
                  await saveActivity({
                    subject_map_id: subjectMapId,
                    parent_id: '',
                    name: name.trim(),
                    // 0194's index is unique among siblings, so the next free
                    // number is offered rather than asked for.
                    serial_no: nextSerial,
                    max_marks: maxMarks,
                    min_pass_marks: '',
                    converts_to: '',
                    grade_scale_id: '',
                    entry_mode: '',
                    calc_included: true,
                  }),
                  `${name.trim()} added.`,
                );
                if (!done) return;
                setName('');
                setMaxMarks('');
                setOpen(false);
                router.refresh();
              })(),
            )
          }
        >
          {pending ? (
            <Loader2 className="size-3 animate-spin" aria-hidden />
          ) : (
            <Check className="size-3.5" aria-hidden />
          )}
          Add
        </Button>
        <Button
          size="sm"
          variant="ghost"
          className="h-7 px-2 text-[11px]"
          onClick={() => setOpen(false)}
        >
          Cancel
        </Button>
      </div>
      <p className="mt-1 text-[10px] text-muted-foreground">
        It arrives as column {nextSerial}, counting towards the total and marked out of what you
        type. The rest is editable above.
      </p>
    </div>
  );
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return (
    <p className="text-[10px] font-semibold tracking-wide text-muted-foreground uppercase">
      {children}
    </p>
  );
}

/** What the class takes that this assessment does not yet examine. */
function AddSubjects({
  examId,
  unmapped,
  className,
}: {
  examId: string;
  unmapped: UnmappedSubject[];
  className: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  const [pending, startAction] = useTransition();

  return (
    <div className="mt-3 rounded-lg border border-dashed border-border">
      <button
        type="button"
        onClick={() => setOpen((was) => !was)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs text-muted-foreground transition-colors hover:bg-surface/60"
      >
        <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-muted" aria-hidden>
          <Plus className="size-3.5" />
        </span>
        <span className="flex-1">
          Add a subject
          <span className="ml-1 opacity-70">
            ({unmapped.length} {className} take{unmapped.length === 1 ? 's' : ''} but this does not
            examine)
          </span>
        </span>
        {open ? (
          <ChevronUp className="size-4 shrink-0" aria-hidden />
        ) : (
          <ChevronDown className="size-4 shrink-0" aria-hidden />
        )}
      </button>

      {open && (
        <div className="space-y-2 border-t border-border px-3 py-3">
          <div className="grid max-h-56 gap-1 overflow-y-auto sm:grid-cols-2">
            {unmapped.map((row) => (
              <label
                key={row.allocationId}
                className="flex cursor-pointer items-center gap-2 rounded px-1 py-1 text-xs hover:bg-surface"
              >
                <input
                  type="checkbox"
                  checked={picked.includes(row.allocationId)}
                  onChange={(event) =>
                    setPicked((was) =>
                      event.target.checked
                        ? [...was, row.allocationId]
                        : was.filter((id) => id !== row.allocationId),
                    )
                  }
                  className="size-3.5 accent-[var(--color-primary)]"
                />
                <span className="flex-1">{row.name}</span>
                {row.code && (
                  <span className="font-mono text-[10px] text-muted-foreground">{row.code}</span>
                )}
              </label>
            ))}
          </div>

          <div className="flex items-center gap-3">
            <p className="text-[10px] text-muted-foreground">
              A subject arrives with no columns and nothing to total. Give it its columns on the
              assessment&apos;s setup screen.
            </p>
            <Button
              size="sm"
              disabled={pending || picked.length === 0}
              className="ml-auto h-7 shrink-0 px-3 text-xs"
              onClick={() =>
                startAction(() =>
                  void (async () => {
                    const result = await importSubjects({
                      exam_id: examId,
                      class_subject_ids: picked,
                    });
                    const done = toastResult(
                      result,
                      result.ok ? `${result.data.added} subject(s) added.` : 'Added.',
                    );
                    if (!done) return;
                    setPicked([]);
                    setOpen(false);
                    router.refresh();
                  })(),
                )
              }
            >
              {pending && <Loader2 className="size-3 animate-spin" aria-hidden />}
              Add {picked.length > 0 ? picked.length : ''}
            </Button>
          </div>
        </div>
      )}
    </div>
  );
}

/** One crown per stage, the same four hues the rails and meters carry. */
const PANEL_CROWN: Record<ExamStatus, string> = {
  draft: 'from-slate-400 via-slate-400/60 to-slate-400/5',
  open: 'from-blue-500 via-blue-500/60 to-blue-500/5',
  locked: 'from-amber-500 via-amber-500/60 to-amber-500/5',
  published: 'from-emerald-500 via-emerald-500/60 to-emerald-500/5',
};

const FIELD =
  'h-8 w-full rounded-md border border-input bg-background px-2 text-xs outline-none focus-visible:ring-2 focus-visible:ring-ring/40';

/** The two modes that produce a number, and so may be added up. 0192's CHECK. */
const isNumeric = (mode: ExamEntryMode) => mode === 'marks' || mode === 'marks_and_grade';

function EditField({
  label,
  required,
  className,
  children,
}: {
  label: string;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}) {
  return (
    <label className={cn('block', className)}>
      <span className="mb-1 block text-[10px] font-medium tracking-wide text-muted-foreground uppercase">
        {label}
        {required && <span className="text-destructive"> *</span>}
      </span>
      {children}
    </label>
  );
}
