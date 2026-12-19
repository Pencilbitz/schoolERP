'use client';

import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Copy,
  Eye,
  FileSignature,
  Info,
  Loader2,
  Network,
  Pencil,
  Plus,
  Search,
  Trash2,
} from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useId, useMemo, useState, type ReactNode } from 'react';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ScrollArea } from '@/components/ui/scroll-area';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  CardScopeFields,
  scopeClaim,
  scopeOfCard,
  type CardScope,
  type ScopeTerm,
} from '@/features/templates/card-scope-fields';
import {
  adoptLibraryTemplate,
  deleteTemplate,
  duplicateTemplate,
  releaseReportCardClasses,
  reportCardClaimClashes,
  setTemplateActive,
  updateTemplate,
  type ClaimClash,
} from '@/features/templates/actions';
import { PAGE_SIZES } from '@/features/templates/schema';
import { TemplatePreviewDialog } from '@/features/templates/template-preview-dialog';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { DocumentTemplateRow, PageSize, TemplateLibraryRow } from '@/types/database';

/**
 * The report card builder — one screen, read along whichever axis you map on.
 *
 * ── Why this gallery is a table and the other fourteen are not ─────────────
 * Every other kind of design answers one question: "which classes is this for?"
 * A thumbnail grid is the right shape for that, because the picture IS the
 * distinguishing fact — a bonafide and a leaving certificate look nothing alike
 * at a glance.
 *
 * A report card does not work that way. §5.1 scopes it three ways at once — the
 * class, the term, the assessment — and twelve report cards for one school look
 * identical in a thumbnail: same crest, same subject table, same totals strip.
 * What actually distinguishes them is invisible at that size, and it is the only
 * thing a school opens this screen to check: is this card mapped, and to what.
 *
 * So the axis is a control and the mapping is a COLUMN. Switching to Term
 * re-reads the same designs against a different axis, which is what turns "why
 * did the Half Yearly print the wrong card?" from an afternoon into a glance.
 *
 * ── Why the figures sit above the table ───────────────────────────────────
 * Because the table answers "which card" and the school arrived asking "is
 * anything broken". Three tiles answer that before a row is read, and the third
 * one moves when the axis does — a set of cards can be complete by class and
 * full of holes by assessment, and one figure could not say so.
 */

type Scope = 'class' | 'term' | 'exam';

export interface ScopeOption {
  value: string;
  label: string;
}

const SCOPE_TABS: { key: Scope; label: string; column: string; blurb: string }[] = [
  {
    key: 'class',
    label: 'Class',
    column: 'Classes',
    blurb: 'Which classes each card is drawn for. No class ticked means every class.',
  },
  {
    key: 'term',
    label: 'Term',
    column: 'Term',
    blurb: 'The term a card belongs to. A term card covers every assessment under it.',
  },
  {
    key: 'exam',
    label: 'Assessment',
    column: 'Assessment',
    blurb: 'A card pinned to one assessment. It out-scores the term card for that one.',
  },
];

const ROWS_PER_PAGE = [10, 25, 50, 100];

/** How many class chips a row prints before it starts counting instead. */
const CHIP_LIMIT = 3;

export function ReportCardBuilder({
  templates,
  classes,
  mappedClasses,
  mappedTerms,
  mappedExams,
  terms,
  exams,
  scopeTerms,
  library,
  schoolName,
  canEdit,
}: {
  templates: DocumentTemplateRow[];
  classes: { id: string; name: string }[];
  /** template id → the class ids mapped to it. Absent means every class. */
  mappedClasses: Record<string, string[]>;
  /** template id → the terms / assessments it serves (0575). Absent means every. */
  mappedTerms: Record<string, string[]>;
  mappedExams: Record<string, string[]>;
  terms: ScopeOption[];
  exams: ScopeOption[];
  /** Terms with their assessments nested, for the mapping dialog's picker. */
  scopeTerms: ScopeTerm[];
  library: TemplateLibraryRow[];
  /** Fills the sample values, so a preview carries the reader's own school. */
  schoolName: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [tab, setTab] = useState<'custom' | 'standard'>('custom');
  const [scope, setScope] = useState<Scope>('class');
  const [query, setQuery] = useState('');
  const [gapsOnly, setGapsOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [perPage, setPerPage] = useState(10);

  const [previewing, setPreviewing] = useState<{
    name: string;
    html: string;
    pageSize: PageSize;
    editHref?: string;
  } | null>(null);
  const [editing, setEditing] = useState<DocumentTemplateRow | null>(null);
  const [deleting, setDeleting] = useState<DocumentTemplateRow | null>(null);
  const [explaining, setExplaining] = useState(false);
  const [busy, startBusy] = useTransition();

  const axis = SCOPE_TABS.find((entry) => entry.key === scope)!;

  const classNameById = useMemo(
    () => new Map(classes.map((row) => [row.id, row.name])),
    [classes],
  );
  const termNameById = useMemo(() => new Map(terms.map((row) => [row.value, row.label])), [terms]);
  const examNameById = useMemo(() => new Map(exams.map((row) => [row.value, row.label])), [exams]);

  /**
   * The order the classes are read in, not the order the mapping rows were
   * inserted in. A card that gained UKG first otherwise reads "UKG, Nursery,
   * LKG" — three names that say nothing as a group, where "Nursery, LKG, UKG"
   * is recognisably the pre-primary card.
   */
  const classRank = useMemo(
    () => new Map(classes.map((row, index) => [row.id, index])),
    [classes],
  );

  /**
   * What one design says on the axis being read, and whether it says anything.
   *
   * "Mapped" is deliberately per-axis rather than one flag on the row. A card
   * pinned to the Half Yearly and to no class is mapped as an assessment card
   * and unmapped as a class one — both are true, and which one matters depends
   * on the question being asked. A single badge could only ever answer one.
   *
   * `chips` and `text` are the same fact twice: chips for the table, plain text
   * so the search box can match on it without re-deriving the join.
   */
  const describe = (template: DocumentTemplateRow) => {
    /* Each name once. Classes are per academic year, so a card that serves
       Nursery this year and next is mapped to two classes called "Nursery";
       printing both read "Nursery, Nursery, LKG, LKG…" and gave two chips the
       same React key. */
    const classNames = [
      ...new Set(
        [...(mappedClasses[template.id] ?? [])]
          .sort((a, b) => (classRank.get(a) ?? 0) - (classRank.get(b) ?? 0))
          .map((id) => classNameById.get(id) ?? 'Class'),
      ),
    ];

    if (scope === 'class') {
      return { chips: classNames, text: classNames.join(', '), mapped: classNames.length > 0 };
    }

    const name =
      scope === 'term'
        ? template.term_id
          ? (termNameById.get(template.term_id) ?? 'A term from another year')
          : ''
        : template.exam_id
          ? (examNameById.get(template.exam_id) ?? 'An assessment from another year')
          : '';

    if (!name) return { chips: [], text: '', mapped: false };

    /* Qualified by the classes it covers, because a term card for Grade IX and
       a term card for Grade I are two different jobs and the term alone reads
       as one. No classes means every class, and then the term stands alone. */
    const chips = classNames.length > 0 ? classNames.map((c) => `${c} · ${name}`) : [name];
    return { chips, text: chips.join(', '), mapped: true };
  };

  const described = useMemo(
    () => templates.map((template) => ({ template, ...describe(template) })),
    [templates, scope, mappedClasses, classNameById, termNameById, examNameById, classRank],
  );

  const counts = useMemo(
    () => ({
      total: templates.length,
      live: templates.filter((row) => row.is_active).length,
      undesigned: templates.filter((row) => row.html.trim().length === 0).length,
      unmapped: described.filter((row) => !row.mapped).length,
    }),
    [templates, described],
  );

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();

    const matching = described.filter((row) => {
      if (gapsOnly && row.mapped) return false;
      if (!q) return true;
      return row.template.name.toLowerCase().includes(q) || row.text.toLowerCase().includes(q);
    });

    /* Mapped first. An unmapped card is the one somebody came here to fix, but
       it is also the one that is safe to ignore — putting the working cards at
       the top keeps the list stable as designs are mapped, instead of having
       rows leap to the bottom the moment they start working. */
    return [...matching].sort(
      (a, b) =>
        Number(b.mapped) - Number(a.mapped) || a.template.name.localeCompare(b.template.name),
    );
  }, [described, query, gapsOnly]);

  const libraryRows = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) return library;
    return library.filter(
      (row) =>
        row.name.toLowerCase().includes(q) || (row.description ?? '').toLowerCase().includes(q),
    );
  }, [library, query]);

  const total = tab === 'custom' ? rows.length : libraryRows.length;
  const pageCount = Math.max(1, Math.ceil(total / perPage));

  /* A filter that shortens the list can leave the reader on a page that no
     longer exists, and an empty table with "Page 4" under it reads as no
     results at all. */
  useEffect(() => {
    setPage(1);
  }, [tab, scope, query, perPage, gapsOnly]);

  const from = total === 0 ? 0 : (page - 1) * perPage + 1;
  const to = Math.min(page * perPage, total);
  const visibleCards = rows.slice(from - 1, to);
  const visibleLibrary = libraryRows.slice(from - 1, to);

  const run = (job: () => Promise<unknown>) => startBusy(() => job().then(() => undefined));

  const toggleActive = (template: DocumentTemplateRow, next: boolean) =>
    run(async () => {
      const result = await setTemplateActive(template.id, next);
      if (
        toastResult(result, next ? `${template.name} is live.` : `${template.name} switched off.`)
      ) {
        router.refresh();
      }
    });

  const duplicate = (template: DocumentTemplateRow) =>
    run(async () => {
      const result = await duplicateTemplate(template.id);
      if (toastResult(result, 'Copied. The copy is switched off until you turn it on.')) {
        router.refresh();
      }
    });

  const adopt = (design: TemplateLibraryRow) =>
    run(async () => {
      const result = await adoptLibraryTemplate({ libraryId: design.id });
      if (toastResult(result, `${design.name} copied into your cards.`)) {
        setTab('custom');
        router.refresh();
      }
    });

  /**
   * Which door Edit opens.
   *
   * A block-built card belongs in the block designer — that screen keeps the
   * blocks, and the HTML editor's next save would leave the two disagreeing
   * until the designer recompiled over it. A hand-written card belongs in the
   * HTML editor, because opening it in the designer starts from a starter
   * layout and the afternoon somebody spent on the markup is one Save away
   * from gone.
   */
  const editHref = (template: DocumentTemplateRow) =>
    template.design_blocks != null
      ? `/settings/report-card/${template.id}/design`
      : `/settings/report-card/${template.id}`;

  const rowActions = (template: DocumentTemplateRow) => (
    <div className="flex items-center justify-end gap-0.5">
      {canEdit && (
        <IconButton
          icon={Copy}
          label={`Duplicate ${template.name}`}
          disabled={busy}
          onClick={() => duplicate(template)}
        />
      )}
      <IconButton icon={Pencil} label={`Edit ${template.name}`} href={editHref(template)} />
      <IconButton
        icon={Eye}
        label={`Preview ${template.name}`}
        onClick={() =>
          setPreviewing({
            name: template.name,
            html: template.html,
            pageSize: template.page_size,
            editHref: editHref(template),
          })
        }
      />
      {canEdit && (
        <IconButton
          icon={Trash2}
          label={`Delete ${template.name}`}
          disabled={busy}
          destructive
          onClick={() => setDeleting(template)}
        />
      )}
    </div>
  );

  /** The chips a row prints under the axis column, capped so a card mapped to
      twenty classes does not become a paragraph. */
  const chipStrip = (chips: string[]) =>
    chips.length === 0 ? (
      <span className="text-muted-foreground">—</span>
    ) : (
      <div className="flex flex-wrap items-center gap-1">
        {chips.slice(0, CHIP_LIMIT).map((chip) => (
          <Badge key={chip} variant="secondary" className="font-normal">
            {chip}
          </Badge>
        ))}
        {chips.length > CHIP_LIMIT && (
          <span className="text-xs text-muted-foreground">+{chips.length - CHIP_LIMIT} more</span>
        )}
      </div>
    );

  const statusCell = (row: (typeof rows)[number]) => (
    <div className="flex items-center gap-2.5">
      <Switch
        checked={row.template.is_active}
        disabled={!canEdit || busy}
        onCheckedChange={(next) => toggleActive(row.template, next)}
        aria-label={`${row.template.name} is ${row.template.is_active ? 'live' : 'switched off'}`}
      />
      {/* A chip, not a word in a colour: this column is scanned down forty rows
          and a tinted ring is what the eye catches. Clicking it opens the
          mapping, because the reader who noticed it is the one who fixes it. */}
      <button
        type="button"
        disabled={!canEdit}
        onClick={() => setEditing(row.template)}
        className={cn('rounded-md', canEdit && 'cursor-pointer')}
      >
        <Badge variant={row.mapped ? 'success' : 'destructive'}>
          {row.mapped ? (
            <CheckCircle2 aria-hidden />
          ) : (
            <AlertTriangle aria-hidden />
          )}
          {row.mapped ? 'Mapped' : 'Unmapped'}
        </Badge>
      </button>
    </div>
  );

  return (
    <div className="space-y-5">
      {/* ── The title card ────────────────────────────────────────────────
          Its own card rather than the app's `PageHeader`, because the two top
          tabs belong to the screen and not to the breadcrumb: Custom and
          Standard are two lists of the same thing, and a reader who has just
          adopted a library design needs to see it land in the other tab. */}
      <section className="surface-card overflow-hidden">
        <div
          className="h-[3px] w-full hidden"
          aria-hidden
        />

        <div className="flex flex-wrap items-start gap-4 px-4 py-4 sm:px-5">
          <Button
            asChild
            variant="ghost"
            size="icon"
            className="size-8 shrink-0 text-muted-foreground"
            aria-label="Back to the previous page"
          >
            <PreviousPageLink fallbackHref="/settings">
              <ArrowLeft className="size-5" aria-hidden />
            </PreviousPageLink>
          </Button>

          <span
            className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary-subtle text-primary-subtle-foreground"
            aria-hidden
          >
            <FileSignature className="size-5" />
          </span>

          <div className="min-w-0 flex-1 space-y-1">
            <h1 className="text-xl font-semibold tracking-tight">Report Card Builder</h1>
            <p className="text-sm text-muted-foreground">
              Every card the school prints, and what each one is for. When more than one card
              could be used, the most specific wins: a card made for one assessment is used
              instead of a term&rsquo;s, and a term&rsquo;s instead of a card made for neither.
            </p>
          </div>

          <div className="flex shrink-0 items-center gap-2">
            <Button asChild variant="outline" size="sm">
              <Link href="/settings/report-card/mapping">
                <Network className="size-4" aria-hidden />
                Mapping
              </Link>
            </Button>
            {canEdit && (
              <Button asChild size="sm">
                <Link href="/settings/report-card/new">
                  <Plus className="size-4" aria-hidden />
                  New report card
                </Link>
              </Button>
            )}
          </div>
        </div>

        {/* Custom / Standard — an underlined rail, the app's `line` tab idiom. */}
        <nav
          className="flex items-center gap-6 border-t border-border px-4 sm:px-5"
          aria-label="Which cards"
        >
          {/* The label is written out rather than CSS-capitalised from the key:
              `capitalize` leaves the DOM text lowercase, so a screen reader says
              "custom" and every test that matches on visible text misses the tab
              it can plainly see. */}
          {(
            [
              ['custom', 'Custom', counts.total],
              ['standard', 'Standard', library.length],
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
                  ? 'border-primary text-primary-strong'
                  : 'border-transparent text-muted-foreground hover:text-foreground',
              )}
            >
              {label}
              <span className="ml-1.5 text-xs tabular-nums opacity-70">{count}</span>
            </button>
          ))}
        </nav>
      </section>

      {/* ── Is anything broken ───────────────────────────────────────────── */}
      {tab === 'custom' && counts.total > 0 && (
        <div className="grid gap-3 sm:grid-cols-3">
          <Figure
            icon={FileSignature}
            tone="neutral"
            value={counts.total}
            label={counts.total === 1 ? 'report card' : 'report cards'}
            hint={
              counts.undesigned > 0
                ? `${counts.undesigned} with no design yet`
                : 'every one has a design'
            }
          />
          <Figure
            icon={CheckCircle2}
            tone="success"
            value={counts.live}
            label="live"
            hint={
              counts.live === counts.total
                ? 'none switched off'
                : `${counts.total - counts.live} switched off`
            }
          />
          <Figure
            icon={AlertTriangle}
            tone={counts.unmapped > 0 ? 'destructive' : 'success'}
            value={counts.unmapped}
            label={`unmapped by ${axis.label.toLowerCase()}`}
            hint={
              counts.unmapped > 0
                ? 'no class is set to use these yet'
                : `every card names a ${axis.label.toLowerCase()}`
            }
          />
        </div>
      )}

      {/* ── The list ─────────────────────────────────────────────────────── */}
      <section className="surface-card overflow-hidden">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3 border-b border-border px-4 py-3 sm:px-5">
          {tab === 'custom' ? (
            <>
              <div className="min-w-0">
                {/* The question the three tabs switch between, rather than the
                    name of the thing they switch. */}
                <p className="text-sm font-semibold">
                  Which card does each {axis.label.toLowerCase()} print?
                </p>
                <p className="text-xs text-muted-foreground">{axis.blurb}</p>
              </div>

              {/* A segmented control, the shape this app uses for "same list,
                  different lens" everywhere else. */}
              <div
                className="ml-auto inline-flex h-9 items-center gap-1 rounded-md border border-border bg-surface p-1"
                role="tablist"
                aria-label="Read the cards by"
              >
                {SCOPE_TABS.map((entry) => (
                  <button
                    key={entry.key}
                    type="button"
                    role="tab"
                    aria-selected={scope === entry.key}
                    onClick={() => setScope(entry.key)}
                    className={cn(
                      'cursor-pointer rounded-[0.3rem] px-3 py-1 text-sm font-medium transition-colors',
                      scope === entry.key
                        ? 'bg-card text-foreground shadow-[var(--elevation-1)]'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {entry.label}
                  </button>
                ))}
              </div>
            </>
          ) : (
            <div className="min-w-0">
              <p className="text-sm font-semibold">Ready-made designs</p>
              <p className="text-xs text-muted-foreground">
                Published by the platform. Copying one makes it yours — the original is never
                edited in place.
              </p>
            </div>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-3 border-b border-border bg-surface/40 px-4 py-3 sm:px-5">
          <div className="relative w-full max-w-sm">
            <Search
              className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder={tab === 'custom' ? 'Search cards and mappings' : 'Search designs'}
              aria-label="Search report cards"
              className="h-9 pl-9"
            />
          </div>

          {tab === 'custom' && (
            <div className="flex items-center gap-2">
              <Switch
                id="gaps-only"
                checked={gapsOnly}
                onCheckedChange={setGapsOnly}
                size="sm"
              />
              <Label htmlFor="gaps-only" className="text-sm font-normal text-muted-foreground">
                Only unmapped
              </Label>
            </div>
          )}

          <Button
            variant="ghost"
            size="icon"
            className="ml-auto size-8 text-muted-foreground"
            onClick={() => setExplaining(true)}
            aria-label="How a card is chosen"
            title="How a card is chosen"
          >
            <Info className="size-4.5" aria-hidden />
          </Button>
        </div>

        {total === 0 ? (
          <div className="p-4 sm:p-5">
            <EmptyState
              icon={tab === 'standard' ? BookOpen : FileSignature}
              title={
                tab === 'standard'
                  ? 'No ready-made report cards yet'
                  : query.trim() || gapsOnly
                    ? 'Nothing matches'
                    : 'No report card designed'
              }
              description={
                tab === 'standard'
                  ? 'The platform publishes designs here. Until it does, start from blocks or from the standard card.'
                  : query.trim() || gapsOnly
                    ? 'Clear the search, or switch off “Only unmapped”.'
                    : 'One line per subject, with the totals and the grade underneath. Until one is designed, marks can be entered but not issued.'
              }
              action={
                canEdit && tab === 'custom' && !query.trim() && !gapsOnly ? (
                  <Button asChild>
                    <Link href="/settings/report-card/new">
                      <Plus className="size-4" aria-hidden />
                      New report card
                    </Link>
                  </Button>
                ) : undefined
              }
              className="border-0 bg-transparent"
            />
          </div>
        ) : (
          <>
            {/* ── Wide: a table ─────────────────────────────────────────── */}
            <div className="hidden md:block">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="px-4 sm:px-5">
                      {tab === 'custom' ? 'Template name' : 'Design name'}
                    </TableHead>
                    {/* `w-full` on ONE column and nothing on the rest is how a
                        table is told where to put its slack. Without it the
                        last column takes it, and the row actions end up adrift
                        at the far edge with a hand's width of nothing between
                        them and the status they belong to. */}
                    <TableHead className="w-full">
                      {tab === 'custom' ? axis.column : 'What it is for'}
                    </TableHead>
                    <TableHead>{tab === 'custom' ? 'Status' : 'Page'}</TableHead>
                    <TableHead className="px-4 text-right sm:px-5">
                      <span className="sr-only">Actions</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>

                <TableBody>
                  {tab === 'custom'
                    ? visibleCards.map((row) => (
                        <TableRow key={row.template.id}>
                          <TableCell className="px-4 py-2.5 sm:px-5">
                            <div className="flex items-center gap-2">
                              <Link
                                href={editHref(row.template)}
                                className="font-medium hover:text-primary-strong hover:underline"
                              >
                                {row.template.name}
                              </Link>
                              {row.template.html.trim().length === 0 && (
                                <Badge variant="warning">No design</Badge>
                              )}
                            </div>
                            <p className="mt-0.5 text-xs text-muted-foreground">
                              {row.template.page_size}
                              {row.template.design_blocks != null && ' · built with blocks'}
                            </p>
                          </TableCell>
                          <TableCell className="py-2.5 whitespace-normal">
                            {chipStrip(row.chips)}
                          </TableCell>
                          <TableCell className="py-2.5">{statusCell(row)}</TableCell>
                          <TableCell className="px-4 py-2.5 sm:px-5">
                            {rowActions(row.template)}
                          </TableCell>
                        </TableRow>
                      ))
                    : visibleLibrary.map((design) => (
                        <TableRow key={design.id}>
                          <TableCell className="px-4 py-2.5 font-medium sm:px-5">
                            {design.name}
                          </TableCell>
                          <TableCell className="py-2.5 whitespace-normal text-muted-foreground">
                            {design.description ?? 'A ready-made card from the library.'}
                          </TableCell>
                          <TableCell className="py-2.5 text-muted-foreground">
                            {design.page_size}
                          </TableCell>
                          <TableCell className="px-4 py-2.5 sm:px-5">
                            <div className="flex items-center justify-end gap-0.5">
                              {canEdit && (
                                <IconButton
                                  icon={Copy}
                                  label={`Copy ${design.name} into your cards`}
                                  disabled={busy}
                                  onClick={() => adopt(design)}
                                />
                              )}
                              <IconButton
                                icon={Eye}
                                label={`Preview ${design.name}`}
                                onClick={() =>
                                  setPreviewing({
                                    name: design.name,
                                    html: design.html,
                                    pageSize: design.page_size,
                                  })
                                }
                              />
                            </div>
                          </TableCell>
                        </TableRow>
                      ))}
                </TableBody>
              </Table>
            </div>

            {/* ── Narrow: the same rows, stacked ────────────────────────
                A four-column table on a 390px phone is a horizontal scroll
                nobody discovers, and this screen is read standing at a printer
                as often as at a desk. */}
            <ul className="divide-y divide-border md:hidden">
              {tab === 'custom'
                ? visibleCards.map((row) => (
                    <li key={row.template.id} className="space-y-2.5 px-4 py-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link
                            href={editHref(row.template)}
                            className="font-medium hover:text-primary-strong hover:underline"
                          >
                            {row.template.name}
                          </Link>
                          <p className="text-xs text-muted-foreground">{row.template.page_size}</p>
                        </div>
                        {rowActions(row.template)}
                      </div>
                      {chipStrip(row.chips)}
                      {statusCell(row)}
                    </li>
                  ))
                : visibleLibrary.map((design) => (
                    <li key={design.id} className="space-y-2 px-4 py-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-medium">{design.name}</p>
                          <p className="text-xs text-muted-foreground">{design.page_size}</p>
                        </div>
                        <div className="flex items-center gap-0.5">
                          {canEdit && (
                            <IconButton
                              icon={Copy}
                              label={`Copy ${design.name}`}
                              disabled={busy}
                              onClick={() => adopt(design)}
                            />
                          )}
                          <IconButton
                            icon={Eye}
                            label={`Preview ${design.name}`}
                            onClick={() =>
                              setPreviewing({
                                name: design.name,
                                html: design.html,
                                pageSize: design.page_size,
                              })
                            }
                          />
                        </div>
                      </div>
                      <p className="text-sm text-muted-foreground">
                        {design.description ?? 'A ready-made card from the library.'}
                      </p>
                    </li>
                  ))}
            </ul>
          </>
        )}

        <Pager
          page={page}
          pageCount={pageCount}
          perPage={perPage}
          from={from}
          to={to}
          total={total}
          onPage={setPage}
          onPerPage={setPerPage}
        />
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
        editHref={previewing?.editHref}
      />

      <CardMappingDialog
        template={editing}
        classes={classes}
        mappedClasses={editing ? (mappedClasses[editing.id] ?? []) : []}
        mappedTerms={editing ? (mappedTerms[editing.id] ?? []) : []}
        mappedExams={editing ? (mappedExams[editing.id] ?? []) : []}
        scopeTerms={scopeTerms}
        onClose={() => setEditing(null)}
        onSaved={() => {
          setEditing(null);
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

      <Dialog open={explaining} onOpenChange={setExplaining}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>How a report card is chosen</DialogTitle>
            <DialogDescription>
              A card is mapped on three axes and the print path scores them, so the answer is never
              “the first one”.
            </DialogDescription>
          </DialogHeader>
          <ul className="space-y-3 text-sm">
            <li>
              <strong>Assessment</strong> beats everything. A card pinned to the Half Yearly prints
              for the Half Yearly and nothing else.
            </li>
            <li>
              <strong>Term</strong> comes next — a term card covers every assessment sat under that
              term that has no card of its own.
            </li>
            <li>
              <strong>Class</strong> narrows either of those. A card mapped to no class serves every
              class, which is why an unmapped card is not the same as an unused one.
            </li>
            <li>
              Two live cards claiming the same three answers are separated by name, which is a coin
              toss nobody chose. Switch one off, or narrow it.
            </li>
          </ul>
          <DialogFooter>
            <Button asChild variant="outline">
              <Link href="/settings/report-card/mapping">See what each assessment will print</Link>
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * A figure tile.
 *
 * Not `StatCard`: that one animates in on a stagger, which is right for a
 * dashboard opening and wrong here — these three re-render every time the axis
 * changes, and a row that fades in again on each click of a segmented control
 * reads as the page reloading.
 */
function Figure({
  icon: Icon,
  tone,
  value,
  label,
  hint,
}: {
  /* The glyph for the ALARMING state. A tile whose tone is `success` draws a
     tick instead, because "0 unmapped" under a warning triangle reads as a
     problem at a glance and is the opposite of one — the eye reaches the shape
     long before it reaches the digit. */
  icon: typeof FileSignature;
  tone: 'neutral' | 'success' | 'destructive';
  value: number;
  label: string;
  hint: string;
}) {
  const chip =
    tone === 'success'
      ? 'bg-success-subtle text-success-strong'
      : tone === 'destructive'
        ? 'bg-destructive-subtle text-destructive'
        : 'bg-muted text-muted-foreground';

  return (
    <div className="surface-card flex min-w-0 items-center gap-3.5 px-4 py-3.5">
      <span
        className={cn('flex size-10 shrink-0 items-center justify-center rounded-lg', chip)}
        aria-hidden
      >
        {tone === 'success' ? <CheckCircle2 className="size-5" /> : <Icon className="size-5" />}
      </span>
      <div className="min-w-0">
        <p className="text-2xl leading-none font-semibold tabular-nums tracking-tight">{value}</p>
        <p className="truncate text-sm text-muted-foreground">{label}</p>
        <p className="truncate text-xs text-muted-foreground/80">{hint}</p>
      </div>
    </div>
  );
}

/** One row action. A link when it navigates, a button when it acts. */
function IconButton({
  icon: Icon,
  label,
  href,
  onClick,
  disabled,
  destructive,
}: {
  icon: typeof Copy;
  label: string;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  destructive?: boolean;
}) {
  const className = cn(
    'size-8 text-muted-foreground',
    destructive ? 'hover:bg-destructive-subtle hover:text-destructive' : 'hover:text-foreground',
  );

  if (href) {
    return (
      <Button asChild variant="ghost" size="icon" className={className} title={label}>
        <Link href={href} aria-label={label}>
          <Icon className="size-4" aria-hidden />
        </Link>
      </Button>
    );
  }

  return (
    <Button
      variant="ghost"
      size="icon"
      className={className}
      onClick={onClick}
      disabled={disabled}
      title={label}
      aria-label={label}
    >
      <Icon className="size-4" aria-hidden />
    </Button>
  );
}

/** The footer band. Shared by both tabs, so the range never disagrees. */
export function Pager({
  page,
  pageCount,
  perPage,
  from,
  to,
  total,
  onPage,
  onPerPage,
}: {
  page: number;
  pageCount: number;
  perPage: number;
  from: number;
  to: number;
  total: number;
  onPage: (page: number) => void;
  onPerPage: (perPage: number) => void;
}) {
  /* Both tabs mount a footer, so the id tying the caption to the trigger is
     per-instance. */
  const perPageId = useId();

  return (
    <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-2 border-t border-border bg-surface/40 px-4 py-2.5 text-sm text-muted-foreground sm:px-5">
      <div className="flex items-center gap-2">
        {/* Caption and trigger are SIBLINGS tied by `htmlFor`, the same reason
            the class ticks below are — a Radix control is a `<button>`, and a
            label wrapped round one forwards clicks back into it. */}
        <label htmlFor={perPageId} className="cursor-pointer">
          Rows
        </label>
        <Select value={String(perPage)} onValueChange={(next) => onPerPage(Number(next))}>
          <SelectTrigger id={perPageId} size="sm" className="h-8 w-auto min-w-16">
            <SelectValue>{perPage}</SelectValue>
          </SelectTrigger>
          <SelectContent>
            {ROWS_PER_PAGE.map((value) => (
              <SelectItem key={value} value={String(value)}>
                {value}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
      </div>

      <span className="tabular-nums">
        {from}–{to} of {total}
      </span>

      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          disabled={page <= 1}
          onClick={() => onPage(Math.max(1, page - 1))}
          aria-label="Previous page"
        >
          <ChevronLeft className="size-4" aria-hidden />
        </Button>
        <span className="min-w-14 text-center text-xs tabular-nums">
          {page} / {pageCount}
        </span>
        <Button
          variant="ghost"
          size="icon"
          className="size-8"
          disabled={page >= pageCount}
          onClick={() => onPage(Math.min(pageCount, page + 1))}
          aria-label="Next page"
        >
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}

/**
 * What a card is for — the three axes, edited where the row says “Unmapped”.
 *
 * ── Why the mapping is not a page ─────────────────────────────────────────
 * It is three questions and no layout. Sending somebody to a route to answer
 * them means losing the list they were reading — and the list is the reason
 * they noticed: an Unmapped row is spotted while scanning, and the fix has to
 * be close enough that scanning survives it.
 *
 * The four print switches ride along because they are the same kind of fact —
 * what this card SHOWS rather than how it looks — and the alternative is a
 * second dialog somebody has to know exists.
 */
/**
 * The nine fields this dialog actually reads.
 *
 * Narrower than `DocumentTemplateRow` on purpose: the mapping screen reuses
 * this dialog and loads only the columns it needs, and a full-row prop would
 * have forced that loader to fetch eight more for no reader. A full row still
 * satisfies it structurally, so the gallery passes one unchanged.
 */
export type MappableCard = Pick<
  DocumentTemplateRow,
  | 'id'
  | 'name'
  | 'page_size'
  | 'stage'
  | 'is_active'
  | 'term_id'
  | 'exam_id'
  | 'show_marks'
  | 'show_grade'
  | 'show_rank'
  | 'show_result'
>;

export function CardMappingDialog({
  template,
  classes,
  mappedClasses,
  mappedTerms,
  mappedExams,
  scopeTerms,
  onClose,
  onSaved,
}: {
  template: MappableCard | null;
  classes: { id: string; name: string }[];
  mappedClasses: string[];
  /** The sets this design already claims (0575). Empty means every one. */
  mappedTerms: string[];
  mappedExams: string[];
  /** Terms with their assessments nested, for the level-first picker. */
  scopeTerms: ScopeTerm[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const [name, setName] = useState('');
  const [pageSize, setPageSize] = useState<PageSize>('A4');
  const [scope, setScope] = useState<CardScope>({
    level: 'term',
    termIds: [],
    examIds: [],
    termFilter: '',
  });
  const [classIds, setClassIds] = useState<string[]>([]);
  /** Who else already serves what this card is about to claim — 0 means free. */
  const [clashes, setClashes] = useState<ClaimClash[] | null>(null);
  const [freeing, setFreeing] = useState(false);
  /*
    Seeded and sent back unchanged. Not edited here any more — see the note
    where the switches used to be — but `updateTemplate` writes the whole row,
    so these have to travel or they are blanked on every mapping save.
  */
  const [shows, setShows] = useState({ marks: true, grade: true, rank: true, result: true });
  const [saving, startSaving] = useTransition();

  /* Re-seeded from the row every time the dialog is opened on a different one.
     Held in state rather than read straight from the prop because the fields
     are edited before they are saved, and a dialog keyed off the template would
     throw away a half-finished edit on every parent re-render. */
  useEffect(() => {
    if (!template) return;
    setName(template.name);
    setPageSize(template.page_size);
    /*
      Seeded from the SETS, with the scalar folded in for a card last saved
      before 0575 — its join rows and its scalar are the same single claim, so
      either way the dialog opens on what the resolver will actually score.
    */
    setScope(
      scopeOfCard(
        mappedTerms.length > 0 ? mappedTerms : template.term_id ? [template.term_id] : [],
        mappedExams.length > 0 ? mappedExams : template.exam_id ? [template.exam_id] : [],
        scopeTerms,
      ),
    );
    setClassIds(mappedClasses);
    setShows({
      marks: template.show_marks,
      grade: template.show_grade,
      rank: template.show_rank,
      result: template.show_result,
    });
  }, [template, mappedClasses, mappedTerms, mappedExams, scopeTerms]);

  const toggleClass = (id: string) =>
    setClassIds((current) =>
      current.includes(id) ? current.filter((value) => value !== id) : [...current, id],
    );

  /**
   * Ask who else serves this, THEN save.
   *
   * The overlap rule refuses an overlapping claim with one sentence about the
   * first rival and one shared class, which for the commonest case — a general
   * card claiming every class, colliding with a pinned one — names a class the
   * person did not choose and offers a way out they cannot take. So the claim
   * is checked first and the collision is shown as what it is: these classes,
   * on that occasion, already print that card.
   *
   * The refusal is still there behind this. Skipping the preflight loses the
   * explanation, not the rule.
   */
  const attempt = () => {
    if (!template) return;
    startSaving(async () => {
      const claim = scopeClaim(scope);
      const check = await reportCardClaimClashes(template.id, {
        classIds,
        termId: claim.termIds[0] ?? null,
        examId: claim.examIds[0] ?? null,
        termIds: claim.termIds,
        examIds: claim.examIds,
      });
      if (check.ok && check.data.clashes.length > 0) {
        setClashes(check.data.clashes);
        return;
      }
      await write();
    });
  };

  const write = async () => {
    if (!template) return;
    {
      const result = await updateTemplate(template.id, {
        kind: 'report_card',
        name,
        page_size: pageSize,
        stage: template.stage,
        is_active: template.is_active,
        /*
          The scalars mirror the first member — `updateTemplate` recomputes
          them from the sets anyway, but sending them keeps the zod payload
          honest about what the row will hold.
        */
        term_id: scopeClaim(scope).termIds[0] ?? null,
        exam_id: scopeClaim(scope).examIds[0] ?? null,
        termIds: scopeClaim(scope).termIds,
        examIds: scopeClaim(scope).examIds,
        show_marks: shows.marks,
        show_grade: shows.grade,
        show_rank: shows.rank,
        show_result: shows.result,
        classIds,
      });
      if (toastResult(result, `${name} saved.`)) {
        setClashes(null);
        onSaved();
      }
    }
  };

  /** Narrow every clashing design, then save — the "take them off" path. */
  const freeAndSave = () => {
    if (!template || !clashes) return;
    setFreeing(true);
    startSaving(async () => {
      for (const clash of clashes) {
        const result = await releaseReportCardClasses(clash.rivalId, clash.sharedClassIds);
        if (!toastResult(result)) {
          setFreeing(false);
          return;
        }
      }
      await write();
      setFreeing(false);
    });
  };

  return (
    <Dialog open={template !== null} onOpenChange={(open) => !open && onClose()}>
      {/* `sm:max-w-2xl`, not a bare `max-w-2xl`: DialogContent's own base class
          is `sm:max-w-lg`, and an unprefixed utility loses to it at every width
          above the `sm` breakpoint. */}
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>What this card is for</DialogTitle>
          <DialogDescription>
            Which classes, which term and which assessment print this design. Leaving a box on{' '}
            <em>every</em> means exactly that — no class ticked serves every class. One class on
            one assessment can only be served by ONE card, so a claim that collides with another
            design is refused and the other design is named.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Template name" htmlFor="card-name">
            <Input id="card-name" value={name} onChange={(event) => setName(event.target.value)} />
          </Field>

          <Field label="Page size" htmlFor="card-page">
            <Select value={pageSize} onValueChange={(next) => setPageSize(next as PageSize)}>
              <SelectTrigger id="card-page" className="w-full">
                <SelectValue>{pageSize}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {PAGE_SIZES.map((size) => (
                  <SelectItem key={size} value={size}>
                    {size}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>

        </div>

        {/*
          Level first, then the lists — see `card-scope-fields.tsx`. The two
          dropdowns this replaces asked Term and Assessment independently,
          which let a claim carry a redundant half and could not say "these
          two unit tests share one design" at all.
        */}
        <CardScopeFields terms={scopeTerms} scope={scope} onChange={setScope} />

        <ClassPicker classes={classes} chosen={classIds} onToggle={toggleClass} onSet={setClassIds} />

        {/*
          No "What it shows" here.

          Marks, Grade, Rank and Result are what the card PRINTS; this dialog is
          what the card is FOR. Asking "show rank?" under a heading about
          classes and assessments reads as "rank these classes", which is a
          question the mapping has no opinion about — and the four switches are
          already on the designer, beside the block that would print them.

          They are still SENT, untouched, from the row this dialog was seeded
          with: `updateTemplate` writes the whole template, so omitting them
          would blank four columns every time somebody changed a class tick.
        */}

        <DialogFooter>
          <Button variant="outline" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={attempt} disabled={saving || name.trim().length < 2}>
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save
          </Button>
        </DialogFooter>

        {/* ── Already taken ─────────────────────────────────────────────── */}
        <Dialog open={clashes !== null} onOpenChange={(open) => !open && setClashes(null)}>
          <DialogContent className="max-h-[80vh] overflow-y-auto sm:max-w-lg">
            <DialogHeader>
              <DialogTitle>These already print another card</DialogTitle>
              <DialogDescription>
                One class on one assessment can be served by only one design — otherwise the
                printer is choosing for you, and the answer changes the moment somebody pins a
                third. Narrow this card, or take these classes off the other one.
              </DialogDescription>
            </DialogHeader>

            <ul className="space-y-3">
              {(clashes ?? []).map((clash) => (
                <li key={clash.rivalId} className="rounded-lg border border-border p-3">
                  <p className="text-sm font-medium">
                    {clash.rivalName}
                    <span className="ml-1.5 font-normal text-muted-foreground">
                      ·{' '}
                      {clash.rivalExamName
                        ? clash.rivalExamName
                        : clash.rivalTermName
                          ? `every assessment in ${clash.rivalTermName}`
                          : 'every assessment'}
                    </span>
                  </p>

                  <div className="mt-2 flex flex-wrap gap-1">
                    {/* Keyed by position — two classes may share a name. */}
                    {clash.sharedClassNames.map((className, index) => (
                      <span
                        key={`${clash.rivalId}:${index}`}
                        className="rounded bg-warning/15 px-1.5 py-0.5 text-[11px] font-medium text-warning-strong"
                      >
                        {className}
                      </span>
                    ))}
                  </div>

                  <p className="mt-2 text-xs text-muted-foreground">
                    {clash.rivalClaimsEveryClass
                      ? `“${clash.rivalName}” names no classes, so it serves every one. Taking these off gives it an explicit list of the rest.`
                      : `${clash.sharedClassNames.length === 1 ? 'This class is' : `These ${clash.sharedClassNames.length} classes are`} on “${clash.rivalName}” as well.`}
                  </p>
                </li>
              ))}
            </ul>

            <p className="rounded-lg border border-border bg-surface/60 px-3 py-2 text-xs text-muted-foreground">
              Taking them off leaves the other design serving everything else it already did. A
              design left serving nothing at all is switched off rather than widened back to every
              class.
            </p>

            <DialogFooter>
              <Button variant="ghost" onClick={() => setClashes(null)} disabled={saving}>
                Let me narrow this one
              </Button>
              <Button onClick={freeAndSave} disabled={saving}>
                {freeing && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Take them off and save
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </DialogContent>
    </Dialog>
  );
}

function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <div className="space-y-2">
      <Label htmlFor={htmlFor}>{label}</Label>
      {children}
    </div>
  );
}

/**
 * The class list, shared by the mapping dialog and the creation page.
 *
 * Exported because the two must not drift: both write the same column, and the
 * "no class ticked means every class" sentence under it is the only thing on
 * either screen that explains what an empty list DOES.
 */
export function ClassPicker({
  classes,
  chosen,
  onToggle,
  onSet,
  height = 'max-h-44',
}: {
  classes: { id: string; name: string }[];
  chosen: string[];
  onToggle: (id: string) => void;
  onSet: (ids: string[]) => void;
  height?: string;
}) {
  const all = chosen.length === classes.length && classes.length > 0;

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between">
        <Label>Classes</Label>
        <button
          type="button"
          className="cursor-pointer text-xs font-medium text-primary-strong hover:underline"
          onClick={() => onSet(all ? [] : classes.map((row) => row.id))}
        >
          {all ? 'Clear all' : 'Select all'}
        </button>
      </div>

      {/* A cap, not a height: three classes in a box reserved for twelve is a
          hand's depth of empty rule, and most schools have four. */}
      <ScrollArea className={cn('rounded-md border border-border bg-surface/40 p-3', height)}>
        <div className="grid gap-2 sm:grid-cols-3 2xl:grid-fill-3">
          {classes.map((row) => (
            /* The checkbox is a SIBLING of its text, not a child of a wrapping
               <label>. A Radix checkbox inside a label loops the click between
               the two and freezes the page. */
            <div key={row.id} className="flex items-center gap-2">
              <Checkbox
                id={`class-${row.id}`}
                checked={chosen.includes(row.id)}
                onCheckedChange={() => onToggle(row.id)}
              />
              <Label htmlFor={`class-${row.id}`} className="cursor-pointer text-sm font-normal">
                {row.name}
              </Label>
            </div>
          ))}
        </div>
      </ScrollArea>

      <p className="text-xs text-muted-foreground">
        {chosen.length === 0
          ? 'No class ticked — this card serves every class.'
          : `${chosen.length} class${chosen.length === 1 ? '' : 'es'} ticked.`}
      </p>
    </div>
  );
}
