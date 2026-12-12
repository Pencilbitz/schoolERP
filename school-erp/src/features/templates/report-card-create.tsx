'use client';

import { ArrowLeft, FileSignature, FileText, Layers, Loader2, Sparkles } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { PreviousPageLink } from '@/components/layout/previous-page-link';
import { REPORT_CARD_STARTER } from '@/features/exams/report-card-starter';
import { createTemplate, saveTemplateDesign } from '@/features/templates/actions';
import { reportCardClaimClashes, type ClaimClash } from '@/features/templates/actions';
import {
  CardScopeFields,
  scopeClaim,
  type CardScope,
  type ScopeTerm,
} from '@/features/templates/card-scope-fields';
import { ClassPicker } from '@/features/templates/report-card-builder';
import { PAGE_SIZES } from '@/features/templates/schema';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { PageSize, TemplateLibraryRow } from '@/types/database';

/**
 * Creating a report card.
 *
 * ── Why a page, and not the two-field dialog every other gallery uses ──────
 * Because a report card is not finished when it exists. §5.1 scopes it three
 * ways, and a card created with none of them answered is a card that either
 * prints for everybody — quietly beating the cards that were mapped properly —
 * or, once something else is mapped, for nobody at all. Both failures are
 * discovered on results day, on paper.
 *
 * The dialog could not ask: it is shared by fifteen kinds, and the classes were
 * behind a second trip through ⋮ → Modify Mapping that nothing obliged anybody
 * to take. So the scope is asked HERE, at the one moment the school is thinking
 * about what this card is for, and the answer is written in the same act that
 * creates the card.
 *
 * ── Why the starting point is a question too ──────────────────────────────
 * "New template" used to hand over an empty CKEditor page. Almost nobody wants
 * one: a report card has a crest, a subject table, a totals strip and two
 * signature lines whatever the school, and typing that out in HTML is the
 * reason report cards went undesigned. Blank stays available; it is not the
 * default.
 */

type Start = 'blocks' | 'starter' | 'library';

export function ReportCardCreate({
  classes,
  scopeTerms,
  takenNames,
  library,
  canEdit,
}: {
  classes: { id: string; name: string }[];
  /** Terms with their assessments nested, for the level-first picker (0575). */
  scopeTerms: ScopeTerm[];
  /** The school's existing card names, for the inline check on the name. */
  takenNames: string[];
  library: TemplateLibraryRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [name, setName] = useState('');
  const [pageSize, setPageSize] = useState<PageSize>('A4');
  const [scope, setScope] = useState<CardScope>({
    level: 'term',
    termIds: [],
    examIds: [],
    termFilter: '',
  });
  const [classIds, setClassIds] = useState<string[]>([]);
  /** Who already serves what this card would claim — shown before it exists. */
  const [clashes, setClashes] = useState<ClaimClash[] | null>(null);
  const [isActive, setIsActive] = useState(true);
  const [start, setStart] = useState<Start>('blocks');
  const [libraryId, setLibraryId] = useState(library[0]?.id ?? '');
  const [shows, setShows] = useState({ marks: true, grade: true, rank: true, result: true });
  const [saving, startSaving] = useTransition();

  const toggleClass = (id: string) =>
    editClasses(
      classIds.includes(id) ? classIds.filter((value) => value !== id) : [...classIds, id],
    );

  const chosenLibrary = library.find((row) => row.id === libraryId) ?? null;
  const taken = useMemo(() => new Set(takenNames), [takenNames]);
  const nameTaken = taken.has(name.trim());

  /** A changed claim invalidates the old verdict — the next press re-checks. */
  const editScope = (next: CardScope) => {
    setScope(next);
    setClashes(null);
  };
  const editClasses = (next: string[]) => {
    setClassIds(next);
    setClashes(null);
  };

  const create = () => {
    startSaving(async () => {
      const claim = scopeClaim(scope);

      /*
        Ask who else serves this BEFORE the card exists. The server's overlap
        gate would refuse the same claim after creating the row — leaving a
        half-made card and a toast — so the collision is shown first, with the
        rivals named, and the way through is the same promise the copy dialog
        makes: create it switched off, and nothing changes tonight.
      */
      if (clashes === null && isActive) {
        const check = await reportCardClaimClashes('', {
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
      }

      /* The card and its scope in one call. `createTemplate` writes the classes
         itself and reports a mapping that failed against the card it just
         made — which is the difference between "saved" and a card that prints
         for nobody and says nothing about it. */
      const created = await createTemplate({
        kind: 'report_card',
        name: name.trim(),
        page_size: pageSize,
        // From the clash warning, the only way forward is parked — see above.
        is_active: clashes !== null ? false : isActive,
        term_id: claim.termIds[0] ?? null,
        exam_id: claim.examIds[0] ?? null,
        termIds: claim.termIds,
        examIds: claim.examIds,
        show_marks: shows.marks,
        show_grade: shows.grade,
        show_rank: shows.rank,
        show_result: shows.result,
        classIds,
      });

      const made = toastResult(created, `${name.trim()} created.`);
      if (!made) return;
      const id = (made as { id: string }).id;

      /* Blank means the block designer opens on an empty canvas, so there is
         nothing to write. The other two start from real markup, saved through
         the same action the HTML editor uses — sanitised there, and versioned
         there, so the starting point is recoverable like any other design. */
      if (start !== 'blocks') {
        const html = start === 'starter' ? REPORT_CARD_STARTER.html : (chosenLibrary?.html ?? '');
        const design = await saveTemplateDesign({
          templateId: id,
          html,
          page_size: start === 'library' ? (chosenLibrary?.page_size ?? pageSize) : pageSize,
          note: start === 'starter' ? 'Started from the standard card' : 'Started from the library',
        });
        if (!design.ok) {
          toastResult(design, '');
          router.push(`/settings/report-card/${id}`);
          return;
        }
      }

      /* A block-built card belongs in the block designer; markup belongs in the
         editor that can read it. Sending a school to the wrong one is how a
         hand-written layout gets recompiled over on the first Save. */
      router.push(
        start === 'blocks' ? `/settings/report-card/${id}/design` : `/settings/report-card/${id}`,
      );
    });
  };

  const STARTS: { key: Start; icon: typeof Layers; title: string; detail: string }[] = [
    {
      key: 'blocks',
      icon: Layers,
      title: 'Build it with blocks',
      detail: 'Header, subject table, totals and signatures, arranged rather than typed. No HTML is needed.',
    },
    {
      key: 'starter',
      icon: Sparkles,
      title: 'Standard card',
      detail: 'A ready-made report card with a subject table, totals, grade and rank, which you can adjust instead of building from scratch.',
    },
    {
      key: 'library',
      icon: FileText,
      title: 'From the library',
      detail: library.length
        ? 'A ready-made design, copied into your school and yours to change.'
        : 'Nothing published for report cards yet.',
    },
  ];

  return (
    <div className="mx-auto w-full max-w-4xl space-y-5">
      {/* ── The title card ───────────────────────────────────────────────── */}
      <section className="surface-card overflow-hidden">
        <div
          className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
          aria-hidden
        />
        <div className="flex items-start gap-3 bg-gradient-to-br from-primary-subtle/60 to-transparent px-4 py-4 sm:px-5">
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
            <FileSignature className="size-5" />
          </span>

          <div className="min-w-0 space-y-1">
            <h1 className="text-xl font-semibold tracking-tight">New Report Card</h1>
            <p className="text-sm text-muted-foreground">
              Name it, say what it is for, and pick where the layout starts. You land in the
              designer with all three already saved.
            </p>
          </div>
        </div>
      </section>

      <Panel
        step={1}
        title="The card"
        hint="The name is what the list is read by, so name it after the job. Term 1 · Primary is clearer than Report Card 3."
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="new-name">Template name</Label>
            <Input
              id="new-name"
              value={name}
              autoFocus
              aria-invalid={nameTaken}
              placeholder="Term 1 — Primary"
              onChange={(event) => setName(event.target.value)}
            />
            {nameTaken && (
              <p className="text-xs font-medium text-destructive">
                “{name.trim()}” is already the name of another report card.
              </p>
            )}
          </div>

          <div className="space-y-2">
            <Label htmlFor="new-page">Page size</Label>
            <Select value={pageSize} onValueChange={(next) => setPageSize(next as PageSize)}>
              <SelectTrigger id="new-page" className="w-full">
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
          </div>
        </div>
      </Panel>

      <Panel
        step={2}
        title="What it is for"
        hint="The most specific card wins: one made for a single assessment is used instead of a term's, and a term's instead of one made for neither. Tick nothing and this card covers everything no narrower card has claimed."
      >
        {/*
          Level first, then the lists — the same `CardScopeFields` the mapping
          and copy dialogs ask with, because three screens asking "what is this
          card for" in three shapes is how a school learns none of them. The two
          dropdowns this replaces could not say "these two unit tests share one
          design" at all (0575).
        */}
        <CardScopeFields terms={scopeTerms} scope={scope} onChange={editScope} />

                <ClassPicker
          classes={classes}
          chosen={classIds}
          onToggle={toggleClass}
          onSet={editClasses}
          height="max-h-56"
        />
      </Panel>

      <Panel
        step={3}
        title="What it shows"
        hint="Switching one off makes its token print nothing. The layout is never edited, so the choice can be reversed. A grade-only card has marks off and grade on."
      >
        <div className="grid gap-3 sm:grid-cols-4 2xl:grid-fill-4">
          {(
            [
              ['marks', 'Marks'],
              ['grade', 'Grade'],
              ['rank', 'Rank'],
              ['result', 'Result'],
            ] as const
          ).map(([key, label]) => (
            <div key={key} className="flex items-center gap-2">
              <Switch
                id={`new-show-${key}`}
                checked={shows[key]}
                onCheckedChange={(next) => setShows((current) => ({ ...current, [key]: next }))}
              />
              <Label htmlFor={`new-show-${key}`} className="text-sm font-normal">
                {label}
              </Label>
            </div>
          ))}
        </div>

        <div className="flex items-center gap-2 rounded-md border border-border bg-surface/50 px-3 py-2.5">
          <Switch id="new-active" checked={isActive} onCheckedChange={setIsActive} />
          <Label htmlFor="new-active" className="text-sm font-normal">
            Live, so this card is a candidate as soon as it is saved
          </Label>
        </div>
      </Panel>

      <Panel step={4} title="Start from">
        <div className="grid gap-3 sm:grid-cols-3 2xl:grid-fill-3">
          {STARTS.map((option) => {
            const disabled = option.key === 'library' && library.length === 0;
            return (
              <button
                key={option.key}
                type="button"
                disabled={disabled}
                onClick={() => setStart(option.key)}
                aria-pressed={start === option.key}
                className={cn(
                  'cursor-pointer rounded-lg border-2 p-4 text-left transition-colors',
                  start === option.key
                    ? 'border-primary bg-gradient-to-br from-primary-subtle/70 to-transparent'
                    : 'border-border hover:bg-surface',
                  disabled && 'cursor-not-allowed opacity-50 hover:bg-transparent',
                )}
              >
                <span
                  className={cn(
                    'flex size-8 items-center justify-center rounded-lg',
                    start === option.key
                      ? 'bg-primary-subtle text-primary-subtle-foreground'
                      : 'bg-muted text-muted-foreground',
                  )}
                  aria-hidden
                >
                  <option.icon className="size-4" />
                </span>
                <p className="mt-2.5 text-sm font-medium">{option.title}</p>
                <p className="mt-1 text-xs text-muted-foreground">{option.detail}</p>
              </button>
            );
          })}
        </div>

        {start === 'library' && library.length > 0 && (
          <div className="space-y-2">
            <Label htmlFor="new-library">Which design</Label>
            <Select value={libraryId} onValueChange={setLibraryId}>
              <SelectTrigger id="new-library" className="w-full sm:w-96">
                <SelectValue>{chosenLibrary?.name ?? 'Choose a design'}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {library.map((design) => (
                  <SelectItem key={design.id} value={design.id}>
                    {design.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {chosenLibrary?.description && (
              <p className="text-xs text-muted-foreground">{chosenLibrary.description}</p>
            )}
          </div>
        )}
      </Panel>

      {/* ── Who already serves this, said BEFORE the card exists ─────────
          The server's overlap gate would refuse the same claim after creating
          the row — a half-made card and a toast. Here the rivals are named
          while everything is still editable, and the way through is the copy
          dialog's promise: create it switched off, nothing changes tonight. */}
      {clashes !== null && (
        <section className="surface-card space-y-3 border-warning/40 px-4 py-4 sm:px-5">
          <p className="text-sm font-medium">These already print another card:</p>
          <ul className="space-y-2">
            {clashes.map((clash) => (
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
                <div className="mt-1.5 flex flex-wrap gap-1">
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
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">
            Change what this card is for above — the warning clears when you press Create again —
            or create it switched off and resolve the overlap from Edit map before turning it on.
          </p>
        </section>
      )}

      {/* ── Commit ───────────────────────────────────────────────────────
          In its own card at the foot rather than floating on the canvas: the
          page scrolls, and a bare pair of buttons under the last panel reads as
          belonging to that panel. */}
      <section className="surface-card flex flex-wrap items-center justify-end gap-3 px-4 py-3.5 sm:px-5">
        {!canEdit && (
          <p className="mr-auto text-sm text-muted-foreground">
            You can read the report cards but not design them.
          </p>
        )}
        <Button asChild variant="outline" disabled={saving}>
          <Link href="/settings/report-card">Cancel</Link>
        </Button>
        <Button
          onClick={create}
          disabled={!canEdit || saving || name.trim().length < 2 || nameTaken}
        >
          {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
          {clashes !== null ? 'Create switched off' : 'Create and design'}
        </Button>
      </section>
    </div>
  );
}

/**
 * One numbered step.
 *
 * The number is drawn rather than described because the page is four decisions
 * long and the reader arrives mid-scroll from the list: a bare heading gives no
 * sense of how much is left, and a progress bar over four fields is more chrome
 * than the form it measures.
 */
function Panel({
  step,
  title,
  hint,
  children,
}: {
  step: number;
  title: string;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <section className="surface-card overflow-hidden">
      <div className="flex items-start gap-3 border-b border-border bg-surface/40 px-4 py-3 sm:px-5">
        <span
          className="flex size-6 shrink-0 items-center justify-center rounded-full bg-primary-subtle text-xs font-semibold text-primary-subtle-foreground tabular-nums"
          aria-hidden
        >
          {step}
        </span>
        <div className="min-w-0 space-y-0.5">
          <h2 className="text-sm font-semibold">{title}</h2>
          {hint && <p className="text-xs text-muted-foreground">{hint}</p>}
        </div>
      </div>
      <div className="space-y-4 px-4 py-4 sm:px-5">{children}</div>
    </section>
  );
}
