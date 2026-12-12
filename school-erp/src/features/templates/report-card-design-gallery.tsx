'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import {
  BookOpen,
  Copy,
  Eye,
  FileSignature,
  Loader2,
  Pencil,
  Plus,
  Trash2,
  TriangleAlert,
} from '@/components/icons';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import type { TemplateLibraryRow } from '@/types/database';
import {
  CardScopeFields,
  scopeClaim,
  scopeOfCard,
  type CardScope,
  type ScopeTerm,
} from '@/features/templates/card-scope-fields';
import { RuleGroup } from '@/features/exams/grading-ui';
import { reportCardClaimClashes, type ClaimClash } from '@/features/templates/actions';
import { ClassPicker } from '@/features/templates/report-card-builder';
import type { MappingCard } from '@/features/templates/report-card-mapping';
import { TemplateThumb } from '@/features/templates/template-thumb';
import { cn } from '@/lib/utils';

/**
 * The school's own report cards, drawn rather than listed.
 *
 * ── Why this stopped being a table ────────────────────────────────────────
 * A report card is a picture. Twelve of them are twelve rows of near-identical
 * text — "Report Card", "Annual Report Card", "Term I Report Card",
 * "Report Card — LKG" — differing in a layout no column can show, and the
 * question somebody opens this screen with is "which one is the one with the
 * photo and the co-scholastic block". The table answered everything except
 * that, so the only way to tell two cards apart was to open both.
 *
 * `TemplateThumb` renders the real markup through the same merge the preview
 * and the print path use, so the picture on the card is the document — it
 * cannot drift from what prints the way a stored screenshot would.
 *
 * ── Why duplicating asks for a name ───────────────────────────────────────
 * Copying a design and renaming it IS the workflow: a school gets one card
 * right and then wants the same thing for the seniors, or for the half-yearly
 * with one block removed. The old path duplicated to "Report Card copy 3",
 * dropped it into a list of twelve near-identical names, and left the renaming
 * to a second trip — and the trip where the wrong card gets opened is that one.
 * So the dialog asks for the name up front and opens the designer on the copy.
 *
 * ── Why the ready-made designs live here and not in a third tab ───────────
 * They were a tab of their own, which made three tabs over two jobs. A
 * ready-made design is a STARTING POINT for the school's own, so it belongs
 * beside them — and `/settings/report-card/new` offers the same library as its
 * "From the library" option, so nothing is reachable only from here.
 */
export function ReportCardDesignGallery({
  cards,
  library,
  classes,
  scopeTerms,
  schoolName,
  canEdit,
  busy,
  onPreview,
  onDuplicate,
  onToggleActive,
  onRename,
  onDelete,
}: {
  cards: MappingCard[];
  /** Only to say how many wait on the Gallery tab when this school has none. */
  library: TemplateLibraryRow[];
  /** For the copy dialog's class ticks — a copy says who it is for up front. */
  classes: { id: string; name: string }[];
  /** Terms with their assessments nested, for the copy dialog's level picker. */
  scopeTerms: ScopeTerm[];
  schoolName: string;
  canEdit: boolean;
  busy: boolean;
  onPreview: (card: { name: string; html: string; pageSize: string }) => void;
  /** Resolves to the copy's id, so the caller can open the designer on it. */
  onDuplicate: (
    id: string,
    name: string,
    claim: { classIds: string[]; termIds: string[]; examIds: string[] },
  ) => Promise<string | null>;
  onToggleActive: (id: string, next: boolean) => void;
  onRename: (id: string, name: string) => Promise<boolean>;
  onDelete: (id: string) => Promise<boolean>;
}) {
  const [copying, setCopying] = useState<MappingCard | null>(null);
  const [renaming, setRenaming] = useState<MappingCard | null>(null);
  const [removing, setRemoving] = useState<MappingCard | null>(null);
  const [draft, setDraft] = useState('');
  const [saving, setSaving] = useState(false);

  /* Live cards first, retired last; within each, the ones actually in use. */
  const ordered = useMemo(
    () =>
      [...cards].sort(
        (a, b) =>
          Number(b.isActive) - Number(a.isActive) ||
          b.inUse - a.inUse ||
          a.name.localeCompare(b.name),
      ),
    [cards],
  );

  /*
    Every report card's name, for the two dialogs that ask for one.

    Checked HERE as well as in the action, because the action's answer arrives
    as a toast after the dialog has closed its work — the person reads "already
    the name of another report card" with no field left on screen to fix. An
    inline line under the input is the same rule at the moment it can be acted
    on. The server stays the authority; this is the courtesy copy.
  */
  const takenNames = useMemo(() => new Set(cards.map((card) => card.name)), [cards]);

  /** The first free "<name> copy[ N]" — the prefill must not start life taken. */
  const freeCopyName = (source: string) => {
    let name = `${source} copy`;
    for (let n = 2; takenNames.has(name) && n < 60; n += 1) name = `${source} copy ${n}`;
    return name;
  };

  const startCopy = (card: MappingCard) => setCopying(card);

  const startRename = (card: MappingCard) => {
    setDraft(card.name);
    setRenaming(card);
  };

  if (ordered.length === 0) {
    return (
      <div className="space-y-4 p-4 sm:p-5">
        <EmptyState
          icon={FileSignature}
          title="No report card yet"
          description="One line for each subject, with the totals and the grade below. Until a design is created, marks can be entered but report cards cannot be issued."
          action={
            canEdit ? (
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
        {library.length > 0 && (
          <p className="text-center text-sm text-muted-foreground">
            Or start from one of the {library.length} ready-made designs on the{' '}
            <span className="font-medium text-foreground">Gallery</span> tab.
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-5 p-4 sm:p-5">
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
        {ordered.map((card) => (
          <article
            key={card.id}
            className={cn(
              'flex flex-col overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] transition-shadow hover:shadow-md',
              !card.isActive && 'opacity-75',
            )}
          >
            {/* The design itself. A button, because looking closely at it is
                the commonest thing anybody wants from this card. */}
            <button
              type="button"
              onClick={() =>
                onPreview({ name: card.name, html: card.html, pageSize: card.pageSize })
              }
              className="group relative block w-full cursor-zoom-in border-b border-border bg-muted/40"
              aria-label={`Preview ${card.name}`}
            >
              {card.hasDesign ? (
                <TemplateThumb
                  html={card.html}
                  pageSize={card.pageSize}
                  schoolName={schoolName}
                  kind="report_card"
                  className="h-44 w-full"
                />
              ) : (
                <span className="flex h-44 w-full flex-col items-center justify-center gap-1.5 text-center">
                  <TriangleAlert className="size-5 text-warning-strong" aria-hidden />
                  <span className="text-xs font-medium text-warning-strong">Nothing drawn yet</span>
                  <span className="px-6 text-[11px] text-muted-foreground">
                    This card prints a blank page.
                  </span>
                </span>
              )}

              <span className="absolute inset-0 hidden items-center justify-center bg-foreground/5 group-hover:flex">
                <span className="rounded-full bg-card px-2.5 py-1 text-xs font-medium shadow-sm">
                  <Eye className="mr-1 inline size-3" aria-hidden />
                  Preview
                </span>
              </span>
            </button>

            <div className="flex flex-1 flex-col gap-2 px-3.5 py-3">
              <div className="flex min-w-0 items-start gap-2">
                <h3 className="min-w-0 flex-1 truncate font-semibold" title={card.name}>
                  {card.name}
                </h3>
                {!card.isActive && (
                  <Badge variant="outline" className="shrink-0">
                    Off
                  </Badge>
                )}
              </div>

              <p className="text-xs text-muted-foreground">
                {card.pageSize}
                <span className="mx-1.5 text-border" aria-hidden>
                  ·
                </span>
                {card.isBlockBuilt ? 'Built from blocks' : 'Hand-authored markup'}
              </p>

              {/* What it is FOR — the thing the picture cannot say. */}
              <p className="text-xs text-muted-foreground">
                {describeClaim(card)}
              </p>

              <p
                className={cn(
                  'mt-auto text-xs',
                  card.inUse === 0 ? 'text-warning-strong' : 'text-muted-foreground',
                )}
              >
                {card.inUse === 0
                  ? 'Nothing prints this today.'
                  : `Prints for ${card.inUse} class–assessment pair${card.inUse === 1 ? '' : 's'}.`}
              </p>
            </div>

            {canEdit && (
              <div className="flex flex-wrap items-center gap-1 border-t border-border bg-surface/50 px-2.5 py-2">
                {card.isBlockBuilt ? (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/settings/report-card/${card.id}/design`}>
                      <Pencil className="size-3.5" aria-hidden />
                      Edit
                    </Link>
                  </Button>
                ) : (
                  <Button asChild size="sm" variant="outline">
                    <Link href={`/settings/report-card/${card.id}`}>
                      <Pencil className="size-3.5" aria-hidden />
                      Edit
                    </Link>
                  </Button>
                )}

                <Button size="sm" variant="ghost" disabled={busy} onClick={() => startCopy(card)}>
                  <Copy className="size-3.5" aria-hidden />
                  Copy
                </Button>

                <Button size="sm" variant="ghost" disabled={busy} onClick={() => startRename(card)}>
                  Rename
                </Button>

                <span className="ml-auto flex items-center gap-1.5">
                  <Label
                    htmlFor={`active-${card.id}`}
                    className="cursor-pointer text-[11px] text-muted-foreground"
                  >
                    On
                  </Label>
                  <Switch
                    id={`active-${card.id}`}
                    checked={card.isActive}
                    disabled={busy}
                    onCheckedChange={(next) => onToggleActive(card.id, next)}
                  />
                  <Button
                    size="icon"
                    variant="ghost"
                    className="size-7 text-destructive hover:text-destructive"
                    disabled={busy}
                    onClick={() => setRemoving(card)}
                  >
                    <Trash2 className="size-3.5" aria-hidden />
                    <span className="sr-only">Delete {card.name}</span>
                  </Button>
                </span>
              </div>
            )}
          </article>
        ))}
      </div>

      {/*
        One dialog for every way a design is copied — the tile's Copy here, and
        the Gallery tab's "Copy into my cards" — so the two cannot drift. It
        was two flows: the tile asked name and mapping, the library copy asked
        NOTHING and adopted on one tap, which is exactly the "copy is not like
        the normal copy" a person notices.
      */}
      <CopyCardDialog
        source={
          copying
            ? {
                title: copying.name,
                initialName: freeCopyName(copying.name),
                /*
                  The LEVEL, the term filter and the classes are seeded from
                  the source; the occasion ticks start EMPTY and are asked
                  fresh. A design wanted on MORE occasions is edited — a copy
                  is almost always FOR a different one, and pre-ticked old
                  exams made every copy start with an untick nobody chose.
                */
                initialScope: {
                  ...scopeOfCard(copying.termIds, copying.examIds, scopeTerms),
                  termIds: [],
                  examIds: [],
                },
                initialClasses: copying.classIds,
                editorHrefFor: (id) =>
                  copying.isBlockBuilt
                    ? `/settings/report-card/${id}/design`
                    : `/settings/report-card/${id}`,
              }
            : null
        }
        takenNames={takenNames}
        scopeTerms={scopeTerms}
        classes={classes}
        onClose={() => setCopying(null)}
        onConfirm={(name, claim) => onDuplicate(copying?.id ?? '', name, claim)}
      />

      {/* ── Rename ────────────────────────────────────────────────────── */}
      <Dialog open={renaming !== null} onOpenChange={(open) => !open && setRenaming(null)}>
        <DialogContent className="sm:max-w-md">
          <DialogHeader>
            <DialogTitle>Rename “{renaming?.name}”</DialogTitle>
            <DialogDescription>
              Only the name changes. Everything this card is mapped to stays where it is.
            </DialogDescription>
          </DialogHeader>

          <div className="space-y-1.5">
            <Label htmlFor="rename-card">Name</Label>
            <Input
              id="rename-card"
              value={draft}
              maxLength={80}
              autoFocus
              aria-invalid={draft.trim() !== renaming?.name && takenNames.has(draft.trim())}
              onChange={(event) => setDraft(event.target.value)}
            />
            {draft.trim() !== renaming?.name && takenNames.has(draft.trim()) && (
              <p className="text-xs font-medium text-destructive">
                “{draft.trim()}” is already the name of another report card.
              </p>
            )}
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setRenaming(null)} disabled={saving}>
              Cancel
            </Button>
            <Button
              disabled={
                saving ||
                draft.trim() === '' ||
                draft.trim() === renaming?.name ||
                takenNames.has(draft.trim())
              }
              onClick={async () => {
                if (!renaming) return;
                setSaving(true);
                const done = await onRename(renaming.id, draft.trim());
                setSaving(false);
                if (done) setRenaming(null);
              }}
            >
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save name
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmDialog
        open={removing !== null}
        onOpenChange={(open) => !open && setRemoving(null)}
        title={`Delete “${removing?.name}”?`}
        description={
          removing && removing.inUse > 0
            ? `${removing.inUse} class–assessment pair${removing.inUse === 1 ? '' : 's'} print this today, and would print nothing instead. Switch it off rather than deleting it if you may want it back.`
            : 'The design and everything it is mapped to go. Cards already printed keep their paper.'
        }
        confirmLabel="Delete design"
        destructive
        onConfirm={async () => {
          if (removing) await onDelete(removing.id);
          setRemoving(null);
        }}
      />
    </div>
  );
}

/** What a card claims, in the words the mapping tab uses for the same thing. */
function describeClaim(card: MappingCard): string {
  const where =
    card.classNames.length === 0
      ? 'Every class'
      : card.classNames.length <= 3
        ? card.classNames.join(', ')
        : `${card.classNames.slice(0, 3).join(', ')} +${card.classNames.length - 3}`;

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
  const when =
    examNames.length > 0
      ? examNames.length <= 2
        ? `the ${examNames.join(' and ')}`
        : `${examNames.length} assessments`
      : termNames.length > 0
        ? `every assessment in ${termNames.join(', ')}`
        : 'every assessment';

  return `${where} · ${when}`;
}

/* -------------------------------------------------------------------------- */
/* Copying a design — the one dialog every copy path opens                    */
/* -------------------------------------------------------------------------- */

/**
 * Name the copy, say where it prints, warn about overlaps — wherever the copy
 * comes FROM.
 *
 * Two buttons open this: Copy on a school card's tile (→ `duplicateTemplate`)
 * and "Copy into my cards" on a library design (→ `adoptLibraryTemplate`).
 * They were two different experiences — the second asked nothing at all — and
 * a person who had learned one was wrong-footed by the other. The caller only
 * decides what confirming DOES; everything a person sees is this component,
 * so the two copies cannot drift apart again.
 */
export function CopyCardDialog({
  source,
  takenNames,
  scopeTerms,
  classes,
  onClose,
  onConfirm,
}: {
  /** Null keeps the dialog closed. */
  source: {
    title: string;
    initialName: string;
    initialScope: CardScope;
    initialClasses: string[];
    /** Which editor the copy opens in, decided by what it is a copy OF. */
    editorHrefFor: (id: string) => string;
  } | null;
  takenNames: Set<string>;
  scopeTerms: ScopeTerm[];
  classes: { id: string; name: string }[];
  onClose: () => void;
  /** Makes the copy; resolves to its id, or null when the action refused. */
  onConfirm: (
    name: string,
    claim: { classIds: string[]; termIds: string[]; examIds: string[] },
  ) => Promise<string | null>;
}) {
  return (
    <Dialog open={source !== null} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-2xl">
        {/*
          The body only exists while a source does, so its state is SEEDED by
          the initializers below and thrown away on close — no effect writing
          state after render, and a reopened dialog cannot leak the last run's
          half-typed name. `key` covers the one remaining path: a different
          source arriving while the dialog is already open.
        */}
        {source && (
          <CopyCardBody
            key={source.title}
            source={source}
            takenNames={takenNames}
            scopeTerms={scopeTerms}
            classes={classes}
            onClose={onClose}
            onConfirm={onConfirm}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function CopyCardBody({
  source,
  takenNames,
  scopeTerms,
  classes,
  onClose,
  onConfirm,
}: {
  source: NonNullable<Parameters<typeof CopyCardDialog>[0]['source']>;
  takenNames: Set<string>;
  scopeTerms: ScopeTerm[];
  classes: { id: string; name: string }[];
  onClose: () => void;
  onConfirm: (
    name: string,
    claim: { classIds: string[]; termIds: string[]; examIds: string[] },
  ) => Promise<string | null>;
}) {
  const router = useRouter();
  const [draft, setDraft] = useState(source.initialName);
  const [scope, setScope] = useState<CardScope>(source.initialScope);
  const [chosenClasses, setChosenClasses] = useState<string[]>(source.initialClasses);
  const [openAfter, setOpenAfter] = useState(true);
  const [saving, setSaving] = useState(false);
  /** Who already serves what the copy would claim — a warning, not a wall. */
  const [clashes, setClashes] = useState<ClaimClash[] | null>(null);

  const nameTaken = takenNames.has(draft.trim());

  return (
    <>
        <DialogHeader>
          <DialogTitle>Copy “{source.title}”</DialogTitle>
          <DialogDescription>
            The same design under a new name — and claimed for its own occasion, so the copy lands
            ready rather than unmapped. It arrives switched off either way: it cannot start
            printing instead of the original before you have looked at it.
          </DialogDescription>
        </DialogHeader>

        {clashes === null ? (
          <div className="space-y-5">
            <RuleGroup
              step={1}
              title="Name the copy"
              hint="What it is called in every list and picker afterwards."
            >
              <div className="space-y-1.5">
                <Input
                  id="copy-name"
                  value={draft}
                  maxLength={80}
                  autoFocus
                  aria-label="Name the copy"
                  aria-invalid={nameTaken}
                  onChange={(event) => setDraft(event.target.value)}
                  placeholder="Grade IX–X report card"
                />
                {nameTaken ? (
                  <p className="text-xs font-medium text-destructive">
                    “{draft.trim()}” is already the name of another report card. Pick a different
                    one.
                  </p>
                ) : (
                  <p className="text-xs text-muted-foreground">
                    Two report cards in a school may not share a name.
                  </p>
                )}
              </div>
            </RuleGroup>

            <RuleGroup
              step={2}
              title="Where will the copy print?"
              hint={`Asked fresh — “${source.title}” keeps its own mapping, untouched.`}
            >
              <CardScopeFields terms={scopeTerms} scope={scope} onChange={setScope} />

              <ClassPicker
                classes={classes}
                chosen={chosenClasses}
                onToggle={(id) =>
                  setChosenClasses((current) =>
                    current.includes(id)
                      ? current.filter((value) => value !== id)
                      : [...current, id],
                  )
                }
                onSet={setChosenClasses}
              />
            </RuleGroup>

            <div className="flex items-center justify-between gap-4 rounded-lg border border-border p-3">
              <Label htmlFor="copy-open" className="cursor-pointer text-sm">
                Open the copy for editing
                <span className="mt-0.5 block text-xs font-normal text-muted-foreground">
                  Which is almost always why a card is copied.
                </span>
              </Label>
              <Switch id="copy-open" checked={openAfter} onCheckedChange={setOpenAfter} />
            </div>
          </div>
        ) : (
          /*
            A WARNING and not the Edit-map wall: the copy arrives switched off,
            so nothing double-prints today — but turning it on later is one
            click with no gate in front of it, and the person deciding that
            deserves to have been told now, with the rivals named.
          */
          <div className="space-y-3">
            <p className="text-sm">
              These already print another card, so the copy will stay in their shadow until the
              overlap is resolved:
            </p>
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
              The copy is created switched off, so nothing changes tonight. Narrow its claim on
              Edit map, or free these classes from the other card, before turning it on.
            </p>
          </div>
        )}

        <DialogFooter>
          <Button
            variant="ghost"
            onClick={() => (clashes ? setClashes(null) : onClose())}
            disabled={saving}
          >
            {clashes ? 'Back' : 'Cancel'}
          </Button>
          <Button
            disabled={saving || draft.trim() === '' || nameTaken}
            onClick={async () => {
              setSaving(true);
              const claim = { ...scopeClaim(scope), classIds: chosenClasses };

              // First press: ask who else serves this. Second (from the
              // warning): copy anyway — it arrives off, so no double print.
              if (clashes === null) {
                const check = await reportCardClaimClashes('', {
                  classIds: claim.classIds,
                  termId: claim.termIds[0] ?? null,
                  examId: claim.examIds[0] ?? null,
                  termIds: claim.termIds,
                  examIds: claim.examIds,
                });
                if (check.ok && check.data.clashes.length > 0) {
                  setClashes(check.data.clashes);
                  setSaving(false);
                  return;
                }
              }

              const madeId = await onConfirm(draft.trim(), claim);
              setSaving(false);
              if (!madeId) return;
              onClose();
              if (openAfter) router.push(source.editorHrefFor(madeId));
            }}
          >
            {saving && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {clashes ? 'Copy anyway' : openAfter ? 'Copy and edit' : 'Copy'}
          </Button>
        </DialogFooter>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/* Ready-made designs — the Gallery tab                                       */
/* -------------------------------------------------------------------------- */

/**
 * The platform's library, drawn the same way the school's own cards are.
 *
 * ── Why this is a tab and not a strip inside Designs ──────────────────────
 * It was a tab, then a collapsed strip under the school's cards, then a strip
 * above them, and now a tab again — which is worth writing down rather than
 * leaving as churn. The strip failed for a plain reason: a ready-made design
 * is something a school goes LOOKING for ("where do I find the standard
 * card?"), and a thing people go looking for needs a name in the navigation,
 * not a disclosure inside a screen about something else.
 *
 * What it keeps from the strip is the drawing. The old Gallery tab was a table
 * of names and page sizes, which is the same failure the Designs tab had: a
 * report card is a picture, and you cannot choose between two of them from
 * their names.
 */
export function ReadyMadeGallery({
  library,
  classes,
  scopeTerms,
  takenNames,
  schoolName,
  canEdit,
  busy,
  onPreview,
  onAdoptClaimed,
}: {
  library: TemplateLibraryRow[];
  /** For the copy dialog — an adopted design says who it is for up front. */
  classes: { id: string; name: string }[];
  scopeTerms: ScopeTerm[];
  /** The school's existing card names, for the dialog's inline check. */
  takenNames: Set<string>;
  schoolName: string;
  canEdit: boolean;
  busy: boolean;
  onPreview: (card: { name: string; html: string; pageSize: string }) => void;
  /** Adopts under the chosen name and claim; resolves to the copy's id. */
  onAdoptClaimed: (
    libraryId: string,
    name: string,
    claim: { classIds: string[]; termIds: string[]; examIds: string[] },
  ) => Promise<string | null>;
}) {
  const [adopting, setAdopting] = useState<TemplateLibraryRow | null>(null);

  /** The library name itself when free, numbered when the school holds it. */
  const freeAdoptName = (wanted: string) => {
    let name = wanted;
    for (let n = 2; takenNames.has(name) && n < 60; n += 1) name = `${wanted} ${n}`;
    return name;
  };
  if (library.length === 0) {
    return (
      <div className="p-4 sm:p-5">
        <EmptyState
          icon={BookOpen}
          title="No ready-made report cards yet"
          description="The platform publishes designs here. Until it does, start from blocks or from the standard card."
          className="border-0 bg-transparent"
        />
      </div>
    );
  }

  return (
    <div className="grid gap-4 p-4 sm:grid-cols-2 sm:p-5 xl:grid-cols-3">
      {library.map((design) => (
        <article
          key={design.id}
          className="flex flex-col overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] transition-shadow hover:shadow-md"
        >
          <button
            type="button"
            onClick={() =>
              onPreview({ name: design.name, html: design.html, pageSize: design.page_size })
            }
            className="group relative block w-full cursor-zoom-in border-b border-border bg-muted/40"
            aria-label={`Preview ${design.name}`}
          >
            <TemplateThumb
              html={design.html}
              pageSize={design.page_size}
              schoolName={schoolName}
              kind="report_card"
              className="h-44 w-full"
            />
            <span className="absolute inset-0 hidden items-center justify-center bg-foreground/5 group-hover:flex">
              <span className="rounded-full bg-card px-2.5 py-1 text-xs font-medium shadow-sm">
                <Eye className="mr-1 inline size-3" aria-hidden />
                Preview
              </span>
            </span>
          </button>

          <div className="flex flex-1 flex-col gap-1.5 px-3.5 py-3">
            <h3 className="truncate font-semibold" title={design.name}>
              {design.name}
            </h3>
            <p className="text-xs text-muted-foreground">{design.page_size}</p>
            <p className="text-xs text-muted-foreground">
              {design.description ?? 'A ready-made card from the library.'}
            </p>
          </div>

          {canEdit && (
            <div className="border-t border-border bg-surface/50 px-2.5 py-2">
              {/* Preview and copy, and nothing else: the platform's row is not
                  this school's to edit, and a design nobody has adopted has
                  nothing here to switch off. The copy opens the SAME dialog a
                  school card's Copy does — it was a one-tap adopt that asked
                  nothing, and two copy buttons with two behaviours is the
                  inconsistency a person reads as a bug. */}
              <Button
                size="sm"
                variant="outline"
                className="w-full"
                disabled={busy}
                onClick={() => setAdopting(design)}
              >
                <Copy className="size-3.5" aria-hidden />
                Copy into my cards
              </Button>
            </div>
          )}
        </article>
      ))}

      <CopyCardDialog
        source={
          adopting
            ? {
                title: adopting.name,
                initialName: freeAdoptName(adopting.name),
                // A library design carries no claim of its own, so everything
                // starts empty: term level, no ticks, every class.
                initialScope: { level: 'term', termIds: [], examIds: [], termFilter: '' },
                initialClasses: [],
                // Adopted designs are hand-authored HTML — the block designer
                // cannot open them, so the copy edits in the HTML editor.
                editorHrefFor: (id) => `/settings/report-card/${id}`,
              }
            : null
        }
        takenNames={takenNames}
        scopeTerms={scopeTerms}
        classes={classes}
        onClose={() => setAdopting(null)}
        onConfirm={(name, claim) => onAdoptClaimed(adopting?.id ?? '', name, claim)}
      />
    </div>
  );
}
