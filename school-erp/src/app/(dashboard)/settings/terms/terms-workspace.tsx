'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  differenceInCalendarDays,
  eachMonthOfInterval,
  format,
  parseISO,
} from 'date-fns';
import {
  CalendarRange,
  CheckCircle2,
  CircleDot,
  Clock,
  Hourglass,
  Layers,
  Loader2,
  PauseCircle,
  Pencil,
  Plus,
  Trash2,
  type AppIcon,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';
import { useForm, useWatch } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DateField, TextField } from '@/components/shared/form-fields';
import { EmptyState } from '@/components/shared/states';
import { boardTone, normaliseClassBoard } from '@/features/school/boards';
import { createTerm, deleteTerm, setTermActive, updateTerm } from '@/features/academic-setup/term-actions';
import { termSchema, type TermInput } from '@/features/academic-setup/term-schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import { schoolToday } from '@/lib/school-time';
import { cn } from '@/lib/utils';
import type { TermRow } from '@/types/database';

interface SessionRow {
  id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
  is_active: boolean;
}

interface ClassRow {
  id: string;
  name: string;
  sort_order: number;
  /** Which of the school's boards runs this class (0226). Null when none does. */
  board: string | null;
}

/** The heading a class with no board sits under in the picker. */
const UNASSIGNED_LABEL = 'Not tied to a board';

/**
 * The classes of a session, in the order the picker shows them: one group per
 * board, in the school's own board order, with the unassigned ones last.
 *
 * A school with one board — or none — gets exactly one group, and the picker
 * renders it without a heading, which is the list it always had. The grouping
 * only appears where there is something to group.
 */
function groupByBoard(boards: string[], classes: ClassRow[]) {
  const groups = new Map<string, ClassRow[]>();
  for (const row of classes) {
    const key = normaliseClassBoard(boards, row.board) ?? UNASSIGNED_LABEL;
    groups.set(key, [...(groups.get(key) ?? []), row]);
  }
  // Ordered by the school's board list rather than by first appearance: the
  // primary board leads the picker just as it leads the letterhead.
  const ordered = [...boards, UNASSIGNED_LABEL].filter((key) => groups.has(key));
  return ordered.map((key) => ({
    board: key === UNASSIGNED_LABEL ? null : key,
    label: key,
    rows: groups.get(key) ?? [],
  }));
}

interface TermsWorkspaceProps {
  /** The school's boards, primary first (0226). Groups the class picker. */
  boards: string[];
  /** The active session, alone — or empty when there is not one. */
  sessions: SessionRow[];
  /** Whether the school has any session at all, active or not. */
  anySessions: boolean;
  selectedId: string | null;
  terms: TermRow[];
  classes: ClassRow[];
  classesByTerm: Record<string, string[]>;
  canEdit: boolean;
}

/**
 * A term is in one of four states, and the colour says which before a single
 * date is read.
 *
 * The tones are the product's own status vocabulary (§7.4), not a palette
 * picked for this screen: success is "active, running", info is "scheduled",
 * muted is "inactive". `running` used to be emerald — the BRAND colour — which
 * both token file and design system reserve for identity and for the one
 * primary action on a screen. A card that shouts in the same green as the
 * "New term" button leaves the eye nothing to land on, so live terms moved to
 * the grass green that means "active" everywhere else in the ERP, and the
 * emerald went back to the button.
 *
 * `text` is carried per tone rather than assumed. Success and warning are FILL
 * colours: at the lightness that makes them good fills they fail as text on
 * white, so the token file supplies `-strong` for type and dark foregrounds for
 * text sitting on the fill. Hard-coding `text-background` on every bar, which
 * is what this did, put white on a green that scores 3.17:1 behind it.
 */
const TONES = {
  running: {
    label: 'Running now',
    icon: CircleDot,
    badge: 'success',
    rail: 'bg-success',
    chip: 'bg-success-subtle text-success-strong ring-success/25',
    card: 'border-success/40 bg-success-subtle/35',
    bar: 'bg-success text-success-foreground',
    meter: 'bg-success',
  },
  upcoming: {
    label: 'Upcoming',
    icon: Clock,
    badge: 'info',
    rail: 'bg-info',
    chip: 'bg-info-subtle text-info-strong ring-info/25',
    card: 'border-info/30 hover:bg-info-subtle/25',
    bar: 'bg-info text-info-foreground',
    meter: 'bg-info',
  },
  finished: {
    label: 'Finished',
    icon: CheckCircle2,
    badge: 'secondary',
    rail: 'bg-border',
    chip: 'bg-muted text-muted-foreground ring-border',
    card: 'hover:bg-accent/20',
    bar: 'bg-muted-foreground/45 text-background',
    meter: 'bg-muted-foreground/45',
  },
  inactive: {
    label: 'Switched off',
    icon: PauseCircle,
    badge: 'outline',
    rail: 'bg-muted-foreground/30',
    chip: 'bg-muted text-muted-foreground ring-border',
    card: 'border-dashed bg-surface/50',
    bar: 'bg-muted-foreground/25 text-muted-foreground',
    meter: 'bg-muted-foreground/25',
  },
} as const;

type Tone = keyof typeof TONES;

function toneOf(term: TermRow, today: string): Tone {
  if (!term.is_active) return 'inactive';
  if (!term.start_date || !term.end_date) return 'upcoming';
  if (term.end_date < today) return 'finished';
  if (term.start_date > today) return 'upcoming';
  return 'running';
}

/** Whole days from `from` to `to`, both ends counted. */
function spanOf(from: string, to: string): number {
  return differenceInCalendarDays(parseISO(to), parseISO(from)) + 1;
}

/** How far through a date range `today` is, 0–100. */
function progressOf(from: string, to: string, today: string): number {
  const total = spanOf(from, to);
  const done = differenceInCalendarDays(parseISO(today), parseISO(from)) + 1;
  return Math.min(100, Math.max(0, (done / total) * 100));
}

export function TermsWorkspace({
  boards,
  sessions,
  anySessions,
  selectedId,
  terms,
  classes,
  classesByTerm,
  canEdit,
}: TermsWorkspaceProps) {
  const router = useRouter();
  const [editing, setEditing] = useState<TermRow | null>(null);
  const [creating, setCreating] = useState(false);
  const [busyId, setBusyId] = useState<string | null>(null);

  // The comparison date for "is this term running?". Computed once per render
  // rather than per card, so thirteen cards cannot disagree about today.
  const today = useMemo(() => schoolToday(), []);
  const session = sessions.find((row) => row.id === selectedId) ?? null;
  // The whole row, not just the name: a term card groups its mapped classes by
  // board, and the board is on the row. (This replaced an id→name map — grouping
  // needs the board too, and two lookups over the same list is one too many.)
  const classById = useMemo(() => new Map(classes.map((row) => [row.id, row])), [classes]);

  // One pass, four numbers. The strip under the year reads them; so does the
  // question "is anything actually running right now?", which is the first
  // thing anybody opening this screen in the middle of a year wants to know.
  const counted = useMemo(() => {
    const tally = { running: 0, upcoming: 0, finished: 0, inactive: 0 } as Record<Tone, number>;
    for (const term of terms) tally[toneOf(term, today)] += 1;
    return tally;
  }, [terms, today]);

  async function handleDelete(term: TermRow) {
    toastResult(await deleteTerm(term.id), `${term.name} deleted.`);
    router.refresh();
  }

  async function handleActive(term: TermRow, active: boolean) {
    setBusyId(term.id);
    toastResult(
      await setTermActive(term.id, active),
      active ? `${term.name} counts towards this year's result.` : `${term.name} switched off.`,
    );
    setBusyId(null);
    router.refresh();
  }

  // Two different dead ends with two different things to do about them, and
  // they used to share one message: a school that has never set a year up, and
  // one whose years are all archived.
  if (sessions.length === 0) {
    return anySessions ? (
      <EmptyState
        icon={CalendarRange}
        title="No active academic session"
        description="You can change terms for the current school year here. To choose the current year, open Settings → Academic Sessions."
      />
    ) : (
      <EmptyState
        icon={CalendarRange}
        title="No academic sessions yet"
        description="A term belongs to an academic year. Create the academic year first."
      />
    );
  }

  return (
    <div className="space-y-6">
      <YearCard
        session={session}
        selectedId={selectedId}
        sessions={sessions}
        terms={terms}
        counted={counted}
        today={today}
        action={
          canEdit && selectedId ? (
            <Button onClick={() => setCreating(true)}>
              <Plus className="size-4" aria-hidden />
              New term
            </Button>
          ) : null
        }
      />

      {terms.length === 0 ? (
        <EmptyState
          icon={CalendarRange}
          title="No terms in this session"
          description="Split the school year into terms. Each exam and report card belongs to a term. Use two or three terms, as your school needs."
          action={
            canEdit && selectedId ? (
              <Button onClick={() => setCreating(true)}>
                <Plus className="size-4" aria-hidden />
                Create the first term
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
          {terms.map((term) => (
            <TermCard
              key={term.id}
              term={term}
              today={today}
              mapped={classesByTerm[term.id] ?? []}
              classCount={classes.length}
              boards={boards}
              classById={classById}
              canEdit={canEdit}
              busy={busyId === term.id}
              onEdit={() => setEditing(term)}
              onDelete={() => handleDelete(term)}
              onToggle={(next) => handleActive(term, next)}
            />
          ))}
        </div>
      )}

      <TermDialog
        key={editing?.id ?? (creating ? 'new' : 'closed')}
        open={creating || editing !== null}
        term={editing}
        sessionId={selectedId}
        session={session}
        boards={boards}
        classes={classes}
        mapped={editing ? (classesByTerm[editing.id] ?? []) : []}
        onClose={() => {
          setCreating(false);
          setEditing(null);
        }}
      />
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The year                                                                    */
/* -------------------------------------------------------------------------- */

/**
 * The year, and where the terms sit in it.
 *
 * This was two things that did not know about each other: a picker with one
 * disabled option in it, floating above a timeline card that repeated the same
 * session name. The picker is the screen's answer to "which year am I looking
 * at" and the timeline is its answer to "what is in it", so they are one card —
 * which also gets the primary action out of the middle of the page and up onto
 * the toolbar line where §7.5 puts it.
 *
 * A list of date ranges is a list of numbers to compare by hand; the same
 * ranges drawn against the year are a gap you can see. Terms covering different
 * classes are allowed to overlap, so bars are stacked one per term rather than
 * merged into one track — two bars side by side at the same point in the year
 * is a real configuration, not a rendering artefact.
 */
function YearCard({
  session,
  sessions,
  selectedId,
  terms,
  counted,
  today,
  action,
}: {
  session: SessionRow | null;
  sessions: SessionRow[];
  selectedId: string | null;
  terms: TermRow[];
  counted: Record<Tone, number>;
  today: string;
  action: ReactNode;
}) {
  const dated = terms.filter((term) => term.start_date && term.end_date);
  const bounded = Boolean(session?.start_date && session?.end_date);

  const place = (value: string) => {
    if (!bounded) return 0;
    const from = parseISO(session!.start_date!).getTime();
    const span = Math.max(parseISO(session!.end_date!).getTime() - from, 1);
    return Math.min(100, Math.max(0, ((parseISO(value).getTime() - from) / span) * 100));
  };

  const inYear =
    bounded && today >= session!.start_date! && today <= session!.end_date!;
  const cursor = inYear ? place(today) : null;
  const elapsed =
    bounded && inYear ? Math.round(progressOf(session!.start_date!, session!.end_date!, today)) : null;
  const left =
    bounded && inYear ? spanOf(today, session!.end_date!) - 1 : null;

  /**
   * Month ticks, so a bar's position is readable as a date rather than only as
   * a proportion. Every other month once there are more than eight, because a
   * twelve-month year cannot fit twelve labels on a phone.
   */
  const months = useMemo(() => {
    if (!bounded) return [];
    const all = eachMonthOfInterval({
      start: parseISO(session!.start_date!),
      end: parseISO(session!.end_date!),
    });
    return all.map((date, index) => ({
      key: date.toISOString(),
      at: place(date.toISOString().slice(0, 10)),
      label: all.length <= 8 || index % 2 === 0 ? format(date, 'MMM') : null,
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [session?.start_date, session?.end_date, bounded]);

  return (
    <Card className="gap-4 overflow-hidden">
      <CardContent className="space-y-4">
        {/* Toolbar line: which year, and the one primary action. */}
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="term-session" className="text-xs font-medium text-muted-foreground">
              Academic session
            </Label>
            {/* One option, and disabled, because there is only ever one year a
                term may be added to. Kept as a select rather than dropped for a
                line of text so the screen still says which year it is showing —
                which is the question the picker was really answering.

                `SelectValue` is given the name explicitly rather than left to
                find it. Radix learns an item's label when the item MOUNTS, and
                a select that is disabled never opens, so its content never
                mounts — the trigger then renders blank. Intermittently: it
                showed the year on a cold load and nothing after a client
                navigation, which is the worst version of the bug, because the
                screen looks right the first time you check it. */}
            <Select value={selectedId ?? ''} disabled>
              <SelectTrigger
                id="term-session"
                className="w-[15rem] disabled:cursor-default disabled:opacity-100"
              >
                <SelectValue>{session?.name ?? '—'}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {sessions.map((row) => (
                  <SelectItem key={row.id} value={row.id}>
                    {row.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Badge variant="success">
              <CircleDot className="size-3" aria-hidden />
              Active year
            </Badge>
            {action}
          </div>
        </div>

        {/* The four numbers worth having before reading a single card. */}
        <div className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4">
          <Stat icon={Layers} label="Terms" value={terms.length} tone="plain" />
          <Stat icon={CircleDot} label="Running now" value={counted.running} tone="running" />
          <Stat icon={Clock} label="Upcoming" value={counted.upcoming} tone="upcoming" />
          <Stat
            icon={Hourglass}
            label="Days left"
            value={left === null ? '—' : left}
            tone="plain"
          />
        </div>

        {bounded && (
          <div className="space-y-2">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <p className="text-sm font-medium">{session!.name}</p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {formatDate(session!.start_date)} – {formatDate(session!.end_date)}
                {elapsed !== null && ` · ${elapsed}% through the year`}
              </p>
            </div>

            {/* The year itself, as one track. Terms are drawn against it below. */}
            <div className="h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden>
              <div
                className="h-full rounded-full bg-primary transition-[width] duration-500 ease-out"
                style={{ width: `${elapsed ?? 0}%` }}
              />
            </div>
          </div>
        )}

        {bounded && dated.length > 0 && (
          <div className="space-y-1.5">
            <div className="relative space-y-1.5">
              {dated.map((term) => {
                const tone = TONES[toneOf(term, today)];
                const from = place(term.start_date!);
                const width = Math.max(place(term.end_date!) - from, 2);

                return (
                  <div key={term.id} className="relative h-7 rounded-md bg-surface">
                    <div
                      className={cn(
                        'absolute inset-y-0 flex items-center overflow-hidden rounded-md px-2',
                        tone.bar,
                      )}
                      style={{ left: `${from}%`, width: `${width}%` }}
                      title={`${term.name}: ${formatDate(term.start_date)} – ${formatDate(term.end_date)}`}
                    >
                      <span className="truncate text-[0.6875rem] font-semibold">
                        {term.code ?? term.name}
                      </span>
                    </div>
                  </div>
                );
              })}

              {cursor !== null && (
                <span
                  className="pointer-events-none absolute inset-y-0 w-0.5 rounded-full bg-foreground/60"
                  style={{ left: `${cursor}%` }}
                  aria-hidden
                />
              )}
            </div>

            {/* Month scale, so a bar reads as "August" and not as "62% along". */}
            <div className="relative h-4" aria-hidden>
              {months.map((month) => (
                <span
                  key={month.key}
                  className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
                  style={{ left: `${month.at}%` }}
                >
                  <span className="h-1 w-px bg-border" />
                  {month.label && (
                    <span className="text-[0.625rem] leading-3 text-muted-foreground">
                      {month.label}
                    </span>
                  )}
                </span>
              ))}
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/** One cell of the summary strip. Hairline-separated, per §7.1 rule 2. */
function Stat({
  icon: Icon,
  label,
  value,
  tone,
}: {
  icon: AppIcon;
  label: string;
  value: number | string;
  tone: 'plain' | Tone;
}) {
  const chip = tone === 'plain' ? 'bg-muted text-muted-foreground ring-border' : TONES[tone].chip;

  return (
    <div className="flex items-center gap-2.5 bg-card px-3 py-2.5">
      <span
        className={cn('flex size-8 shrink-0 items-center justify-center rounded-md ring-1', chip)}
        aria-hidden
      >
        <Icon className="size-4" />
      </span>
      <div className="min-w-0">
        <p className="text-base font-semibold leading-none tabular-nums">{value}</p>
        <p className="truncate text-xs text-muted-foreground">{label}</p>
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* One term                                                                    */
/* -------------------------------------------------------------------------- */

function TermCard({
  term,
  today,
  mapped,
  classCount,
  boards,
  classById,
  canEdit,
  busy,
  onEdit,
  onDelete,
  onToggle,
}: {
  term: TermRow;
  today: string;
  mapped: string[];
  classCount: number;
  boards: string[];
  classById: Map<string, ClassRow>;
  canEdit: boolean;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  onToggle: (next: boolean) => void;
}) {
  const key = toneOf(term, today);
  const tone = TONES[key];
  const Icon = tone.icon;

  /**
   * The mapped classes, resolved to rows and grouped by board.
   *
   * An id with no row behind it is dropped rather than rendered as "—": it can
   * only mean a class deleted since the mapping was made, and a dash in the
   * list of what a term covers is a question the card cannot answer.
   */
  const mappedGroups = useMemo(() => {
    const rows = mapped.map((id) => classById.get(id)).filter((row): row is ClassRow => !!row);
    return groupByBoard(boards, rows);
  }, [mapped, classById, boards]);

  const dated = Boolean(term.start_date && term.end_date);
  const days = dated ? spanOf(term.start_date!, term.end_date!) : null;
  const through =
    key === 'running' ? Math.round(progressOf(term.start_date!, term.end_date!, today)) : null;

  return (
    <Card className={cn('relative gap-4 overflow-hidden transition-colors', tone.card)}>
      <span className={cn('absolute inset-y-0 left-0 w-1.5', tone.rail)} aria-hidden />

      <CardContent className="space-y-3 pl-6">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 items-start gap-3">
            <span
              className={cn(
                'flex size-10 shrink-0 items-center justify-center rounded-md text-xs font-bold ring-1',
                tone.chip,
              )}
              aria-hidden
            >
              {term.code ?? <CalendarRange className="size-5" />}
            </span>
            <div className="min-w-0 space-y-0.5">
              <p className="truncate font-semibold tracking-tight">{term.name}</p>
              <p className="truncate text-sm text-muted-foreground tabular-nums">
                {dated
                  ? `${formatDate(term.start_date, 'dd MMM')} – ${formatDate(term.end_date, 'dd MMM yyyy')}`
                  : 'No dates set'}
              </p>
            </div>
          </div>
          <Badge variant={tone.badge} className="shrink-0">
            <Icon className="size-3" aria-hidden />
            {tone.label}
          </Badge>
        </div>

        {/* Only the running term gets a meter: on any other card the number is
            either 0 or 100, which is what the badge already said. */}
        {through !== null && (
          <div className="space-y-1">
            <div className="h-1.5 overflow-hidden rounded-full bg-background/70">
              <div
                className={cn('h-full rounded-full transition-[width] duration-500', tone.meter)}
                style={{ width: `${through}%` }}
              />
            </div>
            <p className="text-xs text-muted-foreground tabular-nums">
              {through}% through · {spanOf(today, term.end_date!) - 1} days left
            </p>
          </div>
        )}

        <div className="flex flex-wrap items-center gap-1.5 text-xs">
          <span className="inline-flex items-center gap-1 rounded-full bg-card px-2 py-0.5 text-muted-foreground ring-1 ring-border">
            <Layers className="size-3" aria-hidden />
            {mapped.length === 0 ? 'All classes' : `${mapped.length} of ${classCount} classes`}
          </span>
          {days !== null && (
            <span className="inline-flex items-center gap-1 rounded-full bg-card px-2 py-0.5 text-muted-foreground tabular-nums ring-1 ring-border">
              <CalendarRange className="size-3" aria-hidden />
              {days} days
            </span>
          )}
        </div>

        {/*
          The classes this term covers, in full and grouped by board.

          This used to be six badges and a "+4", which for the school that
          needed the mapping in the first place — the two-wing school — hid
          exactly the part that mattered: WHICH wing. Now the board leads each
          row and every class is named, because the question the card is asked
          is "does this term cover Class 9?" and a "+4" cannot answer it.
        */}
        {mappedGroups.length > 0 && (
          <div className="space-y-1.5">
            {mappedGroups.map((group) => (
              <div key={group.label} className="flex flex-wrap items-center gap-1">
                {boards.length > 1 && (
                  <span
                    className={cn(
                      'inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[0.7rem] font-medium ring-1 ring-inset',
                      boardTone(boards, group.board).chip,
                    )}
                  >
                    {group.label}
                  </span>
                )}
                {group.rows.map((row) => (
                  <Badge key={row.id} variant="outline" className="font-normal">
                    {row.name}
                  </Badge>
                ))}
              </div>
            ))}
          </div>
        )}

        {canEdit && (
          <div className="flex flex-wrap items-center gap-1 border-t border-border/70 pt-3">
            <Button size="sm" variant="ghost" onClick={onEdit}>
              <Pencil className="size-3.5" aria-hidden />
              Edit
            </Button>
            <ConfirmDialog
              trigger={
                <Button size="sm" variant="ghost" className="text-destructive">
                  <Trash2 className="size-3.5" aria-hidden />
                  Delete
                </Button>
              }
              title={`Delete ${term.name}?`}
              description="Deleting the term also removes its links to classes. If an exam or result already uses the term, turn it off to keep the past records."
              confirmLabel="Delete term"
              destructive
              onConfirm={onDelete}
            />
            <div className="ml-auto flex items-center gap-2">
              {busy && <Loader2 className="size-3.5 animate-spin text-muted-foreground" aria-hidden />}
              <Switch
                checked={term.is_active}
                disabled={busy}
                onCheckedChange={onToggle}
                aria-label={`${term.name} counts towards the result`}
              />
            </div>
          </div>
        )}
      </CardContent>
    </Card>
  );
}

/* -------------------------------------------------------------------------- */
/* The form                                                                    */
/* -------------------------------------------------------------------------- */

function TermDialog({
  open,
  term,
  sessionId,
  session,
  boards,
  classes,
  mapped,
  onClose,
}: {
  open: boolean;
  term: TermRow | null;
  sessionId: string | null;
  session: SessionRow | null;
  boards: string[];
  classes: ClassRow[];
  mapped: string[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<TermInput>({
    resolver: zodResolver(termSchema),
    values: {
      academic_session_id: term?.academic_session_id ?? sessionId ?? '',
      name: term?.name ?? '',
      code: term?.code ?? '',
      start_date: term?.start_date ?? '',
      end_date: term?.end_date ?? '',
      is_active: term?.is_active ?? true,
      /*
        An EXISTING term saved before classes were required carries no rows, and
        no rows has always meant "every class". Opening it with every class
        ticked is that same answer, written down — so the first save under the
        new rule keeps the term covering what it covers today instead of asking
        somebody to remember what it used to mean.

        A NEW term starts with nothing ticked, deliberately. Pre-ticking them
        all would satisfy the rule before anybody had read it, which is the
        thing the rule exists to stop: a term that covers classes nobody chose.
        "All classes" beside the legend is one press away.
      */
      class_ids: term && mapped.length === 0 ? classes.map((row) => row.id) : mapped,
    },
  });

  const [start, end, picked] = useWatch({
    control: form.control,
    name: ['start_date', 'end_date', 'class_ids'],
  });
  const chosen = picked ?? [];

  // The one number the dates are worth turning into while they are being typed.
  const length = start && end && start <= end ? spanOf(start, end) : null;

  const groups = useMemo(() => groupByBoard(boards, classes), [boards, classes]);

  function toggleClass(id: string, on: boolean) {
    form.setValue('class_ids', on ? [...chosen, id] : chosen.filter((value) => value !== id), {
      shouldDirty: true,
    });
  }

  /**
   * Tick or untick a whole board at once.
   *
   * The case this screen exists for is "three terms downstairs, two semesters
   * upstairs", and expressing it one checkbox at a time is twelve taps for a
   * decision the school made about a wing, not about Class 4.
   */
  function toggleBoard(rows: ClassRow[], on: boolean) {
    const ids = new Set(rows.map((row) => row.id));
    form.setValue(
      'class_ids',
      on
        ? [...chosen, ...rows.filter((row) => !chosen.includes(row.id)).map((row) => row.id)]
        : chosen.filter((value) => !ids.has(value)),
      { shouldDirty: true },
    );
  }

  function onSubmit(values: TermInput) {
    startTransition(async () => {
      const result = term ? await updateTerm(term.id, values) : await createTerm(values);
      handleActionResult(form, result, {
        successMessage: term ? 'Term updated.' : 'Term created.',
      });
      if (!result.ok) return;

      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{term ? `Edit ${term.name}` : 'New term'}</DialogTitle>
          <DialogDescription>
            {session?.start_date && session.end_date
              ? `Dates must fall inside ${session.name} (${formatDate(session.start_date)} – ${formatDate(session.end_date)}).`
              : 'Terms split the school year into periods for exams and results.'}
          </DialogDescription>
        </DialogHeader>

        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-[1fr_8rem]">
              <TextField
                control={form.control}
                name="name"
                label="Term name"
                placeholder="Term 1"
                required
              />
              <TextField
                control={form.control}
                name="code"
                label="Code"
                placeholder="T1"
                description="Printed form"
              />
            </div>

            <div className="grid gap-4 sm:grid-cols-2">
              {/* Bounded by the session at both ends, and by each other in the
                  middle, so the grid cannot offer a date the server refuses. */}
              <DateField
                control={form.control}
                name="start_date"
                label="Starts"
                required
                min={session?.start_date ?? null}
                max={end || session?.end_date || null}
              />
              <DateField
                control={form.control}
                name="end_date"
                label="Ends"
                required
                min={start || session?.start_date || null}
                max={session?.end_date ?? null}
              />
            </div>

            {length !== null && (
              <p className="flex items-center gap-1.5 text-xs text-muted-foreground tabular-nums">
                <CalendarRange className="size-3.5" aria-hidden />
                {length} days long.
              </p>
            )}

            <fieldset className="space-y-2.5 rounded-lg border border-border bg-surface/50 p-3">
              <div className="flex items-center justify-between gap-3">
                <div className="space-y-0.5">
                  <legend className="text-sm font-medium">
                    Classes
                    <span className="text-destructive" aria-hidden>
                      {' '}
                      *
                    </span>
                  </legend>
                  <p className="text-xs text-muted-foreground">
                    {chosen.length === 0
                      ? 'Which classes run this term. Pick at least one.'
                      : `${chosen.length} of ${classes.length} selected.`}
                  </p>
                </div>
                {classes.length > 0 && (
                  /*
                    This used to CLEAR the list, because an empty list meant
                    every class. It now ticks them all instead: the term has to
                    name its classes, and "all of them" is still one press.
                  */
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={chosen.length === classes.length}
                    onClick={() =>
                      form.setValue('class_ids', classes.map((row) => row.id), {
                        shouldDirty: true,
                      })
                    }
                  >
                    All classes
                  </Button>
                )}
              </div>

              {/*
                The class list is not a `FormField`, so its refusal has nowhere
                of its own to land — without this the form simply refuses to
                submit and says nothing, which reads as a broken button.
              */}
              {form.formState.errors.class_ids?.message && (
                <p className="text-xs font-medium text-destructive">
                  {form.formState.errors.class_ids.message}
                </p>
              )}

              {classes.length === 0 ? (
                <p className="text-xs text-muted-foreground">
                  This school year has no classes yet. Open Settings → Classes &amp; sections and add a class before you set up a term.
                </p>
              ) : (
                /*
                  One block per board, each with its own "all of this wing"
                  toggle. Taller than the 11rem it used to be: this list is the
                  reason the screen was split off Academic Structure, and a
                  scroll box that showed four of twelve classes at a time was
                  the constraint being escaped, not one to reproduce.
                */
                <div className="max-h-64 space-y-2 overflow-y-auto rounded-md bg-card p-1.5">
                  {groups.map((group) => {
                    const all = group.rows.every((row) => chosen.includes(row.id));
                    return (
                      <div key={group.label} className="space-y-1">
                        {groups.length > 1 && (
                          <div className="flex items-center justify-between gap-2 px-1">
                            <span
                              className={cn(
                                'inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[0.7rem] font-medium ring-1 ring-inset',
                                boardTone(boards, group.board).chip,
                              )}
                            >
                              {group.label}
                            </span>
                            <button
                              type="button"
                              onClick={() => toggleBoard(group.rows, !all)}
                              className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground"
                            >
                              {all ? 'Clear' : 'Select all'}
                            </button>
                          </div>
                        )}
                        <div className="grid grid-cols-2 gap-1 sm:grid-cols-3">
                          {group.rows.map((row) => {
                            const on = chosen.includes(row.id);
                            return (
                              /* A <div> that CONTAINS the box, and a sibling
                                 <label> that points at it. The wrapper used to
                                 do both — wrap the Checkbox and name it by id —
                                 and Radix renders a Checkbox as a <button>, so
                                 the label forwarded the click back into the box
                                 it already contained and the two looped until
                                 the tab stopped answering. */
                              <div
                                key={row.id}
                                className={cn(
                                  'flex items-center gap-2 rounded-md px-2 py-1.5 text-sm transition-colors',
                                  on
                                    ? 'bg-primary-subtle text-primary-subtle-foreground'
                                    : 'hover:bg-accent/40',
                                )}
                              >
                                <Checkbox
                                  id={`class-${row.id}`}
                                  checked={on}
                                  onCheckedChange={(next) => toggleClass(row.id, next === true)}
                                />
                                <label
                                  htmlFor={`class-${row.id}`}
                                  className="min-w-0 flex-1 cursor-pointer truncate"
                                >
                                  {row.name}
                                </label>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </fieldset>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {term ? 'Save changes' : 'Create term'}
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
