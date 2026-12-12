'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useMemo, useState } from 'react';
import { toast } from 'sonner';

import {
  AlertTriangle,
  Check,
  CircleAlert,
  Download,
  Eye,
  EyeOff,
  FileStack,
  Loader2,
  MessageSquare,
  MoreVertical,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  Trash2,
  Undo2,
  X,
} from '@/components/icons';
import { TablePager } from '@/components/shared/board-atoms';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { notifyResults } from '@/features/exams/publish-actions';
import {
  createResultRun,
  discardResultRun,
  generateResultRun,
  publishResultRun,
  rescheduleResultRun,
  unpublishResultRun,
  withdrawResultRun,
} from '@/features/exams/result-run-actions';
import { generationIsStale } from '@/features/exams/result-run-schema';
import type { ResultRunListRow, ResultRunWorkspace } from '@/features/exams/result-runs';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Report card publish and download — the office's worklist as a register.
 *
 * ── Why this is a table and not a stack of cards ──────────────────────────
 * The card list this replaced gave every run the same amount of screen
 * whatever state it was in, so a school with twenty runs scrolled a page and a
 * half to answer "what is still unbuilt, and what went out on Friday". The
 * questions the screen is opened with are comparisons ACROSS rows — which
 * classes are behind, which cards are released, who has not been told — and a
 * comparison wants its values in a column.
 *
 * What was on the card and is not lost: the release window, the design, the
 * cards-of-roll count and the build error all still print, either in their own
 * column or on the second line of one.
 *
 * ── Why the filters do not touch the URL ──────────────────────────────────
 * The loader reads a term's worth of runs in one go (RUN_LIMIT), so narrowing
 * is a decision about what is already here. A URL round trip per dropdown
 * would put a server render between the office and a list it is scanning. The
 * page number is the same story, and both reset together when a filter moves.
 *
 * ── Why "needs rebuilding" is a banner and not just a chip ────────────────
 * A PDF built on Tuesday from marks corrected on Wednesday is the one failure
 * of this screen that is invisible while it is happening: the row says Built,
 * the file downloads, and the numbers in it are wrong. The row carries a chip,
 * and the banner counts them, because somebody who came here to release
 * something else still needs to see it.
 */

/** The sentinel a Radix select uses for "not narrowed" — it refuses ''. */
const ALL = 'all';

const STATE: Record<
  ResultRunListRow['status'],
  {
    label: string;
    variant: 'default' | 'secondary' | 'success' | 'warning' | 'info' | 'destructive' | 'outline';
    hint: string;
  }
> = {
  draft: {
    label: 'To be built',
    variant: 'outline',
    hint: 'Nothing has been produced and no family can see anything.',
  },
  generating: {
    label: 'Building',
    variant: 'info',
    hint: 'Every child on this roll is being laid out into one document.',
  },
  ready: {
    label: 'Built',
    variant: 'info',
    hint: 'The office can read them and print them. No family can.',
  },
  failed: {
    label: 'Build failed',
    variant: 'destructive',
    hint: 'Nothing was released. Fix what the message says and build again.',
  },
  published: {
    label: 'Published',
    variant: 'success',
    hint: 'Families can read these cards, or will when the date arrives.',
  },
  withdrawn: {
    label: 'Withdrawn',
    variant: 'secondary',
    hint: 'Withdrawn. The record stays, but it is no longer visible to the family.',
  },
};

/**
 * The Status filter, in the order a run moves through it.
 *
 * "Is anything still unbuilt, and what is out" is the question this screen is
 * most often opened with, and the class and assessment pickers cannot answer
 * it — the state is spread across every class.
 */
const STATUS_ORDER: ResultRunListRow['status'][] = [
  'draft',
  'generating',
  'ready',
  'published',
  'failed',
  'withdrawn',
];

const CHANNELS = [
  {
    id: 'sms' as const,
    label: 'SMS',
    hint: 'To the guardian number on the parent record, or the number on the child.',
  },
  {
    id: 'email' as const,
    label: 'E-mail',
    hint: 'To the address on the guardian record. Nothing is sent to a child.',
  },
  {
    id: 'app' as const,
    label: 'Parent portal',
    hint: 'The bell inside the app. Costs nothing and cannot bounce.',
  },
];

function isFuture(iso: string | null): boolean {
  return Boolean(iso && Date.parse(iso) > Date.now());
}

function isPast(iso: string | null): boolean {
  return Boolean(iso && Date.parse(iso) <= Date.now());
}

/**
 * The same two questions asked of a `datetime-local` box rather than an
 * instant, and asked OUT HERE: `react-hooks/purity` refuses `Date.now()` in a
 * render, and it is right to — a component that reads the clock while painting
 * gives a different answer every time React happens to paint it. A named
 * function is the escape hatch the rule leaves open, and the value is only
 * ever used to word a hint and a button.
 */
function typedIsFuture(value: string): boolean {
  return Boolean(value && Date.parse(value) > Date.now());
}

function typedHasPassed(value: string): boolean {
  return Boolean(value && Date.parse(value) <= Date.now());
}

/** `datetime-local` wants a local wall clock, not an ISO instant. */
function toLocalInput(iso: string | null): string {
  if (!iso) return '';
  const at = new Date(iso);
  return new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}

/**
 * The way back, and the reason it cannot be skipped.
 *
 * A `datetime-local` box yields `2026-12-25T09:00` — a wall clock with no
 * offset on it. Sent as-is it reaches a `timestamptz` column, and Postgres
 * resolves an offsetless literal against the SESSION timezone, which is UTC.
 * So a school typing "nine on Christmas morning" scheduled the release for
 * 09:00 UTC, and the row read it back in IST as **2:30 PM** — five and a half
 * hours after the moment somebody chose, with nothing anywhere saying so.
 *
 * `new Date(value)` parses that same offsetless form as LOCAL (ES2015 §20.4.3.2
 * for the date-time form), so this is the one conversion that turns the wall
 * clock into the instant the person meant. `toLocalInput` above is its exact
 * inverse, which is why a saved window reads back as the time it was typed.
 */
function toInstant(local: string): string {
  if (!local) return '';
  const at = new Date(local);
  return Number.isNaN(at.getTime()) ? '' : at.toISOString();
}

/**
 * What a family can do with this run right now, in one phrase and one line.
 *
 * Deliberately not the run's status re-worded: a run can be Published and
 * unreadable (the window opens on Friday, or closed last month), and a school
 * that reads "Published" and assumes a parent is looking at it has been told
 * the wrong thing by its own screen.
 */
function access(run: ResultRunListRow): {
  label: string;
  detail: string;
  className: string;
} {
  if (run.status === 'withdrawn') {
    return {
      label: 'Closed',
      detail: 'Withdrawn — nothing is readable',
      className: 'text-destructive',
    };
  }

  if (run.status !== 'published') {
    return {
      label: 'Not enabled',
      detail: run.releaseFrom
        ? `Would open ${formatDateTime(run.releaseFrom)}`
        : 'Built for the office only',
      className: 'text-muted-foreground',
    };
  }

  if (isFuture(run.releaseFrom)) {
    return {
      label: 'Scheduled',
      detail: `Opens ${formatDateTime(run.releaseFrom)}`,
      className: 'text-info-strong',
    };
  }

  if (isPast(run.releaseUntil)) {
    return {
      label: 'Closed',
      detail: `Ended ${formatDateTime(run.releaseUntil)}`,
      className: 'text-destructive',
    };
  }

  return {
    label: 'Open',
    detail: run.releaseUntil
      ? `Until ${formatDateTime(run.releaseUntil)}`
      : run.publishedAt
        ? `Since ${formatDateTime(run.publishedAt)}`
        : 'No end date',
    className: 'text-success-strong',
  };
}

/**
 * What moved after these cards were built, named rather than counted.
 *
 * ── Why the two causes are not one "Regenerate" ───────────────────────────
 * The badge said "Regenerate" and its hover said "Marks changed …" whatever
 * had happened. A school that has just redrawn its report card reads that as
 * wrong — nobody touched a mark — and stops trusting the badge, which is the
 * expensive failure for a warning whose whole job is to be believed the one
 * time it matters. So the sentence names the cause and gives its moment, and
 * says both when both are true.
 */
function behindBecause(run: ResultRunListRow): string | null {
  if (!run.stale) return null;

  const parts: string[] = [];
  if (run.staleMarks) parts.push(`marks changed ${formatDateTime(run.marksChangedAt)}`);
  if (run.staleDesign) {
    parts.push(
      `the design${run.templateName ? ` “${run.templateName}”` : ''} changed ${formatDateTime(run.designChangedAt)}`,
    );
  }

  /* "built 10:02, marks changed 11:40" — the pair is the whole argument, and a
     reader who cannot see the build time has to take the word "behind" on
     trust. */
  return `Built ${formatDateTime(run.generatedAt)}, and ${parts.join(' and ')}. Build them again.`;
}

/**
 * The two moments a released run is asked about: when the file was made, and
 * when the families got it. They are different questions and were one line.
 */
function madeAndSent(run: ResultRunListRow): string | null {
  if (!run.generatedAt) return null;
  const built = `Built ${formatDateTime(run.generatedAt)}`;
  if (!run.publishedAt) return built;
  return `${built} · released ${formatDateTime(run.publishedAt)}`;
}

/* -------------------------------------------------------------------------- */
/* The register                                                               */
/* -------------------------------------------------------------------------- */

export function ResultRunPanel({
  workspace,
  canPublish,
  publishableRunIds = null,
  canEdit,
  initialExamId = null,
  initialClassId = null,
}: {
  workspace: ResultRunWorkspace;
  /** True when the `exams:approve` grant covers every class in the school. */
  canPublish: boolean;
  /**
   * The runs this person may release when the grant alone does not say so —
   * a class teacher's own class, under 0578's `class_teacher` mode. `null`
   * means the question does not arise because `canPublish` already answered
   * it; an empty array means "none of them", which is the honest answer for
   * somebody who is neither the office nor a class teacher.
   */
  publishableRunIds?: string[] | null;
  canEdit: boolean;
  /**
   * Filters to open on — a link from the marks screen lands here already
   * narrowed to its assessment and class. Read once; the filters are local
   * state after that (see the header comment).
   */
  initialExamId?: string | null;
  initialClassId?: string | null;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  /**
   * May this run be released by the person looking at it?
   *
   * One answer, asked per row, so a class teacher sees Publish on their own
   * class and nothing on anyone else's — rather than a button the server
   * refuses. The same rule `exam_may_publish()` enforces.
   */
  const allowedRuns = useMemo(
    () => (publishableRunIds ? new Set(publishableRunIds) : null),
    [publishableRunIds],
  );
  const mayRelease = useCallback(
    (runId: string) => canPublish || Boolean(allowedRuns?.has(runId)),
    [canPublish, allowedRuns],
  );

  /** Which run a press is working on, so only its own row spins. */
  const [busy, setBusy] = useState<string | null>(null);
  const [bulk, setBulk] = useState<string | null>(null);

  const [classId, setClassId] = useState(initialClassId ?? ALL);
  const [sectionId, setSectionId] = useState(ALL);
  const [examId, setExamId] = useState(initialExamId ?? ALL);
  const [termId, setTermId] = useState(ALL);
  const [statusId, setStatusId] = useState(ALL);
  const [query, setQuery] = useState('');

  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);
  const [picked, setPicked] = useState<string[]>([]);
  const [bannerOff, setBannerOff] = useState(false);

  const [creating, setCreating] = useState(false);
  const [publishing, setPublishing] = useState<ResultRunListRow | null>(null);
  const [editing, setEditing] = useState<ResultRunListRow | null>(null);
  const [telling, setTelling] = useState<ResultRunListRow | null>(null);
  const [withdrawing, setWithdrawing] = useState<ResultRunListRow | null>(null);
  const [unpublishing, setUnpublishing] = useState<ResultRunListRow | null>(null);
  const [reason, setReason] = useState('');

  function act(id: string, run: () => Promise<unknown>) {
    setBusy(id);
    start(async () => {
      await run();
      setBusy(null);
      router.refresh();
    });
  }

  /**
   * Build the cards again — the one press both layouts make.
   *
   * Written once because it was written twice and the two drifted: the wide
   * row reported `38 cards built of 41` and the stacked row said "Built.",
   * which is the sentence that matters when the build quietly produced fewer
   * cards than there are children.
   */
  function regenerate(run: ResultRunListRow) {
    act(run.id, async () => {
      const done = await generateResultRun({ run_id: run.id });
      toastResult(
        done,
        done.ok
          ? `${done.data.count} card${done.data.count === 1 ? '' : 's'} built of ${done.data.roll} on the roll.`
          : 'Built.',
      );
    });
  }

  /** Moving a filter can strand the reader on a page that no longer exists. */
  function narrow(set: (value: string) => void) {
    return (value: string) => {
      set(value);
      setPage(1);
    };
  }

  const sections = useMemo(
    () =>
      classId === ALL
        ? workspace.sections
        : workspace.sections.filter((row) => row.classId === classId),
    [classId, workspace.sections],
  );

  /**
   * Four filters and a search box, and none of them narrows another.
   *
   * The term used to narrow the assessment picker, which read well left to
   * right and behaved badly: picking a term AFTER an assessment threw the
   * assessment away, and the office reaches for the term last. Each assessment
   * names its own term in the option instead, so the two are independent and
   * the order on screen is the order the question is asked in.
   */
  const needle = query.trim().toLowerCase();

  const rows = useMemo(
    () =>
      workspace.runs.filter((run) => {
        if (classId !== ALL && run.classId !== classId) return false;
        if (sectionId !== ALL && run.sectionId !== sectionId) return false;
        if (termId !== ALL && run.termId !== termId) return false;
        if (examId !== ALL && run.examId !== examId) return false;
        if (statusId !== ALL && run.status !== statusId) return false;
        if (needle) {
          const haystack = [run.label, run.examName, run.termName, run.templateName]
            .filter(Boolean)
            .join(' ')
            .toLowerCase();
          if (!haystack.includes(needle)) return false;
        }
        return true;
      }),
    [workspace.runs, classId, sectionId, termId, examId, statusId, needle],
  );

  const narrowed =
    classId !== ALL ||
    sectionId !== ALL ||
    termId !== ALL ||
    examId !== ALL ||
    statusId !== ALL ||
    Boolean(needle);

  /** How many runs sit in each state — printed beside each Status option. */
  const perStatus = useMemo(() => {
    const counts = new Map<string, number>();
    for (const run of workspace.runs) counts.set(run.status, (counts.get(run.status) ?? 0) + 1);
    return counts;
  }, [workspace.runs]);

  function clearFilters() {
    setClassId(ALL);
    setSectionId(ALL);
    setTermId(ALL);
    setExamId(ALL);
    setStatusId(ALL);
    setQuery('');
    setPage(1);
  }

  const total = rows.length;
  const pageCount = Math.max(1, Math.ceil(total / perPage));
  const current = Math.min(page, pageCount);
  const from = total === 0 ? 0 : (current - 1) * perPage + 1;
  const to = Math.min(current * perPage, total);
  const visible = rows.slice(from - 1, to);

  /** Selection follows the filter: a hidden row must not be acted on. */
  const selected = useMemo(
    () => picked.filter((id) => rows.some((run) => run.id === id)),
    [picked, rows],
  );
  const chosen = useMemo(
    () => rows.filter((run) => selected.includes(run.id)),
    [rows, selected],
  );

  const pageIds = visible.map((run) => run.id);
  const allOnPage = pageIds.length > 0 && pageIds.every((id) => selected.includes(id));

  const behind = workspace.runs.filter((run) => run.stale);
  /* Split, because the banner names the cause and the two causes read as
     different news. A run behind on both is counted in both. */
  const behindOnMarks = behind.filter((run) => run.staleMarks);
  const behindOnDesign = behind.filter((run) => run.staleDesign);
  /* Released AND behind is the urgent half: those cards are in parents' hands
     right now, and they are not the same sentence as "this draft is stale". */
  const releasedAndBehind = behind.filter((run) => run.publishedAt);

  /*
    The clause naming what moved, written so it reads as a sentence in all
    three combinations rather than as two fragments joined by a comma:

      Marks moved on 3 of them
      The report card design changed on 2 of them
      Marks moved on 3 of them, and the report card design changed on 2

    Built as whole clauses and capitalised at the end, because the one thing
    that cannot be done is to capitalise a fragment that might end up second.
  */
  const causes = [
    behindOnMarks.length > 0 ? `marks moved on ${behindOnMarks.length}` : null,
    behindOnDesign.length > 0
      ? `the report card design changed on ${behindOnDesign.length}`
      : null,
  ].filter((clause): clause is string => clause !== null);
  const cause = (() => {
    const joined =
      causes.length === 2 ? `${causes[0]} of them, and ${causes[1]}` : `${causes[0]} of them`;
    return joined.charAt(0).toUpperCase() + joined.slice(1);
  })();

  const regenerable = chosen.filter(
    (run) => run.status !== 'withdrawn' && run.status !== 'generating',
  );
  const publishable = chosen.filter((run) => run.status === 'ready');

  /**
   * Several runs, one press — and one at a time.
   *
   * A build renders a class of cards through headless Chrome; firing six at
   * once is how a school finds out its browser pool is not a queue. Sequential
   * is slower to watch and is the only shape that reports honestly, because
   * every run's own error lands on its own row.
   */
  function sweep(
    runs: ResultRunListRow[],
    label: string,
    each: (run: ResultRunListRow) => Promise<{ ok: boolean; error?: string | null }>,
  ) {
    setBulk(label);
    start(async () => {
      let done = 0;
      const refused: string[] = [];
      for (const run of runs) {
        setBusy(run.id);
        const result = await each(run);
        if (result.ok) done += 1;
        // The first refusal is quoted rather than counted: "2 refused" sends
        // somebody hunting through eleven rows for a sentence the server
        // already wrote.
        else refused.push(`${run.label}: ${result.error ?? 'refused'}`);
      }
      setBusy(null);
      setBulk(null);
      setPicked([]);

      if (refused.length === 0) {
        toast.success(`${label}: all ${done} done.`);
      } else {
        toast.error(
          `${label}: ${done} of ${runs.length} done. ${refused[0]}` +
            (refused.length > 1 ? ` (and ${refused.length - 1} more)` : ''),
        );
      }
      router.refresh();
    });
  }

  return (
    <section className="surface-card overflow-hidden">
      {/*
        ── One toolbar, search first ──────────────────────────────────────────
        The screen used to open on a gradient strip, a paragraph repeating the
        page description, and then the filters on a band of their own. The
        Create press now sits in the page header with every other screen's
        primary action, and what is left here is the app's standard toolbar:
        search, then the filters in the order the question is asked, then Clear.
      */}
      <div className="flex flex-wrap items-end gap-3 border-b border-border px-4 py-3 sm:px-5">
        {/*
          The search box answers the same question as the filters by a
          different route: they are for "show me 6B", this is for "where is
          the one that says Half Yearly". It reads the class, the assessment,
          the term and the design name, so any word on the row finds the row.
        */}
        <div className="min-w-56 flex-1 basis-64 space-y-1">
          <Label htmlFor="run-search" className="text-xs font-medium text-muted-foreground">
            Search
          </Label>
          <div className="relative">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              id="run-search"
              value={query}
              placeholder="Class, exam, term or design…"
              className="h-9 pl-8"
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
            />
          </div>
        </div>

        <Picker
          label="Status"
          value={statusId}
          onChange={narrow(setStatusId)}
          all={`Every status (${workspace.runs.length})`}
          options={STATUS_ORDER.filter((status) => perStatus.has(status) || status === statusId).map(
            (status) => ({
              value: status,
              label: `${STATE[status].label} (${perStatus.get(status) ?? 0})`,
            }),
          )}
        />
        <Picker
          label="Assessment"
          value={examId}
          onChange={narrow(setExamId)}
          all="Every assessment"
          options={workspace.exams.map((row) => ({
            value: row.id,
            label: row.termName ? `${row.name} · ${row.termName}` : row.name,
          }))}
        />
        <Picker
          label="Term"
          value={termId}
          onChange={narrow(setTermId)}
          all="Every term"
          options={workspace.terms.map((row) => ({ value: row.id, label: row.name }))}
        />
        <Picker
          label="Class"
          value={classId}
          onChange={(value) => {
            narrow(setClassId)(value);
            setSectionId(ALL);
          }}
          all="Every class"
          options={workspace.classes.map((row) => ({ value: row.id, label: row.name }))}
        />
        <Picker
          label="Section"
          value={sectionId}
          onChange={narrow(setSectionId)}
          all="Every section"
          options={sections.map((row) => ({
            value: row.id,
            label:
              classId === ALL
                ? `${workspace.classes.find((cls) => cls.id === row.classId)?.name ?? ''} ${row.name}`.trim()
                : row.name,
          }))}
        />

        {narrowed && (
          <Button variant="ghost" size="sm" className="h-9" onClick={clearFilters}>
            <RotateCcw className="size-4" aria-hidden />
            Clear
          </Button>
        )}
      </div>

      {/* ---- The cards that are older than the marks behind them ---------- */}
      {behind.length > 0 && !bannerOff && (
        <div className="flex items-start gap-3 border-b border-warning/40 bg-warning-subtle/50 px-4 py-3 sm:px-5">
          <AlertTriangle className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
          {/*
            The banner names WHAT moved and, separately, how many of the stale
            runs are already out. It used to say "Marks moved" whatever had
            happened — so a school that had only redrawn its card was told
            something untrue about its marks — and it ended on "before anybody
            downloads or releases them", which is the wrong instruction for a
            run families are already reading.
          */}
          <p className="min-w-0 text-sm text-warning-foreground">
            <span className="font-medium">Changes detected.</span>{' '}
            {cause}
            {` after the cards were built — ${behind
              .map((run) => `${run.label} · ${run.examName}`)
              .join(', ')}. `}
            {releasedAndBehind.length > 0
              ? `${releasedAndBehind.length} of these ${releasedAndBehind.length === 1 ? 'is' : 'are'} already with families, so what they can download is the older card until it is built again.`
              : 'Build them again before anybody downloads or releases them.'}
          </p>
          <button
            type="button"
            onClick={() => setBannerOff(true)}
            className="ml-auto cursor-pointer rounded-md p-1 text-warning-foreground/70 hover:text-warning-foreground"
            aria-label="Dismiss"
          >
            <X className="size-4" aria-hidden />
          </button>
        </div>
      )}

      {/* ---- What to do with the ticked rows ------------------------------ */}
      {selected.length > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-primary-subtle/30 px-4 py-2.5 sm:px-5">
          <span className="text-sm font-medium">
            {selected.length} selected
          </span>

          {canEdit && (
            <Button
              size="sm"
              variant="outline"
              disabled={pending || regenerable.length === 0}
              onClick={() =>
                sweep(regenerable, 'Regenerate', (run) => generateResultRun({ run_id: run.id }))
              }
            >
              {bulk === 'Regenerate' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <RefreshCw className="size-4" aria-hidden />
              )}
              {`Regenerate ${regenerable.length}`}
            </Button>
          )}

          {/*
            Several classes at once release NOW, with no window, and that is
            the honest shape: one dialog cannot ask "which Friday" about eight
            rows that may want eight different answers. A dated release is one
            row's decision, so it is made on the row.
          */}
          {canPublish && (
            <Button
              size="sm"
              disabled={pending || publishable.length === 0}
              onClick={() =>
                sweep(publishable, 'Publish', (run) => publishResultRun({ run_id: run.id }))
              }
            >
              {bulk === 'Publish' ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Send className="size-4" aria-hidden />
              )}
              {`Publish ${publishable.length} to parents`}
            </Button>
          )}

          <Button size="sm" variant="ghost" onClick={() => setPicked([])}>
            Clear selection
          </Button>
        </div>
      )}

      {total === 0 ? (
        <div className="p-4 sm:p-5">
          <EmptyState
            icon={FileStack}
            title={workspace.runs.length === 0 ? 'No report card runs yet' : 'Nothing matches'}
            description={
              workspace.runs.length === 0
                ? "A run is one class's cards for one assessment. Create it, build the cards, look at them, and publish when you are ready — nothing reaches a family until you say so."
                : 'Clear the filters to see every run this session.'
            }
            action={
              canEdit && workspace.runs.length === 0 ? (
                <Button onClick={() => setCreating(true)}>
                  <Plus className="size-4" aria-hidden />
                  Create report cards
                </Button>
              ) : undefined
            }
            className="border-0 bg-transparent"
          />
        </div>
      ) : (
        <>
          {/* ── Wide: the register ───────────────────────────────────────── */}
          <div className="hidden overflow-x-auto md:block">
            <Table className="min-w-[72rem]">
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10 px-4 sm:px-5">
                    <Checkbox
                      checked={allOnPage}
                      aria-label="Select every run on this page"
                      onCheckedChange={(value) =>
                        setPicked((current) =>
                          value === true
                            ? [...new Set([...current, ...pageIds])]
                            : current.filter((id) => !pageIds.includes(id)),
                        )
                      }
                    />
                  </TableHead>
                  <TableHead>Class</TableHead>
                  <TableHead className="w-full">Exam</TableHead>
                  <TableHead className="text-right">Cards</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead>Parents</TableHead>
                  <TableHead className="w-px px-4 text-right whitespace-nowrap sm:px-5">
                    <span className="sr-only">Actions</span>
                  </TableHead>
                </TableRow>
              </TableHeader>

              <TableBody>
                {visible.map((run) => {
                  const stalled =
                    run.status === 'generating' &&
                    generationIsStale(run.generatedAt ?? run.createdAt);
                  const building = run.status === 'generating' && !stalled;
                  const state = STATE[run.status];
                  const door = access(run);
                  const working = busy === run.id && pending;

                  return (
                    <TableRow key={run.id} data-state={selected.includes(run.id) ? 'selected' : undefined}>
                      <TableCell className="px-4 py-2.5 sm:px-5">
                        <Checkbox
                          checked={selected.includes(run.id)}
                          aria-label={`Select ${run.label}`}
                          onCheckedChange={(value) =>
                            setPicked((held) =>
                              value === true
                                ? [...held, run.id]
                                : held.filter((id) => id !== run.id),
                            )
                          }
                        />
                      </TableCell>

                      {/*
                        Class and section in one cell, assessment and term in
                        the next. They were five columns — class, section,
                        term, assessment, design — and four of them repeat down
                        the whole page, because the filters above are how a
                        school narrows to one of them. Pairing each with the
                        thing it qualifies says the same facts in half the
                        width, and leaves the scanning room for the three
                        columns that differ per row.
                      */}
                      <TableCell className="py-2.5 whitespace-nowrap">
                        <p className="font-medium">{run.className}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {run.sectionName ? `Section ${run.sectionName}` : 'Whole class'}
                        </p>
                      </TableCell>

                      <TableCell className="py-2.5">
                        <p className="text-sm font-medium">{run.examName}</p>
                        <p className="mt-0.5 text-xs text-muted-foreground">
                          {[run.termName, run.templateName ?? 'Design picked when the cards build']
                            .filter(Boolean)
                            .join(' · ')}
                        </p>
                      </TableCell>

                      <TableCell className="py-2.5 text-right text-sm tabular-nums">
                        {run.generatedAt ? (
                          <>
                            <p>
                              <span
                                className={cn(run.cardCount < run.rollCount && 'text-warning-foreground')}
                              >
                                {run.cardCount}
                              </span>
                              <span className="text-muted-foreground">{` of ${run.rollCount}`}</span>
                            </p>
                            {/* Built, and — once it has gone out — released.
                                Two moments a school is asked about separately
                                ("when did you make it", "when did they get
                                it") and the column showed only the first. */}
                            <p className="mt-0.5 text-xs whitespace-nowrap text-muted-foreground">
                              {formatDateTime(run.generatedAt)}
                            </p>
                            {run.publishedAt && (
                              <p
                                className="text-xs whitespace-nowrap text-success-strong"
                                title={`Released to families ${formatDateTime(run.publishedAt)}`}
                              >
                                {`out ${formatDateTime(run.publishedAt)}`}
                              </p>
                            )}
                          </>
                        ) : (
                          <>
                            <p className="text-muted-foreground">{`— of ${run.rollCount || '?'}`}</p>
                            <p className="mt-0.5 text-xs text-muted-foreground">Not built</p>
                          </>
                        )}
                      </TableCell>

                      <TableCell className="py-2.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {working ? (
                            <Badge variant="info">
                              <Loader2 className="size-3 animate-spin" aria-hidden />
                              Working
                            </Badge>
                          ) : stalled ? (
                            <Badge variant="warning">
                              <CircleAlert aria-hidden />
                              Interrupted
                            </Badge>
                          ) : (
                            <Badge variant={state.variant}>
                              {building && <Loader2 className="size-3 animate-spin" aria-hidden />}
                              {run.status === 'published' && isFuture(run.releaseFrom)
                                ? 'Scheduled'
                                : state.label}
                            </Badge>
                          )}

                          {/* Two causes, two labels — see `behindBecause`. A
                              design change and a mark change are not the same
                              news, and one word for both is a warning a school
                              learns to ignore. */}
                          {run.stale && (
                            <Badge variant="warning" title={behindBecause(run) ?? undefined}>
                              <RefreshCw aria-hidden />
                              {run.staleMarks && run.staleDesign
                                ? 'Marks & design moved'
                                : run.staleDesign
                                  ? 'Design changed'
                                  : 'Marks changed'}
                            </Badge>
                          )}
                        </div>

                        {(run.error || stalled) && (
                          <p className="mt-1 line-clamp-3 max-w-[20rem] text-xs whitespace-normal text-destructive">
                            {stalled && !run.error
                              ? 'The build was interrupted — nothing was released. Regenerate the cards.'
                              : run.error}
                          </p>
                        )}
                      </TableCell>

                      <TableCell className="py-2.5">
                        <p className={cn('text-sm font-medium', door.className)}>{door.label}</p>
                        <p className="mt-0.5 text-xs whitespace-normal text-muted-foreground">
                          {door.detail}
                        </p>
                      </TableCell>

                      {/*
                        `w-px` is the shrink-to-fit idiom for an auto-layout
                        table: the column takes exactly what its content needs
                        and the free width goes to the Exam column instead. The
                        four presses sat in a squeezed column and wrapped into
                        a vertical stack, which is three row-heights of chrome
                        on a screen whose whole point is scanning rows.
                      */}
                      <TableCell className="w-px px-4 py-2.5 whitespace-nowrap sm:px-5">
                        <RowActions
                          run={run}
                          canEdit={canEdit}
                          canPublish={mayRelease(run.id)}
                          building={building}
                          pending={pending}
                          onRegenerate={() => regenerate(run)}
                          onPublish={() => setPublishing(run)}
                          onEdit={() => setEditing(run)}
                          onTell={() => setTelling(run)}
                          onWithdraw={() => {
                            setReason('');
                            setWithdrawing(run);
                          }}
                          onUnpublish={() => {
                            setReason('');
                            setUnpublishing(run);
                          }}
                          onDiscard={() =>
                            act(run.id, async () =>
                              toastResult(await discardResultRun({ run_id: run.id }), 'Run removed.'),
                            )
                          }
                        />
                      </TableCell>
                    </TableRow>
                  );
                })}
              </TableBody>
            </Table>
          </div>

          {/* ── Narrow: the same rows, stacked ───────────────────────────── */}
          <ul className="divide-y divide-border md:hidden">
            {visible.map((run) => {
              const stalled =
                run.status === 'generating' && generationIsStale(run.generatedAt ?? run.createdAt);
              const building = run.status === 'generating' && !stalled;
              const state = STATE[run.status];
              const door = access(run);
              return (
                <li key={run.id} className="space-y-2 px-4 py-3">
                  <div className="min-w-0">
                    <p className="font-medium">{run.label}</p>
                    <p className="text-xs text-muted-foreground">
                      {[run.examName, run.termName].filter(Boolean).join(' · ')}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5">
                    <Badge variant={state.variant}>{state.label}</Badge>
                    {run.stale && (
                      <Badge variant="warning" title={behindBecause(run) ?? undefined}>
                        <RefreshCw aria-hidden />
                        {run.staleMarks && run.staleDesign
                          ? 'Marks & design moved'
                          : run.staleDesign
                            ? 'Design changed'
                            : 'Marks changed'}
                      </Badge>
                    )}
                    <span className={cn('text-xs font-medium', door.className)}>{door.label}</span>
                  </div>

                  <p className="text-xs text-muted-foreground">
                    {run.generatedAt
                      ? `${run.cardCount} of ${run.rollCount} cards · ${madeAndSent(run)?.toLowerCase()}`
                      : 'Not built yet'}
                  </p>

                  {/* The reason, spelt out rather than hidden on a hover — a
                      phone has no hover, and this is the line that decides
                      whether somebody rebuilds before a parent downloads. */}
                  {run.stale && (
                    <p className="text-xs text-warning-foreground">{behindBecause(run)}</p>
                  )}

                  {run.error && (
                    <p className="text-xs text-destructive">{run.error}</p>
                  )}

                  {/* The same four presses the wide rows carry — a phone is
                      not a reason to be offered fewer of them. */}
                  <RowActions
                    run={run}
                    canEdit={canEdit}
                    canPublish={mayRelease(run.id)}
                    building={building}
                    pending={pending}
                    stacked
                    onRegenerate={() => regenerate(run)}
                    onPublish={() => setPublishing(run)}
                    onEdit={() => setEditing(run)}
                    onTell={() => setTelling(run)}
                    onWithdraw={() => {
                      setReason('');
                      setWithdrawing(run);
                    }}
                    onUnpublish={() => {
                      setReason('');
                      setUnpublishing(run);
                    }}
                    onDiscard={() =>
                      act(run.id, async () =>
                        toastResult(await discardResultRun({ run_id: run.id }), 'Run removed.'),
                      )
                    }
                  />
                </li>
              );
            })}
          </ul>
        </>
      )}

      <TablePager
        page={current}
        pageCount={pageCount}
        perPage={perPage}
        from={from}
        to={to}
        total={total}
        onPage={setPage}
        onPerPage={(next) => {
          setPerPage(next);
          setPage(1);
        }}
      />

      {/* ------------------------------------------------------- Creating */}
      <CreateRunDialog
        open={creating}
        onOpenChange={setCreating}
        workspace={workspace}
      />

      {/* --------------------------------------------- Publishing to parents */}
      <PublishDialog
        run={publishing}
        onOpenChange={(open) => !open && setPublishing(null)}
      />

      {/* ------------------------------------------ Changing the window */}
      <RescheduleDialog run={editing} onOpenChange={(open) => !open && setEditing(null)} />

      {/* --------------------------------------------- Telling the families */}
      <NotifyDialog run={telling} onOpenChange={(open) => !open && setTelling(null)} />

      {/* ------------------------------------ Cancelling a release (parents only) */}
      <Dialog
        open={Boolean(unpublishing)}
        onOpenChange={(open) => !open && setUnpublishing(null)}
      >
        <DialogContent>
          <DialogHeader icon={EyeOff} tone="warning">
            <DialogTitle>Unpublish {unpublishing?.label}?</DialogTitle>
            <DialogDescription>
              {unpublishing
                ? `${unpublishing.examName} report cards disappear from the parent portal straight away.`
                : null}
            </DialogDescription>
          </DialogHeader>

          {/*
            What happens and what does not, as two short lists rather than a
            paragraph — the difference from Withdraw is the whole point of this
            press, and it is read in the second before somebody confirms.
          */}
          <div className="grid gap-3 text-sm sm:grid-cols-2">
            <div className="rounded-lg border border-border bg-surface/50 p-3">
              <p className="font-medium">Reset</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                <li>Hidden from parents</li>
                <li>Release window cleared</li>
                <li>“Families told” cleared</li>
              </ul>
            </div>
            <div className="rounded-lg border border-border bg-surface/50 p-3">
              <p className="font-medium">Kept</p>
              <ul className="mt-1 list-disc space-y-0.5 pl-4 text-muted-foreground">
                <li>The built cards (PDF)</li>
                <li>Marks and remarks</li>
                <li>This row, back on “Built”</li>
              </ul>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="unpublish-reason">Why (optional)</Label>
            <Textarea
              id="unpublish-reason"
              value={reason}
              maxLength={300}
              rows={2}
              placeholder="Released a week early."
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Families who already opened the cards have seen them — this cannot undo that. Publish
              again whenever you are ready.
            </p>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setUnpublishing(null)}>
              Keep it published
            </Button>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() => {
                const target = unpublishing;
                if (!target) return;
                setUnpublishing(null);
                act(target.id, async () =>
                  toastResult(
                    await unpublishResultRun({ run_id: target.id, reason }),
                    'Unpublished — parents can no longer see these cards.',
                  ),
                );
              }}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Unpublish
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* ------------------------------------------------------ Withdrawing */}
      <Dialog open={Boolean(withdrawing)} onOpenChange={(open) => !open && setWithdrawing(null)}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Withdraw {withdrawing?.label}?</DialogTitle>
            <DialogDescription>
              {withdrawing?.status === 'published'
                ? 'The cards stop being readable in the parent portal straight away. Families who have already opened them have already seen them — this cannot undo that.'
                : 'The run is closed. The cards that were built stay on file, and the class is freed so a corrected run can be started.'}
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="withdraw-reason">Why (optional)</Label>
            <Textarea
              id="withdraw-reason"
              value={reason}
              maxLength={300}
              rows={3}
              placeholder="A mark was wrong in Mathematics."
              onChange={(event) => setReason(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Kept on the run and in the audit trail, so next term somebody can read why this was
              pulled back.
            </p>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setWithdrawing(null)}>
              Keep it
            </Button>
            <Button
              variant="destructive"
              disabled={pending}
              onClick={() => {
                const target = withdrawing;
                if (!target) return;
                setWithdrawing(null);
                act(target.id, async () =>
                  toastResult(
                    await withdrawResultRun({ run_id: target.id, reason }),
                    'Withdrawn.',
                  ),
                );
              }}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Withdraw
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/* The pieces                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * One filter.
 *
 * Two app-wide traps are avoided here rather than discovered again. The chosen
 * label is passed as `SelectValue` CHILDREN, because Radix paints a trigger
 * blank when it is left to resolve one before its content has mounted. And the
 * caption is a sibling `<Label htmlFor>`, never a wrapping `<label>`: the
 * trigger is a `<button>`, a label forwards activation to the control it wraps,
 * and the pair can loop until the tab stops answering.
 */
function Picker({
  label,
  value,
  onChange,
  all,
  options,
}: {
  label: string;
  value: string;
  onChange: (value: string) => void;
  all: string;
  options: { value: string; label: string }[];
}) {
  const current = options.find((row) => row.value === value);
  const id = `run-filter-${label.toLowerCase()}`;

  return (
    <div className="space-y-1">
      <Label htmlFor={id} className="text-xs font-medium text-muted-foreground">
        {label}
      </Label>
      <Select value={value} onValueChange={onChange}>
        <SelectTrigger id={id} size="sm" className="h-9 w-44">
          <SelectValue>{current?.label ?? all}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>{all}</SelectItem>
          {options.map((row) => (
            <SelectItem key={row.value} value={row.value}>
              {row.label}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

/**
 * The four presses a row exists for, named rather than drawn.
 *
 * ── Why words and not a row of icons ─────────────────────────────────────
 * Review, Download, Regenerate and Publish are four verbs that look alike as
 * glyphs — an eye, a tray, a circling arrow, a paper plane — and three of them
 * are safe while the fourth tells four hundred families their child's result.
 * A clerk who has to hover to find out which is which will eventually press
 * the wrong one. The words cost a column's width and remove the guess.
 *
 * ── Why a missing press is absent rather than greyed ─────────────────────
 * "Not made yet" and "not allowed" are different sentences and a greyed button
 * says the second. Review and Download appear once the bytes exist; Publish
 * appears once there is something to publish. What is left in the kebab is
 * what is done once — the window moved, the families told, the release pulled
 * back.
 */
function RowActions({
  run,
  canEdit,
  canPublish,
  building,
  pending,
  stacked,
  onRegenerate,
  onPublish,
  onEdit,
  onTell,
  onWithdraw,
  onUnpublish,
  onDiscard,
}: {
  run: ResultRunListRow;
  canEdit: boolean;
  canPublish: boolean;
  building: boolean;
  pending: boolean;
  /**
   * The phone, where the presses are the width of the card and wrapping onto a
   * second line is correct. In a table row it is not: a wrapped action column
   * makes every row three times as tall as the one fact it is being scanned
   * for, so the wide layout keeps them on one line and lets the table scroll.
   */
  stacked?: boolean;
  onRegenerate: () => void;
  onPublish: () => void;
  onEdit: () => void;
  onTell: () => void;
  onWithdraw: () => void;
  onUnpublish: () => void;
  onDiscard: () => void;
}) {
  const readable = run.hasFile && !building;

  /**
   * Publish appears on a run that is BUILT and not yet out.
   *
   * Not on a published one, and not because the press would be unwelcome: a
   * family reading a card is already reading the marks as they stand now — the
   * portal renders from the database, so a corrected mark reaches them without
   * anybody pressing anything. What a correction may need is for the families
   * to be TOLD, and that is "Tell the families again" in the kebab. Offering
   * Publish on a live release would imply the cards were stale until pressed,
   * which would be a false alarm dressed as a button.
   */
  const publishable = canPublish && run.status === 'ready';

  return (
    <div
      className={cn(
        'flex items-center gap-1',
        stacked ? 'flex-wrap justify-start' : 'flex-nowrap justify-end',
      )}
    >
      {readable && (
        <>
          <Button size="sm" variant="ghost" className="h-8 px-2" asChild>
            <a
              href={`/api/exams/result-cards/preview?run=${run.id}`}
              target="_blank"
              rel="noreferrer"
            >
              <Eye className="size-4" aria-hidden />
              Review
            </a>
          </Button>

          <Button size="sm" variant="ghost" className="h-8 px-2" asChild>
            <a href={`/api/exams/result-cards/download?run=${run.id}`}>
              <Download className="size-4" aria-hidden />
              Download
            </a>
          </Button>
        </>
      )}

      {canEdit && run.status !== 'withdrawn' && (
        <Button
          size="sm"
          variant="ghost"
          className="h-8 px-2"
          disabled={building || pending}
          onClick={onRegenerate}
          title={
            run.hasFile
              ? 'Lay the cards out again — after a change to the design or a corrected mark'
              : 'Lay this class out into report cards'
          }
        >
          {building ? (
            <Loader2 className="size-4 animate-spin" aria-hidden />
          ) : (
            <RefreshCw className="size-4" aria-hidden />
          )}
          {run.hasFile ? 'Regenerate' : 'Generate'}
        </Button>
      )}

      {publishable && (
        <Button size="sm" className="h-8 px-2.5" disabled={pending} onClick={onPublish}>
          <Send className="size-4" aria-hidden />
          Publish
        </Button>
      )}

      <RowMenu
        run={run}
        canEdit={canEdit}
        canPublish={canPublish}
        building={building}
        pending={pending}
        onEdit={onEdit}
        onTell={onTell}
        onWithdraw={onWithdraw}
        onUnpublish={onUnpublish}
        onDiscard={onDiscard}
      />
    </div>
  );
}

/**
 * Everything a row can do that is not one of its four named presses.
 *
 * The kebab is not a tidier place for the same buttons: Review, Download,
 * Regenerate and Publish stay on the row because they are what this screen is
 * opened to do. What lives in here is what is done once — the window moved,
 * the families told, the release pulled back, the run removed.
 */
function RowMenu({
  run,
  canEdit,
  canPublish,
  building,
  pending,
  onEdit,
  onTell,
  onWithdraw,
  onUnpublish,
  onDiscard,
}: {
  run: ResultRunListRow;
  canEdit: boolean;
  canPublish: boolean;
  building: boolean;
  pending: boolean;
  onEdit: () => void;
  onTell: () => void;
  onWithdraw: () => void;
  onUnpublish: () => void;
  onDiscard: () => void;
}) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          className="size-8 text-muted-foreground hover:text-foreground"
          aria-label={`More for ${run.label}`}
        >
          <MoreVertical className="size-4" aria-hidden />
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-64">
        <DropdownMenuLabel className="truncate">
          {`${run.label} · ${run.examName}`}
        </DropdownMenuLabel>
        <DropdownMenuSeparator />

        {canEdit && run.status !== 'published' && run.status !== 'withdrawn' && (
          <DropdownMenuItem disabled={pending} onSelect={onEdit}>
            <Pencil aria-hidden />
            Edit the release window
          </DropdownMenuItem>
        )}

        {canPublish && run.status === 'published' && (
          <DropdownMenuItem disabled={pending} onSelect={onTell}>
            <MessageSquare aria-hidden />
            {run.notifiedAt ? 'Tell the families again' : 'Tell the families'}
          </DropdownMenuItem>
        )}

        {/*
          Two ways back from a release, and they are different decisions.
          Unpublish hides the cards from parents and puts the row back on
          Built — same cards, publish again later. Withdraw closes the run for
          good, which is for cards that were themselves wrong.
        */}
        {canPublish && (run.status === 'published' || run.status === 'ready') && (
          <>
            <DropdownMenuSeparator />
            {run.status === 'published' && (
              <DropdownMenuItem disabled={pending || building} onSelect={onUnpublish}>
                <EyeOff aria-hidden />
                Unpublish (hide from parents)
              </DropdownMenuItem>
            )}
            <DropdownMenuItem disabled={pending} onSelect={onWithdraw}>
              <Undo2 aria-hidden />
              {run.status === 'published' ? 'Withdraw & close the run' : 'Close this run'}
            </DropdownMenuItem>
          </>
        )}

        {canEdit && !run.publishedAt && run.status !== 'withdrawn' && !building && (
          <>
            <DropdownMenuSeparator />
            <DropdownMenuItem variant="destructive" disabled={pending} onSelect={onDiscard}>
              <Trash2 aria-hidden />
              Remove the run
            </DropdownMenuItem>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The page header's primary action.
 *
 * Its own component, holding its own dialog state, so the server page can put
 * it in `PageHeader`'s action slot — where every other screen keeps the press
 * that adds a row — without lifting the panel's state up to the page.
 */
export function CreateRunButton({ workspace }: { workspace: ResultRunWorkspace }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Button onClick={() => setOpen(true)}>
        <Plus className="size-4" aria-hidden />
        Create report cards
      </Button>
      <CreateRunDialog open={open} onOpenChange={setOpen} workspace={workspace} />
    </>
  );
}

/**
 * Starting a run — three questions, and then it builds itself.
 *
 * ── Why creating also builds ──────────────────────────────────────────────
 * Create and Build were two presses and nobody ever wanted only the first.
 * A row that exists with nothing behind it answers no question a school asks:
 * there is nothing to review, nothing to download and nothing to publish, so
 * the only thing to do with it is press Build. The render is where the seconds
 * go either way, so this waits them out once, here, and the row lands ready to
 * read. The office's choice is still two decisions — this one, and Publish.
 *
 * A build that fails does not lose the run: the row stays, says why on its own
 * line, and Regenerate is the retry.
 *
 * ── Why the class picker is narrowed by the assessment ────────────────────
 * An assessment that examines no subject in 9C cannot produce a card for 9C.
 * Offering the class anyway means somebody creates the run, waits out a
 * render, and is told there was never anything there. Narrowing makes the
 * impossible choice unavailable rather than punished.
 *
 * ── Why the release window is NOT asked for here ──────────────────────────
 * It used to be, as fields four and five, and it was the wrong moment to ask:
 * nobody knows which Friday a card goes out on before they have seen the card.
 * The window belongs to the press that uses it, so it is asked for by the
 * publish dialog — where an empty start honestly means "now".
 */
function CreateRunDialog({
  open,
  onOpenChange,
  workspace,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  workspace: ResultRunWorkspace;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  const [examId, setExamId] = useState('');
  const [classId, setClassId] = useState('');
  const [sectionId, setSectionId] = useState('');

  /** Only the classes this assessment actually examines. */
  const classes = useMemo(() => {
    if (!examId) return [];
    const allowed = new Set(workspace.examinedBy[examId] ?? []);
    return workspace.classes.filter((row) => allowed.has(row.id));
  }, [examId, workspace.classes, workspace.examinedBy]);

  const sections = useMemo(
    () => workspace.sections.filter((row) => row.classId === classId),
    [classId, workspace.sections],
  );

  const problem = !examId
    ? 'Pick an assessment.'
    : !classId
      ? 'Pick the class whose cards these are.'
      : null;

  function submit() {
    start(async () => {
      const made = await createResultRun({
        exam_id: examId,
        class_id: classId,
        section_id: sectionId,
      });

      const created = toastResult(made, 'Run created — building the cards…');
      if (!created) return;

      /*
        The build, on the id the create just returned. Sequential rather than
        folded into one server action because the two are separately
        recoverable: the run is on the list the moment the first call returns,
        so a render that dies leaves a row somebody can press Regenerate on
        rather than nothing at all.
      */
      const built = await generateResultRun({ run_id: created.id });
      toastResult(
        built,
        built.ok
          ? `${built.data.count} card${built.data.count === 1 ? '' : 's'} built of ${built.data.roll} on the roll. Review them, then publish.`
          : 'Built.',
      );

      setExamId('');
      setClassId('');
      setSectionId('');
      onOpenChange(false);
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>Create report cards</DialogTitle>
          <DialogDescription>
            One class, one exam. The cards are laid out as soon as you press Create — nobody is
            told, and no family can see them until you publish.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="run-exam">1 · Assessment</Label>
            <select
              id="run-exam"
              value={examId}
              onChange={(event) => {
                setExamId(event.target.value);
                setClassId('');
                setSectionId('');
              }}
              className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm"
            >
              <option value="">Pick an assessment…</option>
              {workspace.exams.map((row) => (
                <option key={row.id} value={row.id}>
                  {[row.name, row.termName ? `· ${row.termName}` : null].filter(Boolean).join(' ')}
                </option>
              ))}
            </select>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="run-class">2 · Class</Label>
              <select
                id="run-class"
                value={classId}
                disabled={!examId}
                onChange={(event) => {
                  setClassId(event.target.value);
                  setSectionId('');
                }}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50"
              >
                <option value="">{examId ? 'Pick a class…' : 'Pick an assessment first'}</option>
                {classes.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
              {examId && classes.length === 0 && (
                <p className="text-xs text-warning-foreground">
                  This exam has no subjects mapped to any class yet, so it examines no one.
                </p>
              )}
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="run-section">3 · Section</Label>
              <select
                id="run-section"
                value={sectionId}
                disabled={!classId}
                onChange={(event) => setSectionId(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm disabled:opacity-50"
              >
                <option value="">The whole class</option>
                {sections.map((row) => (
                  <option key={row.id} value={row.id}>
                    {row.name}
                  </option>
                ))}
              </select>
              <p className="text-xs text-muted-foreground">
                Leave it on the whole class unless you publish section by section.
              </p>
            </div>
          </div>
        </div>

        <DialogFooter className="items-center">
          <p
            className={cn(
              'mr-auto text-sm',
              problem ? 'text-warning-foreground' : 'text-muted-foreground',
            )}
          >
            {problem ?? 'The cards take a few seconds to lay out. Nobody is told.'}
          </p>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={Boolean(problem) || pending} onClick={submit}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {pending ? 'Building…' : 'Create'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
/**
 * Publishing to the families, and the window they get.
 *
 * ── Why the dates are asked for HERE ──────────────────────────────────────
 * They used to be fields four and five of the create form, answered before
 * anybody had seen a card. By the time the cards were reviewed the answer was
 * weeks old and nothing on the screen asked again, so a school that created a
 * run in October released it on October's date. This is the moment the decision
 * is actually made, so this is where it is asked.
 *
 * ── Why "now" is the default and not a date ───────────────────────────────
 * Pressing Publish in a school office means the results are out. So the form
 * opens with both boxes empty and the sentence under the button says what that
 * does: the cards reach the parent portal immediately. A date is the exception
 * — the results are ready on Wednesday and go out on Friday — and it is
 * offered rather than demanded.
 *
 * ── What the end date is for ──────────────────────────────────────────────
 * A reading window that closes. Most report cards never want one, which is why
 * empty means "stays readable"; schools that open results for a fortnight
 * around a parents' evening want one, and had no way to say so without
 * withdrawing the run by hand on the day.
 */
function PublishDialog({
  run,
  onOpenChange,
}: {
  run: ResultRunListRow | null;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');

  /**
   * The boxes are cleared per run rather than on close.
   *
   * A dialog kept mounted holds its state, so a date typed for 6B and
   * abandoned was still sitting there when 6C was opened — and 6C would have
   * been released on a window nobody chose for it. Keyed off the run's id so
   * the reset happens when the subject changes, not when the animation ends.
   */
  const [loaded, setLoaded] = useState<string | null>(null);
  if (run && loaded !== run.id) {
    setLoaded(run.id);
    setFrom(toLocalInput(run.releaseFrom));
    setUntil(toLocalInput(run.releaseUntil));
  }

  const problem =
    from && until && Date.parse(until) <= Date.parse(from)
      ? 'The results cannot stop being readable before they open.'
      : typedHasPassed(until)
        ? 'That closing date has already passed, so no family would ever see the cards.'
        : null;

  const scheduled = typedIsFuture(from);

  function submit() {
    const target = run;
    if (!target) return;
    start(async () => {
      const done = await publishResultRun({
        run_id: target.id,
        release_from: toInstant(from),
        release_until: toInstant(until),
      });
      if (
        toastResult(
          done,
          done.ok && done.data.scheduled
            ? `Scheduled — families will see these on ${formatDateTime(done.data.releaseAt!)}.`
            : 'Published. Families can read these cards now.',
        )
      ) {
        onOpenChange(false);
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={Boolean(run)} onOpenChange={onOpenChange}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Publish {run?.label} to parents</DialogTitle>
          <DialogDescription>
            {run
              ? `${run.cardCount} report card${run.cardCount === 1 ? '' : 's'} for ${run.examName}. Once published, every family on this roll can read their own child's card in the parent portal — and nobody else's.`
              : null}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="publish-from">Families may read from</Label>
            <Input
              id="publish-from"
              type="datetime-local"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Leave it empty to publish now — the cards appear in the portal straight away. A
              future date and time holds them back until then, on its own.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="publish-until">And until</Label>
            <Input
              id="publish-until"
              type="datetime-local"
              value={until}
              onChange={(event) => setUntil(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Optional. Empty means the card stays readable, which is what a report card usually
              is.
            </p>
          </div>

          {run && !run.hasFile && (
            <p className="text-sm text-warning-foreground">
              These cards have not been built, so there is nothing to publish. Press Regenerate
              first.
            </p>
          )}
        </div>

        <DialogFooter className="items-center">
          <p
            className={cn(
              'mr-auto text-sm',
              problem ? 'text-warning-foreground' : 'text-muted-foreground',
            )}
          >
            {problem ??
              (scheduled
                ? `Held back until ${formatDateTime(new Date(from).toISOString())}.`
                : 'Reaches the families immediately.')}
          </p>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button disabled={Boolean(problem) || pending} onClick={submit}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Send className="size-4" aria-hidden />
            )}
            {scheduled ? 'Schedule' : 'Publish to parents'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
/**
 * Moving the window on a run that has not gone out yet.
 *
 * Refused once published, by the action rather than by this dialog — the
 * publication already carries the release moment and 0140 will not move a
 * release that has passed. The menu item is simply absent there, so nobody is
 * offered a form whose Save can only fail.
 */
function RescheduleDialog({
  run,
  onOpenChange,
}: {
  run: ResultRunListRow | null;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [from, setFrom] = useState('');
  const [until, setUntil] = useState('');
  /** Remounts the fields when a different run is opened. */
  const [loaded, setLoaded] = useState<string | null>(null);

  if (run && loaded !== run.id) {
    setLoaded(run.id);
    setFrom(toLocalInput(run.releaseFrom));
    setUntil(toLocalInput(run.releaseUntil));
  }

  const problem =
    until && !from
      ? 'A closing date needs an opening one.'
      : from && until && Date.parse(until) <= Date.parse(from)
        ? 'The results cannot stop being readable before they open.'
        : null;

  return (
    <Dialog open={Boolean(run)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Release window — {run?.label}</DialogTitle>
          <DialogDescription>
            When families may start reading these cards, and when they stop. Nothing here releases
            anything; publishing still does that.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="edit-from">Families may read from</Label>
            <Input
              id="edit-from"
              type="datetime-local"
              value={from}
              onChange={(event) => setFrom(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Empty means the cards are for the office only until someone publishes them.
            </p>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="edit-until">And until</Label>
            <Input
              id="edit-until"
              type="datetime-local"
              value={until}
              disabled={!from}
              onChange={(event) => setUntil(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              Empty means it stays readable, which is what a report card usually is.
            </p>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={Boolean(problem) || pending}
            onClick={() => {
              if (!run) return;
              start(async () => {
                const done = await rescheduleResultRun({
                  run_id: run.id,
                  release_from: toInstant(from),
                  release_until: toInstant(until),
                });
                if (toastResult(done, 'Window saved.')) {
                  onOpenChange(false);
                  router.refresh();
                }
              });
            }}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {problem ?? 'Save the window'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Telling the families — the same act `notifyResults` performs for the
 * assessment view, reached from the run that released the cards.
 *
 * The run carries the exam, the class and the section, which is exactly what
 * the publication is keyed by, so this needs nothing the row does not have.
 */
function NotifyDialog({
  run,
  onOpenChange,
}: {
  run: ResultRunListRow | null;
  onOpenChange: (open: boolean) => void;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [channels, setChannels] = useState<('sms' | 'email' | 'app')[]>(['sms', 'app']);
  const [includeMarks, setIncludeMarks] = useState(false);
  const [attachCard, setAttachCard] = useState(false);
  const [sendAt, setSendAt] = useState('');

  const toggle = (id: 'sms' | 'email' | 'app') =>
    setChannels((held) =>
      held.includes(id) ? held.filter((row) => row !== id) : [...held, id],
    );

  return (
    <Dialog open={Boolean(run)} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Tell the families — {run?.label}</DialogTitle>
          <DialogDescription>
            One message per child, to that child&apos;s own guardian. Nobody is sent anybody
            else&apos;s result.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-2">
            <Label>How to send it</Label>
            {/* A Radix checkbox inside a <label> forwards its own click back at
                itself and hangs the tab, so the tick and its words are one
                button here. See board-atoms' Tickable for the same shape. */}
            {CHANNELS.map((channel) => (
              <button
                key={channel.id}
                type="button"
                role="checkbox"
                aria-checked={channels.includes(channel.id)}
                onClick={() => toggle(channel.id)}
                className="flex w-full cursor-pointer items-start gap-3 rounded-md border border-border px-3 py-2 text-left hover:bg-accent/40"
              >
                <span
                  className={cn(
                    'mt-0.5 flex size-4 shrink-0 items-center justify-center rounded border',
                    channels.includes(channel.id)
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-input',
                  )}
                  aria-hidden
                >
                  {channels.includes(channel.id) && <Check className="size-3" />}
                </span>
                <span>
                  <span className="block text-sm font-medium">{channel.label}</span>
                  <span className="block text-xs text-muted-foreground">{channel.hint}</span>
                </span>
              </button>
            ))}
          </div>

          <div className="space-y-2 rounded-md border border-border px-3 py-3">
            <div className="flex items-start gap-3">
              <Checkbox
                id="notify-marks"
                checked={includeMarks}
                onCheckedChange={(value) => setIncludeMarks(value === true)}
              />
              <div>
                <Label htmlFor="notify-marks">Put the marks in the message</Label>
                <p className="text-xs text-muted-foreground">
                  Reaches a parent with no smartphone — and also whoever is holding the phone. Off
                  by default for that reason.
                </p>
              </div>
            </div>

            <div className="flex items-start gap-3">
              <Checkbox
                id="notify-card"
                checked={attachCard}
                disabled={!channels.includes('email')}
                onCheckedChange={(value) => setAttachCard(value === true)}
              />
              <div>
                <Label htmlFor="notify-card">E-mail the report card itself</Label>
                <p className="text-xs text-muted-foreground">
                  The released design, with this one child&apos;s marks merged into it.
                </p>
              </div>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="notify-at">Send at</Label>
            <Input
              id="notify-at"
              type="datetime-local"
              value={sendAt}
              onChange={(event) => setSendAt(event.target.value)}
            />
            <p className="text-xs text-muted-foreground">
              {isFuture(run?.releaseFrom ?? null)
                ? `These cards are not visible until ${formatDateTime(run!.releaseFrom)}, so a message sent before then would point at nothing.`
                : 'Leave empty to send now.'}
            </p>
          </div>

          {run?.notifiedAt && (
            <p className="rounded-md border border-warning/40 bg-warning-subtle/40 px-3 py-2 text-xs">
              {`These families were already told ${formatDateTime(run.notifiedAt)}. Sending again delivers a second copy.`}
            </p>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button
            disabled={pending || channels.length === 0}
            onClick={() => {
              if (!run) return;
              start(async () => {
                const result = await notifyResults({
                  exam_id: run.examId,
                  class_id: run.classId,
                  section_id: run.sectionId,
                  resend: Boolean(run.notifiedAt),
                  channels,
                  include_marks: includeMarks,
                  attach_card: attachCard,
                  schedule_for: sendAt || null,
                });
                const done = toastResult(
                  result,
                  result.ok
                    ? result.data.queued
                      ? `Queued for ${result.data.families} ${result.data.families === 1 ? 'family' : 'families'}.`
                      : `${result.data.sent} message${result.data.sent === 1 ? '' : 's'} sent to ${result.data.families} ${result.data.families === 1 ? 'family' : 'families'}` +
                        (result.data.failed ? `, ${result.data.failed} failed` : '') +
                        (result.data.skipped ? `, ${result.data.skipped} skipped` : '')
                    : undefined,
                );
                if (done) {
                  onOpenChange(false);
                  router.refresh();
                }
              });
            }}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {sendAt ? 'Queue it' : 'Send now'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
