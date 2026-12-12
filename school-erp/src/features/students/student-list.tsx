'use client';

import { CircleSlash, Download, LayoutGrid, Loader2, Rows3, SquareArrowOutUpRight, X } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { UrlPager } from '@/components/shared/url-pager';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { matchClassLevel, stageTone } from '@/features/academics/class-levels';
import { setStudentsStatus } from '@/features/students/actions';
import {
  DeactivateDialog,
  useDeactivationDraft,
} from '@/features/students/deactivate-dialog';
import { useTransition } from '@/hooks/use-transition';
import { downloadCsv, toCsv } from '@/lib/csv';
import { toastResult } from '@/lib/forms';
import { formatDate } from '@/lib/format';
import { useHoverPrefetchProps } from '@/components/layout/hover-prefetch';
import { cn } from '@/lib/utils';

/**
 * The roll, in whichever shape the reader needs it.
 *
 * ── Why the list is a client component now ──────────────────────────────────
 * Selection and the view switch are both things you do *to* a list you are
 * already looking at. Round-tripping a tick to the server would make ticking
 * forty boxes forty page loads, so the rows arrive rendered and the interaction
 * happens here. The query, the filters and the paging stay on the server where
 * they were — this component never fetches.
 *
 * ── What the colour means ───────────────────────────────────────────────────
 * The cards are toned by the *stage* of the child's class — Pre-primary through
 * Senior Secondary — using the same five tones the class screens already use.
 * That is the point of colouring them: a mixed page reads as bands you can find
 * a class in at a glance. Colouring them by anything arbitrary would be
 * decoration, and decoration on two hundred cards is noise.
 */

export interface StudentRow {
  id: string;
  href: string;
  name: string;
  initials: string;
  admissionNo: string | null;
  rollNo: number | null;
  className: string | null;
  section: string | null;
  gender: string | null;
  photoUrl: string | null;
  admittedOn: string | null;
  contactName: string | null;
  contactPhone: string | null;
  inactive: boolean;
  promoted: boolean;
  specialNeeds: boolean;
}

export type StudentView = 'table' | 'cards';

interface StudentListProps {
  rows: StudentRow[];
  view: StudentView;
  page: number;
  size: number;
  total: number;
  /** `students:edit`. Decides whether the selection can act, not just export. */
  canEdit: boolean;
}

export function StudentList({ rows, view, page, size, total, canEdit }: StudentListProps) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const [deactivating, setDeactivating] = useState(false);
  const [draft, setDraft] = useDeactivationDraft();

  /**
   * The selection, intersected with what is actually on screen.
   *
   * Deriving it rather than clearing it in an effect means changing page or
   * filter cannot leave a count referring to rows nobody can see, and there is
   * no render where the two disagree. It also decides the scope honestly:
   * selection is per page, because that is the set this component was handed.
   */
  const visible = useMemo(() => new Set(rows.map((row) => row.id)), [rows]);
  const selected = useMemo(
    () => rows.filter((row) => ticked.has(row.id)),
    [rows, ticked],
  );

  const allTicked = rows.length > 0 && selected.length === rows.length;
  const someTicked = selected.length > 0 && !allTicked;

  function toggle(id: string) {
    setTicked((current) => {
      const next = new Set([...current].filter((value) => visible.has(value)));
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleAll() {
    setTicked(allTicked ? new Set() : new Set(rows.map((row) => row.id)));
  }

  function setView(next: StudentView) {
    const query = new URLSearchParams(params.toString());
    // Table is the default, so it is expressed by absence rather than by a
    // parameter every shared link would then carry.
    if (next === 'cards') query.set('view', 'cards');
    else query.delete('view');
    startTransition(() => router.push(`?${query.toString()}`));
  }

  /**
   * Taking a selection off the roll.
   *
   * The same three questions the child's own record asks, asked once for the
   * whole selection — a clerk clearing out a class that has left is answering
   * them identically forty times, and asking forty times is how the fortieth
   * gets "asdf". The server re-validates and applies the `promoted = false`
   * rule per row, so a selection holding last year's history changes only the
   * rows it is allowed to.
   */
  function deactivateSelection() {
    const ids = selected.map((row) => row.id);
    startTransition(async () => {
      const result = await setStudentsStatus(ids, 'inactive', draft);
      // `toastResult` reports the failure; the success wording needs the count
      // the server came back with, so it is said here rather than guessed.
      const outcome = toastResult(result);
      if (outcome === undefined) return;

      /*
       * Two sentences that must not be swapped.
       *
       * A future last day takes nobody off the roll today — the sweep does it on
       * the morning after — and saying "40 students marked inactive" for that is
       * a claim the clerk can disprove by refreshing the page. The server
       * reports which of the two it did; this only words it.
       */
      const noun = `student${outcome.updated === 1 ? '' : 's'}`;
      const skipped = `${outcome.updated} of ${ids.length}`;
      toast.success(
        outcome.scheduled
          ? outcome.updated === ids.length
            ? `${outcome.updated} ${noun} stay on the roll until ${formatDate(outcome.effectiveOn)}, then come off automatically.`
            : `${skipped} scheduled to come off the roll on ${formatDate(outcome.effectiveOn)} — the rest are promoted or already inactive.`
          : outcome.updated === ids.length
            ? `${outcome.updated} ${noun} marked inactive.`
            : `${skipped} marked inactive — the rest are promoted records, which are read-only.`,
      );
      setDeactivating(false);
      setDraft((current) => ({ ...current, type: '', reason: '' }));
      setTicked(new Set());
      router.refresh();
    });
  }

  /**
   * The one bulk action that is actually backed.
   *
   * The rows are already here, so the file is built from what the reader is
   * looking at rather than fetched again — see `lib/csv`. Identity cards and
   * letters are deliberately NOT offered here: both are their own screens with
   * their own template pickers and their own print permission, and a button
   * that opens a dialog explaining that is worse than no button.
   */
  function exportSelection() {
    const csv = toCsv(
      ['Admission no', 'Roll no', 'Name', 'Class', 'Section', 'Gender', 'Date of admission', 'Primary contact', 'Contact no.', 'Status'],
      selected.map((row) => [
        row.admissionNo ?? '',
        row.rollNo ?? '',
        row.name,
        row.className ?? '',
        row.section ?? '',
        row.gender ?? '',
        row.admittedOn ? formatDate(row.admittedOn) : '',
        row.contactName ?? '',
        row.contactPhone ?? '',
        row.inactive ? 'Inactive' : 'Active',
      ]),
    );
    downloadCsv(`students-${selected.length}.csv`, csv);
  }

  return (
    <section className="space-y-3">
      {/*
        The toolbar keeps its height whether or not a selection is live. The
        selection controls replace the view label in place rather than adding a
        row, so ticking a box never shoves the list down under the cursor that
        is ticking it.
      */}
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-3">
        {selected.length > 0 ? (
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="solid" className="tabular-nums">
              {selected.length} selected
            </Badge>
            <span className="text-xs text-muted-foreground">
              on this page{total > rows.length && ` of ${total.toLocaleString()}`}
            </span>
            <Button variant="outline" size="sm" className="h-8 gap-1.5" onClick={exportSelection}>
              <Download className="size-3.5" aria-hidden />
              Export CSV
            </Button>
            {canEdit && (
              <Button
                variant="outline"
                size="sm"
                className="h-8 gap-1.5"
                disabled={pending}
                onClick={() => setDeactivating(true)}
              >
                {pending ? (
                  <Loader2 className="size-3.5 animate-spin" aria-hidden />
                ) : (
                  <CircleSlash className="size-3.5" aria-hidden />
                )}
                Mark inactive
              </Button>
            )}
            <Button
              variant="ghost"
              size="sm"
              className="h-8 gap-1.5 text-muted-foreground"
              onClick={() => setTicked(new Set())}
            >
              <X className="size-3.5" aria-hidden />
              Clear
            </Button>
          </div>
        ) : (
          <p className="text-xs text-muted-foreground">
            Tick a row to select students, or switch to cards for photographs.
          </p>
        )}

        <div className="flex items-center gap-1 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-0.5">
          <ViewButton current={view} value="table" icon={Rows3} label="Table" onSelect={setView} />
          <ViewButton current={view} value="cards" icon={LayoutGrid} label="Cards" onSelect={setView} />
        </div>
      </div>

      {view === 'cards' ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3 2xl:grid-cols-4">
          {rows.map((row) => (
            <StudentCard
              key={row.id}
              row={row}
              checked={ticked.has(row.id)}
              onToggle={() => toggle(row.id)}
            />
          ))}
        </div>
      ) : (
        <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <MobileRows rows={rows} ticked={ticked} onToggle={toggle} />
          <TableRows
            rows={rows}
            ticked={ticked}
            onToggle={toggle}
            allTicked={allTicked}
            someTicked={someTicked}
            onToggleAll={toggleAll}
          />
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-border bg-muted/30">
        <UrlPager page={page} size={size} total={total} />
      </div>

      <DeactivateDialog
        open={deactivating}
        onOpenChange={setDeactivating}
        title={`Mark ${selected.length} student${selected.length === 1 ? '' : 's'} inactive`}
        description="They are removed from the active student list, which takes them out of the attendance register, the fee run and the class lists. Nothing already recorded against them is deleted. The same type, reason and date are recorded against each of them."
        draft={draft}
        onDraftChange={setDraft}
        pending={pending}
        onConfirm={deactivateSelection}
        confirmLabel={`Mark ${selected.length} inactive`}
        footNote={
          <p className="rounded-md border border-border bg-muted/40 p-2.5 text-xs text-muted-foreground">
            {selected
              .slice(0, 5)
              .map((row) => row.name)
              .join(', ')}
            {selected.length > 5 && `, and ${selected.length - 5} more`}.
          </p>
        }
      />
    </section>
  );
}

function ViewButton({
  current,
  value,
  icon: Icon,
  label,
  onSelect,
}: {
  current: StudentView;
  value: StudentView;
  icon: typeof Rows3;
  label: string;
  onSelect: (view: StudentView) => void;
}) {
  const active = current === value;
  return (
    <button
      type="button"
      aria-pressed={active}
      onClick={() => onSelect(value)}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-md px-2.5 text-xs font-medium transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        active
          ? 'bg-primary text-primary-foreground'
          : 'text-muted-foreground hover:bg-accent hover:text-foreground',
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {label}
    </button>
  );
}

/** The badges a row carries, in one place so the three views cannot drift. */
function RowMarks({ row, className }: { row: StudentRow; className?: string }) {
  return (
    <span className={cn('flex shrink-0 items-center gap-1', className)}>
      {row.specialNeeds && (
        <Badge variant="info" className="px-1.5 py-0 text-[0.65rem]" title="Recorded as a person with special needs">
          SN
        </Badge>
      )}
      {row.inactive && (
        <Badge variant="secondary" className="px-1.5 py-0 text-[0.65rem]">
          Inactive
        </Badge>
      )}
      {row.promoted && (
        <Badge variant="outline" className="px-1.5 py-0 text-[0.65rem]">
          Promoted
        </Badge>
      )}
    </span>
  );
}

/**
 * One child, as a card.
 *
 * ── Why the photograph band is there even without a photograph ──────────────
 * A school fills photographs in over weeks, so a card view built around a
 * portrait spends its first month as a grid of holes. The band is always the
 * same height and always carries the stage wash and the child's initials, so a
 * roll with four photographs in it still reads as a roll rather than as a
 * failed page — and a photograph, when it lands, changes the picture and not
 * the layout.
 *
 * ── Why the stage is named as well as coloured ──────────────────────────────
 * The tone comes from `STAGE_TONES`, so a stage is the same colour here as on
 * the class screens. But two of the five stages are greens: the brand is
 * emerald and `--success` is grass 21° away, which is far enough apart for a
 * chip beside a label and NOT far enough for two pale washes across a page of
 * cards — Primary and Secondary were indistinguishable side by side. So the
 * colour is a supporting signal and the word is the real one. That is also the
 * accessible arrangement: nothing here is carried by hue alone.
 */
function StudentCard({
  row,
  checked,
  onToggle,
}: {
  row: StudentRow;
  checked: boolean;
  onToggle: () => void;
}) {
  const hoverProps = useHoverPrefetchProps();

  const level = matchClassLevel(row.className ?? '');
  const tone = stageTone(level?.stage);

  return (
    <article
      className={cn(
        'group relative flex overflow-hidden rounded-none border bg-card shadow-xs transition-all',
        'hover:border-primary/40 hover:shadow-md focus-within:border-primary/40',
        checked ? 'border-primary ring-1 ring-primary/30' : 'border-border',
      )}
    >
      {/* The stage, as a full-height rail — a band the eye can group a mixed
          page by without reading a word of it. */}
      <span className={cn('w-1 shrink-0', tone.rail)} aria-hidden />

      <div className="flex min-w-0 flex-1 flex-col">
        <div className={cn('relative flex flex-col items-center gap-2 px-4 pt-4 pb-3', tone.wash)}>
          {/* Above the stretched link below, or ticking a card would open it. */}
          <span className="absolute top-2.5 left-2.5 z-10">
            <Checkbox
              checked={checked}
              onCheckedChange={onToggle}
              className="border-foreground/20 bg-card/90 backdrop-blur-sm"
              aria-label={`Select ${row.name}`}
            />
          </span>
          <RowMarks row={row} className="absolute top-2.5 right-2.5" />

          <Avatar className="size-16 border-2 border-card shadow-sm">
            {row.photoUrl && <AvatarImage src={row.photoUrl} alt="" />}
            <AvatarFallback className="bg-card text-base font-semibold">{row.initials}</AvatarFallback>
          </Avatar>

          <span className="text-[0.65rem] font-semibold tracking-wide text-muted-foreground uppercase">
            {level?.stage ?? 'Unassigned stage'}
          </span>
        </div>

        <div className="flex flex-1 flex-col gap-2 p-3.5">
          <div className="min-w-0">
            <h3 className="truncate font-semibold" title={row.name}>
              {row.name}
            </h3>
            <p className="truncate text-xs text-muted-foreground">
              Adm No: {row.admissionNo ?? '—'}
              {row.rollNo !== null && <span className="tabular-nums"> · Roll {row.rollNo}</span>}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            {row.className ? (
              <Badge variant="outline" className={cn('font-medium', tone.chip)}>
                {row.className}
                {row.section && ` · ${row.section}`}
              </Badge>
            ) : (
              <Badge variant="secondary">No class</Badge>
            )}
            {row.gender && (
              <Badge variant="ghost" className="text-muted-foreground">
                {row.gender}
              </Badge>
            )}
          </div>

          <dl className="mt-auto space-y-0.5 border-t border-border/60 pt-2 text-xs">
            <div className="flex items-baseline justify-between gap-2">
              <dt className="shrink-0 text-muted-foreground">Contact</dt>
              <dd className={cn('truncate text-right', !row.contactName && 'text-muted-foreground italic')}>
                {row.contactName ?? 'Not on record'}
              </dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="shrink-0 text-muted-foreground">Phone</dt>
              <dd className="truncate text-right tabular-nums">{row.contactPhone ?? '—'}</dd>
            </div>
            <div className="flex items-baseline justify-between gap-2">
              <dt className="shrink-0 text-muted-foreground">Admitted</dt>
              <dd className="truncate text-right">{row.admittedOn ? formatDate(row.admittedOn) : '—'}</dd>
            </div>
          </dl>

          {/* Stretched over the card so the whole thing is the target. Drawn at
              z-0, under the checkbox above, which is the only other control. */}
          <Link
            href={row.href}
            {...hoverProps(row.href)}
            className="inline-flex items-center gap-1.5 text-xs font-medium text-primary-strong before:absolute before:inset-0 before:z-0 before:content-[''] focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
          >
            <SquareArrowOutUpRight className="size-3.5" aria-hidden />
            Open record
          </Link>
        </div>
      </div>
    </article>
  );
}

/** Phones: the table is eight columns wide and unreadable at 390px. */
function MobileRows({
  rows,
  ticked,
  onToggle,
}: {
  rows: StudentRow[];
  ticked: ReadonlySet<string>;
  onToggle: (id: string) => void;
}) {
  const hoverProps = useHoverPrefetchProps();

  return (
    <ul className="divide-y divide-border md:hidden">
      {rows.map((row) => (
        <li
          key={row.id}
          className={cn(
            'relative flex items-start gap-3 px-4 py-3.5',
            ticked.has(row.id) && 'bg-primary-subtle/30',
          )}
        >
          <span
            className={cn(
              'absolute inset-y-0 left-0 w-1',
              stageTone(matchClassLevel(row.className ?? '')?.stage).rail,
            )}
            aria-hidden
          />
          {/* Above the stretched link, or ticking a row would open it. */}
          <Checkbox
            checked={ticked.has(row.id)}
            onCheckedChange={() => onToggle(row.id)}
            className="relative z-10 mt-3"
            aria-label={`Select ${row.name}`}
          />
          <Avatar className="size-10 shrink-0">
            {row.photoUrl && <AvatarImage src={row.photoUrl} alt="" />}
            <AvatarFallback className="text-xs">{row.initials}</AvatarFallback>
          </Avatar>
          <div className="min-w-0 flex-1 space-y-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                href={row.href}
                {...hoverProps(row.href)}
                className="font-medium before:absolute before:inset-0 before:z-0 before:content-[''] hover:underline focus-visible:outline-none"
              >
                {row.name}
              </Link>
              <RowMarks row={row} />
            </div>
            <p className="text-xs text-muted-foreground">
              {[row.className, row.section].filter(Boolean).join(' · ') || 'No class'}
              {' · Adm '}
              {row.admissionNo ?? '—'}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {row.contactName ?? 'No contact on record'}
              {row.contactPhone && <span className="tabular-nums"> · {row.contactPhone}</span>}
            </p>
          </div>
        </li>
      ))}
    </ul>
  );
}

function TableRows({
  rows,
  ticked,
  onToggle,
  allTicked,
  someTicked,
  onToggleAll,
}: {
  rows: StudentRow[];
  ticked: ReadonlySet<string>;
  onToggle: (id: string) => void;
  allTicked: boolean;
  someTicked: boolean;
  onToggleAll: () => void;
}) {
  const hoverProps = useHoverPrefetchProps();

  const head = 'px-4 py-3 text-xs font-semibold tracking-wide text-muted-foreground uppercase';

  return (
    <div className="hidden overflow-x-auto md:block">
      <table className="w-full min-w-[66rem] text-sm">
        {/* Fixed widths so the name column takes the slack rather than the four
            one-word columns in the middle. */}
        <colgroup>
          <col className="w-12" />
          <col />
          <col className="w-36" />
          <col className="w-28" />
          <col className="w-24" />
          <col className="w-24" />
          <col className="w-48" />
          <col className="w-40" />
          <col className="w-14" />
        </colgroup>
        <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur-sm">
          <tr className="text-left">
            <th scope="col" className="px-4 py-3">
              <Checkbox
                checked={allTicked ? true : someTicked ? 'indeterminate' : false}
                onCheckedChange={onToggleAll}
                aria-label="Select every student on this page"
              />
            </th>
            <th scope="col" className={head}>Student name</th>
            <th scope="col" className={head}>Date of admission</th>
            <th scope="col" className={head}>Class</th>
            <th scope="col" className={head}>Section</th>
            <th scope="col" className={head}>Gender</th>
            <th scope="col" className={head}>Primary contact</th>
            <th scope="col" className={head}>Contact no.</th>
            <th scope="col" className="px-4 py-3">
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map((row) => {
            const checked = ticked.has(row.id);
            const tone = stageTone(matchClassLevel(row.className ?? '')?.stage);
            return (
              /*
                `relative`, so the stretched link in the name cell below can
                cover the whole row. The row is the target because that is what
                a reader aims at: the open icon at the far end was eight columns
                away from the name they were reading, and only appeared on
                hover, so on a touch screen there was nothing to press at all.
              */
              <tr
                key={row.id}
                className={cn(
                  'group relative cursor-pointer transition-colors focus-within:bg-accent/40',
                  checked ? 'bg-primary-subtle/30' : 'hover:bg-accent/40',
                )}
              >
                {/*
                  The stage, as a rail down the first cell. A table sorted by
                  class is a table where the classes are already together, and
                  the rail is what makes that grouping visible without reading
                  the class column on every row — the same signal the cards
                  carry, so the two views group the page the same way.

                  Drawn as an inner span rather than a border on the cell: a
                  `border-l` on a `<td>` is subject to border-collapse and lands
                  a different width on the first and last rows.
                */}
                {/* Above the stretched link, or ticking a row would open it. */}
                <td className="relative z-10 px-4 py-3">
                  <span
                    className={cn('absolute inset-y-0 left-0 w-1', tone.rail)}
                    aria-hidden
                  />
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => onToggle(row.id)}
                    aria-label={`Select ${row.name}`}
                  />
                </td>
                <td className="px-4 py-3">
                  <div className="flex items-center gap-3">
                    <Avatar className="size-9 shrink-0">
                      {row.photoUrl && <AvatarImage src={row.photoUrl} alt="" />}
                      <AvatarFallback className="text-xs">{row.initials}</AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      {/* The badges sit beside the truncating name rather than
                          inside it — a long name used to clip its own marker
                          off the end of the row. */}
                      <div className="flex min-w-0 items-center gap-1.5">
                        {/*
                          The row's one link, stretched over the whole row by
                          the pseudo-element. It stays an anchor on the name so
                          the keyboard gets one tab stop reading the child's
                          name, and so middle-click and "open in new tab" work
                          — which a click handler on the row would not give.
                        */}
                        <Link
                          href={row.href}
                          {...hoverProps(row.href)}
                          className="truncate font-medium before:absolute before:inset-0 before:z-0 before:content-[''] hover:underline focus-visible:outline-none"
                        >
                          {row.name}
                        </Link>
                        <RowMarks row={row} />
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        Adm No: {row.admissionNo ?? '—'}
                        {row.rollNo !== null && <span className="tabular-nums"> · Roll {row.rollNo}</span>}
                      </p>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3 tabular-nums text-muted-foreground">
                  {row.admittedOn ? formatDate(row.admittedOn) : '—'}
                </td>
                <td className="px-4 py-3">
                  {row.className ? (
                    <Badge variant="outline" className={cn('font-medium', tone.chip)}>
                      {row.className}
                    </Badge>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className="px-4 py-3 text-muted-foreground">{row.section ?? '—'}</td>
                <td className="px-4 py-3 text-muted-foreground">{row.gender ?? '—'}</td>
                <td className="px-4 py-3">
                  <span className={cn('block truncate', !row.contactName && 'text-muted-foreground italic')}>
                    {row.contactName ?? 'Not on record'}
                  </span>
                </td>
                <td className="px-4 py-3 tabular-nums text-muted-foreground">{row.contactPhone ?? '—'}</td>
                <td className="relative z-10 px-4 py-3 text-right">
                  <Link
                    href={row.href}
                    {...hoverProps(row.href)}
                    tabIndex={-1}
                    aria-hidden
                    className="inline-flex size-8 items-center justify-center rounded-md text-muted-foreground opacity-0 transition-all group-hover:opacity-100 focus-visible:opacity-100 hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                  >
                    <SquareArrowOutUpRight className="size-4" aria-hidden />
                    <span className="sr-only">Open {row.name}</span>
                  </Link>
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
