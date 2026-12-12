'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Check, Copy, Eye, Layers, Loader2, Plus, Search, Sparkles, X } from '@/components/icons';
import { useTransition } from '@/hooks/use-transition';
import type { PageSize } from '@/types/database';
import { Badge } from '@/components/ui/badge';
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
  attachReportCardToExam,
  mapReportCardAcrossAssessments,
} from '@/features/exams/exam-card-actions';
import { setTemplateMapping } from '@/features/templates/actions';
import { TemplatePreviewDialog } from '@/features/templates/template-preview-dialog';
import { TemplateThumb } from '@/features/templates/template-thumb';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Step 5 — the report card this assessment prints on.
 *
 * ── Why this comes after the build and not before ─────────────────────────
 * A card is pinned to an assessment by `document_templates.exam_id`, and there
 * is no assessment to pin to until step 4 has run. Asking first would mean
 * holding the answer and writing it later, which is the shape that leaves an
 * exam built and its card not — the exact half-committed state the wizard's
 * single transaction exists to avoid.
 *
 * So the assessment is built, and THEN the school is asked what it prints on.
 * Nothing here is required: an exam with no card of its own falls back to
 * whatever `loadReportTemplate` scores highest, which is what every exam did
 * before this screen existed.
 */

export interface CardOption {
  id: string;
  name: string;
  /** Null means it applies to every assessment. */
  examId: string | null;
  /**
   * The assessment it is pinned to, by name.
   *
   * A pinned card IS offered here — as a source to copy, never as a card to
   * re-point. `loadReportTemplate` scores `exam_id = <this exam>` at 4 and any
   * OTHER exam's id at -1, so re-pointing a card would delete it from the exam
   * that has it. Copying cannot: the source keeps its pin and the copy gets a
   * new one. Without this the second assessment a school sets up could not
   * start from the card they designed for the first, which is the one they
   * actually want.
   */
  pinnedTo: string | null;
  /** Whether it was built with blocks — a hand-authored one copies verbatim. */
  blockBuilt: boolean;
  /** True for the card this exam would print on if nobody chose anything. */
  wouldBeUsed: boolean;
  /**
   * 0113's four switches — what the subject table prints.
   *
   * Shown in the list because it is the difference that matters between two
   * designs whose names do not distinguish them: a card with marks off is a
   * grades-only card, and picking it by name and finding that out at release
   * is the expensive way to learn it.
   */
  shows: { marks: boolean; grade: boolean; rank: boolean; result: boolean };
  /**
   * The classes this design covers — `document_template_classes` (0007).
   *
   * Empty means EVERY class, not none: `loadReportTemplate` treats a design
   * mapped to no class as eligible everywhere, which is what "Mapped 0 classes"
   * has always meant on the designer.
   */
  classIds: string[];
  /** The design's own markup, so the gallery can draw it. */
  html: string;
  /** The sheet it is laid out for — a thumbnail drawn on the wrong one lies. */
  pageSize: PageSize;
}

/**
 * Which classes a design covers, said in one short phrase.
 *
 * "Every class" is the answer for a design mapped to none — the distinction
 * `loadReportTemplate` draws, and the one a reader gets backwards every time it
 * is rendered as "0 classes".
 */
function coverageOf(option: CardOption, classes: { id: string; name: string }[]): string {
  if (option.classIds.length === 0) return '· every class';
  const names = option.classIds
    .map((id) => classes.find((row) => row.id === id)?.name)
    .filter(Boolean) as string[];
  if (names.length === 0) return '· every class';
  return names.length <= 3
    ? `· ${names.join(', ')}`
    : `· ${names.slice(0, 3).join(', ')} +${names.length - 3}`;
}

/**
 * Which classes one design covers.
 *
 * Writes through `setTemplateMapping` — the same action Settings › Designs
 * uses — rather than touching `document_template_classes` here. That action
 * carries the overlap rule: two designs claiming the same kind, term and class
 * are two answers to one question, and whichever sorts first wins silently. A
 * second write path from this screen would be a second place for that rule to
 * be forgotten, which is the whole reason this screen is being asked to do the
 * mapping in the first place.
 */
function ClassMapDialog({
  option,
  classes,
  onClose,
  onSaved,
}: {
  option: CardOption;
  classes: { id: string; name: string }[];
  onClose: () => void;
  onSaved: (classIds: string[]) => void;
}) {
  const [pending, start] = useTransition();
  const [chosen, setChosen] = useState<string[]>(option.classIds);

  const toggle = (id: string) =>
    setChosen((was) => (was.includes(id) ? was.filter((other) => other !== id) : [...was, id]));

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Which classes print on “{option.name}”?</DialogTitle>
          <DialogDescription>
            Tick none and it covers every class — that is what an unmapped design has always
            meant. Tick some and it covers only those, which is how a school prints one design for
            the juniors and another for the seniors.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap gap-1.5">
          {classes.map((klass) => {
            const on = chosen.includes(klass.id);
            return (
              <button
                key={klass.id}
                type="button"
                aria-pressed={on}
                onClick={() => toggle(klass.id)}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors',
                  on
                    ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                    : 'border-border text-muted-foreground hover:bg-surface/60',
                )}
              >
                {on && <Check className="size-3.5" aria-hidden />}
                {klass.name}
              </button>
            );
          })}
        </div>

        <p className="text-xs text-muted-foreground">
          {chosen.length === 0
            ? 'Covers every class.'
            : `Covers ${chosen.length} class${chosen.length === 1 ? '' : 'es'}. Every other class falls back to whichever design fits it best.`}
        </p>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            type="button"
            disabled={pending}
            onClick={() =>
              start(async () => {
                const done = toastResult(
                  await setTemplateMapping({ templateId: option.id, classIds: chosen }),
                  chosen.length === 0
                    ? `“${option.name}” now covers every class.`
                    : `“${option.name}” now covers ${chosen.length} class${chosen.length === 1 ? '' : 'es'}.`,
                );
                if (done !== undefined) {
                  onSaved(chosen);
                  onClose();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * How one class is examined, as much of it as choosing a design depends on.
 *
 * Declared here rather than imported from `build-data.ts`, which is a
 * `server-only` module: a type import from it is erased and harmless, but the
 * dependency already runs the other way (build-data imports `CardOption` from
 * here) and a cycle through a server-only module is one accidental value import
 * away from pulling `server-only` into a client bundle. `ClassSummary`
 * satisfies this structurally, so the loader needs no mapping.
 */
export interface CardClassStructure {
  classId: string;
  className: string;
  subjects: {
    name: string;
    outOf: number | null;
    countsToTotal: boolean;
    entryMode: string;
    columns: number;
  }[];
  /** What the class is examined out of, counting only what feeds the total. */
  total: number | null;
}

/**
 * How this assessment examines one class, as a single comparable string.
 *
 * ── Why designs are chosen per STRUCTURE and not per class ────────────────
 * A report card's marks table is generated from the subjects, their columns and
 * what each is out of. Two classes examined identically therefore print
 * identically, and giving them a design each is two things to keep in step for
 * ever — change the header on one and the other quietly disagrees, which nobody
 * notices until two children in the same school bring home different cards.
 *
 * So the screen groups the classes by this signature and asks once per group.
 * Classes that differ get their own row because they genuinely need their own
 * design; classes that match are one row, which is the "hide" — not hidden
 * information, but a question that did not need asking twice.
 *
 * The subject ORDER is part of it deliberately: `sort_order` is the order the
 * columns print in, so the same subjects in a different order are a different
 * card.
 */
function structureOf(summary: CardClassStructure): string {
  return summary.subjects
    .map(
      (subject) =>
        `${subject.name}|${subject.outOf ?? '?'}|${subject.columns}|${subject.entryMode}|${
          subject.countsToTotal ? 'T' : '-'
        }`,
    )
    .join('~');
}

export interface StructureGroup {
  /** The signature every class in the group shares. */
  key: string;
  classes: { id: string; name: string }[];
  subjects: number;
  total: number | null;
}

/** The classes of an assessment, gathered by how they are examined. */
export function groupByStructure(summary: CardClassStructure[]): StructureGroup[] {
  const groups = new Map<string, StructureGroup>();

  for (const klass of summary) {
    // A class with no subjects yet is not a structure anybody can design for.
    if (klass.subjects.length === 0) continue;

    const key = structureOf(klass);
    const found = groups.get(key);
    if (found) {
      found.classes.push({ id: klass.classId, name: klass.className });
    } else {
      groups.set(key, {
        key,
        classes: [{ id: klass.classId, name: klass.className }],
        subjects: klass.subjects.length,
        total: klass.total,
      });
    }
  }

  return [...groups.values()];
}

/**
 * Taking a design — the one dialog that asks everything taking it needs.
 *
 * ── What it replaces ──────────────────────────────────────────────────────
 * Three half-answers on the page itself: a name field floating above the
 * gallery (filled in before you had chosen what to name), a "Use as it is"
 * button that swapped the whole step for a different screen, and a "Classes"
 * button that opened a second dialog about one design's coverage. None of them
 * asked the question a school actually has — "this design, for these classes,
 * on these assessments" — so it was answered in three places or not at all.
 *
 * ── The three answers, and their defaults ─────────────────────────────────
 * NAME    — the assessment's own, pre-filled. Hidden the moment more than one
 *           assessment is ticked: `mapReportCardAcrossAssessments` names each
 *           copy after its own assessment, so one name box above six copies
 *           would be a box whose value is thrown away.
 * CLASSES — none ticked, which means every class. That is what an unmapped
 *           design has always meant, and it is right far more often than any
 *           subset.
 * EXAMS   — the one being set up, ticked and not removable: this dialog is
 *           opened from its wizard. Others are offered because a school
 *           running three unit tests off one design should not run this step
 *           three times; one that already has its own card is listed and
 *           disabled, because `attachReportCardToExam` would return that card
 *           rather than make a second.
 */
function UseCardDialog({
  source,
  examId,
  examName,
  suggestedName,
  classes,
  examClassIds,
  assessments,
  onClose,
  onDone,
}: {
  /** The design being copied; null means the standard layout. */
  source: CardOption | null;
  /** Open on nothing at all is shut — see `open` below. */
  examId: string;
  examName: string;
  suggestedName: string;
  classes: { id: string; name: string }[];
  /** The classes this assessment examines, for the "just these" shortcut. */
  examClassIds: string[];
  assessments: { id: string; name: string; hasOwnCard: boolean }[];
  onClose: () => void;
  onDone: (made: { id: string; name: string } | null) => void;
}) {
  const [name, setName] = useState(suggestedName);
  const [classIds, setClassIds] = useState<string[]>([]);
  const [examIds, setExamIds] = useState<string[]>([examId]);
  const [saving, start] = useTransition();

  const several = examIds.length > 1;

  const toggleClass = (id: string) =>
    setClassIds((was) => (was.includes(id) ? was.filter((x) => x !== id) : [...was, id]));

  const toggleExam = (id: string) => {
    if (id === examId) return; // the assessment this wizard belongs to
    setExamIds((was) => (was.includes(id) ? was.filter((x) => x !== id) : [...was, id]));
  };

  const create = () =>
    start(async () => {
      /*
        One assessment goes through `attachReportCardToExam`, which takes the
        name typed here. Several go through the bulk action, which names each
        copy after its own assessment — the only naming that can be right for
        six of them — and maps the classes as it goes.
      */
      if (several) {
        const result = await mapReportCardAcrossAssessments({
          level: 'assessment',
          source_template_id: source?.id ?? '',
          exam_ids: examIds,
          class_ids: classIds,
        });
        const done = toastResult(
          result,
          `${result.ok ? result.data.created : 0} card${result.ok && result.data.created === 1 ? '' : 's'} made.`,
        );
        if (done) {
          onDone(null);
          onClose();
        }
        return;
      }

      const label = name.trim() || suggestedName;
      const result = await attachReportCardToExam({
        exam_id: examId,
        source_template_id: source?.id ?? '',
        name: label,
      });
      if (!result.ok) {
        toastResult(result);
        return;
      }

      /*
        ── Two writes, and the second one may be refused on its own ──────────
        The classes go through `setTemplateMapping`, the same action Settings
        writes them with, so 0007's overlap rule is applied in one place — and
        that rule CAN refuse: a school whose general card already claims every
        class on this assessment is told that two cards cannot both serve one
        class, which is true and is a thing only they can resolve.

        The card still exists when that happens. Reporting only the refusal —
        which is what this did — puts a red toast on screen reading "Cannot be
        done yet" over a card that WAS made, so the reader presses again and
        gets "a report card called X already exists". The sentence has to lead
        with what happened and then name what did not.
      */
      let coverage: string | null = null;
      if (classIds.length > 0) {
        const mapped = await setTemplateMapping({ templateId: result.data.templateId, classIds });
        if (!mapped.ok) coverage = mapped.error;
      }

      toastResult(
        coverage ? { ok: false, error: `“${label}” was made, but its classes were not set. ${coverage}` } : { ok: true, data: null },
        `“${label}” is ready to edit.`,
      );

      onDone({ id: result.data.templateId, name: label });
      onClose();
    });

  return (
    <Dialog open onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-xl">
        <DialogHeader>
          <DialogTitle>
            {source ? `Copy “${source.name}”` : 'Start from the standard layout'}
          </DialogTitle>
          <DialogDescription>
            {source
              ? 'The original is left as it is. The copy is yours to change.'
              : 'A fresh card — header, details, marks table, totals, grades, remarks, signatures.'}
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          {/* ---------------------------------------------------------- Name */}
          {several ? (
            <p className="rounded-lg border border-border bg-surface/50 px-3 py-2 text-xs text-muted-foreground">
              {`${examIds.length} cards will be made, each named after its own assessment.`}
            </p>
          ) : (
            <label className="block">
              <span className="mb-1 block text-sm font-medium">Name</span>
              <input
                value={name}
                maxLength={120}
                placeholder={suggestedName}
                onChange={(event) => setName(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring/40"
              />
            </label>
          )}

          {/* ------------------------------------------------------- Classes */}
          <div>
            <span className="mb-1 flex flex-wrap items-baseline gap-x-2 text-sm font-medium">
              Classes
              <span className="text-xs font-normal text-muted-foreground">
                {classIds.length === 0
                  ? 'none ticked — every class'
                  : `${classIds.length} ticked`}
              </span>
              {examClassIds.length > 0 && (
                <button
                  type="button"
                  onClick={() =>
                    setClassIds((was) => (was.length > 0 ? [] : [...examClassIds]))
                  }
                  className="ml-auto cursor-pointer text-xs underline"
                >
                  {classIds.length > 0 ? 'Clear' : `Just the ${examClassIds.length} this one examines`}
                </button>
              )}
            </span>
            <div className="flex flex-wrap gap-1.5">
              {classes.map((klass) => (
                <Tick
                  key={klass.id}
                  on={classIds.includes(klass.id)}
                  onClick={() => toggleClass(klass.id)}
                >
                  {klass.name}
                </Tick>
              ))}
            </div>
          </div>

          {/* --------------------------------------------------- Assessments */}
          <div>
            <span className="mb-1 block text-sm font-medium">
              Assessments
              <span className="ml-2 text-xs font-normal text-muted-foreground">
                this one is always included
              </span>
            </span>
            <div className="flex flex-wrap gap-1.5">
              {assessments.map((exam) => {
                const mine = exam.id === examId;
                return (
                  <Tick
                    key={exam.id}
                    on={examIds.includes(exam.id)}
                    disabled={!mine && exam.hasOwnCard}
                    title={
                      mine
                        ? `${examName} — the one being set up`
                        : exam.hasOwnCard
                          ? 'Already has a card of its own'
                          : undefined
                    }
                    onClick={() => toggleExam(exam.id)}
                  >
                    {exam.name}
                  </Tick>
                );
              })}
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={create} disabled={saving}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {several ? `Make ${examIds.length} cards` : 'Make the card'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** One tickable chip. The dialog asks three list questions and they look alike. */
function Tick({
  on,
  disabled,
  title,
  onClick,
  children,
}: {
  on: boolean;
  disabled?: boolean;
  title?: string;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      disabled={disabled}
      title={title}
      onClick={onClick}
      className={cn(
        'inline-flex cursor-pointer items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors',
        'disabled:cursor-not-allowed disabled:opacity-45',
        on
          ? 'border-primary bg-primary/10 font-medium text-primary-strong'
          : 'border-border text-muted-foreground hover:bg-surface/60',
      )}
    >
      {on && <Check className="size-3.5" aria-hidden />}
      {children}
    </button>
  );
}

export function WizardCardStep({
  examId,
  examName,
  summary,
  suggestedName,
  options,
  classes,
  assessments,
  schoolName,
  canDesign,
}: {
  examId: string;
  examName: string;
  /** How each class is examined, so the ones printing alike are asked once. */
  summary: CardClassStructure[];
  /** What to call the card — the assessment and the classes that sit it. */
  suggestedName: string;
  options: CardOption[];
  /** Every class of the session, so a design can be mapped to some of them. */
  classes: { id: string; name: string }[];
  /** Every assessment of the session, for "and these ones too". */
  assessments: { id: string; name: string; hasOwnCard: boolean }[];
  /** Fills the sample values, so a preview carries the reader's own school. */
  schoolName: string;
  canDesign: boolean;
}) {
  const router = useRouter();
  /** The design being looked at full size, if any. */
  const [previewing, setPreviewing] = useState<CardOption | null>(null);
  /**
   * The design being taken, and how.
   *
   * `null` is shut. `{ source: null }` is the standard layout — distinct from
   * shut, which is why this is an object and not just a `CardOption | null`.
   */
  const [taking, setTaking] = useState<{ source: CardOption | null } | null>(null);
  /**
   * What the copy is called.
   *
   * Editable, and pre-filled with the assessment and the classes it examines,
   * because a school running the wizard twice ends up with two cards and
   * "Report Card" twice is two rows nobody can tell apart in the picker they
   * will meet next term. The classes are in it because that is how a school
   * that prints differently for the juniors and the seniors names them.
   */
  /** Set once a card is pinned — this is the "after confirm" state. */
  const [confirmed, setConfirmed] = useState<{ id: string; name: string } | null>(
    options.find((option) => option.examId === examId)
      ? {
          id: options.find((option) => option.examId === examId)!.id,
          name: options.find((option) => option.examId === examId)!.name,
        }
      : null,
  );

  const automatic = options.find((option) => option.wouldBeUsed) ?? null;

  /**
   * Finding a design in a list that only grows.
   *
   * Every assessment a school sets up leaves a card behind — that is the point
   * of the copy — so by the third term this list is one row per assessment per
   * year, all called something like "Report Card — Grade 5". A list of names is
   * unsearchable at that size, and the thing that tells two of them apart is
   * not the name: it is what the subject table prints and which assessment it
   * already belongs to. Both are filterable below.
   */
  /**
   * The design whose classes are being changed, if any.
   *
   * Mapping lives here rather than only in Settings because it is the same
   * decision as picking the card: a school that prints one design for the
   * juniors and another for the seniors is answering "which design does this
   * assessment print on" one class at a time. Sending them to Settings to say
   * the second half of that meant the two halves were made on different days
   * by different people, and the first design usually stayed mapped to
   * everybody — which silently wins for classes the second one was drawn for.
   */
  const [mapping, setMapping] = useState<CardOption | null>(null);

  /**
   * A design this assessment is using WITHOUT a copy of its own.
   *
   * ── Why "use it" is a real answer and not just skipping ───────────────────
   * The only way off this screen used to be Confirm, which copies. So a school
   * happy with the design they already have either made an eleventh copy of it
   * — one per assessment, all needing the same header change next year — or
   * pressed "Skip, go to marks" and never learned which card their assessment
   * would actually print on.
   *
   * Using a SHARED design is neither. Nothing is written: a design with no
   * `exam_id` already applies to every assessment, so choosing it is choosing
   * to leave it alone. What this state adds is the sentence saying so, and the
   * warning that comes with it — an edit to a shared design is an edit to every
   * assessment that shares it, which is the whole point and also the whole
   * risk.
   *
   * It is offered for general designs only. Another assessment's card scores -1
   * here and can never be used as it is, however much it looks like the one
   * that is wanted; that one has to be copied.
   */
  const [sharing, setSharing] = useState<CardOption | null>(null);

  const [query, setQuery] = useState('');
  const [only, setOnly] = useState<'all' | 'general' | 'pinned' | 'blocks' | 'marks' | 'grades'>(
    'all',
  );

  const shown = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return options.filter((option) => {
      if (needle && !`${option.name} ${option.pinnedTo ?? ''}`.toLowerCase().includes(needle)) {
        return false;
      }
      switch (only) {
        case 'general':
          return option.pinnedTo === null;
        case 'pinned':
          return option.pinnedTo !== null;
        case 'blocks':
          return option.blockBuilt;
        case 'marks':
          return option.shows.marks;
        case 'grades':
          return option.shows.grade && !option.shows.marks;
        default:
          return true;
      }
    });
  }, [options, query, only]);

  const FILTERS: { key: typeof only; label: string; count: number }[] = [
    { key: 'all', label: 'All', count: options.length },
    {
      key: 'general',
      label: 'Shared',
      count: options.filter((option) => option.pinnedTo === null).length,
    },
    {
      key: 'pinned',
      label: "Another assessment's",
      count: options.filter((option) => option.pinnedTo !== null).length,
    },
    {
      key: 'blocks',
      label: 'Block-built',
      count: options.filter((option) => option.blockBuilt).length,
    },
    {
      key: 'marks',
      label: 'Prints marks',
      count: options.filter((option) => option.shows.marks).length,
    },
    {
      key: 'grades',
      label: 'Grades only',
      count: options.filter((option) => option.shows.grade && !option.shows.marks).length,
    },
  ];

  /**
   * The classes of this assessment, gathered by how they are examined.
   *
   * One row per DISTINCT structure, not per class — see `structureOf`. A school
   * examining all eleven classes the same way is asked once and gets one design
   * to maintain; a school whose Grade 9 sits an extra practical sees two rows,
   * because those two genuinely print differently.
   */
  const groups = useMemo(() => groupByStructure(summary), [summary]);

  /**
   * Coverage the reader has just changed, before the route re-renders.
   *
   * `options` is a prop of a server render, so a mapping saved here is
   * invisible until the page reloads — and the row the person just edited
   * would go on claiming the classes it had a moment ago.
   */
  const [recovered, setRecovered] = useState<Record<string, string[]>>({});
  const withCoverage = (option: CardOption): CardOption =>
    recovered[option.id] ? { ...option, classIds: recovered[option.id] } : option;

  const mapDialog = mapping ? (
    <ClassMapDialog
      option={withCoverage(mapping)}
      classes={classes}
      onClose={() => setMapping(null)}
      onSaved={(classIds) => setRecovered((was) => ({ ...was, [mapping.id]: classIds }))}
    />
  ) : null;

  /* ------------------------------------------- Using a shared design as is */
  if (sharing) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4">
          <span className="mt-0.5 rounded-full bg-primary/15 p-1.5 text-primary-strong">
            <Check className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="font-medium">{sharing.name}</p>
            <p className="text-sm text-muted-foreground">
              <strong>{examName}</strong> prints on this, and no copy was made. Nothing was
              written — a shared design already applies to every assessment that has none of its
              own.
            </p>
          </div>
        </div>

        <p className="flex items-start gap-2 rounded-lg border border-warning/40 bg-warning/5 px-3 py-2.5 text-xs text-warning-strong">
          <Layers className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span>
            This design is shared. Editing it changes the card for every other assessment
            using it. That is the point of sharing — and the thing to know
            before changing the header three days before results. If this
            assessment needs to be different, go back and copy it instead.
          </span>
        </p>

        <div className="flex flex-wrap gap-2">
          {canDesign && (
            <Button asChild variant="outline">
              <Link href={`/settings/report-card/${sharing.id}/design`}>
                <Sparkles className="size-4" aria-hidden />
                Edit the shared design
              </Link>
            </Button>
          )}
          {canDesign && (
            <Button type="button" variant="outline" onClick={() => setMapping(withCoverage(sharing))}>
              <Layers className="size-4" aria-hidden />
              Which classes it covers
            </Button>
          )}
          <Button asChild variant="ghost">
            <Link href={`/exams/marks?exam=${examId}`}>Go to marks entry</Link>
          </Button>
          <Button type="button" variant="ghost" className="ml-auto" onClick={() => setSharing(null)}>
            Choose a different design
          </Button>
        </div>

        {mapDialog}
      </div>
    );
  }

  /* ------------------------------------------------------------ Confirmed */
  if (confirmed) {
    return (
      <div className="space-y-4">
        <div className="flex items-start gap-3 rounded-lg border border-primary/40 bg-primary/5 p-4">
          <span className="mt-0.5 rounded-full bg-primary/15 p-1.5 text-primary-strong">
            <Check className="size-4" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="font-medium">{confirmed.name}</p>
            <p className="text-sm text-muted-foreground">
              This is the card <strong>{examName}</strong> prints on. Every other assessment keeps
              the card it had — this one is a copy, not a move.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap gap-2">
          {canDesign && (
            <Button asChild>
              <Link href={`/settings/report-card/${confirmed.id}/design`}>
                <Sparkles className="size-4" aria-hidden />
                Edit the design
              </Link>
            </Button>
          )}
          <Button asChild variant="outline">
            <Link href={`/settings/report-card/${confirmed.id}`}>
              <Eye className="size-4" aria-hidden />
              Edit the HTML
            </Link>
          </Button>
          <Button asChild variant="outline">
            <Link href={`/exams/marks?exam=${examId}`}>Go to marks entry</Link>
          </Button>
        </div>

        <p className="text-xs text-muted-foreground">
          The design can be changed any time before the results are released. The card a
          family sees is fixed at the moment of release, not now. The next
          assessment you set up can start from this one — it appears in that
          list as a card to copy.
        </p>

        {mapDialog}
      </div>
    );
  }

  /* ------------------------------------------------------------ Choosing */
  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-border p-3">
        <p className="text-sm">
          {automatic ? (
            <>
              Without a card of its own, <strong>{examName}</strong> would print on{' '}
              <strong>{automatic.name}</strong> — the design that already fits it best.
            </>
          ) : (
            <>
              No report card has been designed yet, so <strong>{examName}</strong> has nothing to
              print on.
            </>
          )}
        </p>
      </div>

      {/* ------------------------------------ What actually needs a design */}
      {groups.length > 0 && (
        <div className="overflow-hidden rounded-lg border border-border">
          <div className="flex flex-wrap items-baseline gap-x-2 border-b border-border bg-surface/50 px-3 py-2">
            <p className="text-sm font-medium">
              {groups.length === 1
                ? 'Every class is examined the same way'
                : `${groups.length} different ways of examining`}
            </p>
            <p className="text-xs text-muted-foreground">
              {groups.length === 1
                ? 'So one design covers all of them — there is nothing to keep in step.'
                : 'Classes examined alike print alike, so they share a design. Only these rows need one each.'}
            </p>
          </div>

          <ul className="divide-y divide-border">
            {groups.map((group) => {
              /* Which design covers this group today: one mapped to exactly
                 these classes, else the general fallback. */
              const covering =
                options.find((option) => {
                  const mapped = withCoverage(option).classIds;
                  return (
                    mapped.length > 0 &&
                    group.classes.every((klass) => mapped.includes(klass.id))
                  );
                }) ?? automatic;

              return (
                <li key={group.key} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 px-3 py-2.5">
                  <span className="min-w-0">
                    <span className="block text-sm font-medium">
                      {group.classes.map((klass) => klass.name).join(', ')}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {group.subjects} subject{group.subjects === 1 ? '' : 's'}
                      {group.total !== null ? ` · out of ${group.total}` : ''}
                      {group.classes.length > 1
                        ? ` · ${group.classes.length} classes, one design`
                        : ''}
                    </span>
                  </span>

                  <span className="ml-auto flex items-center gap-2">
                    <span className="text-xs text-muted-foreground">
                      {covering ? (
                        <>
                          prints on <span className="font-medium">{covering.name}</span>
                        </>
                      ) : (
                        'no design yet'
                      )}
                    </span>
                    {/*
                      ── No button on this row any more ────────────────────
                      It read "Map the picked design here", then "Use “X” for
                      these" — and both depended on a design having been picked
                      in the gallery below, which this panel cannot show. Four
                      buttons whose effect turns on invisible state is the
                      shape somebody presses once and then undoes.

                      The classes a card covers are asked for where the card is
                      taken (`UseCardDialog`) — in the same breath as its name
                      and which assessments it is for. This panel states what
                      each group prints on today, which is the question it was
                      added to answer.
                    */}
                  </span>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      <div className="space-y-2">
        {/*
          ── The name field is gone from here ──────────────────────────────
          It sat above the gallery, so a school typed a name BEFORE choosing
          what it was naming, and it was the only question on a screen whose
          other two — which classes, which assessments — were not asked at all.
          All three are in `UseCardDialog` now, at the moment one is taken.
        */}
        <div className="border-t border-border pt-3">
          <p className="text-sm font-semibold">Give this assessment a card of its own</p>
          <p className="mt-0.5 text-xs text-muted-foreground">
            A copy no one else uses. Choose what to start from.
          </p>
        </div>

        <button
          type="button"
          onClick={() => setTaking({ source: null })}
          className="flex w-full items-center gap-3 rounded-lg border border-dashed border-border p-3 text-left transition-colors hover:border-primary/40 hover:bg-surface/60"
        >
          <Plus className="size-4 shrink-0 text-muted-foreground" aria-hidden />
          <span className="min-w-0">
            <span className="block text-sm font-medium">Start from the standard layout</span>
            <span className="block text-xs text-muted-foreground">
              Header, details, marks table, totals, grades, remarks, signatures.
            </span>
          </span>
        </button>

        {/* -------------------------------------------- Finding one of them */}
        {options.length > 2 && (
          <div className="space-y-2 rounded-lg border border-border bg-surface/40 p-2.5">
            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <input
                value={query}
                placeholder="Search designs by name, or by the assessment they belong to…"
                onChange={(event) => setQuery(event.target.value)}
                className="h-9 w-full rounded-md border border-input bg-background pl-8 pr-8 text-sm outline-none transition-shadow focus-visible:ring-2 focus-visible:ring-ring/40"
              />
              {query !== '' && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Clear the search"
                  className="absolute top-1/2 right-2 -translate-y-1/2 rounded p-0.5 text-muted-foreground hover:bg-muted"
                >
                  <X className="size-3.5" aria-hidden />
                </button>
              )}
            </div>

            <div className="flex flex-wrap gap-1.5">
              {FILTERS.filter((filter) => filter.count > 0 || filter.key === 'all').map((filter) => (
                <button
                  key={filter.key}
                  type="button"
                  aria-pressed={only === filter.key}
                  onClick={() => setOnly(filter.key)}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs transition-colors',
                    only === filter.key
                      ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                      : 'border-border bg-background text-muted-foreground hover:bg-surface/60',
                  )}
                >
                  {filter.label}
                  <span className="ml-1 tabular-nums opacity-60">{filter.count}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Said once for the whole list — it used to be a line on every row.
            The chips under each name are the four switches that decide what a
            card's subject table prints; struck through means off. */}
        {shown.length > 0 && (
          <p className="px-1 text-xs text-muted-foreground">
            Or copy one of these. The original is left exactly as it is and goes on serving
            whatever it serves; the copy opens in the block designer.
          </p>
        )}

        {options.length > 0 && shown.length === 0 && (
          <p className="rounded-lg border border-dashed border-border px-3 py-6 text-center text-sm text-muted-foreground">
            No design matches that. The standard layout above is always available.
          </p>
        )}

        {/*
          ── A gallery, not a list of names ────────────────────────────────
          Five rows reading "Annual Report Card", "Report Card", "Report Card —
          LKG", "Term I Report Card" is a screen that asks a school to choose
          the design their families will hold, from four strings that differ by
          one word. Nobody can. They were picking by name, pressing Confirm,
          opening the designer, and finding out there.

          So each one is DRAWN, by the same `TemplateThumb` the settings
          gallery uses — the real markup in a sandboxed frame at the sheet it
          is laid out for, never a stored picture that can go stale against the
          design it claims to show. Clicking the picture opens it full size,
          where the same component renders it big and offers the designer.

          The card is the select control; the buttons under it are the other
          two acts. A button inside a button is invalid markup that swallows
          the inner click in some browsers and fires both in others, so the
          picture is the button and the rest sits outside it.
        */}
        <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {shown.map((raw) => {
            const option = withCoverage(raw);
            const covers = coverageOf(option, classes);
            return (
              <div
                key={option.id}
                className={cn(
                  'flex flex-col overflow-hidden rounded-lg border transition-colors',
                  option.wouldBeUsed
                    ? 'border-primary/50 ring-1 ring-primary/20'
                    : 'border-border hover:border-primary/40',
                )}
              >
                <button
                  type="button"
                  onClick={() => setTaking({ source: option })}
                  title={`Use “${option.name}” for this assessment`}
                  className="group relative block w-full cursor-pointer bg-muted/40 p-2"
                >
                  <TemplateThumb
                    html={option.html}
                    kind="report_card"
                    pageSize={option.pageSize}
                    schoolName={schoolName}
                    className="h-40 w-full"
                  />
                  {/* The corner says what pressing the picture does. A
                      gallery of pictures with no affordance is a gallery
                      somebody scrolls past. */}
                  <span
                    className="absolute top-3 right-3 inline-flex items-center gap-1 rounded-full bg-card/90 px-2 py-1 text-[10px] font-medium text-muted-foreground opacity-0 shadow-[var(--elevation-1)] transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
                    aria-hidden
                  >
                    <Copy className="size-3" />
                    Use this
                  </span>
                </button>

                <div className="flex min-w-0 flex-1 flex-col gap-1.5 border-t border-border p-2.5">
                  {/*
                    ── Two lines, and neither of them is boilerplate ─────────
                    This was three. The first said "Copy “<name>”" on all five
                    rows; the second said "The copy opens in the block
                    designer." on all five but one — the same sentence, five
                    times, under a heading that already says every row here is
                    something to copy. Both are stated once above the list now.

                    What is left is what actually tells two designs apart: the
                    name, whose card it is, and the four switches that decide
                    whether a card prints marks or only grades. A design whose
                    markup is hand-written still says so, because that one IS a
                    difference in what copying it does.
                  */}
                  <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                    <span className="text-sm font-medium">{option.name}</span>
                    {option.wouldBeUsed && (
                      <Badge variant="secondary" className="text-[10px]">
                        would be used anyway
                      </Badge>
                    )}
                    {option.pinnedTo && (
                      <Badge variant="outline" className="text-[10px]">
                        {option.pinnedTo}&apos;s card
                      </Badge>
                    )}
                    {!option.blockBuilt && (
                      <Badge
                        variant="outline"
                        className="text-[10px]"
                        title="The markup is copied exactly and stays as HTML. Nothing is reinterpreted, and the block designer cannot open it."
                      >
                        hand-written HTML
                      </Badge>
                    )}
                  </span>

                  <span className="flex flex-wrap items-center gap-1">
                    {(
                      [
                        ['Marks', option.shows.marks],
                        ['Grade', option.shows.grade],
                        ['Rank', option.shows.rank],
                        ['Pass / fail', option.shows.result],
                      ] as const
                    ).map(([label, on]) => (
                      <span
                        key={label}
                        className={cn(
                          'rounded px-1.5 py-0.5 text-[10px]',
                          on
                            ? 'bg-primary/10 font-medium text-primary-strong'
                            : 'bg-muted text-muted-foreground/60 line-through',
                        )}
                      >
                        {label}
                      </span>
                    ))}
                    <span className="ml-1 text-[10px] text-muted-foreground">{covers}</span>
                  </span>

                  {/*
                    Two acts and a look. "Use this" is the one the card is for
                    and opens the dialog that asks the three questions taking a
                    design needs; "Share" is the no-copy path and is offered
                    only where it is true — `loadReportTemplate` scores another
                    assessment's card at -1 here, so a pinned design cannot be
                    shared and the button is not drawn.

                    "Classes" has gone: it edited the ORIGINAL's coverage from
                    a gallery of things to copy, which is a different design's
                    settings reached from the wrong screen. The dialog asks the
                    same question about the copy, which is the one being made.
                  */}
                  <div className="mt-auto flex flex-wrap items-center gap-1 pt-1">
                    <Button
                      type="button"
                      size="sm"
                      className="px-2"
                      onClick={() => setTaking({ source: option })}
                    >
                      <Copy className="size-3.5" aria-hidden />
                      Use this
                    </Button>

                    <Button
                      type="button"
                      size="sm"
                      variant="ghost"
                      className="px-2"
                      onClick={() => setPreviewing(option)}
                    >
                      <Eye className="size-3.5" aria-hidden />
                      Preview
                    </Button>

                    {option.pinnedTo === null && (
                      <Button
                        type="button"
                        size="sm"
                        variant="ghost"
                        className="px-2"
                        title="Print on this design without taking a copy. Editing it later changes every assessment using it."
                        onClick={() => setSharing(option)}
                      >
                        Share
                      </Button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>

        {/*
          Full size, and the way into the designer.

          The same `previewDocument` the thumbnail renders, so the big picture
          and the small one cannot disagree — and `editHref` is how "copy and
          edit" is finished: the design opens where it is drawn. Editing the
          ORIGINAL changes it for everything it serves, which is why the button
          says so and why the copy beside it exists.
        */}
        <TemplatePreviewDialog
          open={previewing !== null}
          onOpenChange={(next) => !next && setPreviewing(null)}
          name={previewing?.name ?? ''}
          html={previewing?.html ?? ''}
          pageSize={previewing?.pageSize}
          schoolName={schoolName}
          editHref={
            canDesign && previewing
              ? `/settings/report-card/${previewing.id}/design`
              : undefined
          }
          editLabel="Edit this design"
        />
      </div>

      {/*
        ── One sentence, and one way out ─────────────────────────────────────
        The footer carried a paragraph explaining the difference between two
        buttons that are no longer here: taking a design is a card's own act
        now, asked for in `UseCardDialog`, so the page has nothing left to
        explain and no second Confirm to disagree with the cards above it.
      */}
      <div className="flex flex-wrap items-center gap-3 border-t border-border pt-4">
        <p className="text-sm text-muted-foreground">
          Nothing here is required — this assessment already prints on{' '}
          <span className="font-medium text-foreground">
            {automatic?.name ?? 'whichever design fits it'}
          </span>
          .
        </p>
        <Button asChild variant="outline" className="ml-auto">
          <Link href={`/exams/marks?exam=${examId}`}>Done, go to marks</Link>
        </Button>
      </div>

      {taking && (
        <UseCardDialog
          source={taking.source}
          examId={examId}
          examName={examName}
          suggestedName={suggestedName}
          classes={classes}
          examClassIds={summary.map((klass) => klass.classId)}
          assessments={assessments}
          onClose={() => setTaking(null)}
          onDone={(made) => {
            if (made) setConfirmed(made);
            router.refresh();
          }}
        />
      )}

      {mapDialog}
    </div>
  );
}
