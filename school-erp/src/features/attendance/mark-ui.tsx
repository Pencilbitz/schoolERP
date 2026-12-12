'use client';

import { useQuery } from '@tanstack/react-query';
import {
  CalendarClock,
  CalendarDays,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  CircleCheck,
  Hourglass,
  Loader2,
  Settings2,
  type AppIcon,
} from '@/components/icon-set';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
import { Calendar, type DayMarker } from '@/components/ui/calendar';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import type { CustomStatus } from '@/features/attendance/status-types';
import { formatDate, initials } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The shared vocabulary of the marking screen.
 *
 * Both registers on `/attendance` — the children's and the staffroom's — are
 * the same job done to different people, and they used to look like two
 * unrelated products: one a stack of list rows with four buttons each, the
 * other a data table behind a kebab menu. A teacher who marks 6-B at nine and
 * the staffroom at ten should not have to learn the screen twice, so the
 * colours, the chips, the counters and the leave rail live here and are used by
 * both.
 *
 * Nothing in this file talks to the server or knows which register it is
 * drawing — that is what lets the two panels share it without either one
 * growing a flag for the other's behaviour.
 */

export type MarkTone = 'present' | 'absent' | 'late' | 'leave' | 'holiday' | 'unmarked';

interface ToneStyle {
  label: string;
  /** The single letter the monthly register prints. */
  short: string;
  /** At rest: a badge, an unchosen segment, a chip in the quick grid. */
  chip: string;
  /** Chosen: the one segment of a control that is currently true. */
  solid: string;
  /** The colour on its own, for a counter's leading dot. */
  dot: string;
  /** A person's tile in the quick grid: white, with a status bar down its left edge. */
  tile: string;
  /** The status word under a person's name in the quick grid. */
  ink: string;
}

/**
 * Absent is the only status drawn in a solid fill at rest, and the only tile
 * in the quick grid with a tinted ground.
 *
 * On a marked register almost every chip says present, so a grid where present
 * shouts is a grid of noise. The thing a teacher scans for — and the thing a
 * parent will be phoned about — is the handful that do not, so absence gets the
 * weight and everything else stays quiet.
 */
export const MARK_TONE: Record<MarkTone, ToneStyle> = {
  present: {
    label: 'Present',
    short: 'P',
    chip: 'border-success/25 bg-success-subtle/50 text-success-strong',
    solid: 'border-success bg-success text-success-foreground',
    dot: 'bg-success',
    tile: 'border-border border-l-success bg-card',
    ink: 'text-success-strong',
  },
  absent: {
    label: 'Absent',
    short: 'A',
    chip: 'border-destructive bg-destructive text-destructive-foreground',
    solid: 'border-destructive bg-destructive text-destructive-foreground',
    dot: 'bg-destructive',
    tile: 'border-destructive/30 border-l-destructive bg-destructive-subtle',
    ink: 'text-destructive',
  },
  late: {
    label: 'Late',
    short: 'L',
    chip: 'border-warning/40 bg-warning-subtle text-warning-foreground',
    solid: 'border-warning bg-warning text-warning-foreground',
    dot: 'bg-warning',
    tile: 'border-border border-l-warning bg-card',
    ink: 'text-warning-strong',
  },
  leave: {
    label: 'Leave',
    short: 'Lv',
    chip: 'border-info/30 bg-info-subtle text-info-strong',
    solid: 'border-info bg-info text-info-foreground',
    dot: 'bg-info',
    tile: 'border-border border-l-info bg-card',
    ink: 'text-info-strong',
  },
  holiday: {
    label: 'Holiday',
    short: 'H',
    chip: 'border-border bg-muted text-muted-foreground',
    solid: 'border-foreground/40 bg-foreground/80 text-background',
    dot: 'bg-border',
    tile: 'border-border border-l-foreground/30 bg-muted/60',
    ink: 'text-muted-foreground',
  },
  unmarked: {
    label: 'No record',
    short: '·',
    chip: 'border-dashed border-border bg-transparent text-muted-foreground',
    solid: 'border-border bg-muted text-foreground',
    dot: 'bg-muted-foreground/40',
    tile: 'border-dashed border-border border-l-muted-foreground/40 bg-card',
    ink: 'text-muted-foreground',
  },
};

/* -------------------------------------------------------------------------- */
/* The counter strip                                                          */
/* -------------------------------------------------------------------------- */

/**
 * A count that is also the filter for it.
 *
 * The number and "show me those" were two controls in the old screen — a badge
 * that said 4 absent and, somewhere else, no way to see which four. Clicking
 * the count is the obvious gesture and it was doing nothing, so it now does the
 * thing everybody was already trying.
 */
export function CountPill({
  tone,
  label,
  value,
  active = false,
  onClick,
}: {
  tone: MarkTone;
  label: string;
  value: number;
  active?: boolean;
  onClick?: () => void;
}) {
  const style = MARK_TONE[tone];
  const content = (
    <>
      <span className={cn('size-2 shrink-0 rounded-full', style.dot)} aria-hidden />
      <span className="truncate">{label}</span>
      <span className="ml-auto text-sm font-semibold tabular-nums">{value}</span>
    </>
  );

  if (!onClick) {
    return (
      <div className="flex items-center gap-2 border border-card-border bg-card px-3 py-2 text-xs font-medium text-muted-foreground">
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'flex items-center gap-2 border px-3 py-2 text-xs font-medium transition-[background-color,border-color,box-shadow]',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        active
          ? 'border-primary bg-primary-subtle text-primary-subtle-foreground shadow-[inset_0_-2px_0_0_var(--primary)]'
          : 'border-border bg-card text-muted-foreground hover:border-primary/40 hover:text-foreground',
      )}
    >
      {content}
    </button>
  );
}

/* -------------------------------------------------------------------------- */
/* The quick grid                                                             */
/* -------------------------------------------------------------------------- */

/**
 * One person as a tappable tile.
 *
 * Quick mode exists because the list is the wrong shape for the job it is used
 * for. A register is filled in from a room where nearly everybody is present,
 * so the work is naming the two or three who are not — and the list makes you
 * pass over sixty rows of four buttons to do it. Here every tile is already
 * present, and marking the day is tapping the ones who are not.
 */
export function PersonChip({
  name,
  meta,
  photoUrl,
  tone,
  statusLabel,
  badge,
  disabled,
  onClick,
}: {
  name: string;
  /** Roll number, admission number, employee number — whatever tells two apart. */
  meta: string | null;
  /** The photograph, when the school holds one. Initials stand in when it does not. */
  photoUrl?: string | null;
  tone: MarkTone;
  /** Overrides the tone's own word, for "Present · stated" and the like. */
  statusLabel?: string;
  badge?: ReactNode;
  disabled?: boolean;
  onClick?: () => void;
}) {
  const style = MARK_TONE[tone];

  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      aria-label={`${name} — ${statusLabel ?? style.label}`}
      className={cn(
        'group flex min-h-[3.75rem] items-center gap-2.5 rounded-none border border-l-[3px] px-2.5 py-2 text-left text-foreground transition-[background-color,border-color,box-shadow]',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        style.tile,
        disabled
          ? 'cursor-not-allowed opacity-70'
          : 'hover:shadow-[var(--card-shadow-hover)] active:scale-[0.98]',
      )}
    >
      {/*
        The face first, then the name. A register is read by somebody matching
        people to a room, and the photograph is the fastest key there is — a
        supply teacher who has never met 6-B can work a grid of faces and cannot
        work a grid of names. The ring is drawn in the tile's own status colour,
        so a tapped absentee is legible from the picture alone.
      */}
      <Avatar
        className={cn(
          'size-9 shrink-0 ring-2 ring-offset-1 ring-offset-transparent transition-colors',
          tone === 'absent' ? 'ring-destructive/40' : 'ring-border',
        )}
      >
        {photoUrl && <AvatarImage src={photoUrl} alt="" />}
        <AvatarFallback className="bg-muted text-[0.7rem] font-semibold">
          {initials(name)}
        </AvatarFallback>
      </Avatar>

      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex w-full items-center gap-1.5">
          <span className="truncate text-sm leading-tight font-medium">{name}</span>
          {badge}
        </span>
        <span className="flex w-full items-center gap-1.5 text-[0.7rem] leading-tight">
          {meta && <span className="truncate text-muted-foreground tabular-nums">{meta}</span>}
          {meta && <span className="text-muted-foreground" aria-hidden>·</span>}
          <span className={cn('truncate font-medium', style.ink)}>{statusLabel ?? style.label}</span>
        </span>
      </span>
    </button>
  );
}

/** A face beside a name in the detailed list, at list-row scale. */
export function PersonAvatar({
  name,
  photoUrl,
  className,
}: {
  name: string;
  photoUrl?: string | null;
  className?: string;
}) {
  return (
    <Avatar className={cn('size-9 shrink-0', className)}>
      {photoUrl && <AvatarImage src={photoUrl} alt="" />}
      <AvatarFallback className="text-[0.7rem] font-semibold">{initials(name)}</AvatarFallback>
    </Avatar>
  );
}

/* -------------------------------------------------------------------------- */
/* The leave rail                                                             */
/* -------------------------------------------------------------------------- */

export interface LeaveNote {
  id: string;
  person: string;
  /** "Class 6 · B", or a department. Whatever places the person. */
  meta: string | null;
  status: 'pending' | 'approved';
  leaveType: string;
  startDate: string;
  endDate: string;
  reason: string | null;
}

/** "Today only", or "12 Aug – 15 Aug" when the leave spans more than the day. */
function span(note: LeaveNote): string {
  if (note.startDate === note.endDate) return formatDate(note.startDate, 'd MMM');
  return `${formatDate(note.startDate, 'd MMM')} – ${formatDate(note.endDate, 'd MMM')}`;
}

function LeaveCard({ note }: { note: LeaveNote }) {
  const approved = note.status === 'approved';
  return (
    <li
      className={cn(
        'rounded-lg border px-3 py-2.5',
        approved ? 'border-info/30 bg-info-subtle/40' : 'border-warning/30 bg-warning-subtle/30',
      )}
    >
      <p className="flex items-start justify-between gap-2">
        <span className="min-w-0 truncate text-sm font-medium text-foreground">{note.person}</span>
        <span
          className={cn(
            'shrink-0 rounded px-1.5 py-0.5 text-[0.65rem] font-medium',
            approved ? 'bg-info/15 text-info-strong' : 'bg-warning/20 text-warning-foreground',
          )}
        >
          {approved ? 'Approved' : 'Pending'}
        </span>
      </p>
      <p className="mt-0.5 truncate text-xs text-muted-foreground">
        {[note.meta, note.leaveType].filter(Boolean).join(' · ')}
      </p>
      <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
        <CalendarClock className="size-3.5 shrink-0" aria-hidden />
        {span(note)}
      </p>
      {note.reason && (
        <p className="mt-1.5 line-clamp-2 text-xs text-muted-foreground italic">“{note.reason}”</p>
      )}
    </li>
  );
}

/**
 * Who told the school they would be away, beside the register that is about to
 * record it.
 *
 * The two facts lived in different modules and were needed in the same minute:
 * a teacher marking an empty seat had no way to know a parent applied for
 * leave last Thursday and somebody approved it. Marking that child absent is
 * not merely untidy — it undoes a decision the school already made, and the
 * office finds out when the parent rings.
 *
 * Pending is shown as well as approved, and kept visually distinct, because a
 * request nobody has answered is exactly the one worth noticing while the
 * person's seat is in front of you.
 */
export function LeaveRail({
  notes,
  emptyHint,
  href,
  icon: Icon = Hourglass,
}: {
  notes: LeaveNote[];
  emptyHint: string;
  /** Where the full queue lives, when the reader wants to act on one. */
  href?: string;
  icon?: AppIcon;
}) {
  const approved = notes.filter((note) => note.status === 'approved');
  const pending = notes.filter((note) => note.status === 'pending');

  return (
    <div className="rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
      <div className="flex items-center gap-2 border-b border-border px-3.5 py-3">
        <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        <h2 className="text-sm font-semibold">Leave for this day</h2>
        {notes.length > 0 && (
          <span className="ml-auto rounded bg-muted px-1.5 py-0.5 text-xs font-medium tabular-nums text-muted-foreground">
            {notes.length}
          </span>
        )}
      </div>

      {notes.length === 0 ? (
        <p className="flex items-start gap-2 px-3.5 py-4 text-xs text-muted-foreground">
          <CircleCheck className="mt-px size-4 shrink-0 opacity-60" aria-hidden />
          {emptyHint}
        </p>
      ) : (
        <div className="max-h-[28rem] space-y-4 overflow-y-auto p-3">
          {approved.length > 0 && (
            <section className="space-y-2">
              <h3 className="eyebrow">Approved — away today</h3>
              <ul className="space-y-2">
                {approved.map((note) => (
                  <LeaveCard key={note.id} note={note} />
                ))}
              </ul>
            </section>
          )}

          {pending.length > 0 && (
            <section className="space-y-2">
              <h3 className="eyebrow">Applied, not yet decided</h3>
              <ul className="space-y-2">
                {pending.map((note) => (
                  <LeaveCard key={note.id} note={note} />
                ))}
              </ul>
            </section>
          )}
        </div>
      )}

      {href && (
        <div className="border-t border-border px-3.5 py-2.5">
          <a href={href} className="text-xs font-medium text-primary-strong hover:underline">
            Open the leave queue →
          </a>
        </div>
      )}
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Small shared chrome                                                        */
/* -------------------------------------------------------------------------- */

/** The two-column frame both panels use: the roll, and the leave rail beside it. */
export function MarkLayout({ children, aside }: { children: ReactNode; aside: ReactNode }) {
  return (
    <div className="grid items-start gap-4 xl:grid-cols-[minmax(0,1fr)_20rem]">
      <div className="min-w-0 space-y-4">{children}</div>
      {/*
        Sticky on a wide screen and simply last on a narrow one. The rail is
        reference material for the work in the left column, so it should stay
        put while that column scrolls — but stacking it above a sixty-child
        roll on a phone would put a teacher three swipes from the register.
      */}
      <aside className="xl:sticky xl:top-4">{aside}</aside>
    </div>
  );
}

/** A toolbar row that survives a narrow screen without becoming a stack of buttons. */
export function ActionBar({ left, right }: { left: ReactNode; right: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2.5">
      <div className="flex min-w-0 flex-wrap items-center gap-2">{left}</div>
      <div className="flex flex-wrap items-center gap-2">{right}</div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The choices a mark can take — built in, and the school's own (0627)         */
/* -------------------------------------------------------------------------- */

/**
 * One thing a person's day can be set to.
 *
 * A built-in status is itself; one of the school's own statuses is a name on
 * top of the built-in one it counts as. Both registers hold a mark as this
 * pair, so "On Duty" and "Present" stay two different choices on screen while
 * remaining the same `present` to every report.
 */
export interface MarkOption {
  /** Unique across the list: the built-in status, or the custom status's id. */
  key: string;
  /** What it counts as — the value written to `status`, and the colour it wears. */
  status: string;
  /** The school's own status, or null for a built-in one. */
  typeId: string | null;
  label: string;
  /** The short code a custom status prints. */
  code?: string;
  /** Said on hover: what a custom status means and what it counts as. */
  hint?: string;
}

/** The built-in statuses first, then the school's own that are still offered. */
export function markOptions(builtIn: readonly string[], custom: CustomStatus[]): MarkOption[] {
  return [
    ...builtIn.map((status) => ({
      key: status,
      status,
      typeId: null,
      label: MARK_TONE[status as MarkTone]?.label ?? status,
    })),
    ...custom
      .filter((type) => type.isActive)
      .map((type) => customOption(type)),
  ];
}

export function customOption(type: CustomStatus): MarkOption {
  const countsAs = MARK_TONE[type.countsAs as MarkTone]?.label ?? type.countsAs;
  // A half day says so (0630) — the one thing about it the colour cannot.
  const share =
    type.attendanceValue > 0 && type.attendanceValue < 1
      ? ` · ${Math.round(type.attendanceValue * 100)}% of a day`
      : '';
  return {
    key: type.id,
    status: type.countsAs,
    typeId: type.id,
    label: type.name,
    code: type.code,
    hint: [type.description, `Counts as ${countsAs.toLowerCase()}${share}`]
      .filter(Boolean)
      .join(' · '),
  };
}

/**
 * One segment of a row's status control. The row draws the segments inside
 * `STATUS_TRACK`, so together they read as one segmented control.
 */
export const STATUS_TRACK =
  'flex flex-wrap justify-end gap-0.5 rounded-lg border border-border bg-surface p-0.5';

/** One segment of a row's status control. */
export function StatusChoice({
  option,
  active,
  disabled,
  onSelect,
}: {
  option: MarkOption;
  active: boolean;
  disabled?: boolean;
  onSelect: () => void;
}) {
  const tone = MARK_TONE[option.status as MarkTone] ?? MARK_TONE.unmarked;
  return (
    <button
      type="button"
      role="radio"
      aria-checked={active}
      disabled={disabled}
      onClick={onSelect}
      title={option.hint}
      className={cn(
        'rounded-md border px-2.5 py-1 text-xs font-medium transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        active
          ? cn(tone.solid, 'shadow-sm')
          : 'border-transparent text-muted-foreground hover:bg-card hover:text-foreground',
        // The school's own statuses are told apart from the built-in ones at
        // rest by a dashed edge — the same row, a different kind of answer.
        !active && option.typeId && 'border-dashed border-border',
        disabled && 'cursor-not-allowed opacity-70',
      )}
    >
      {option.label}
    </button>
  );
}

/**
 * "Mark all present", and every other status one click further.
 *
 * Present stays the button itself because it is the answer to nearly every
 * morning. The menu beside it holds the rest — absent for a class that went on
 * a trip without telling anybody, On Duty for the whole team at a meet — and
 * applies to whoever the filter is showing, so filtering to one section, or to
 * the absentees, and then marking them all is an honest act on those people
 * only.
 */
export function MarkAllMenu({
  options,
  count,
  onMark,
  settingsHref,
  disabled,
}: {
  options: MarkOption[];
  /** How many people the click will touch — the filtered roll. */
  count: number;
  onMark: (option: MarkOption) => void;
  /** Where the school adds its own statuses, when this person may. */
  settingsHref?: string;
  disabled?: boolean;
}) {
  const present = options.find((option) => option.key === 'present');
  const builtIn = options.filter((option) => !option.typeId);
  const custom = options.filter((option) => option.typeId);

  return (
    <div className="inline-flex">
      <Button
        size="sm"
        variant="outline"
        className="rounded-r-none"
        disabled={disabled || !present || count === 0}
        onClick={() => present && onMark(present)}
      >
        Mark all present
      </Button>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            size="sm"
            variant="outline"
            className="-ml-px rounded-l-none px-2"
            disabled={disabled || count === 0}
            aria-label="Mark everyone shown as another status"
          >
            <ChevronDown className="size-4" aria-hidden />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="w-60">
          <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
            Mark all {count} shown as
          </DropdownMenuLabel>
          {builtIn.map((option) => (
            <MarkAllItem key={option.key} option={option} onMark={onMark} />
          ))}
          {custom.length > 0 && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuLabel className="text-xs font-medium text-muted-foreground">
                Your school&rsquo;s statuses
              </DropdownMenuLabel>
              {custom.map((option) => (
                <MarkAllItem key={option.key} option={option} onMark={onMark} />
              ))}
            </>
          )}
          {settingsHref && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem asChild>
                <Link href={settingsHref} className="text-xs text-muted-foreground">
                  <Settings2 className="size-3.5" aria-hidden />
                  {custom.length > 0 ? 'Manage statuses' : 'Add your own statuses'}
                </Link>
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}

function MarkAllItem({
  option,
  onMark,
}: {
  option: MarkOption;
  onMark: (option: MarkOption) => void;
}) {
  const tone = MARK_TONE[option.status as MarkTone] ?? MARK_TONE.unmarked;
  return (
    <DropdownMenuItem onSelect={() => onMark(option)} title={option.hint}>
      <span className={cn('size-2 shrink-0 rounded-full', tone.dot)} aria-hidden />
      <span className="truncate">{option.label}</span>
      {option.code && (
        <span className="ml-auto text-[0.65rem] font-semibold text-muted-foreground">
          {option.code}
        </span>
      )}
    </DropdownMenuItem>
  );
}

/* -------------------------------------------------------------------------- */
/* The day picker                                                             */
/* -------------------------------------------------------------------------- */

/** One day of a month as the picker paints it. */
export interface DayMark {
  date: string;
  marked: number;
  absent: number;
  leave: number;
}

export interface MonthMarks {
  month: string;
  /** The roll the counts are measured against, so "12 of 40" can be told from "40 of 40". */
  roll: number;
  days: DayMark[];
}

/** Shifts an ISO date by whole days without ever touching a local timezone. */
export function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, day + days)).toISOString().slice(0, 10);
}

function isoOf(date: Date): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(
    date.getDate(),
  ).padStart(2, '0')}`;
}

function Legend({ dot, label }: { dot: string; label: string }) {
  return (
    <span className="flex items-center gap-1.5">
      <span className={cn('size-1.5 rounded-full', dot)} aria-hidden />
      {label}
    </span>
  );
}

/**
 * Pick a day, and see which days are already done.
 *
 * ── Why the calendar carries the answer and not just the date ──────────────
 * The question a register cannot answer about itself is what it is missing.
 * Somebody back from three days away has no way to know which of them a
 * colleague covered; the old control was a bare date field, so finding out
 * meant typing each date in turn and reading the roll. A month of dots answers
 * it before the popover is even closed.
 *
 * Three states, because two would lie. A day where twelve of forty children
 * have rows is not a marked day — it is a register somebody abandoned, or a
 * handful of biometric punches with nobody having answered for the rest — and
 * calling it done is how it stays undone.
 *
 * The month is fetched only while the popover is open, and re-fetched as the
 * user pages, so a screen nobody opens the calendar on costs nothing.
 */
export function DayPicker({
  date,
  onChange,
  today,
  loadMonth,
  queryKey,
  label = 'Day being marked',
}: {
  date: string;
  onChange: (next: string) => void;
  /** The school's today. Future days are refused — you cannot mark tomorrow. */
  today: string;
  /** Returns what is already marked in a month, for the register in view. */
  loadMonth: (month: string) => Promise<MonthMarks | null>;
  /** Whatever makes this register distinct — class and section, or 'staff'. */
  queryKey: string;
  label?: string;
}) {
  const [open, setOpen] = useState(false);
  const [month, setMonth] = useState(() => date.slice(0, 7));

  // Re-seeded from the date whenever the popover is opened, so it never opens
  // on a month the user paged to three selections ago.
  function openChange(next: boolean) {
    if (next) setMonth(date.slice(0, 7));
    setOpen(next);
  }

  const marks = useQuery({
    queryKey: ['attendance-month-marks', queryKey, month],
    enabled: open,
    queryFn: () => loadMonth(month),
  });

  const byDate = new Map((marks.data?.days ?? []).map((day) => [day.date, day]));
  const roll = marks.data?.roll ?? 0;

  function markerFor(day: Date): DayMarker | null {
    const iso = isoOf(day);
    if (iso > today) return null;

    const found = byDate.get(iso);
    if (!found) {
      return {
        dot: 'bg-muted-foreground/30',
        label: 'Not marked',
      };
    }

    const complete = roll === 0 || found.marked >= roll;
    return {
      dot: complete ? 'bg-success' : 'bg-warning',
      className: complete ? undefined : 'font-semibold',
      label: complete
        ? `Marked · ${found.absent} absent, ${found.leave} on leave`
        : `Partly marked — ${found.marked} of ${roll}`,
    };
  }

  return (
    <div className="space-y-2">
      <span className="flex items-center gap-1.5 text-sm leading-none font-medium">
        <CalendarDays className="size-3.5 text-muted-foreground" aria-hidden />
        {label}
      </span>

      {/*
        Arrows either side of the field: a register is corrected by walking
        back a day at a time far more often than it is jumped to a date, and on
        a phone a native date input is a modal to open, scroll and dismiss for
        what should be one tap.
      */}
      <div className="flex items-center gap-1">
        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-9 shrink-0"
          onClick={() => onChange(shiftDate(date, -1))}
          aria-label="Previous day"
        >
          <ChevronLeft className="size-4" aria-hidden />
        </Button>

        <Popover open={open} onOpenChange={openChange}>
          <PopoverTrigger asChild>
            <Button
              type="button"
              variant="outline"
              className="h-9 min-w-[10.5rem] flex-1 justify-start gap-2 font-normal"
            >
              <CalendarDays className="size-4 shrink-0 text-muted-foreground" aria-hidden />
              <span className="truncate">{formatDate(date, 'EEE, d MMM yyyy')}</span>
            </Button>
          </PopoverTrigger>

          <PopoverContent align="start" className="w-auto p-3">
            <Calendar
              selected={new Date(`${date}T00:00:00`)}
              max={new Date(`${today}T00:00:00`)}
              onSelect={(day) => {
                onChange(isoOf(day));
                setOpen(false);
              }}
              onMonthChange={(next) => setMonth(isoOf(next).slice(0, 7))}
              dayMarker={markerFor}
            />

            <div className="mt-2.5 space-y-1.5 border-t border-border pt-2.5 text-[0.7rem] text-muted-foreground">
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <Legend dot="bg-success" label="Marked" />
                <Legend dot="bg-warning" label="Partly marked" />
                <Legend dot="bg-muted-foreground/30" label="Not marked" />
              </div>
              {marks.isFetching ? (
                <p className="flex items-center gap-1.5">
                  <Loader2 className="size-3 animate-spin" aria-hidden />
                  Reading the month…
                </p>
              ) : (
                <p>A day with no dot is in the future, or outside this month.</p>
              )}
            </div>
          </PopoverContent>
        </Popover>

        <Button
          type="button"
          variant="outline"
          size="icon"
          className="size-9 shrink-0"
          disabled={date >= today}
          onClick={() => onChange(shiftDate(date, 1))}
          aria-label="Next day"
        >
          <ChevronRight className="size-4" aria-hidden />
        </Button>
      </div>
    </div>
  );
}
