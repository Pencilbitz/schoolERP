'use client';

import {
  ArrowLeft,
  CheckCircle2,
  ListChecks,
  Network,
  Plus,
} from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  adoptLibraryTemplate,
  deleteTemplate,
  renameTemplate,
  duplicateTemplate,
  setTemplateActive,
} from '@/features/templates/actions';
import { CardMappingDialog } from '@/features/templates/report-card-builder';
import {
  ReadyMadeGallery,
  ReportCardDesignGallery,
} from '@/features/templates/report-card-design-gallery';
import type {
  MappingCard,
  MappingRow,
  MappingTerm,
} from '@/features/templates/report-card-mapping';
import { TemplatePreviewDialog } from '@/features/templates/template-preview-dialog';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import type { PageSize, TemplateLibraryRow } from '@/types/database';
import { cn } from '@/lib/utils';

/**
 * Report cards, and who each one is for. Two tabs, and that is the whole screen.
 *
 * ── Why it is this short now ──────────────────────────────────────────────
 * It used to read the same mapping along three axes — class, term, assessment —
 * above three figure tiles, a search box, an "only holes" switch, an explainer
 * dialog and two different dialogs for changing a mapping. Every one of those
 * was true and none of them was the question. A school arrives with two:
 *
 *   1. what cards do we have, and let me make or copy one
 *   2. which class, term and assessment is each card for — let me change that
 *
 * So there are two tabs, in that order, and each one is a plain table, and
 * everything this screen is for happens without leaving it. The cell-by-cell
 * assessment × class audit at `/mapping/matrix` is deliberately NOT linked from
 * here any more: it answered a question nobody arrived with, and the door to it
 * was the last thing making this page feel like a hub rather than the work.
 *
 * ── One card, one editor ──────────────────────────────────────────────────
 * A card is built with blocks or written as HTML, never both: the two write the
 * same `html` column, so the second one to save wins and the afternoon spent in
 * the first is gone. The row says which way a card was made, and every door out
 * of this screen — the name, the eye — opens the editor it was made with. See
 * `editorHref`.
 */

/**
 * Three: the school's cards, what each is for, and the ready-made ones.
 *
 * Gallery was briefly folded into Designs as a disclosure strip, on the
 * reasoning that a ready-made design is a starting point rather than a third
 * kind of thing. That reasoning was wrong in practice for a plain reason: a
 * ready-made design is something a school goes LOOKING for, and a thing people
 * go looking for needs a name in the navigation rather than a disclosure
 * inside a screen about something else. The first person to want it could not
 * find it.
 *
 * What survived the round trip is the DRAWING — both Designs and Gallery are
 * thumbnail grids now, where both used to be tables of names.
 */
type Tab = 'designs' | 'mapping' | 'gallery';

export function ReportCardMappingBoard({
  sessionName,
  rows,
  cards,
  terms,
  classes,
  unmappedAssessments,
  library,
  schoolName,
  canEdit,
}: {
  sessionName: string;
  rows: MappingRow[];
  cards: MappingCard[];
  terms: MappingTerm[];
  classes: { id: string; name: string }[];
  unmappedAssessments: { id: string; name: string }[];
  /** The platform's ready-made designs — the Gallery tab. */
  library: TemplateLibraryRow[];
  /** Fills the sample values, so a preview carries the reader's own school. */
  schoolName: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<Tab>('designs');
  /** The card whose class / term / assessment claim is being changed. */
  const [mappingFor, setMappingFor] = useState<MappingCard | null>(null);
  const [deleting, setDeleting] = useState<MappingCard | null>(null);
  /** The gallery design being looked at before it is copied. */
  const [previewing, setPreviewing] = useState<{
    name: string;
    html: string;
    pageSize: PageSize;
  } | null>(null);
  const [busy, startBusy] = useTransition();

  /** How many (assessment, class) pairs would print nothing as things stand. */
  const blanks = useMemo(() => rows.reduce((sum, row) => sum + row.gaps, 0), [rows]);

  const ordered = useMemo(() => [...cards].sort((a, b) => a.name.localeCompare(b.name)), [cards]);

  const run = (job: () => Promise<unknown>) => startBusy(() => job().then(() => undefined));

  const toggleActive = (card: MappingCard, next: boolean) =>
    run(async () => {
      const result = await setTemplateActive(card.id, next);
      if (toastResult(result, next ? `${card.name} is live.` : `${card.name} switched off.`)) {
        router.refresh();
      }
    });

  /**
   * Copy a card under a name the person chose, and hand back the copy's id.
   *
   * Awaited rather than fired into a transition: the gallery navigates to the
   * copy when "open the copy for editing" is on, and it cannot navigate to an
   * id it has not been given. `router.refresh()` still runs for the case where
   * it is off and the reader stays on this screen.
   */
  const duplicate = async (
    id: string,
    name: string,
    claim: { classIds: string[]; termIds: string[]; examIds: string[] },
  ): Promise<string | null> => {
    const result = await duplicateTemplate(id, name, claim);
    const made = toastResult(result, `“${name}” copied. It is switched off until you turn it on.`);
    if (made) router.refresh();
    return made?.id ?? null;
  };

  const rename = async (id: string, name: string): Promise<boolean> => {
    const result = await renameTemplate(id, name);
    const done = toastResult(result, `Renamed to “${name}”.`);
    if (done !== null) router.refresh();
    return result.ok;
  };

  const remove = async (id: string): Promise<boolean> => {
    const card = cards.find((row) => row.id === id);
    const result = await deleteTemplate(id);
    const done = toastResult(result, `${card?.name ?? 'The design'} deleted.`);
    if (done !== null) router.refresh();
    return result.ok;
  };

  /**
   * Copy a ready-made design into this school's own cards — through the same
   * dialog a school card's Copy opens, so it lands named and claimed.
   *
   * It is always a COPY: the platform's row is never edited in place, and a
   * claimed copy lands switched off, so adopting one can never change what
   * prints tonight. The reader is moved to Designs because that is where it
   * landed.
   */
  const adoptClaimed = async (
    libraryId: string,
    name: string,
    claim: { classIds: string[]; termIds: string[]; examIds: string[] },
  ): Promise<string | null> => {
    const result = await adoptLibraryTemplate({ libraryId, name, ...claim });
    const made = toastResult(result, `“${name}” copied into your cards.`);
    if (made) {
      setTab('designs');
      router.refresh();
    }
    return made?.id ?? null;
  };

  /** What the card is drawn at — the level, and the thing at that level. */
  /*
    Read from the SETS (0575) with the scalar names as the fallback for a card
    last saved before them — a design may serve several assessments now, and a
    cell naming only the first would be the screen understating a claim the
    resolver honours in full.
  */
  const scopeOf = (card: MappingCard) => {
    const examNames = card.examNames.length
      ? card.examNames
      : card.examName
        ? [card.examName]
        : [];
    const termNames = card.termNames.length
      ? card.termNames
      : card.termName
        ? [card.termName]
        : [];
    if (examNames.length > 0) {
      return {
        level: examNames.length === 1 ? 'One assessment' : `${examNames.length} assessments`,
        target: examNames.join(', '),
      };
    }
    if (termNames.length > 0) {
      return {
        level: termNames.length === 1 ? 'A whole term' : `${termNames.length} terms`,
        target: termNames.join(', '),
      };
    }
    return { level: 'Every assessment', target: 'Nothing named' };
  };

  /**
   * The level as a chip.
   *
   * A card that names nothing is the school's catch-all and a perfectly good
   * configuration, so it gets a plain chip — a warning triangle there reads as
   * a fault at a glance, and the eye reaches the shape long before the words.
   * The tick is reserved for a card that actually narrows itself.
   */
  const levelBadge = (card: MappingCard) =>
    card.examName || card.termName || card.examNames.length > 0 || card.termNames.length > 0 ? (
      <Badge variant="success">
        <CheckCircle2 aria-hidden />
        {scopeOf(card).level}
      </Badge>
    ) : (
      <Badge variant="secondary">{scopeOf(card).level}</Badge>
    );

  const classChips = (card: MappingCard) =>
    card.classNames.length === 0 ? (
      <Badge variant="secondary" className="font-normal">
        Every class
      </Badge>
    ) : (
      <div className="flex flex-wrap gap-1">
        {card.classNames.map((name) => (
          <Badge key={name} variant="secondary" className="font-normal">
            {name}
          </Badge>
        ))}
      </div>
    );

  /** What a card prints today, counted from the real rule — not its claim. */
  const usageLine = (card: MappingCard) =>
    !card.isActive
      ? 'Switched off — never used'
      : !card.hasDesign
        ? 'No design yet — prints nothing'
        : card.inUse === 0
          ? 'Nothing prints it as things stand'
          : `Prints for ${card.inUse} class${card.inUse === 1 ? '' : 'es'} this year`;

  const editMapButton = (card: MappingCard) =>
    canEdit && (
      <Button variant="outline" size="sm" onClick={() => setMappingFor(card)}>
        <ListChecks className="size-4" aria-hidden />
        Edit map
      </Button>
    );




  return (
    <div className="space-y-5">
      {/* ── The title card, with the two tabs under it ───────────────────── */}
      <section className="surface-card overflow-hidden">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
          aria-hidden
        />

        <div className="flex flex-wrap items-start gap-4 bg-gradient-to-br from-primary-subtle/60 to-transparent px-4 py-4 sm:px-5">
          <Button
            asChild
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground"
            aria-label="Back to the previous page"
          >
            <PreviousPageLink fallbackHref="/settings/report-card">
              <ArrowLeft className="size-5" aria-hidden />
            </PreviousPageLink>
          </Button>

          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground"
            aria-hidden
          >
            <Network className="size-5" />
          </span>

          {/* `basis-60` so the New-report-card button WRAPS on a phone instead
              of squeezing the title into a four-word column: a `min-w-0 flex-1`
              block shrinks to nothing before its neighbour gives up any width,
              and the heading ends up one word per line. */}
          <div className="min-w-0 flex-1 basis-60 space-y-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-xl font-semibold tracking-tight">Report Card Mapping</h1>
              <Badge variant="secondary">{sessionName}</Badge>
            </div>
            <p className="text-sm text-muted-foreground">
              Make a card, then say which classes, terms and assessments print it.
            </p>
          </div>

          {canEdit && (
            <Button asChild size="sm" className="shrink-0">
              <Link href="/settings/report-card/new">
                <Plus className="size-4" aria-hidden />
                New report card
              </Link>
            </Button>
          )}
        </div>

        {/* Designs / Mapping — an underlined rail, the app's `line` tab idiom.
            The label is written out rather than CSS-capitalised from the key:
            `capitalize` leaves the DOM text lowercase, so a screen reader says
            "designs" and a test matching on visible text misses the tab. */}
        <nav
          className="flex items-center gap-6 border-t border-border px-4 sm:px-5"
          aria-label="The school's report cards, what each one is for, or the ready-made ones"
        >
          {(
            [
              /* The count is the number of CARDS on Designs and the number of
                 holes on Mapping, because the same number twice reads as a
                 bug — and the holes are the only reason to open the tab. */
              ['designs', 'Designs', cards.length],
              ['mapping', 'Mapping', blanks > 0 ? blanks : null],
              ['gallery', 'Gallery', library.length],
            ] as const
          ).map(([key, label, count]) => (
            <button
              key={key}
              type="button"
              onClick={() => setTab(key)}
              aria-current={tab === key ? 'page' : undefined}
              className={cn(
                'relative -mb-px cursor-pointer border-b-2 py-2.5 text-sm font-medium transition-colors',
                tab === key
                  ? 'border-primary text-primary'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
              {count !== null && (
                <span
                  className={cn(
                    'ml-1.5 text-xs tabular-nums',
                    key === 'mapping' ? 'font-semibold text-destructive' : 'opacity-70',
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          ))}
        </nav>
      </section>

      {/* ── One sentence, only when something would print nothing ────────── */}
      {tab === 'mapping' && (blanks > 0 || unmappedAssessments.length > 0) && (
        <p className="rounded-card border border-warning/40 bg-warning-subtle px-4 py-2.5 text-sm text-warning-foreground">
          {blanks > 0 && (
            <>
              <strong>{blanks}</strong> class
              {blanks === 1 ? '' : 'es'} would print no card at all.{' '}
            </>
          )}
          {unmappedAssessments.length > 0 && (
            <>
              {unmappedAssessments.length} assessment
              {unmappedAssessments.length === 1 ? '' : 's'} examine no class yet, so no card can be
              chosen for {unmappedAssessments.length === 1 ? 'it' : 'them'}.
            </>
          )}
        </p>
      )}

      {/* ── The list ─────────────────────────────────────────────────────── */}
      <section className="surface-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-border px-4 py-3 sm:px-5">
          <div className="min-w-0">
            <p className="text-sm font-semibold">
              {tab === 'designs'
                ? 'Every card this school has'
                : tab === 'mapping'
                  ? 'What each card is for'
                  : 'Ready-made designs'}
            </p>
            <p className="text-xs text-muted-foreground">
              {tab === 'designs'
                ? 'Each one drawn as it prints. Copy any of them under a new name to start the next from a design that already works.'
                : tab === 'mapping'
                  ? 'The most specific wins: a card for one assessment is used instead of a term card, and naming classes narrows either.'
                  : 'Published by the platform. Copying one makes it yours — the original is never edited in place, and the copy arrives switched off.'}
            </p>
          </div>
        </div>

        {tab === 'gallery' ? (
          <ReadyMadeGallery
            library={library}
            classes={classes}
            scopeTerms={terms}
            takenNames={new Set(cards.map((card) => card.name))}
            schoolName={schoolName}
            canEdit={canEdit}
            busy={busy}
            onPreview={(card) =>
              setPreviewing({
                name: card.name,
                html: card.html,
                pageSize: card.pageSize as PageSize,
              })
            }
            onAdoptClaimed={adoptClaimed}
          />
        ) : tab === 'designs' ? (
          /*
            The school's own cards, DRAWN. It was a table, and twelve report
            cards are twelve rows of near-identical text differing in a layout
            no column can show — so telling two apart meant opening both. The
            ready-made library folded in here too, which is what took this
            screen from three tabs to two.
          */
          <ReportCardDesignGallery
            cards={cards}
            library={library}
            classes={classes}
            scopeTerms={terms}
            schoolName={schoolName}
            canEdit={canEdit}
            busy={busy}
            onPreview={(card) =>
              setPreviewing({
                name: card.name,
                html: card.html,
                pageSize: card.pageSize as PageSize,
              })
            }
            onDuplicate={duplicate}
            onToggleActive={(id, next) => {
              const card = cards.find((row) => row.id === id);
              if (card) toggleActive(card, next);
            }}
            onRename={rename}
            onDelete={remove}
          />
        ) : (
          <>
            {/* ── Mapping, wide ─────────────────────────────────────────── */}
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-4 sm:px-5">Report card</TableHead>
                    <TableHead>Level</TableHead>
                    <TableHead>Term or assessment</TableHead>
                    <TableHead className="w-full">Classes</TableHead>
                    <TableHead className="px-4 text-right sm:px-5">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ordered.map((card) => {
                    const scope = scopeOf(card);
                    return (
                      <TableRow key={card.id}>
                        <TableCell className="px-4 py-2.5 sm:px-5">
                          <p className="font-medium">{card.name}</p>
                          <p className="mt-0.5 text-xs text-muted-foreground">{usageLine(card)}</p>
                        </TableCell>
                        <TableCell className="py-2.5 whitespace-nowrap">{levelBadge(card)}</TableCell>
                        <TableCell className="py-2.5 text-muted-foreground">
                          {scope.target}
                        </TableCell>
                        <TableCell className="py-2.5 whitespace-normal">
                          {classChips(card)}
                        </TableCell>
                        <TableCell className="px-4 py-2.5 text-right sm:px-5">
                          {editMapButton(card)}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            </div>

            {/* ── Mapping, narrow ──────────────────────────────────────── */}
            <ul className="divide-y divide-border md:hidden">
              {ordered.map((card) => {
                const scope = scopeOf(card);
                return (
                  <li key={card.id} className="space-y-2 px-4 py-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="font-medium">{card.name}</p>
                        <p className="text-xs text-muted-foreground">{usageLine(card)}</p>
                      </div>
                      {levelBadge(card)}
                    </div>
                    <p className="text-sm text-muted-foreground">{scope.target}</p>
                    {classChips(card)}
                    {editMapButton(card)}
                  </li>
                );
              })}
            </ul>
          </>
        )}
      </section>

      {busy && (
        <span className="sr-only" role="status">
          Saving
        </span>
      )}

      <TemplatePreviewDialog
        open={previewing !== null}
        onOpenChange={(open) => !open && setPreviewing(null)}
        name={previewing?.name ?? ''}
        html={previewing?.html ?? ''}
        pageSize={previewing?.pageSize ?? 'A4'}
        schoolName={schoolName}
      />

      {/*
        The gallery's own dialog, opened by Edit map. It seeds from the card, so
        every class already ticked stays ticked and another one is one tick
        away — and it writes the same columns the gallery writes, which is what
        stops two screens disagreeing about what a mapping is.
      */}
      <CardMappingDialog
        template={mappingFor?.row ?? null}
        classes={classes}
        mappedClasses={mappingFor?.classIds ?? []}
        mappedTerms={mappingFor?.termIds ?? []}
        mappedExams={mappingFor?.examIds ?? []}
        scopeTerms={terms}
        onClose={() => setMappingFor(null)}
        onSaved={() => {
          setMappingFor(null);
          router.refresh();
        }}
      />

      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete “${deleting?.name}”?`}
        description="The design is deleted. Any assessment that uses it falls back to another mapped design, or prints nothing if none is mapped. Marks already entered are not affected."
        confirmLabel="Delete"
        destructive
        onConfirm={async () => {
          if (!deleting) return;
          const result = await deleteTemplate(deleting.id);
          if (toastResult(result, `${deleting.name} deleted.`)) {
            setDeleting(null);
            router.refresh();
          }
        }}
      />
    </div>
  );
}

/** One row action. A link when it navigates, a button when it acts. */