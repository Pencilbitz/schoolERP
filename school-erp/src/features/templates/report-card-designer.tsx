'use client';

import {
  DndContext,
  DragOverlay,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { forwardRef, memo, useCallback, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';

import {
  BarChart3,
  Camera,
  ChartLine,
  Check,
  ChevronDown,
  ChevronUp,
  Copy,
  Eye,
  GripVertical,
  Heading,
  Image as ImageIcon,
  KeyRound,
  Loader2,
  MessageSquareText,
  Minus,
  MoveVertical,
  PenLine,
  Plus,
  Save,
  School,
  Sigma,
  Redo2,
  Table2,
  Trash2,
  Type,
  Undo2,
  User,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { saveReportCardDesign } from '@/features/templates/report-card-actions';
import { loadReportCardPreview } from '@/features/templates/report-card-preview-actions';
import {
  DEFAULT_THEME,
  FONT_CHOICES,
  MARKS_COLUMNS,
  MARKS_COLUMN_LABELS,
  MAX_SUBJECT_SLOTS,
  REMARK_LABELS,
  REMARK_TOKENS,
  THEME_PRESETS,
  barRowsFrom,
  compileBlocks,
  designProblems,
  newBlock,
  safeTheme,
  starterCard,
  type BlockType,
  type CardBlock,
  type CardTheme,
  type MarksColumn,
  type RemarkToken,
} from '@/features/templates/report-card-blocks';
import { SAMPLE_TERM_ROWS } from '@/features/templates/sample';
import { useTransition } from '@/hooks/use-transition';
import { createClient } from '@/lib/supabase/client';
import { renderTemplate } from '@/features/templates/merge';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { SubjectMetric } from '@/features/exams/mark-table';
import { filterVariables, paletteFor } from '@/features/templates/variables';
import type { PageSize, TemplateMergeFieldRow } from '@/types/database';

/**
 * The report card designer — a card built by arranging blocks, not by writing
 * HTML.
 *
 * ── Why this exists beside a perfectly good WYSIWYG editor ────────────────
 * The template designer is CKEditor over `{{token}}` markup, and it is the
 * right tool for a letter. A report card is not a letter. Its centre is a table
 * whose ONE body row must mention `{{line_subject}}` and friends, because that
 * is what `expandRows` repeats per subject — a rule that is invisible in a
 * WYSIWYG surface and, got wrong, produces a card that prints one subject or
 * twelve blank rows with no message either way.
 *
 * Blocks make that structural. There is no way to author two repeating rows,
 * because there is no way to author a row at all: you choose which columns a
 * marks table has, and the compiler emits the row.
 *
 * ── What this is NOT ──────────────────────────────────────────────────────
 * Not a second renderer. Everything here compiles to the same HTML column the
 * print path, the parent portal and the publish stamp already read (0324), so
 * a card built here prints through the code that has always printed cards.
 */

/**
 * The palette, grouped and coloured.
 *
 * Thirteen identical grey rows is a list somebody reads top to bottom every
 * time. The groups say what KIND of thing each block is — the school's own
 * details, the child's, the marks, and the furniture — and the icon colour
 * carries that grouping down onto the canvas, so a card with eight blocks on it
 * can be scanned rather than read.
 */
const PALETTE: {
  type: BlockType;
  label: string;
  hint: string;
  icon: React.ComponentType<{ className?: string; 'aria-hidden'?: boolean }>;
  group: 'school' | 'child' | 'marks' | 'extra';
}[] = [
  { type: 'header', label: 'School header', hint: 'Name, address and phone', icon: School, group: 'school' },
  { type: 'title', label: 'Title', hint: '“Report card — Half Yearly”', icon: Heading, group: 'school' },
  { type: 'student', label: "Child's details", hint: 'Name, admission no, class', icon: User, group: 'child' },
  { type: 'photo', label: "Child's photo", hint: 'A framed box, one per child', icon: Camera, group: 'child' },
  { type: 'marks_table', label: 'Marks table', hint: 'Per subject, or a fixed number of rows', icon: Table2, group: 'marks' },
  /* The consolidated year grid. Beside the marks table rather than a setting on
     it: the two are different shapes, and one block carrying both sets of
     options would show every card the settings of the shape it is not. */
  { type: 'marks_grid', label: 'Year grid', hint: 'Terms across, subjects down — with totals', icon: Table2, group: 'marks' },
  {
    type: 'subject_graph',
    label: 'Subject bars',
    hint: 'A bar per subject, printable',
    icon: BarChart3,
    group: 'marks',
  },
  {
    type: 'term_graph',
    label: 'Term progress',
    hint: 'A bar per term of the year',
    icon: ChartLine,
    group: 'marks',
  },
  { type: 'totals', label: 'Totals strip', hint: 'Total, percentage, grade', icon: Sigma, group: 'marks' },
  { type: 'grade_key', label: 'Grade key', hint: 'The legend for the scale', icon: KeyRound, group: 'marks' },
  { type: 'remarks', label: 'Remarks', hint: 'What the teachers wrote', icon: MessageSquareText, group: 'marks' },
  { type: 'signatures', label: 'Signatures', hint: 'Ruled lines to sign on', icon: PenLine, group: 'extra' },
  { type: 'text', label: 'Free text', hint: 'Any words, with keywords', icon: Type, group: 'extra' },
  { type: 'image', label: 'Image', hint: 'A crest, badge or scanned sign', icon: ImageIcon, group: 'extra' },
  { type: 'divider', label: 'Divider', hint: 'A horizontal rule', icon: Minus, group: 'extra' },
  { type: 'spacer', label: 'Spacer', hint: 'Blank vertical space', icon: MoveVertical, group: 'extra' },
];

const GROUP_LABELS: Record<'school' | 'child' | 'marks' | 'extra', string> = {
  school: 'The school',
  child: 'The child',
  marks: 'The marks',
  extra: 'Anything else',
};

/**
 * Written out per group rather than built from a template string: Tailwind
 * scans source text, so `bg-${group}-subtle` reaches the browser as nothing.
 */
const GROUP_TONES: Record<'school' | 'child' | 'marks' | 'extra', string> = {
  school: 'bg-primary-subtle text-primary-subtle-foreground',
  child: 'bg-info-subtle text-info-strong',
  marks: 'bg-warning-subtle text-warning-strong',
  extra: 'bg-muted text-muted-foreground',
};

const BLOCK_ICONS = new Map(PALETTE.map((entry) => [entry.type, entry]));

/** One point in the undo history — everything a design is. */
interface Snapshot {
  blocks: CardBlock[];
  theme: CardTheme;
}

/**
 * `raw` is deliberately absent from PALETTE — it is not a thing anybody adds.
 * `blocksFromHtml` produces one when it meets markup this designer did not
 * write, so it needs a name and an icon here without appearing in the "Blocks"
 * list as something to drag onto a card.
 */
const BLOCK_LABELS: Record<BlockType, string> = {
  ...(Object.fromEntries(PALETTE.map((entry) => [entry.type, entry.label])) as Record<
    BlockType,
    string
  >),
  raw: 'Your own HTML',
};

interface DesignerProps {
  templateId: string;
  templateName: string;
  pageSize: PageSize;
  /** The saved block list, or null for a template authored as raw HTML. */
  blocks: CardBlock[] | null;
  /** The saved palette, or null for the compiler's defaults. */
  theme: Partial<CardTheme> | null;
  /** Tenant-prefixed upload path, so one school's images stay its own. */
  schoolId: string;
  /** Whether that raw HTML has anything in it worth warning about. */
  hasHandWrittenHtml: boolean;
  /**
   * 0324's two doors have drifted apart on THIS card: its HTML was edited by
   * hand after the blocks were compiled.
   */
  htmlEditedByHand: boolean;
  /**
   * …and the edit is being carried through as a block, rather than merely
   * detected. False for a card compiled before the markers existed, where
   * saving here still replaces it — see the design page.
   */
  htmlCarried: boolean;
  /**
   * The card exactly as stored, for the one case the reader cannot rescue.
   *
   * A card written before the markers existed AND re-serialised since — the
   * HTML editor's CKEditor reorders style properties on save — shares no bytes
   * with what its blocks compile to, so neither the markers nor the content can
   * find it. Rather than leave the designer a hazard on such a card, it offers
   * to take the whole thing in as one carried region: nothing is lost, and the
   * person chooses it rather than having it happen to them.
   */
  storedHtml: string;
  mergeFields: TemplateMergeFieldRow[];
  sampleValues: Record<string, string>;
  sampleLines: Record<string, string>[];
  /**
   * Real class-and-assessment pairs the preview can be drawn against, so a
   * school sees its OWN subject names and count rather than a generic list.
   */
  previewSources: { examId: string; examName: string; classId: string; className: string }[];
  /**
   * Open with Save already live. Set when the canvas was derived from an
   * unpublished HTML draft: the canvas already differs from the published card,
   * so "nothing changed yet" is false even before the first block is touched —
   * and the draft banner promises that Save design publishes what is shown.
   */
  startDirty?: boolean;
  canEdit: boolean;
}

/** The figures a year grid may carry per assessment. */
const GRID_METRICS: { value: SubjectMetric; label: string }[] = [
  { value: 'marks', label: 'Marks' },
  { value: 'scaled_marks', label: 'Weightage' },
  { value: 'grade', label: 'Grade' },
  { value: 'percentage', label: '%' },
  { value: 'max_marks', label: 'Max' },
];

export function ReportCardDesigner({
  templateId,
  templateName,
  pageSize,
  blocks: saved,
  theme: savedTheme,
  schoolId,
  hasHandWrittenHtml,
  htmlEditedByHand,
  htmlCarried,
  storedHtml,
  mergeFields,
  sampleValues,
  sampleLines,
  previewSources,
  startDirty = false,
  canEdit,
}: DesignerProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  /**
   * The design this screen opened on — computed ONCE.
   *
   * ── The bug this shape exists to prevent ──────────────────────────────────
   * `starterCard()` mints fresh block ids from a module counter every time it
   * is called, and it was being called twice per render: once in this state
   * initializer and once inside the `dirty` comparison. Two consequences, both
   * silent:
   *
   *   * `dirty` compared the current blocks against a starter whose ids were
   *     different every render, so it was ALWAYS true — Save lit up on a card
   *     nobody had touched.
   *   * the server and the client generated different ids, so the canvas's
   *     `data-block-id`s disagreed and React reported a hydration mismatch on
   *     the whole iframe.
   *
   * A LAZY `useState` initializer, not `useMemo` and not a ref: memo is a hint
   * React may discard, a ref may not be read during render, and a lazy
   * initializer is the one form that is both guaranteed to run exactly once and
   * legal here.
   */
  const [baseline] = useState<CardBlock[]>(() => saved ?? starterCard());

  const [blocks, setBlocks] = useState<CardBlock[]>(baseline);
  const [theme, setTheme] = useState<CardTheme>(safeTheme(savedTheme));
  const [selected, setSelected] = useState<string | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  /** The block whose text box last had the caret — where a chip lands. */
  const focusedText = useRef<string | null>(null);
  const frameRef = useRef<HTMLIFrameElement>(null);

  /**
   * Which real class the preview is drawn against. Empty is the generic
   * sample, which is all a school with no assessment set up yet can have.
   */
  const [previewKey, setPreviewKey] = useState('');
  const [realSample, setRealSample] = useState<{
    lines: Record<string, string>[];
    values: Record<string, string>;
  } | null>(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  /* ---------------------------------------------------------------- */
  /* Undo and redo                                                     */
  /* ---------------------------------------------------------------- */

  /**
   * A design tool without undo is a design tool people are afraid of.
   *
   * The stack holds whole snapshots rather than diffs: a card is a few dozen
   * small objects, so a snapshot costs almost nothing, and the alternative —
   * inverse operations per edit — is a second implementation of every change
   * that has to stay in step with the first.
   */
  const [past, setPast] = useState<Snapshot[]>([]);
  const [future, setFuture] = useState<Snapshot[]>([]);

  /*
    The current state, readable from STABLE callbacks.

    Every handler below used to close over `blocks`/`theme` and so changed
    identity on every edit — which re-attached the window keydown listener per
    keystroke and made memoising the layer rows impossible (seven fresh
    closures per row per render). The refs are written in an effect rather
    than during render (the React Compiler refuses render-time ref writes),
    and the callbacks reading them keep the empty dependency list for the life
    of the screen.
  */
  const blocksRef = useRef(blocks);
  const themeRef = useRef(theme);
  const selectedRef = useRef(selected);
  useEffect(() => {
    blocksRef.current = blocks;
    themeRef.current = theme;
    selectedRef.current = selected;
  });

  /**
   * What the last commit edited, for coalescing.
   *
   * Typing a sentence into a text block arrives as ~40 patches, and a stack
   * that snapshots each one makes undo step back a character at a time while
   * real structural edits fall off the 50-snapshot cap. Commits naming the
   * same key within a short burst keep only the FIRST snapshot — undo returns
   * to before the burst — and anything structural commits with no key, which
   * also ends the burst.
   */
  const lastCommit = useRef<{ key: string; at: number } | null>(null);

  const commit = useCallback((next: Partial<Snapshot>, key?: string) => {
    const now = Date.now();
    const burst =
      key !== undefined && lastCommit.current?.key === key && now - lastCommit.current.at < 800;
    lastCommit.current = key === undefined ? null : { key, at: now };
    if (!burst) {
      setPast((stack) => [
        ...stack.slice(-49),
        { blocks: blocksRef.current, theme: themeRef.current },
      ]);
    }
    setFuture((forward) => (forward.length ? [] : forward));
    if (next.blocks) setBlocks(next.blocks);
    if (next.theme) setTheme(next.theme);
  }, []);

  const undo = useCallback(() => {
    lastCommit.current = null;
    setPast((stack) => {
      const previous = stack[stack.length - 1];
      if (!previous) return stack;
      setFuture((forward) => [
        { blocks: blocksRef.current, theme: themeRef.current },
        ...forward,
      ]);
      setBlocks(previous.blocks);
      setTheme(previous.theme);
      return stack.slice(0, -1);
    });
  }, []);

  const redo = useCallback(() => {
    lastCommit.current = null;
    setFuture((stack) => {
      const next = stack[0];
      if (!next) return stack;
      setPast((back) => [...back, { blocks: blocksRef.current, theme: themeRef.current }]);
      setBlocks(next.blocks);
      setTheme(next.theme);
      return stack.slice(1);
    });
  }, []);

  /* ---------------------------------------------------------------- */
  /* The canvas                                                        */
  /* ---------------------------------------------------------------- */

  const [zoom, setZoom] = useState(100);

  /**
   * The real class's values sit ON TOP of the generic sample, never instead of
   * it. The action returns only what it can know — subject rows, the exam name,
   * the totals — and everything else on the card (the child's name, the
   * remarks, the grade key) still needs a value or the preview fills with raw
   * `{{tokens}}` exactly where a school is judging column widths.
   */
  /**
   * The canvas is the same card, compiled in selectable mode.
   *
   * Not the plain `html` above: that one is what would be SAVED, and it must
   * never carry the editor's `data-block-id` hooks. Two compiles of the same
   * blocks is cheap and keeps the two jobs — "what prints" and "what you can
   * click" — impossible to confuse.
   */
  /*
    The canvas compiles at DEFERRED priority. `compileBlocks` plus the full
    `renderTemplate` pipeline is O(card size), and it used to run synchronously
    inside every keystroke's render — the hottest path on this screen, and the
    srcDoc it feeds reloads the whole iframe document on top. Typing now
    re-renders the inspector at urgent priority against the previous canvas;
    the recompile runs when the burst pauses, skipping intermediate states.
  */
  const deferredBlocks = useDeferredValue(blocks);
  const deferredTheme = useDeferredValue(theme);

  const preview = useMemo(() => {
    const lines = realSample?.lines ?? sampleLines;

    return renderTemplate(
      compileBlocks(deferredBlocks, deferredTheme, { selectable: true }),
      { ...sampleValues, ...(realSample?.values ?? {}) },
      lines,
      {
        /* The term group is illustrative on both paths: the real-subject
           preview reads one class's subject list, and a class does not have a
           different set of terms. */
        term: SAMPLE_TERM_ROWS,
        /* The chart's rows, through the same function the print path uses, so
           the canvas cannot chart a different set of subjects from the card it
           is previewing. */
        bar: barRowsFrom(lines),
      },
    );
  }, [deferredBlocks, deferredTheme, sampleValues, sampleLines, realSample]);
  /**
   * Which subject sits at which POSITION — the list the Rows control shows.
   *
   * A fixed-slot table addresses subjects by number, and a number on its own
   * tells a designer nothing: "row 3" is only useful once you know row 3 is
   * Mathematics. This is the same list the preview is drawn from, so what the
   * control names and what the canvas prints cannot disagree.
   *
   * `gradeOnly` marks the co-scholastic subjects — the ones carrying a grade
   * and no mark. The card builder gives them the last sort orders, so they
   * cluster at the end, and a school wanting them in their own table needs to
   * see which positions they are.
   */
  const subjectSlots = useMemo(
    () =>
      (realSample?.lines ?? sampleLines).map((line, index) => ({
        position: index + 1,
        name: line.line_subject ?? '',
        gradeOnly: !line.line_max || line.line_max === '0',
      })),
    [realSample, sampleLines],
  );

  const problems = useMemo(() => designProblems(blocks), [blocks]);

  /*
    Serialize the baseline on open and after saving. The live design compares
    at deferred priority because this only drives the toolbar's save state.
  */
  const [baselineJson, setBaselineJson] = useState(() => JSON.stringify(baseline));
  const [savedThemeJson, setSavedThemeJson] = useState(() => JSON.stringify(safeTheme(savedTheme)));
  const [draftNeedsSave, setDraftNeedsSave] = useState(startDirty);
  const dirty = useMemo(
    () =>
      draftNeedsSave ||
      JSON.stringify(deferredBlocks) !== baselineJson ||
      JSON.stringify(deferredTheme) !== savedThemeJson,
    [draftNeedsSave, deferredBlocks, baselineJson, deferredTheme, savedThemeJson],
  );

  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates }),
  );

  /**
   * Every mutation goes through `commit`, which is what makes undo complete.
   *
   * A change that called `setBlocks` directly would still edit the card and
   * would silently be un-undoable — the worst kind of gap, because it only
   * shows up when somebody is trying to recover from a mistake.
   */
  /*
    Every mutator below reads the card through `blocksRef`, so each is one
    stable function for the life of the screen — the memoised layer rows and
    the once-mounted listeners all hold the same reference. A patch is keyed
    per block: a typing or slider burst against one block is one undo step.
  */
  const patch = useCallback(
    (id: string, change: Partial<CardBlock>) =>
      commit(
        {
          blocks: blocksRef.current.map((block) =>
            block.id === id ? { ...block, ...change } : block,
          ),
        },
        `patch:${id}`,
      ),
    [commit],
  );

  const add = useCallback(
    (type: BlockType) => {
      const rows = blocksRef.current;
      const block = newBlock(type);
      // Dropped in after whatever is selected, not always at the end: somebody
      // who has just clicked the header and reached for "Title" means there.
      const at = selectedRef.current
        ? rows.findIndex((row) => row.id === selectedRef.current) + 1
        : rows.length;
      const next = [...rows];
      next.splice(at, 0, block);
      commit({ blocks: next });
      setSelected(block.id);
    },
    [commit],
  );

  const remove = useCallback(
    (id: string) => {
      setSelected((current) => (current === id ? null : current));
      commit({ blocks: blocksRef.current.filter((block) => block.id !== id) });
    },
    [commit],
  );

  const duplicate = useCallback(
    (id: string) => {
      const rows = blocksRef.current;
      const index = rows.findIndex((block) => block.id === id);
      if (index < 0) return;
      const copy = { ...rows[index], id: newBlock(rows[index].type).id };
      const next = [...rows];
      next.splice(index + 1, 0, copy);
      commit({ blocks: next });
      setSelected(copy.id);
    },
    [commit],
  );

  /** Patch the block AFTER the named one — the width panel's "shares a row". */
  const patchNeighbour = useCallback(
    (id: string, change: Partial<CardBlock>) => {
      const rows = blocksRef.current;
      const next = rows[rows.findIndex((row) => row.id === id) + 1];
      if (!next) return;
      commit({
        blocks: rows.map((row) => (row.id === next.id ? { ...row, ...change } : row)),
      });
    },
    [commit],
  );

  const select = useCallback(
    (id: string) => setSelected((current) => (current === id ? null : id)),
    [],
  );
  const focusText = useCallback((id: string) => {
    focusedText.current = id;
  }, []);

  /**
   * Up and down, beside the drag handle.
   *
   * Dragging works, but the layers rail is 20rem wide and a block can need to
   * travel past six others — which is exactly the case that matters, because
   * two blocks only share a row when they are ADJACENT. A school that adds the
   * photo last and wants it beside the details has to move it six places, and
   * doing that by drag in a narrow column is a fight.
   */
  const move = useCallback(
    (id: string, direction: -1 | 1) => {
      const rows = blocksRef.current;
      const index = rows.findIndex((block) => block.id === id);
      const to = index + direction;
      if (index < 0 || to < 0 || to >= rows.length) return;
      commit({ blocks: arrayMove(rows, index, to) });
    },
    [commit],
  );

  function handleDragEnd(event: DragEndEvent) {
    setDragging(null);
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const from = blocks.findIndex((block) => block.id === active.id);
    const to = blocks.findIndex((block) => block.id === over.id);
    if (from < 0 || to < 0) return;
    commit({ blocks: arrayMove(blocks, from, to) });
  }

  /* ---------------------------------------------------------------- */
  /* Clicking the card itself                                          */
  /* ---------------------------------------------------------------- */

  /**
   * The canvas talks back.
   *
   * The card is rendered in an iframe so it inherits none of the app's CSS and
   * stays a truthful preview of print. That isolation is also why selection
   * needs a message: the parent cannot attach a handler across the boundary, so
   * a small script inside posts the id of whatever was clicked.
   *
   * Only messages from THIS iframe's window are honoured — a page can receive
   * `postMessage` from anywhere, and acting on a block id from an unknown
   * sender would let another frame drive the editor.
   */
  useEffect(() => {
    function onMessage(event: MessageEvent) {
      if (event.source !== frameRef.current?.contentWindow) return;
      const data = event.data as { source?: string; type?: string; id?: string };
      if (data?.source !== 'report-card-canvas') return;

      if (data.type === 'select') setSelected(data.id ?? null);
      if (data.type === 'clear') setSelected(null);

      /*
        A finished drag on pinned artwork. One commit per gesture — the live
        movement happened inside the frame as style writes — so undo steps back
        over whole drags, not pixels.
      */
      if (data.type === 'place' && data.id) {
        const geometry = data as { x?: number; y?: number; width?: number };
        // `patch` is stable (it reads the card through a ref), so the listener
        // mounted once cannot commit a drag through a stale copy of the card.
        patch(
          data.id,
          geometry.width !== undefined
            ? { width: geometry.width }
            : { x: geometry.x, y: geometry.y },
        );
      }
    }

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [patch]);

  /* Keyboard: the two shortcuts every builder has. */
  useEffect(() => {
    function onKey(event: KeyboardEvent) {
      const target = event.target as HTMLElement | null;
      // Never while somebody is typing into a field.
      if (target && /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName)) return;

      const meta = event.metaKey || event.ctrlKey;
      if (meta && event.key.toLowerCase() === 'z') {
        event.preventDefault();
        if (event.shiftKey) redo();
        else undo();
        return;
      }
      if ((event.key === 'Delete' || event.key === 'Backspace') && selected && canEdit) {
        event.preventDefault();
        remove(selected);
      }
    }

    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [undo, redo, remove, selected, canEdit]);

  /**
   * Put a keyword into the text block the person was last typing in.
   *
   * ── Why it appends rather than inserting at the caret ─────────────────────
   * A caret position inside a React-controlled input is only knowable while
   * that input still has focus, and clicking the chip has already taken it
   * away. Restoring it means tracking selection on every keystroke to be right
   * about it some of the time. Appending is right all of the time, and the
   * result is one drag away from where it should be.
   */
  const insertToken = useCallback(
    (token: string) => {
      const target =
        focusedText.current &&
        blocksRef.current.find(
          (block) =>
            block.id === focusedText.current && (block.type === 'text' || block.type === 'title'),
        );

      if (!target) return false;
      patch(target.id, { text: `${target.text ?? ''}$!{${token}}` });
      return true;
    },
    [patch],
  );

  function save(openHtml = false) {
    if (pending) return;
    const savingBlocks = blocksRef.current;
    const savingTheme = themeRef.current;
    startTransition(async () => {
      const done = toastResult(
        await saveReportCardDesign({ template_id: templateId, blocks: savingBlocks, theme: savingTheme }),
        'Design saved.',
      );
      if (done) {
        // A saved design is a new baseline; keeping the stack would let undo
        // walk back past a save into a state the database no longer holds.
        const hasNewEdits = blocksRef.current !== savingBlocks || themeRef.current !== savingTheme;
        setBaselineJson(JSON.stringify(savingBlocks));
        setSavedThemeJson(JSON.stringify(savingTheme));
        setDraftNeedsSave(false);
        if (!hasNewEdits) {
          setPast([]);
          setFuture([]);
          if (openHtml) {
            router.push(`/settings/report-card/${templateId}?view=html`);
            return;
          }
        }
        router.refresh();
      }
    });
  }

  return (
    <div className="space-y-4">
      {/* ------------------------------------------------------- Toolbar */}
      <div className="sticky top-0 z-10 flex flex-wrap items-center gap-3 rounded-card border border-card-border bg-card/95 shadow-[var(--card-shadow)] p-3 backdrop-blur supports-[backdrop-filter]:bg-card/80">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground">
          <Eye className="size-4" aria-hidden />
        </span>
        <div className="min-w-0">
          <p className="truncate text-sm font-semibold">{templateName}</p>
          <p className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <span>
              {blocks.length} block{blocks.length === 1 ? '' : 's'} · {pageSize}
            </span>
            {dirty && (
              <span className="inline-flex items-center gap-1 rounded-full bg-warning-subtle px-1.5 py-0.5 font-medium text-warning-strong">
                unsaved
              </span>
            )}
          </p>
        </div>

        <div className="ml-auto flex flex-wrap items-center justify-end gap-2">
          {canEdit && (
            <>
              {/* Undo / redo, where every builder puts them. */}
              <div className="flex items-center rounded-lg border border-input">
                <button
                  type="button"
                  onClick={undo}
                  disabled={past.length === 0}
                  title="Undo (⌘Z)"
                  aria-label="Undo"
                  className="flex h-[2.125rem] w-8 items-center justify-center rounded-l-lg text-muted-foreground transition-colors hover:bg-surface hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <Undo2 className="size-4" aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={redo}
                  disabled={future.length === 0}
                  title="Redo (⇧⌘Z)"
                  aria-label="Redo"
                  className="flex h-[2.125rem] w-8 items-center justify-center rounded-r-lg border-l border-input text-muted-foreground transition-colors hover:bg-surface hover:text-foreground disabled:opacity-40 disabled:hover:bg-transparent"
                >
                  <Redo2 className="size-4" aria-hidden />
                </button>
              </div>

              {/* Zoom. A report card is judged at the size it prints. */}
              <div className="flex items-center rounded-lg border border-input">
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.max(50, z - 10))}
                  disabled={zoom <= 50}
                  aria-label="Zoom out"
                  className="flex h-[2.125rem] w-8 items-center justify-center rounded-l-lg text-muted-foreground transition-colors hover:bg-surface hover:text-foreground disabled:opacity-40"
                >
                  <Minus className="size-3.5" aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => setZoom(100)}
                  title="Back to 100%"
                  className="w-12 border-x border-input text-center text-xs font-medium tabular-nums text-muted-foreground transition-colors hover:text-foreground"
                >
                  {zoom}%
                </button>
                <button
                  type="button"
                  onClick={() => setZoom((z) => Math.min(150, z + 10))}
                  disabled={zoom >= 150}
                  aria-label="Zoom in"
                  className="flex h-[2.125rem] w-8 items-center justify-center rounded-r-lg text-muted-foreground transition-colors hover:bg-surface hover:text-foreground disabled:opacity-40"
                >
                  <Plus className="size-3.5" aria-hidden />
                </button>
              </div>
            </>
          )}

          {/* One height across the row: these two at the default 36px, and the
              undo and zoom groups 34px inside their 1px border. They were 40,
              32 and 34. */}
          {canEdit && (
            <Button
              disabled={pending || !dirty || problems.length > 0}
              onClick={() => save()}
              title={
                problems.length > 0
                  ? 'Fix what is listed below before saving'
                  : 'Save the design and compile the card'
              }
            >
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              Save design
            </Button>
          )}
          {canEdit && (
            <Button
              type="button"
              variant="outline"
              disabled={pending || !dirty || problems.length > 0}
              onClick={() => save(true)}
            >
              Save and open HTML
            </Button>
          )}
        </div>
      </div>

      {/*
        The card and its blocks have come apart. Whether that is survivable
        depends on whether the stored card carries the markers — see
        `htmlCarried`. Saying "it is carried" over a card that will in fact be
        replaced would be the same kind of lie the old notice was written to
        end, so the two cases say different things.
      */}
      {/*
        The notices stack between the toolbar and the canvas on every visit to
        an affected card, and the canvas is the screen — so each costs one line
        until it is opened, and the one-line half says the operative fact.
      */}
      {htmlEditedByHand && htmlCarried && (
        <details className="rounded-lg border border-info/40 bg-info/5 px-4 py-2 text-sm">
          <summary className="cursor-pointer select-none">
            Part of this card was written in the HTML editor — carried here as{' '}
            <strong>&ldquo;Your own HTML&rdquo;</strong>.
          </summary>
          <p className="mt-2 text-muted-foreground">
            Move it, duplicate it or remove it, and saving keeps it exactly as written.{' '}
            <Link href={`/settings/report-card/${templateId}`} className="underline">
              Change what it says in the HTML editor
            </Link>
            .
          </p>
        </details>
      )}

      {htmlEditedByHand && !htmlCarried && (
        <details className="rounded-lg border border-warning/40 bg-warning/5 px-4 py-2 text-sm">
          <summary className="cursor-pointer select-none">
            This card&rsquo;s HTML was hand-edited before edits could be carried — saving here{' '}
            <strong>replaces the hand-edited card</strong>.
          </summary>
          <p className="mt-2 text-muted-foreground">
            The hand edit predates the markers this designer carries edits by, so the two no
            longer match. The old card is kept in the version history.
          </p>
          <div className="mt-2 flex flex-wrap items-center gap-3">
            <Button
              type="button"
              size="sm"
              variant="outline"
              disabled={!canEdit}
              onClick={() =>
                /*
                  Take the card in whole. One carried region holding every byte
                  of it: the design stops being editable block by block, which it
                  effectively already is, and in exchange nothing is lost and the
                  next save reproduces it exactly.
                */
                commit({
                  blocks: [{ id: 'raw-kept', type: 'raw', html: storedHtml }],
                })
              }
            >
              Keep my HTML as it is
            </Button>
            <Link href={`/settings/report-card/${templateId}`} className="underline">
              Or edit it where it was written
            </Link>
          </div>
        </details>
      )}

      {hasHandWrittenHtml && saved === null && (
        <details className="rounded-lg border border-warning/40 bg-warning/5 px-4 py-2 text-sm">
          <summary className="cursor-pointer select-none">
            This card was written as HTML by hand — saving a block design{' '}
            <strong>replaces that layout</strong>.
          </summary>
          <p className="mt-2 text-muted-foreground">
            The old one is kept in the version history, so it can be restored. Leave this screen
            without saving to keep it as it is.
          </p>
        </details>
      )}

      {problems.length > 0 && (
        <ul className="space-y-1 rounded-lg border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive">
          {problems.map((problem) => (
            <li key={problem}>{problem}</li>
          ))}
        </ul>
      )}

      {/*
        Canvas in the middle, tools either side — the arrangement every visual
        builder converges on, because the thing being made should be the biggest
        thing on screen and the tools should not move when you switch between
        them.
      */}
      <div className="grid gap-4 xl:grid-cols-[15rem_minmax(0,1fr)_20rem]">
        {/*
          ----------------------------------------------------- Palette

          ── Why the two side columns stick and scroll themselves ────────────
          The page stood 2,206px tall on a 900px screen, in three columns that
          scrolled as one. So dragging a block out of the palette and dropping
          it among the layers meant scrolling the whole document between the two
          — and the toolbar, the zoom and Save went off the top while you did
          it. Each side column is capped to the viewport and scrolls its own
          list now, which is the shape `template-designer.tsx` already uses for
          the panel beside the HTML editor.
        */}
        <div className="space-y-4 xl:sticky xl:top-20 xl:max-h-[calc(100vh-7rem)] xl:overflow-y-auto xl:pr-1">
          <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
            <h3 className="border-b border-border bg-surface/50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Blocks
            </h3>
            <div className="space-y-3 p-3">
              {(['school', 'child', 'marks', 'extra'] as const).map((group) => (
                <div key={group}>
                  <p className="mb-1.5 text-[11px] font-medium uppercase tracking-wide text-muted-foreground/80">
                    {GROUP_LABELS[group]}
                  </p>
                  <div className="space-y-1">
                    {PALETTE.filter((entry) => entry.group === group).map((entry) => {
                      const Icon = entry.icon;
                      return (
                        <button
                          key={entry.type}
                          type="button"
                          disabled={!canEdit}
                          onClick={() => add(entry.type)}
                          title={entry.hint}
                          className="group flex w-full items-center gap-2 rounded-lg border border-transparent px-2 py-1.5 text-left transition-all hover:border-border hover:bg-surface/60 hover:shadow-sm disabled:opacity-50"
                        >
                          <span
                            className={cn(
                              'flex size-6 shrink-0 items-center justify-center rounded-md',
                              GROUP_TONES[entry.group],
                            )}
                          >
                            <Icon className="size-3.5" aria-hidden />
                          </span>
                          <span className="min-w-0 flex-1 truncate text-sm">{entry.label}</span>
                          <Plus
                            className="size-3.5 shrink-0 text-muted-foreground opacity-0 transition-opacity group-hover:opacity-100"
                            aria-hidden
                          />
                        </button>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* ------------------------------------------------------ Look */}
          <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
            <h3 className="border-b border-border bg-surface/50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Look
            </h3>
            <div className="p-3">
            <p className="mb-1.5 text-xs text-muted-foreground">Start from</p>
            <div className="mb-3 flex flex-wrap gap-1.5">
              {THEME_PRESETS.map((preset) => (
                <button
                  key={preset.key}
                  type="button"
                  disabled={!canEdit}
                  /* Through commit, not setTheme: a theme change used to be
                     the one edit undo could not take back. */
                  onClick={() => commit({ theme: preset.theme })}
                  className={cn(
                    'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-xs transition-colors',
                    theme.accent === preset.theme.accent &&
                      theme.fontFamily === preset.theme.fontFamily
                      ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                      : 'border-input bg-background text-muted-foreground hover:text-foreground',
                  )}
                >
                  <span
                    aria-hidden
                    className="size-3 rounded-full border border-border"
                    style={{ background: preset.theme.accent }}
                  />
                  {preset.label}
                </button>
              ))}
            </div>

            <div className="space-y-2">
              <Swatch
                label="Accent"
                hint="Table headings and rules"
                value={theme.accent}
                disabled={!canEdit}
                onChange={(accent) => commit({ theme: { ...theme, accent } }, 'theme')}
              />
              <Swatch
                label="Heading text"
                hint="Drawn on the accent"
                value={theme.onAccent}
                disabled={!canEdit}
                onChange={(onAccent) => commit({ theme: { ...theme, onAccent } }, 'theme')}
              />
              <Swatch
                label="Body text"
                value={theme.ink}
                disabled={!canEdit}
                onChange={(ink) => commit({ theme: { ...theme, ink } }, 'theme')}
              />
              <Swatch
                label="Labels"
                value={theme.muted}
                disabled={!canEdit}
                onChange={(muted) => commit({ theme: { ...theme, muted } }, 'theme')}
              />
              <Swatch
                label="Lines"
                value={theme.rule}
                disabled={!canEdit}
                onChange={(rule) => commit({ theme: { ...theme, rule } }, 'theme')}
              />
              <Swatch
                label="Page"
                value={theme.page}
                disabled={!canEdit}
                onChange={(page) => commit({ theme: { ...theme, page } }, 'theme')}
              />

              <Labelled label="Font">
                <select
                  value={theme.fontFamily}
                  disabled={!canEdit}
                  onChange={(event) => commit({ theme: { ...theme, fontFamily: event.target.value } })}
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  {FONT_CHOICES.map((font) => (
                    <option key={font.value} value={font.value}>
                      {font.label}
                    </option>
                  ))}
                </select>
              </Labelled>

              <Labelled label="Base text size" hint="Everything else scales from this.">
                <Input
                  type="number"
                  min={6}
                  max={24}
                  value={theme.fontSize}
                  disabled={!canEdit}
                  onChange={(event) =>
                    commit({ theme: { ...theme, fontSize: Number(event.target.value) || 12 } }, 'theme')
                  }
                  className="h-8"
                />
              </Labelled>

              {canEdit && (
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="w-full"
                  onClick={() => commit({ theme: DEFAULT_THEME })}
                >
                  Back to plain
                </Button>
              )}
            </div>
            </div>
          </section>

          {/* --------------------------------------------------- Keywords */}
          <KeywordsPanel mergeFields={mergeFields} canEdit={canEdit} onPick={insertToken} />
        </div>

        {/* ------------------------------------------------------ Canvas */}
        <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <h3 className="flex items-center gap-1.5 border-b border-border bg-surface/50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            <Eye className="size-3.5 shrink-0" aria-hidden />
            The card
            <span className="hidden font-normal normal-case tracking-normal sm:inline">
              — click anything on it to change it
            </span>
            {loadingPreview && <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />}
            {/*
              Which class the rows come from — in the header row, not stacked
              above the canvas: the card is the biggest thing this column owns,
              and the stacked control spent ~90px of its height saying what a
              title attribute can. A generic sample proves the row repeats and
              nothing else; the questions actually being answered — does
              "Second Language — Hindi" wrap, are there eleven rows or five —
              are decided by the school's own setup, so the preview points at it.
            */}
            <select
              value={previewKey}
              aria-label="Show subjects from"
              title="Pick a class to preview this card against your own subject names and count. The marks shown stay made up."
                onChange={(event) => {
                  const key = event.target.value;
                  setPreviewKey(key);

                  if (!key) {
                    setRealSample(null);
                    return;
                  }

                  const [examId, classId] = key.split('|');
                  setLoadingPreview(true);
                  startTransition(async () => {
                    const result = await loadReportCardPreview({
                      exam_id: examId,
                      class_id: classId,
                    });
                    setLoadingPreview(false);

                    if (result.ok) {
                      setRealSample(result.data);
                    } else {
                      // Fall back to the sample rather than an empty card, and
                      // say why — an assessment with no subjects mapped is a
                      // perfectly ordinary thing to have picked.
                      setRealSample(null);
                      setPreviewKey('');
                      toastResult(result);
                    }
                  });
                }}
                className="ml-auto h-7 min-w-0 max-w-56 rounded-md border border-input bg-background px-2 text-xs font-normal normal-case tracking-normal text-foreground"
              >
                <option value="">A sample list of subjects</option>
                {previewSources.map((source) => (
                  <option
                    key={`${source.examId}|${source.classId}`}
                    value={`${source.examId}|${source.classId}`}
                  >
                    {source.className} — {source.examName}
                  </option>
                ))}
              </select>
          </h3>
          <div className="p-3">

          {/* Only the fact a tooltip cannot carry: what is real right now. */}
          {realSample && (
            <p className="mb-2 text-[11px] text-muted-foreground">
              {realSample.lines.length} real subject{realSample.lines.length === 1 ? '' : 's'},
              with their own names and maximums — the marks shown are made up.
            </p>
          )}
          {/*
            Rendered with sample values, not raw tokens: a school reading
            `{{exam_percentage}}` cannot tell whether the column is too narrow,
            and column width is most of what they are here to decide.

            `srcDoc` rather than injecting into this document — the card carries
            its own inline styles and would otherwise inherit the app's.
          */}
          <CanvasFrame
            ref={frameRef}
            html={preview}
            selected={selected}
            zoom={zoom}
            interactive={canEdit}
          />
          </div>
        </section>
        {/* ------------------------------------------------------ Layers */}
        <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] xl:sticky xl:top-20 xl:max-h-[calc(100vh-7rem)] xl:overflow-y-auto">
          <h3 className="flex items-center gap-2 border-b border-border bg-surface/50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Layers
            <span className="font-normal normal-case tracking-normal">
              — drag to reorder
            </span>
          </h3>
          <div className="p-3">

          <DndContext
            /*
             * A STABLE id, or the page logs a hydration mismatch on every drag handle.
             * dnd-kit numbers its screen-reader announcement nodes from a module-level
             * counter, so the server renders `DndDescribedBy-0` while a client that has
             * already mounted another DndContext renders `DndDescribedBy-3`. React cannot
             * patch an attribute mismatch, so the accessible description ends up silently
             * wrong as well as noisy in the console.
             */
            id="report-card-canvas"
            sensors={sensors}
            collisionDetection={closestCenter}
            onDragStart={(event: DragStartEvent) => setDragging(String(event.active.id))}
            onDragCancel={() => setDragging(null)}
            onDragEnd={handleDragEnd}
          >
            <SortableContext
              items={blocks.map((block) => block.id)}
              strategy={verticalListSortingStrategy}
            >
              <div className="space-y-2">
                {blocks.length === 0 ? (
                  <p className="rounded-md border border-dashed border-border px-3 py-10 text-center text-sm text-muted-foreground">
                    Nothing on the card. Add a block from the left.
                  </p>
                ) : (
                  /*
                    Every callback is one stable function taking the block id,
                    and the neighbours come off the index — so a keystroke in
                    one block's inspector re-renders that row and its
                    neighbour, not all of them, and nothing scans the array
                    three times per row.
                  */
                  blocks.map((block, index) => (
                    <CanvasBlock
                      subjectSlots={subjectSlots}
                      key={block.id}
                      block={block}
                      schoolId={schoolId}
                      templateId={templateId}
                      selected={selected === block.id}
                      canEdit={canEdit}
                      onSelect={select}
                      onRemove={remove}
                      onDuplicate={duplicate}
                      onMove={move}
                      neighbour={blocks[index + 1] ?? null}
                      previous={blocks[index - 1] ?? null}
                      onPatchNeighbour={patchNeighbour}
                      onPatch={patch}
                      onTextFocus={focusText}
                    />
                  ))
                )}
              </div>
            </SortableContext>

            <DragOverlay>
              {dragging ? (
                <div className="rotate-1 rounded-xl border border-primary/40 bg-card px-3 py-2 text-sm shadow-lg ring-2 ring-primary/20">
                  {BLOCK_LABELS[blocks.find((b) => b.id === dragging)?.type ?? 'text']}
                </div>
              ) : null}
            </DragOverlay>
          </DndContext>
          </div>
        </section>

      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Keywords                                                                   */
/* -------------------------------------------------------------------------- */

/**
 * The keyword list, memoised out of the keystroke path.
 *
 * The same palette and the same search as every other builder — see
 * `features/templates/variables`. Two things change by adopting it: the card's
 * own repeating-row tokens (`{{line_subject}}`, `{{line_marks}}`) appear here
 * for the first time, having been resolvable at print time and absent from the
 * only list that could tell a designer they existed; and a search for
 * `studentname` finds `student_name`, which is how a school arriving from the
 * other ERP spells it.
 *
 * It owns its search box, and `onPick` is stable in the parent — so typing in
 * a block's inspector no longer re-renders a two-hundred-row list that has not
 * changed.
 */
const KeywordsPanel = memo(function KeywordsPanel({
  mergeFields,
  canEdit,
  onPick,
}: {
  mergeFields: TemplateMergeFieldRow[];
  canEdit: boolean;
  /** Returns false when no text block has the caret, so the row can say so. */
  onPick: (token: string) => boolean;
}) {
  const [search, setSearch] = useState('');
  const fields = useMemo(
    () => filterVariables(paletteFor('report_card', mergeFields), search),
    [mergeFields, search],
  );

  return (
    <section className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <h3 className="border-b border-border bg-surface/50 px-3 py-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
        Keywords
      </h3>
      <div className="p-3">
        <p className="mb-2 text-xs text-muted-foreground">
          Click a title or free-text block first, then a keyword to add it there.
        </p>
        <Input
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          placeholder="Search keywords"
          className="mb-2 h-8"
        />
        <div className="max-h-72 space-y-1 overflow-y-auto pr-1">
          {fields.length === 0 ? (
            <p className="py-4 text-center text-xs text-muted-foreground">
              Nothing matches “{search}”.
            </p>
          ) : (
            fields.map((field) => (
              <button
                key={field.token}
                type="button"
                disabled={!canEdit}
                onClick={() => {
                  if (!onPick(field.token)) {
                    // Silence here would read as a broken button. Say what
                    // is missing instead: a block to put the keyword in.
                    toastResult({
                      ok: false,
                      error: 'Click a title or free-text block first, then the keyword.',
                    });
                  }
                }}
                className="flex w-full items-baseline gap-2 rounded px-1.5 py-1 text-left hover:bg-surface disabled:opacity-50"
              >
                <span className="min-w-0 flex-1 truncate text-xs">{field.label}</span>
                <code className="shrink-0 text-[10px] text-muted-foreground">
                  {field.token}
                </code>
              </button>
            ))
          )}
        </div>
      </div>
    </section>
  );
});

/* -------------------------------------------------------------------------- */
/* The living card                                                            */
/* -------------------------------------------------------------------------- */

/**
 * The card, rendered for real and clickable.
 *
 * ── Why an iframe, given it makes selection harder ────────────────────────
 * Because the point of this panel is to be TRUE. The card carries its own
 * inline styles and is printed by an engine that has none of this app's CSS;
 * rendered inline it would inherit the dashboard's font stack, table resets and
 * box-sizing, and a school would size columns against a card that does not
 * exist. The isolation is the feature, and the messaging below is its price.
 *
 * ── Why the script is inline in `srcDoc` ──────────────────────────────────
 * There is nothing to load: the whole document is a string this component
 * builds. The script only ever reads `data-block-id` and posts it out; it
 * receives nothing and evaluates nothing.
 */
const CanvasFrame = forwardRef<
  HTMLIFrameElement,
  { html: string; selected: string | null; zoom: number; interactive: boolean }
>(function CanvasFrame({ html, selected, zoom, interactive }, ref) {
  /*
    Selection is painted by CSS inside the frame rather than by re-compiling the
    card with an "is selected" flag — recompiling on every click would rebuild
    the whole document and lose the scroll position each time.
  */
  const chrome = `
    <style>
      html { background: #eef1f0; }
      body { margin: 0; padding: 18px; }
      .rc-page {
        background: #fff;
        margin: 0 auto;
        max-width: 794px;
        box-shadow: 0 1px 2px rgba(0,0,0,.08), 0 8px 24px rgba(0,0,0,.08);
        border-radius: 2px;
        padding: 16px;
        transform-origin: top center;
      }
      ${
        interactive
          ? `
      [data-block-id] { position: relative; outline: 1px dashed transparent; outline-offset: 2px; transition: outline-color .12s; cursor: pointer; }
      [data-block-id]:hover { outline-color: #94a3b8; }
      [data-block-id].rc-selected { outline: 2px solid #2563eb; outline-offset: 2px; }
      [data-block-id].rc-selected::after {
        content: attr(data-block-type);
        position: absolute; top: -9px; left: 0;
        background: #2563eb; color: #fff;
        font: 600 9px/1.6 system-ui, sans-serif;
        padding: 0 5px; border-radius: 3px;
        text-transform: capitalize; letter-spacing: .3px;
        pointer-events: none;
      }
      /* Pinned artwork: a move cursor, and a resize handle once selected. */
      [data-block-id][style*="position:absolute"] { cursor: move; }
      [data-block-id][style*="position:absolute"].rc-selected::before {
        content: '';
        position: absolute; right: -2px; bottom: -2px;
        width: 12px; height: 12px;
        background: #2563eb; border: 2px solid #fff; border-radius: 3px;
        cursor: nwse-resize;
        pointer-events: none;
      }`
          : ''
      }
    </style>`;

  const script = interactive
    ? `<script>
        (function () {
          var send = function (type, id, extra) {
            var message = { source: 'report-card-canvas', type: type, id: id };
            if (extra) for (var key in extra) message[key] = extra[key];
            parent.postMessage(message, '*');
          };
          document.addEventListener('click', function (event) {
            var hit = event.target.closest('[data-block-id]');
            if (hit) send('select', hit.getAttribute('data-block-id'));
            else send('clear');
          });
          // The parent paints selection by setting a class, so it needs a way in
          // that does not involve re-rendering the document.
          window.addEventListener('message', function (event) {
            if (!event.data || event.data.source !== 'report-card-parent') return;
            document.querySelectorAll('.rc-selected').forEach(function (node) {
              node.classList.remove('rc-selected');
            });
            if (!event.data.id) return;
            var node = document.querySelector('[data-block-id="' + event.data.id + '"]');
            if (node) node.classList.add('rc-selected');
          });

          /*
            Pinned artwork drags. Anything whose inline position is absolute is
            artwork — flow blocks only ever get position:relative from the
            chrome stylesheet — and the maths runs against its offsetParent,
            the card's own relative wrapper, which is exactly what the saved
            left/top percentages mean. The live drag writes styles for
            feedback only; the TRUTH is posted on release and the parent
            commits it through the same patch/undo path as every edit.
          */
          var drag = null;
          document.addEventListener('pointerdown', function (event) {
            var hit = event.target.closest('[data-block-id]');
            if (!hit || hit.style.position !== 'absolute') return;
            var anchor = hit.offsetParent;
            if (!anchor) return;
            event.preventDefault();
            send('select', hit.getAttribute('data-block-id'));

            var box = anchor.getBoundingClientRect();
            var mine = hit.getBoundingClientRect();
            // The corner handle: the bottom-right 14px square resizes; the
            // rest of the element moves.
            var sizing =
              event.clientX > mine.right - 14 && event.clientY > mine.bottom - 14;

            drag = {
              node: hit,
              id: hit.getAttribute('data-block-id'),
              sizing: sizing,
              box: box,
              startX: event.clientX,
              startY: event.clientY,
              left: mine.left - box.left,
              top: mine.top - box.top,
              width: mine.width,
            };
            hit.setPointerCapture && hit.setPointerCapture(event.pointerId);
          });
          document.addEventListener('pointermove', function (event) {
            if (!drag) return;
            event.preventDefault();
            var dx = event.clientX - drag.startX;
            var dy = event.clientY - drag.startY;
            if (drag.sizing) {
              var width = Math.max(16, Math.min(800, drag.width + dx));
              drag.node.style.width = width + 'px';
              drag.next = { width: Math.round(width) };
            } else {
              var x = ((drag.left + dx) / drag.box.width) * 100;
              var y = ((drag.top + dy) / drag.box.height) * 100;
              x = Math.max(-20, Math.min(200, x));
              y = Math.max(-20, Math.min(200, y));
              drag.node.style.left = x + '%';
              drag.node.style.top = y + '%';
              drag.next = { x: Math.round(x * 10) / 10, y: Math.round(y * 10) / 10 };
            }
          });
          var release = function () {
            if (!drag) return;
            if (drag.next) send('place', drag.id, drag.next);
            drag = null;
          };
          document.addEventListener('pointerup', release);
          document.addEventListener('pointercancel', release);
        })();
      <\/script>`
    : '';

  const inner = useRef<HTMLIFrameElement | null>(null);

  // Tell the frame what is selected, whenever it changes or the card redraws.
  useEffect(() => {
    const frame = inner.current;
    if (!frame) return;
    const post = () =>
      frame.contentWindow?.postMessage(
        { source: 'report-card-parent', id: selected },
        '*',
      );
    // Once now (the document may already be up) and once on load (it may not).
    post();
    frame.addEventListener('load', post);
    return () => frame.removeEventListener('load', post);
  }, [selected, html]);

  /*
    A changed srcDoc replaces the whole document, and a fresh document opens
    scrolled to the top — so every recompile used to throw the person back to
    the top of the card whose bottom they were editing. The last position is
    remembered as they scroll and put back the moment each new document loads
    (srcDoc documents share this origin, so both sides are reachable).
  */
  const kept = useRef(0);
  useEffect(() => {
    const frame = inner.current;
    if (!frame) return;
    const restore = () => {
      const view = frame.contentWindow;
      if (!view) return;
      view.scrollTo(0, kept.current);
      view.addEventListener('scroll', () => {
        kept.current = view.scrollY;
      });
    };
    restore();
    frame.addEventListener('load', restore);
    return () => frame.removeEventListener('load', restore);
  }, [html]);

  /*
    Zoom stays OUT of srcDoc. Interpolated into the document string, every
    press of the control re-parsed the whole card as a brand-new document;
    written onto the live page it is one style assignment. The load listener
    re-applies it so a recompiled document arrives at the chosen zoom.
  */
  useEffect(() => {
    const frame = inner.current;
    if (!frame) return;
    const apply = () => {
      const page = frame.contentDocument?.querySelector('.rc-page') as HTMLElement | null;
      if (page) page.style.transform = `scale(${zoom / 100})`;
    };
    apply();
    frame.addEventListener('load', apply);
    return () => frame.removeEventListener('load', apply);
  }, [zoom, html]);

  return (
    <iframe
      title="Report card canvas"
      ref={(node) => {
        inner.current = node;
        if (typeof ref === 'function') ref(node);
        else if (ref) ref.current = node;
      }}
      srcDoc={`<!doctype html><meta charset="utf-8">${chrome}<body><div class="rc-page">${html}</div>${script}</body>`}
      /*
        Tall as the screen allows rather than a fixed 42rem.

        An A4 page is ~1,123px at 100%, so 42rem (672px) showed the top three
        fifths of the card and put the rest behind a scrollbar INSIDE a column
        that then ran on for another 1,200px of nothing. The minimum keeps it
        usable on a short laptop; the viewport cap is what stops two scrollbars
        fighting on a tall one.
      */
      className="h-[calc(100vh-13rem)] min-h-[32rem] w-full rounded-lg border border-border bg-muted"
    />
  );
});

/* -------------------------------------------------------------------------- */
/* One block on the canvas                                                    */
/* -------------------------------------------------------------------------- */

/**
 * Memoised: on a 25-block card every row used to re-render — `useSortable`
 * re-evaluated and all — for each character typed into ONE block's inspector.
 * The callbacks are the parent's stable id-taking functions, the neighbours
 * come off the index, and the untouched blocks keep their object identity
 * through a patch, so only the edited row (and the rows whose neighbour it is)
 * reconciles.
 */
const CanvasBlock = memo(function CanvasBlock({
  block,
  schoolId,
  subjectSlots,
  templateId,
  selected,
  canEdit,
  neighbour,
  previous,
  onSelect,
  onRemove,
  onDuplicate,
  onMove,
  onPatch,
  onPatchNeighbour,
  onTextFocus,
}: {
  block: CardBlock;
  schoolId: string;
  /** Which subject sits at which position, for the fixed-row control. */
  subjectSlots: { position: number; name: string; gradeOnly: boolean }[];
  /** Passed through to a carried region, which links back to its own editor. */
  templateId: string;
  selected: boolean;
  canEdit: boolean;
  /** The blocks either side, so the width panel can explain what shares a row. */
  neighbour: CardBlock | null;
  previous: CardBlock | null;
  onSelect: (id: string) => void;
  onRemove: (id: string) => void;
  onDuplicate: (id: string) => void;
  onMove: (id: string, direction: -1 | 1) => void;
  onPatch: (id: string, change: Partial<CardBlock>) => void;
  /** Patches the block AFTER this one; the id passed is THIS block's. */
  onPatchNeighbour: (id: string, change: Partial<CardBlock>) => void;
  onTextFocus: (id: string) => void;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
    disabled: !canEdit,
  });

  /* Read once: it is printed, and it is the row's own tooltip. */
  const summary = summarise(block);

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), transition }}
      className={cn(
        'rounded-xl border bg-card transition-shadow',
        selected ? 'border-primary shadow-sm ring-1 ring-primary/20' : 'border-border hover:shadow-sm',
        isDragging && 'opacity-40',
      )}
    >
      <div className="flex items-center gap-2 px-2 py-1.5">
        <button
          type="button"
          aria-label={`Move ${BLOCK_LABELS[block.type]}`}
          disabled={!canEdit}
          className="cursor-grab touch-none text-muted-foreground disabled:cursor-not-allowed disabled:opacity-40"
          {...attributes}
          {...listeners}
        >
          <GripVertical className="size-4" aria-hidden />
        </button>

        {/* The same icon and colour the palette used, so a block keeps its
            identity once it is on the card. */}
        {(() => {
          const entry = BLOCK_ICONS.get(block.type);
          if (!entry) return null;
          const Icon = entry.icon;
          return (
            <span
              className={cn(
                'flex size-6 shrink-0 items-center justify-center rounded-md',
                GROUP_TONES[entry.group],
              )}
            >
              <Icon className="size-3.5" aria-hidden />
            </span>
          );
        })()}

        {/*
          ── Why the name and the summary are two TRUNCATED lines ─────────────
          They were one unwrapped line sharing a flex row with a grip, an icon,
          two badges, a chevron, a move pair, a duplicate and a delete. Those
          nine have fixed widths; the text had whatever was left, which on a
          20rem column is about ninety pixels. So "S.No · Subject · Max · Marks ·
          % · Grade · Result" wrapped to one WORD per line and the marks table's
          row stood 290px tall — taller than the four rows above it put
          together, in a list whose whole job is to be scanned and dragged.

          `min-w-0` was already on the button and is not enough on its own: a
          flex item shrinks, but its inline children still lay out at their
          natural width and wrap. The two spans have to be blocks, and they have
          to be told to truncate.
        */}
        <button
          type="button"
          onClick={() => onSelect(block.id)}
          title={summary ? `${BLOCK_LABELS[block.type]} — ${summary}` : BLOCK_LABELS[block.type]}
          className="min-w-0 flex-1 text-left"
        >
          {/*
            The block's NAME gets the whole width; everything that qualifies it
            goes on the line underneath.

            With the badges beside the name in the same flex row, the four fixed
            controls to the right left about 140px for text in a 20rem column —
            so "Child's details" read "Child's…", and the two rows carrying
            "repeats per subject" lost their name altogether and showed only the
            badge. A layer list where two of ten rows do not say which block they
            are is worse than one that wraps.
          */}
          <span className="block truncate text-sm font-medium">
            {BLOCK_LABELS[block.type]}
          </span>

          <span className="flex min-w-0 items-center gap-1 text-xs text-muted-foreground">
            {/* Width is worth seeing without opening the block — it is the
                reason two blocks share a row, and the reason one looks narrow. */}
            {(block.span ?? 100) < 100 && (
              <Badge variant="outline" className="shrink-0 px-1 text-[10px] tabular-nums">
                {block.span}%
              </Badge>
            )}

            {/*
              Which of the two a marks table is. A fixed-slot table and a
              repeating one are no longer the same thing, and the layer list is
              where somebody checks without opening the block — saying "repeats
              per subject" over a table of six fixed rows is the designer
              contradicting the card.
            */}
            {block.type === 'marks_table' && block.slots ? (
              <Badge variant="secondary" className="shrink-0 px-1 text-[10px] tabular-nums">
                {block.slots} fixed rows
              </Badge>
            ) : (block.type === 'marks_table' || block.type === 'subject_graph') && (
              <Badge variant="secondary" className="shrink-0 px-1 text-[10px]">
                per subject
              </Badge>
            )}

            {block.type === 'term_graph' && (
              <Badge variant="secondary" className="shrink-0 px-1 text-[10px]">
                per term
              </Badge>
            )}

            {summary && <span className="truncate">{summary}</span>}
          </span>
        </button>

        <ChevronDown
          className={cn(
            'size-4 shrink-0 text-muted-foreground transition-transform',
            selected && 'rotate-180',
          )}
          aria-hidden
        />

        {canEdit && (
          <>
            <span className="flex flex-col">
              <button
                type="button"
                onClick={() => onMove(block.id, -1)}
                aria-label={`Move ${BLOCK_LABELS[block.type]} up`}
                className="flex h-3.5 w-5 items-center justify-center text-muted-foreground hover:text-foreground"
              >
                <ChevronUp className="size-3" aria-hidden />
              </button>
              <button
                type="button"
                onClick={() => onMove(block.id, 1)}
                aria-label={`Move ${BLOCK_LABELS[block.type]} down`}
                className="flex h-3.5 w-5 items-center justify-center text-muted-foreground hover:text-foreground"
              >
                <ChevronDown className="size-3" aria-hidden />
              </button>
            </span>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7"
              onClick={() => onDuplicate(block.id)}
              aria-label={`Duplicate ${BLOCK_LABELS[block.type]}`}
            >
              <Copy className="size-3.5" aria-hidden />
            </Button>
            <Button
              type="button"
              size="icon"
              variant="ghost"
              className="size-7"
              onClick={() => onRemove(block.id)}
              aria-label={`Remove ${BLOCK_LABELS[block.type]}`}
            >
              <Trash2 className="size-3.5" aria-hidden />
            </Button>
          </>
        )}
      </div>

      {selected && canEdit && (
        <div className="border-t border-border p-3">
          {/* The inspectors keep their one-block signature; these adapters
              only exist while the block is open, so they cost nothing. */}
          <BlockSettings
            block={block}
            schoolId={schoolId}
            subjectSlots={subjectSlots}
            templateId={templateId}
            onPatch={(change) => onPatch(block.id, change)}
            onTextFocus={() => onTextFocus(block.id)}
          />
          <BlockWidth
            block={block}
            neighbour={neighbour}
            previous={previous}
            onPatch={(change) => onPatch(block.id, change)}
            onPatchNeighbour={(change) => onPatchNeighbour(block.id, change)}
          />
          <BlockColours block={block} onPatch={(change) => onPatch(block.id, change)} />
        </div>
      )}
    </div>
  );
});

/** The one-line description on a collapsed block — what it will actually print. */
function summarise(block: CardBlock): string {
  switch (block.type) {
    case 'title':
    case 'text':
      return (block.text ?? '').slice(0, 46) || 'empty';
    case 'marks_table':
      return (block.columns ?? []).map((column) => MARKS_COLUMN_LABELS[column]).join(' · ');
    case 'subject_graph':
    case 'term_graph':
      return block.showClassAverage === false
        ? 'The child’s bar'
        : 'The child’s bar · class average';
    case 'remarks':
      return (block.remarks ?? []).map((token) => REMARK_LABELS[token]).join(' · ');
    case 'signatures':
      return (block.signatories ?? []).join(' · ');
    case 'student':
      return `${block.columnsPerRow ?? 2} per row`;
    case 'spacer':
      return `${block.height ?? 12}px`;
    case 'raw':
      // The markup's first words, which is what makes one carried region
      // tellable from another in the layer list.
      return (
        (block.html ?? '')
          .replace(/<[^>]*>/g, ' ')
          .replace(/\s+/g, ' ')
          .trim()
          .slice(0, 46) || 'markup from the HTML editor'
      );
    default:
      return '';
  }
}

/* -------------------------------------------------------------------------- */
/* The settings for the selected block                                        */
/* -------------------------------------------------------------------------- */

function BlockSettings({
  block,
  schoolId,
  subjectSlots,
  templateId,
  onPatch,
  onTextFocus,
}: {
  block: CardBlock;
  schoolId: string;
  subjectSlots: { position: number; name: string; gradeOnly: boolean }[];
  /** Only so a carried region can link to the editor that owns it. */
  templateId: string;
  onPatch: (change: Partial<CardBlock>) => void;
  onTextFocus: () => void;
}) {
  switch (block.type) {
    /*
      Markup this designer did not write. It is shown, moved and deleted like
      any other block and is emitted again byte for byte — what it is NOT is
      editable here, because turning markup back into settings would be a guess,
      and a wrong guess rewrites somebody's card on the next save.
    */
    case 'raw':
      return (
        <div className="space-y-2 text-sm">
          <p className="text-muted-foreground">
            This part of the card was written in the HTML editor. It is carried
            through untouched — reorder it, duplicate it or remove it here, and
            change what it says where it was written.
          </p>
          <pre className="max-h-40 overflow-auto rounded-md border border-border bg-surface/60 p-2 text-[11px] leading-snug whitespace-pre-wrap">
            {block.html ?? ''}
          </pre>
          <Link
            href={`/settings/report-card/${templateId}`}
            className="inline-block text-sm underline"
          >
            Open the HTML editor
          </Link>
        </div>
      );
    case 'header':
      return (
        <div className="space-y-2">
          <Toggle
            label="Show the address"
            checked={block.showAddress !== false}
            onChange={(value) => onPatch({ showAddress: value })}
          />
          <Toggle
            label="Show the phone number"
            checked={block.showPhone !== false}
            onChange={(value) => onPatch({ showPhone: value })}
          />
          <ImagePicker
            schoolId={schoolId}
            value={block.logoUrl ?? ''}
            onChange={(logoUrl) => onPatch({ logoUrl })}
          />
          <Labelled label="Crest height in pixels">
            <Input
              type="number"
              min={16}
              max={200}
              value={block.width ?? 56}
              onChange={(event) => onPatch({ width: Number(event.target.value) || 56 })}
              className="h-8"
            />
          </Labelled>
        </div>
      );

    case 'title':
    case 'text':
      return (
        <div className="space-y-2">
          <Labelled label="Text" hint="Keywords like $!exam_name are filled in when it prints.">
            <textarea
              value={block.text ?? ''}
              onFocus={onTextFocus}
              onChange={(event) => onPatch({ text: event.target.value })}
              rows={block.type === 'text' ? 3 : 2}
              className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm"
            />
          </Labelled>
          <Labelled label="Align">
            <select
              value={block.align ?? (block.type === 'title' ? 'center' : 'left')}
              onChange={(event) =>
                onPatch({ align: event.target.value as 'left' | 'center' | 'right' })
              }
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="left">Left</option>
              <option value="center">Centre</option>
              <option value="right">Right</option>
            </select>
          </Labelled>
        </div>
      );

    case 'student':
      return (
        <Labelled label="Details per row">
          <select
            value={block.columnsPerRow ?? 2}
            onChange={(event) => onPatch({ columnsPerRow: Number(event.target.value) })}
            className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
          >
            {[1, 2, 3, 4].map((count) => (
              <option key={count} value={count}>
                {count}
              </option>
            ))}
          </select>
        </Labelled>
      );

    case 'marks_grid': {
      /*
        The same options the HTML designer's dialog offers, because it is the
        same generator behind both. A school that builds the grid here and
        hand-edits it there meets one set of choices, not two.
      */
      const list = (only: number[] | undefined) => (only ?? []).join(',');
      const parse = (typed: string, max: number) => {
        const wanted = typed
          .split(/[,\s]+/)
          .map((part) => Number(part))
          .filter((value) => Number.isFinite(value) && value >= 1 && value <= max)
          .map((value) => Math.floor(value));
        const unique = [...new Set(wanted)];
        return unique.length > 0 ? unique : undefined;
      };
      const count = (
        label: string,
        value: number,
        max: number,
        set: (n: number) => void,
      ) => (
        <label className="text-xs">
          <span className="mb-1 block text-muted-foreground">{label}</span>
          <Input
            type="number"
            min={1}
            max={max}
            value={value}
            onChange={(event) => {
              const wanted = Number(event.target.value);
              if (Number.isFinite(wanted)) set(Math.min(Math.max(Math.floor(wanted), 1), max));
            }}
            className="h-7 w-20 text-xs"
          />
        </label>
      );

      return (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Terms run across the top, subjects down the side. Every cell is a keyword — nothing is
            typed by hand.
          </p>

          <div className="flex flex-wrap items-end gap-2">
            {count('Terms', block.gridTerms ?? 2, 6, (n) => onPatch({ gridTerms: n }))}
            {count('Assessments', block.gridAssessments ?? 4, 12, (n) =>
              onPatch({ gridAssessments: n }),
            )}
            {count('Subject rows', block.gridSubjects ?? 9, MAX_SUBJECT_SLOTS, (n) =>
              onPatch({ gridSubjects: n }),
            )}
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <label className="text-xs">
              <span className="mb-1 block text-muted-foreground">Only these assessments</span>
              <Input
                defaultValue={list(block.gridOnlyAssessments)}
                placeholder="all"
                onChange={(event) =>
                  onPatch({
                    gridOnlyAssessments: parse(event.target.value, block.gridAssessments ?? 4),
                  })
                }
                className="h-7 w-24 text-xs"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-muted-foreground">Only these subject rows</span>
              <Input
                defaultValue={list(block.gridOnlySubjects)}
                placeholder="all"
                onChange={(event) =>
                  onPatch({
                    gridOnlySubjects: parse(event.target.value, block.gridSubjects ?? 9),
                  })
                }
                className="h-7 w-28 text-xs"
              />
            </label>
            <label className="text-xs">
              <span className="mb-1 block text-muted-foreground">First column</span>
              <Input
                defaultValue={block.gridHeading ?? 'Scholastic Areas'}
                onChange={(event) => onPatch({ gridHeading: event.target.value })}
                className="h-7 w-36 text-xs"
              />
            </label>
          </div>
          <p className="text-xs text-muted-foreground">
            Positions, in the order they should print — <span className="font-mono">2,3,1</span>.
            Leave empty for all of them.
          </p>

          <div className="space-y-1.5">
            <p className="text-xs text-muted-foreground">Figures per assessment</p>
            <div className="flex flex-wrap gap-1.5">
              {GRID_METRICS.map((metric) => {
                const chosen = block.gridMetrics ?? ['marks'];
                const on = chosen.includes(metric.value);
                return (
                  <button
                    key={metric.value}
                    type="button"
                    onClick={() =>
                      onPatch({
                        gridMetrics: on
                          ? chosen.filter((value) => value !== metric.value)
                          : [...chosen, metric.value],
                      })
                    }
                    className={cn(
                      'rounded-full border px-2.5 py-1 text-xs transition-colors',
                      on
                        ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                        : 'border-input bg-background text-muted-foreground',
                    )}
                  >
                    {metric.label}
                  </button>
                );
              })}
            </div>
          </div>

          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              checked={block.gridTotals !== false}
              onChange={(event) => onPatch({ gridTotals: event.target.checked })}
              className="mt-0.5"
            />
            <span>End each term with a total and a grade, and a Grand Total row</span>
          </label>

          <label className="flex items-start gap-2 text-xs">
            <input
              type="checkbox"
              checked={block.gridDynamic !== false}
              onChange={(event) => onPatch({ gridDynamic: event.target.checked })}
              className="mt-0.5"
            />
            <span>Drop a subject row the class does not teach</span>
          </label>
        </div>
      );
    }

    case 'marks_table': {
      const chosen = block.columns ?? [];
      return (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            Columns, in the order they print.
          </p>

          {/*
            How many rows, and who decides.

            The default has always been "one row per subject the class teaches",
            which is right for a summary card and wrong for a card that is a
            FORM — a printed report card with seven ruled lines has seven lines
            whether or not the child sits seven papers. Both are offered rather
            than one being guessed, because a school knows which of the two its
            card is and the engine cannot.
          */}
          <div className="space-y-1.5 rounded-md border border-input p-2">
            <p className="text-xs font-medium">Rows</p>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onPatch({ slots: undefined, slotFallback: undefined })}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-xs transition-colors',
                  !block.slots
                    ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                    : 'border-input bg-background text-muted-foreground',
                )}
              >
                One per subject
              </button>
              <button
                type="button"
                onClick={() => onPatch({ slots: block.slots ?? 6, slotFallback: block.slotFallback ?? 'blank' })}
                className={cn(
                  'rounded-full border px-2.5 py-1 text-xs transition-colors',
                  block.slots
                    ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                    : 'border-input bg-background text-muted-foreground',
                )}
              >
                A fixed number
              </button>
            </div>

            {block.slots ? (
              <div className="space-y-1.5 pt-1">
                <div className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-xs text-muted-foreground">How many</span>
                  <Input
                    type="number"
                    min={1}
                    max={MAX_SUBJECT_SLOTS}
                    value={block.slots}
                    onChange={(event) => {
                      const wanted = Number(event.target.value);
                      if (!Number.isFinite(wanted)) return;
                      onPatch({
                        slots: Math.min(Math.max(Math.floor(wanted), 1), MAX_SUBJECT_SLOTS),
                      });
                    }}
                    className="h-7 w-20 text-xs"
                  />
                  <span className="text-xs text-muted-foreground">of {MAX_SUBJECT_SLOTS}</span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="w-20 shrink-0 text-xs text-muted-foreground">If unused</span>
                  {(['blank', 'hide'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => onPatch({ slotFallback: mode })}
                      className={cn(
                        'rounded-full border px-2.5 py-1 text-xs transition-colors',
                        (block.slotFallback ?? 'blank') === mode
                          ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                          : 'border-input bg-background text-muted-foreground',
                      )}
                    >
                      {mode === 'blank' ? 'Leave the line empty' : 'Remove the row'}
                    </button>
                  ))}
                </div>

                <p className="text-xs text-muted-foreground">
                  Row 1 prints subject 1, row 2 prints subject 2, and so on. A row past what the
                  class teaches
                  {(block.slotFallback ?? 'blank') === 'blank'
                    ? ' stays on the page, ruled and empty.'
                    : ' disappears when the card prints.'}
                </p>

                {/*
                  WHICH subject each position is.

                  A position on its own tells a designer nothing — "row 3" only
                  becomes useful once it says Mathematics. Untick one and the
                  card skips that position: the row is not printed, the serial
                  numbers close up, and the subject is still marked and still
                  counted in the totals. That is the difference between "do not
                  print this subject" and "do not examine it", and only the
                  first belongs to a card design.

                  The names come from whatever the preview is pointed at — the
                  "Show subjects from" picker above — so switching to a real
                  class renames these without anything else moving.
                */}
                <div className="space-y-1 pt-1">
                  <p className="text-xs text-muted-foreground">
                    Which subjects. Untick one to leave it off this table
                  </p>
                  <div className="flex flex-wrap gap-1">
                    {subjectSlots.slice(0, block.slots ?? 0).map((subject) => {
                      const chosen = block.slotPositions ?? null;
                      const on = chosen === null || chosen.includes(subject.position);
                      return (
                        <button
                          key={subject.position}
                          type="button"
                          onClick={() => {
                            const all = subjectSlots
                              .slice(0, block.slots ?? 0)
                              .map((row) => row.position);
                            const current = chosen ?? all;
                            const next = on
                              ? current.filter((position) => position !== subject.position)
                              : [...current, subject.position].sort((a, b) => a - b);
                            /* Back to every position means back to a plain
                               count — a list identical to "all of them" is a
                               list that would silently stop growing when the
                               school adds a subject. */
                            onPatch({
                              slotPositions:
                                next.length === all.length && next.every((p, i) => p === all[i])
                                  ? undefined
                                  : next,
                            });
                          }}
                          className={cn(
                            'inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] transition-colors',
                            on
                              ? 'border-primary bg-primary/10 text-primary-strong'
                              : 'border-input bg-background text-muted-foreground line-through',
                          )}
                          title={on ? 'Printed on this table' : 'Skipped'}
                        >
                          <span className="tabular-nums opacity-60">{subject.position}</span>
                          {subject.name || '—'}
                          {/* Co-scholastic: a grade and no mark. Marked so a
                              school building a separate table for them can see
                              which positions they are. */}
                          {subject.gradeOnly && <span className="opacity-60">·grade</span>}
                        </button>
                      );
                    })}
                  </div>
                  {subjectSlots.length === 0 && (
                    <p className="text-xs text-muted-foreground">
                      Point “Show subjects from” at a real class above to see subject names here.
                    </p>
                  )}
                </div>
              </div>
            ) : (
              <p className="text-xs text-muted-foreground">
                One row is designed and it repeats — a class with five subjects prints five rows,
                a class with ten prints ten.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-1.5">
            {MARKS_COLUMNS.map((column) => {
              const on = chosen.includes(column);
              return (
                <button
                  key={column}
                  type="button"
                  onClick={() =>
                    onPatch({
                      columns: on
                        ? chosen.filter((row) => row !== column)
                        : ([...chosen, column] as MarksColumn[]),
                    })
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors',
                    on
                      ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                      : 'border-input bg-background text-muted-foreground',
                  )}
                >
                  {on && <Check className="size-3" aria-hidden />}
                  {MARKS_COLUMN_LABELS[column]}
                </button>
              );
            })}
          </div>

          {chosen.length > 0 && (
            <div className="space-y-1.5 pt-1">
              <p className="text-xs text-muted-foreground">Rename a heading</p>
              {chosen.map((column) => (
                <div key={column} className="flex items-center gap-2">
                  <span className="w-20 shrink-0 text-xs text-muted-foreground">
                    {MARKS_COLUMN_LABELS[column]}
                  </span>
                  <Input
                    value={block.headings?.[column] ?? ''}
                    placeholder={MARKS_COLUMN_LABELS[column]}
                    onChange={(event) =>
                      onPatch({
                        headings: { ...block.headings, [column]: event.target.value },
                      })
                    }
                    className="h-7 text-xs"
                  />
                </div>
              ))}
            </div>
          )}
        </div>
      );
    }

    case 'subject_graph':
    case 'term_graph':
      return (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            {block.type === 'term_graph'
              ? 'A bar per term of the year, so a card shows progress rather than one assessment. The terms come from Academic Structure.'
              : 'A bar per subject, drawn in table cells so it prints on paper as well as it looks on screen. It repeats over the same subjects as the marks table.'}
          </p>
          <Labelled
            label="How much of the row the bar takes"
            hint="The rest is the subject name and the figures."
          >
            <Input
              type="number"
              min={30}
              max={80}
              value={block.barShare ?? 55}
              onChange={(event) => onPatch({ barShare: Number(event.target.value) })}
              className="h-7 text-xs"
            />
          </Labelled>
          <button
            type="button"
            onClick={() => onPatch({ showClassAverage: !(block.showClassAverage ?? true) })}
            className={cn(
              'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors',
              (block.showClassAverage ?? true)
                ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                : 'border-input bg-background text-muted-foreground',
            )}
          >
            {(block.showClassAverage ?? true) && <Check className="size-3" aria-hidden />}
            Print the class average beside it
          </button>
          <div className="grid grid-cols-2 gap-2">
            <Labelled label="Bar">
              <Input
                type="color"
                value={block.barColor ?? '#1e3a8a'}
                onChange={(event) => onPatch({ barColor: event.target.value })}
                className="h-7 w-full p-1"
              />
            </Labelled>
            <Labelled label="Track">
              <Input
                type="color"
                value={block.trackColor ?? '#eeeeee'}
                onChange={(event) => onPatch({ trackColor: event.target.value })}
                className="h-7 w-full p-1"
              />
            </Labelled>
          </div>
        </div>
      );

    case 'remarks':
      return (
        <div className="space-y-2">
          <div className="flex flex-wrap gap-1.5">
            {REMARK_TOKENS.map((token) => {
              const on = (block.remarks ?? []).includes(token);
              return (
                <button
                  key={token}
                  type="button"
                  onClick={() =>
                    onPatch({
                      remarks: on
                        ? (block.remarks ?? []).filter((row) => row !== token)
                        : ([...(block.remarks ?? []), token] as RemarkToken[]),
                    })
                  }
                  className={cn(
                    'inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs transition-colors',
                    on
                      ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                      : 'border-input bg-background text-muted-foreground',
                  )}
                >
                  {on && <Check className="size-3" aria-hidden />}
                  {REMARK_LABELS[token]}
                </button>
              );
            })}
          </div>
          <Labelled
            label="Ruled lines to write on"
            hint="For a card a teacher fills in by hand. Nought prints only what was typed in the app."
          >
            <select
              value={block.lines ?? 0}
              onChange={(event) => onPatch({ lines: Number(event.target.value) })}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              {[0, 1, 2, 3, 4].map((count) => (
                <option key={count} value={count}>
                  {count}
                </option>
              ))}
            </select>
          </Labelled>
        </div>
      );

    case 'signatures':
      return (
        <Labelled label="Who signs" hint="One name per line.">
          <textarea
            value={(block.signatories ?? []).join('\n')}
            onChange={(event) =>
              onPatch({
                signatories: event.target.value
                  .split('\n')
                  .map((line) => line.trim())
                  .filter(Boolean),
              })
            }
            rows={3}
            className="w-full rounded-md border border-input bg-background px-2 py-1.5 text-sm"
          />
        </Labelled>
      );

    case 'grade_key':
      return (
        <Labelled label="Heading">
          <Input
            value={block.text ?? ''}
            placeholder="Grading scale"
            onChange={(event) => onPatch({ text: event.target.value })}
            className="h-8"
          />
        </Labelled>
      );

    case 'image':
      return (
        <div className="space-y-2">
          <ImagePicker
            schoolId={schoolId}
            value={block.src ?? ''}
            onChange={(src) => onPatch({ src })}
          />
          <Labelled
            label="Placement"
            hint="In the stack, or pinned to the page, either in front of the card or behind it."
          >
            <select
              value={block.placement ?? 'flow'}
              onChange={(event) => {
                const placement = event.target.value as 'flow' | 'front' | 'back';
                onPatch(
                  placement === 'flow'
                    ? { placement }
                    : // First pin lands somewhere visible, not at 0,0 under
                      // the header — and keeps any spot it already had.
                      { placement, x: block.x ?? 8, y: block.y ?? 8 },
                );
              }}
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="flow">In the stack</option>
              <option value="front">Pinned, in front of the card</option>
              <option value="back">Pinned, behind the card</option>
            </select>
          </Labelled>

          {(block.placement === 'front' || block.placement === 'back') && (
            <>
              <div className="grid grid-cols-2 gap-2">
                <Labelled label="From the left (%)">
                  <Input
                    type="number"
                    min={-20}
                    max={200}
                    step={0.5}
                    value={block.x ?? 8}
                    onChange={(event) => onPatch({ x: Number(event.target.value) || 0 })}
                    className="h-8"
                  />
                </Labelled>
                <Labelled label="From the top (%)">
                  <Input
                    type="number"
                    min={-20}
                    max={200}
                    step={0.5}
                    value={block.y ?? 8}
                    onChange={(event) => onPatch({ y: Number(event.target.value) || 0 })}
                    className="h-8"
                  />
                </Labelled>
              </div>
              <p className="text-xs text-muted-foreground">
                Or drag it on the card — the corner handle resizes it. Behind-the-card art sits
                under every block; in-front art covers them.
              </p>
            </>
          )}

          <div className="grid grid-cols-2 gap-2">
            <Labelled label="Width in pixels">
              <Input
                type="number"
                min={16}
                max={800}
                value={block.width ?? 120}
                onChange={(event) => onPatch({ width: Number(event.target.value) || 120 })}
                className="h-8"
              />
            </Labelled>
            {(block.placement ?? 'flow') === 'flow' && (
              <Labelled label="Align">
                <select
                  value={block.align ?? 'center'}
                  onChange={(event) =>
                    onPatch({ align: event.target.value as 'left' | 'center' | 'right' })
                  }
                  className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
                >
                  <option value="left">Left</option>
                  <option value="center">Centre</option>
                  <option value="right">Right</option>
                </select>
              </Labelled>
            )}
          </div>
          <Labelled label="Caption" hint="Optional, printed under the image.">
            <Input
              value={block.caption ?? ''}
              onChange={(event) => onPatch({ caption: event.target.value })}
              className="h-8"
            />
          </Labelled>
          <Labelled label="Description for screen readers">
            <Input
              value={block.alt ?? ''}
              placeholder="School crest"
              onChange={(event) => onPatch({ alt: event.target.value })}
              className="h-8"
            />
          </Labelled>
        </div>
      );

    case 'photo':
      return (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">
            A framed box holding each child&apos;s own photograph. A child with no photo on file
            gets an empty frame to paste one into, not a broken image.
          </p>
          <div className="grid grid-cols-2 gap-2">
            <Labelled label="Height in pixels" hint="Width follows the usual passport ratio.">
              <Input
                type="number"
                min={40}
                max={300}
                value={block.photoHeight ?? 110}
                onChange={(event) => onPatch({ photoHeight: Number(event.target.value) || 110 })}
                className="h-8"
              />
            </Labelled>
            <Labelled label="Align">
              <select
                value={block.align ?? 'right'}
                onChange={(event) =>
                  onPatch({ align: event.target.value as 'left' | 'center' | 'right' })
                }
                className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
              >
                <option value="left">Left</option>
                <option value="center">Centre</option>
                <option value="right">Right</option>
              </select>
            </Labelled>
          </div>
          <Labelled label="Caption">
            <Input
              value={block.caption ?? ''}
              onChange={(event) => onPatch({ caption: event.target.value })}
              className="h-8"
            />
          </Labelled>
        </div>
      );

    case 'spacer':
      return (
        <Labelled label="Height in pixels">
          <Input
            type="number"
            min={4}
            max={80}
            value={block.height ?? 12}
            onChange={(event) => onPatch({ height: Number(event.target.value) })}
            className="h-8"
          />
        </Labelled>
      );

    default:
      return <p className="text-xs text-muted-foreground">Nothing to set on this block.</p>;
  }
}

/* -------------------------------------------------------------------------- */

function Labelled({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted-foreground">{hint}</span>}
    </label>
  );
}

/**
 * How wide a block is, and therefore what can sit beside it.
 *
 * ── Why this is on every block rather than a "columns" container ──────────
 * The thing a school actually wants is "details on the left, photo on the
 * right". Expressed as a container that must be added first, then dragged
 * into, that is three concepts before anything happens. Expressed as a width,
 * it is one: make this one narrower and the next block moves up beside it.
 *
 * The fractions are offered as buttons because the useful widths are a short
 * list, and the exact number is there underneath for the school whose photo
 * box is 2cm.
 */
function BlockWidth({
  block,
  neighbour,
  previous,
  onPatch,
  onPatchNeighbour,
}: {
  block: CardBlock;
  neighbour: CardBlock | null;
  previous: CardBlock | null;
  onPatch: (change: Partial<CardBlock>) => void;
  onPatchNeighbour: (change: Partial<CardBlock>) => void;
}) {
  const span = block.span ?? 100;
  const nextSpan = neighbour ? (neighbour.span ?? 100) : 100;
  const prevSpan = previous ? (previous.span ?? 100) : 100;

  /**
   * Whether this block ACTUALLY shares a row, and if not, why not.
   *
   * This is the whole reason the panel is not just a width slider. Two blocks
   * sit side by side only when they are ADJACENT and their widths fit — and a
   * school that sets 66% here and 33% on a block six places down sees neither
   * happen, with nothing on screen to say the order is the problem. Narrowing a
   * block and getting a narrow block is a baffling result.
   */
  const besidePrevious = prevSpan < 100 && prevSpan + span <= 100;
  const nextFits = Boolean(neighbour) && span + nextSpan <= 100;
  const roomToSpare = 100 - span;

  const PRESETS: { label: string; value: number }[] = [
    { label: 'Full', value: 100 },
    { label: '¾', value: 75 },
    { label: '⅔', value: 66 },
    { label: '½', value: 50 },
    { label: '⅓', value: 33 },
    { label: '¼', value: 25 },
  ];

  return (
    <div className="mt-3 space-y-2 border-t border-border pt-2">
      <div className="flex items-center gap-1.5">
        <p className="text-xs font-medium text-muted-foreground">Width</p>
        {(besidePrevious || nextFits) && (
          <Badge variant="secondary" className="text-[10px]">
            shares a row
          </Badge>
        )}
      </div>

      <div className="flex flex-wrap gap-1">
        {PRESETS.map((preset) => (
          <button
            key={preset.value}
            type="button"
            onClick={() => onPatch({ span: preset.value })}
            className={cn(
              'h-7 min-w-9 rounded-md border px-2 text-xs font-medium transition-colors',
              span === preset.value
                ? 'border-primary bg-primary text-primary-foreground'
                : 'border-input bg-background text-muted-foreground hover:text-foreground',
            )}
          >
            {preset.label}
          </button>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <input
          type="range"
          min={10}
          max={100}
          step={1}
          value={span}
          onChange={(event) => onPatch({ span: Number(event.target.value) })}
          className="h-1.5 flex-1 accent-primary"
          aria-label="Block width"
        />
        <span className="w-11 shrink-0 text-right text-xs tabular-nums text-muted-foreground">
          {span}%
        </span>
      </div>

      {span < 100 && (
        <>
          {/* What is actually happening, in one sentence, with the fix beside it. */}
          {besidePrevious ? (
            <p className="rounded-md bg-success-subtle px-2 py-1.5 text-[11px] leading-snug text-success-strong">
              Sitting beside <strong>{BLOCK_LABELS[previous!.type]}</strong> above.
            </p>
          ) : nextFits ? (
            <p className="rounded-md bg-success-subtle px-2 py-1.5 text-[11px] leading-snug text-success-strong">
              <strong>{BLOCK_LABELS[neighbour!.type]}</strong> sits beside this one.
            </p>
          ) : !neighbour ? (
            <p className="rounded-md bg-warning-subtle px-2 py-1.5 text-[11px] leading-snug text-warning-strong">
              This is the last block, so there is nothing to sit beside it. Move a block below
              it, or move this one up.
            </p>
          ) : (
            <div className="space-y-1.5 rounded-md bg-warning-subtle px-2 py-1.5">
              <p className="text-[11px] leading-snug text-warning-strong">
                Nothing is beside this yet — <strong>{BLOCK_LABELS[neighbour.type]}</strong> is
                the next block and it takes the full width.
              </p>
              <Button
                type="button"
                size="sm"
                variant="outline"
                className="h-7 w-full text-xs"
                onClick={() => onPatchNeighbour({ span: roomToSpare })}
              >
                Bring {BLOCK_LABELS[neighbour.type]} up beside it ({roomToSpare}%)
              </Button>
            </div>
          )}

          <Labelled label="Line up with its neighbour">
            <select
              value={block.valign ?? 'top'}
              onChange={(event) =>
                onPatch({ valign: event.target.value as 'top' | 'middle' | 'bottom' })
              }
              className="h-8 w-full rounded-md border border-input bg-background px-2 text-sm"
            >
              <option value="top">Top</option>
              <option value="middle">Middle</option>
              <option value="bottom">Bottom</option>
            </select>
          </Labelled>

          <p className="text-[11px] leading-snug text-muted-foreground">
            Blocks share a row when they are next to each other in Layers and their widths add to
            100 or less. Use ▲▼ on a layer to move it.
          </p>
        </>
      )}
    </div>
  );
}

/**
 * Colour overrides for one block.
 *
 * Shown under every block's own settings, collapsed to nothing until somebody
 * opens it — because the RIGHT answer for almost every block is "follow the
 * theme", and a card whose blocks each carry their own colour is a card that
 * cannot be recoloured in one place afterwards.
 *
 * "Follow the theme" is therefore the default AND is one click away again, so
 * an override is always reversible without knowing what the theme's value was.
 */
function BlockColours({
  block,
  onPatch,
}: {
  block: CardBlock;
  onPatch: (change: Partial<CardBlock>) => void;
}) {
  const [open, setOpen] = useState(false);
  const overridden = Boolean(block.color || block.background || block.borderColor || block.fontSize);

  return (
    <div className="mt-3 border-t border-border pt-2">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        className="flex w-full items-center gap-1.5 text-left text-xs font-medium text-muted-foreground hover:text-foreground"
      >
        <ChevronDown
          className={cn('size-3.5 transition-transform', open && 'rotate-180')}
          aria-hidden
        />
        Colour
        {overridden && (
          <Badge variant="secondary" className="ml-1 text-[10px]">
            custom
          </Badge>
        )}
      </button>

      {open && (
        <div className="mt-2 space-y-2">
          <Swatch
            label="Text"
            value={block.color ?? ''}
            onChange={(color) => onPatch({ color })}
          />
          <Swatch
            label="Background"
            value={block.background ?? ''}
            onChange={(background) => onPatch({ background })}
          />
          <Swatch
            label="Border"
            value={block.borderColor ?? ''}
            onChange={(borderColor) => onPatch({ borderColor })}
          />
          <Labelled label="Text size in pixels" hint="Empty follows the theme.">
            <Input
              type="number"
              min={6}
              max={48}
              value={block.fontSize ?? ''}
              placeholder="theme"
              onChange={(event) =>
                onPatch({ fontSize: event.target.value ? Number(event.target.value) : undefined })
              }
              className="h-8"
            />
          </Labelled>

          {overridden && (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="w-full"
              onClick={() =>
                onPatch({
                  color: undefined,
                  background: undefined,
                  borderColor: undefined,
                  fontSize: undefined,
                })
              }
            >
              Follow the theme again
            </Button>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * A colour, pickable and typeable.
 *
 * Both, deliberately: the native picker is how somebody finds a colour they
 * like, and the hex box is how a school enters the one from its letterhead —
 * which is the only colour that actually matters to them.
 *
 * The typed value is not validated here. `safeTheme` in the compiler falls back
 * for anything the sanitiser would refuse, so a half-typed `#1d4` renders as the
 * default until it is finished rather than flickering an error under the caret.
 */
function Swatch({
  label,
  hint,
  value,
  disabled,
  onChange,
}: {
  label: string;
  hint?: string;
  value: string;
  disabled?: boolean;
  onChange: (value: string) => void;
}) {
  // `<input type="color">` only accepts #rrggbb; anything else makes it fall
  // back to black and silently misreport the current colour.
  const swatchValue = /^#[0-9a-f]{6}$/i.test(value) ? value : '#ffffff';

  return (
    <div className="flex items-center gap-2">
      <input
        type="color"
        aria-label={label}
        value={swatchValue}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="size-7 shrink-0 cursor-pointer rounded border border-input bg-background p-0.5 disabled:cursor-not-allowed"
      />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-xs font-medium">{label}</span>
        {hint && <span className="block truncate text-[11px] text-muted-foreground">{hint}</span>}
      </span>
      <Input
        value={value}
        disabled={disabled}
        onChange={(event) => onChange(event.target.value)}
        className="h-7 w-24 shrink-0 font-mono text-[11px]"
      />
    </div>
  );
}

/**
 * Choosing a picture — uploaded, or a URL pasted in.
 *
 * The upload goes to the `logos` bucket, which is PUBLIC. That is a
 * requirement, not a convenience: this image is fetched by the print engine and
 * by a parent's browser on the portal, neither of which carries the school
 * staff's session. A private bucket would give a signed URL that expires, and
 * the card would print a broken image some weeks later.
 *
 * The path is tenant-prefixed and timestamped — one school's uploads stay out
 * of another's, and a re-upload defeats the CDN cache that `upsert` alone does
 * not.
 */
function ImagePicker({
  schoolId,
  value,
  disabled,
  onChange,
}: {
  schoolId: string;
  value: string;
  disabled?: boolean;
  onChange: (url: string) => void;
}) {
  const [uploading, setUploading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  async function upload(file: File) {
    setUploading(true);
    try {
      const supabase = createClient();
      const extension = file.name.split('.').pop() ?? 'png';
      const path = `${schoolId}/report-card-${Date.now()}.${extension}`;

      const { error } = await supabase.storage
        .from('logos')
        .upload(path, file, { upsert: true, cacheControl: '3600' });

      if (error) {
        toastResult({ ok: false, error: error.message });
        return;
      }

      const {
        data: { publicUrl },
      } = supabase.storage.from('logos').getPublicUrl(path);
      onChange(publicUrl);
    } finally {
      setUploading(false);
      if (inputRef.current) inputRef.current.value = '';
    }
  }

  return (
    <div className="space-y-2">
      <Labelled label="Image" hint="Upload a file, or paste a public URL.">
        <Input
          value={value}
          disabled={disabled}
          placeholder="https://…"
          onChange={(event) => onChange(event.target.value)}
          className="h-8"
        />
      </Labelled>

      <div className="flex items-center gap-2">
        <input
          ref={inputRef}
          type="file"
          accept="image/png,image/jpeg,image/webp,image/gif"
          disabled={disabled || uploading}
          onChange={(event) => {
            const file = event.target.files?.[0];
            if (file) void upload(file);
          }}
          className="block w-full text-xs file:mr-2 file:rounded-md file:border file:border-input file:bg-background file:px-2 file:py-1 file:text-xs"
        />
        {uploading && <Loader2 className="size-4 shrink-0 animate-spin" aria-hidden />}
      </div>

      {value && (
        // eslint-disable-next-line @next/next/no-img-element
        <img
          src={value}
          alt=""
          className="max-h-24 rounded border border-border bg-white object-contain p-1"
        />
      )}
    </div>
  );
}

function Toggle({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="size-4 accent-primary"
      />
      {label}
    </label>
  );
}
