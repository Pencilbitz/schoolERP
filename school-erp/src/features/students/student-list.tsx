'use client';

import { ChevronRight, CircleSlash, Download, LayoutGrid, Loader2, Rows3, SquareArrowOutUpRight, X } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { UrlPager } from '@/components/shared/url-pager';
import { viewSwitchFrame, viewSwitchItem } from '@/components/shared/view-switch';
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
 * The one colour on a row or card is the dot in its class chip: the *stage* of
 * the child's class — Pre-primary through Senior Secondary — in the same five
 * tones the class screens use. It is a small mark beside the class name, not a
 * rail or a wash: on a page of one class a coloured edge on every row is a bar
 * of colour saying nothing.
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

        <div className={viewSwitchFrame}>
          <ViewButton current={view} value="table" icon={Rows3} label="Table" onSelect={setView} />
          <ViewButton current={view} value="cards" icon={LayoutGrid} label="Cards" onSelect={setView} />
        </div>
      </div>

      {view === 'cards' ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-fill-3 2xl:grid-cols-4">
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
        <div className="overflow-hidden border border-paper-border bg-paper rounded-xl shadow-[var(--paper-shadow)]">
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

      <div className="overflow-hidden border border-paper-border bg-paper">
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
      className={viewSwitchItem(active)}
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
 * One child, as a card — laid out like the identity card the school prints.
 *
 * The photograph (or the initials, for the weeks before photographs arrive)
 * sits beside the name instead of in a tinted band above it, so a card with no
 * photograph is not mostly empty colour. The stage rides on the dot in the
 * class chip, the same mark the table uses, and the class is always written
 * beside it — nothing here is carried by colour alone. No coloured edge: the
 * card is paper with a hairline, like every other surface on the page.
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

  const tone = stageTone(matchClassLevel(row.className ?? '')?.stage);

  return (
    <article
      className={cn(
        'group relative flex flex-col border shadow-[var(--paper-shadow)] transition-[border-color,box-shadow,background-color]',
        'hover:border-primary/40 hover:shadow-md focus-within:border-primary/40',
        checked
          ? 'border-primary bg-[color:color-mix(in_oklab,var(--primary-subtle)_45%,var(--paper))] ring-1 ring-primary/25'
          : 'border-paper-border bg-paper',
      )}
    >
      <div className="flex items-start gap-3.5 p-4">
        <Avatar className="size-14 shrink-0 ring-1 ring-paper-border">
          {row.photoUrl && <AvatarImage src={row.photoUrl} alt="" />}
          <AvatarFallback className="bg-primary-subtle text-base font-semibold text-primary-strong">
            {row.initials}
          </AvatarFallback>
        </Avatar>

        <div className="min-w-0 flex-1 space-y-1.5">
          <div className="flex items-start gap-2">
            <h3 className="min-w-0 flex-1 truncate pt-0.5 font-semibold text-foreground" title={row.name}>
              {row.name}
            </h3>
            {/* Above the stretched link below, or ticking a card would open it. */}
            <Checkbox
              checked={checked}
              onCheckedChange={onToggle}
              className="relative z-10 mt-0.5"
              aria-label={`Select ${row.name}`}
            />
          </div>
          <p className="truncate text-xs text-muted-foreground">
            Adm No {row.admissionNo ?? '—'}
            {row.rollNo !== null && <span className="tabular-nums"> · Roll {row.rollNo}</span>}
          </p>
          <div className="flex flex-wrap items-center gap-1.5">
            {row.className ? (
              <Badge variant="outline" className="gap-1.5 bg-paper font-medium text-foreground">
                <span className={cn('size-1.5 shrink-0 rounded-full', tone.dot)} aria-hidden />
                {row.className}
                {row.section && ` · ${row.section}`}
              </Badge>
            ) : (
              <Badge variant="secondary">No class</Badge>
            )}
            {row.gender && <span className="text-xs text-muted-foreground">{row.gender}</span>}
            <RowMarks row={row} />
          </div>
        </div>
      </div>

      <dl className="mx-4 grid grid-cols-2 gap-x-4 border-t border-border/70 py-3 text-xs">
        <div className="min-w-0">
          <dt className="text-[0.6875rem] text-muted-foreground">Primary contact</dt>
          <dd
            className={cn('truncate font-medium', !row.contactName && 'font-normal text-muted-foreground italic')}
            title={row.contactName ?? undefined}
          >
            {row.contactName ?? 'Not on record'}
          </dd>
        </div>
        <div className="min-w-0 text-right">
          <dt className="text-[0.6875rem] text-muted-foreground">Phone</dt>
          <dd className="truncate font-medium tabular-nums">{row.contactPhone ?? '—'}</dd>
        </div>
      </dl>

      <div className="mt-auto flex items-center justify-between gap-3 border-t border-paper-border bg-gold-wash px-4 py-2.5">
        <span className="truncate text-xs text-muted-foreground">
          Admitted {row.admittedOn ? formatDate(row.admittedOn) : '—'}
        </span>
        {/* Stretched over the card so the whole thing is the target. Drawn at
            z-0, under the checkbox above, which is the only other control. */}
        <Link
          href={row.href}
          {...hoverProps(row.href)}
          className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold text-primary-strong before:absolute before:inset-0 before:z-0 before:content-[''] group-hover:underline focus-visible:underline focus-visible:outline-none"
        >
          Open record
          <ChevronRight className="size-3.5 transition-transform group-hover:translate-x-0.5" aria-hidden />
        </Link>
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
            ticked.has(row.id) && 'bg-primary-subtle/50',
          )}
        >
          {/* Above the stretched link, or ticking a row would open it. */}
          <Checkbox
            checked={ticked.has(row.id)}
            onCheckedChange={() => onToggle(row.id)}
            className="relative z-10 mt-3"
            aria-label={`Select ${row.name}`}
          />
          <Avatar className="size-10 shrink-0 ring-1 ring-paper-border">
            {row.photoUrl && <AvatarImage src={row.photoUrl} alt="" />}
            <AvatarFallback className="bg-primary-subtle text-xs font-semibold text-primary-strong">{row.initials}</AvatarFallback>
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

/**
 * The roll as a ledger.
 *
 * ── Why the first two columns stay put ──────────────────────────────────────
 * The table is wider than a laptop's content area, so the reader scrolls it
 * sideways to reach the contact columns — and the moment they do, they lose
 * the name the phone number belongs to. The tick and the name are pinned
 * instead, so every column is read against the child it is about. The pinned
 * cells carry an opaque copy of the row's ground (`--row`), or the columns
 * sliding under them would show through. No rule or shadow marks their edge.
 *
 * ── Why the table is `border-separate` ──────────────────────────────────────
 * Collapsed borders belong to the table, not the cell, so a pinned cell loses
 * its hairline as soon as it moves. Separate borders with no spacing draw the
 * same rules and keep them on the cell.
 *
 * ── Why the row has no coloured edge ────────────────────────────────────────
 * The stage now rides on a dot in the class chip. A rail down every row was a
 * second colour signal for the same fact, and on a page of one class it was a
 * solid bar of colour saying nothing.
 */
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

  const head =
    'h-11 border-b-2 border-gold px-4 text-left align-middle text-[0.78125rem] font-semibold whitespace-nowrap text-primary-strong';
  const cell = 'border-b border-border/70 px-4 py-3 align-middle whitespace-nowrap';
  const pinTick = 'sticky left-0 w-12 min-w-12 pr-0';
  // No rule and no shadow beside the pinned name: the columns simply slide
  // under its opaque ground.
  const pinName = 'sticky left-12 min-w-60';

  return (
    <div className="hidden overflow-x-auto overscroll-x-contain md:block">
      <table className="w-full min-w-[70rem] border-separate border-spacing-0 text-sm">
        {/* Fixed widths so the name column takes the slack rather than the four
            one-word columns in the middle. */}
        <colgroup>
          <col className="w-12" />
          <col />
          <col className="w-36" />
          <col className="w-32" />
          <col className="w-24" />
          <col className="w-24" />
          <col className="w-48" />
          <col className="w-40" />
          <col className="w-14" />
        </colgroup>
        <thead className="bg-gold-wash">
          <tr>
            <th scope="col" className={cn(head, pinTick, 'z-[3] bg-gold-wash')}>
              <Checkbox
                checked={allTicked ? true : someTicked ? 'indeterminate' : false}
                onCheckedChange={onToggleAll}
                aria-label="Select every student on this page"
                className="translate-y-[2px]"
              />
            </th>
            <th scope="col" className={cn(head, pinName, 'z-[3] bg-gold-wash')}>
              Student name
            </th>
            <th scope="col" className={head}>Date of admission</th>
            <th scope="col" className={head}>Class</th>
            <th scope="col" className={head}>Section</th>
            <th scope="col" className={head}>Gender</th>
            <th scope="col" className={head}>Primary contact</th>
            <th scope="col" className={head}>Contact no.</th>
            <th scope="col" className={head}>
              <span className="sr-only">Open</span>
            </th>
          </tr>
        </thead>
        <tbody className="[&>tr:last-child>td]:border-b-0">
          {rows.map((row) => {
            const checked = ticked.has(row.id);
            const tone = stageTone(matchClassLevel(row.className ?? '')?.stage);
            /*
              The row's ground, as a variable the pinned cells repeat. Every
              value is opaque — a translucent wash on a pinned cell lets the
              scrolled columns show through it.
            */
            const ground = 'bg-[color:var(--row)] transition-colors duration-150';
            return (
              /*
                `relative`, so the stretched link in the last cell can cover the
                whole row. The row is the target because that is what a reader
                aims at. The two pinned cells sit above that cover: the tick
                keeps its own click, and the name carries the row's real link.
              */
              <tr
                key={row.id}
                className={cn(
                  'group relative cursor-pointer',
                  ground,
                  checked
                    ? '[--row:color-mix(in_oklab,var(--primary-subtle)_55%,var(--paper))]'
                    : '[--row:var(--paper)] focus-within:[--row:var(--surface)] hover:[--row:var(--surface)]',
                )}
              >
                <td className={cn(cell, pinTick, ground, 'z-[2]')}>
                  <Checkbox
                    checked={checked}
                    onCheckedChange={() => onToggle(row.id)}
                    aria-label={`Select ${row.name}`}
                    className="translate-y-[2px]"
                  />
                </td>
                <td className={cn(cell, pinName, ground, 'z-[2]')}>
                  <div className="flex items-center gap-3">
                    <Avatar className="size-9 shrink-0 ring-1 ring-paper-border">
                      {row.photoUrl && <AvatarImage src={row.photoUrl} alt="" />}
                      <AvatarFallback className="bg-primary-subtle text-xs font-semibold text-primary-strong">
                        {row.initials}
                      </AvatarFallback>
                    </Avatar>
                    <div className="min-w-0">
                      {/* The badges sit beside the truncating name rather than
                          inside it — a long name used to clip its own marker
                          off the end of the row. */}
                      <div className="flex min-w-0 items-center gap-1.5">
                        {/*
                          The row's one real link. It stays an anchor on the
                          name so the keyboard gets one tab stop reading the
                          child's name, and so middle-click and "open in new
                          tab" work — which a click handler on the row would
                          not give. Stretched over this (pinned) cell.
                        */}
                        <Link
                          href={row.href}
                          {...hoverProps(row.href)}
                          className="max-w-[16rem] truncate font-semibold text-foreground before:absolute before:inset-0 before:z-0 before:content-[''] hover:underline focus-visible:underline focus-visible:outline-none"
                        >
                          {row.name}
                        </Link>
                        <RowMarks row={row} />
                      </div>
                      <p className="truncate text-xs text-muted-foreground">
                        Adm No {row.admissionNo ?? '—'}
                        {row.rollNo !== null && <span className="tabular-nums"> · Roll {row.rollNo}</span>}
                      </p>
                    </div>
                  </div>
                </td>
                <td className={cn(cell, 'tabular-nums text-muted-foreground')}>
                  {row.admittedOn ? formatDate(row.admittedOn) : '—'}
                </td>
                <td className={cell}>
                  {row.className ? (
                    <Badge variant="outline" className="gap-1.5 bg-paper font-medium text-foreground">
                      <span className={cn('size-1.5 shrink-0 rounded-full', tone.dot)} aria-hidden />
                      {row.className}
                    </Badge>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td className={cn(cell, 'text-muted-foreground')}>{row.section ?? '—'}</td>
                <td className={cn(cell, 'text-muted-foreground')}>{row.gender ?? '—'}</td>
                <td className={cell}>
                  <span
                    className={cn(
                      'block max-w-[12rem] truncate',
                      !row.contactName && 'text-muted-foreground italic',
                    )}
                    title={row.contactName ?? undefined}
                  >
                    {row.contactName ?? 'Not on record'}
                  </span>
                </td>
                <td className={cn(cell, 'tabular-nums text-muted-foreground')}>{row.contactPhone ?? '—'}</td>
                <td className={cn(cell, 'pr-3 text-right')}>
                  {/*
                    Covers the whole row (its `::before` is positioned against
                    the `<tr>`), so a click anywhere off the pinned cells opens
                    the record. Hidden from the keyboard and screen readers: the
                    name above is the same link and the one they should land on.
                  */}
                  <Link
                    href={row.href}
                    {...hoverProps(row.href)}
                    tabIndex={-1}
                    aria-hidden
                    className="inline-flex size-8 items-center justify-center text-muted-foreground opacity-0 transition-opacity before:absolute before:inset-0 before:z-0 before:content-[''] group-hover:text-primary-strong group-hover:opacity-100"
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
