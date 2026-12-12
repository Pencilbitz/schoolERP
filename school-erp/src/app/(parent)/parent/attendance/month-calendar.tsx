'use client';

import { useState } from 'react';

import {
  CalendarChip,
  CalendarChips,
  CalendarDayNumber,
  CalendarGrid,
  CalendarWeekdays,
  calendarCell,
  type CalendarChipTone,
} from '@/components/shared/month-calendar';
import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/format';
import type { AttendanceStatus } from '@/types/database';
import { HALF_DAY_MEANING, STATUS_DOT, STATUS_LABEL, STATUS_MEANING } from './status';

/**
 * One month of the register, as a grid a family can TAP.
 *
 * ── Why this is a client component ─────────────────────────────────────────
 * The grid it replaces carried every explanation in a `title` attribute, which
 * is a tooltip — and a tooltip is a hover, and the parent portal is read on a
 * phone. So on the device nearly every family uses, a coloured square was the
 * entire answer: no date, no status word, and no sight of the teacher's note.
 * The only way to find out what the 14th meant was to know the colour code.
 *
 * Tapping a day now writes the answer in a sentence under the grid — the date,
 * the mark, what the mark means, and the note if the teacher left one. The
 * `title` stays for the desktop reader who hovers.
 *
 * ── Why the status is written, and dotted on a phone ───────────────────────
 * Colour alone puts the whole month at one loudness, and about nine parents in
 * a hundred cannot separate the green from the red at all. So each day's chip
 * names its mark in words; on a phone, where the cell is too narrow for a word,
 * the days that are NOT a plain present — absent, late, leave — carry a dot
 * beside their colour bar, so they are findable by shape rather than by hue.
 */

export type CalendarDay = {
  /** ISO date. Also the React key. */
  date: string;
  day: number;
  /** False for the leading and trailing cells that pad the grid to whole weeks. */
  inMonth: boolean;
  status: AttendanceStatus | null;
  /** Present, but a status the school set at half a day (0630). */
  halfDay?: boolean;
  remark: string | null;
  /**
   * The punch pair, ALREADY on the school's wall clock — "8:35 am".
   *
   * Formatted by the page rather than passed as an instant, because this is a
   * client component: a browser asked to render a `timestamptz` renders it in
   * the phone's timezone, so a parent whose handset is on the wrong zone (or
   * who is abroad) would be shown an arrival time the school never recorded.
   * Null whenever the school does not record punches, which is most of them.
   */
  inAt: string | null;
  outAt: string | null;
  /**
   * The name of a closure covering this day — an entry whose `closes_school`
   * is set. Only these grey the day out and only these may be described as the
   * school being shut.
   */
  holiday: string | null;
  /**
   * A calendar entry that does NOT close the school — a sports day, a
   * parent-teacher meeting, a morning assembly. The register still ran, so the
   * day keeps its ordinary face and this is named alongside the mark rather
   * than instead of it.
   */
  event: string | null;
  weekOff: boolean;
};

/** The chip colour for each mark — the same status colours the rest of the app uses. */
const STATUS_TONE: Record<AttendanceStatus, CalendarChipTone> = {
  present: 'success',
  late: 'warning',
  leave: 'info',
  holiday: 'muted',
  absent: 'destructive',
};

function describe(cell: CalendarDay, today: string, childName: string) {
  const when = formatDate(cell.date, 'EEEE, d MMMM');

  /* Only a day that was actually attended carries times, and only when the
     school records punches at all — so this is null far more often than not,
     and the panel must not draw a labelled row for it when it is. */
  const times = cell.status && (cell.inAt || cell.outAt)
    ? { inAt: cell.inAt, outAt: cell.outAt }
    : null;

  if (cell.status) {
    return {
      when,
      badge: cell.halfDay ? `${STATUS_LABEL[cell.status]} · half day` : STATUS_LABEL[cell.status],
      dot: STATUS_DOT[cell.status],
      line: cell.halfDay ? HALF_DAY_MEANING : STATUS_MEANING[cell.status],
      note: cell.remark,
      times,
      event: cell.event,
    };
  }
  if (cell.holiday) {
    return {
      when,
      badge: 'Holiday',
      dot: STATUS_DOT.holiday,
      line: `${cell.holiday} — the school was closed.`,
      note: null,
      times: null,
      event: null,
    };
  }
  if (cell.weekOff) {
    return {
      when,
      badge: 'Weekly off',
      dot: STATUS_DOT.holiday,
      line: 'The school does not run on this day of the week.',
      note: null,
      times: null,
      event: cell.event,
    };
  }
  if (cell.date > today) {
    return {
      when,
      badge: 'Still to come',
      dot: 'bg-muted-foreground/40',
      line: 'This day has not happened yet.',
      note: null,
      times: null,
      event: cell.event,
    };
  }
  return {
    when,
    badge: 'Not marked',
    dot: 'bg-muted-foreground/40',
    line: `The class teacher has not filled the register for this day, so nothing is recorded against ${childName}.`,
    note: null,
    times: null,
    event: cell.event,
  };
}

export function MonthCalendar({
  days,
  today,
  childName,
}: {
  days: CalendarDay[];
  /** The school's today, so "still to come" is decided in the school's timezone. */
  today: string;
  childName: string;
}) {
  const [selected, setSelected] = useState<string | null>(null);
  const chosen = days.find((cell) => cell.date === selected) ?? null;
  const detail = chosen ? describe(chosen, today, childName) : null;

  return (
    <div>
      <CalendarWeekdays />
      <CalendarGrid>
        {days.map((cell) => {
          const marked = cell.inMonth ? cell.status : null;
          const holiday = cell.inMonth && !marked ? cell.holiday : null;
          const weekOff = cell.inMonth && !marked && !holiday && cell.weekOff;
          const isToday = cell.date === today;
          const isSelected = cell.date === selected;
          /* A plain present needs no second signal; everything else is a day
             the family may want to find without reading colour. */
          const flagged =
            marked === 'absent' || marked === 'late' || marked === 'leave' || Boolean(cell.halfDay);

          if (!cell.inMonth) {
            return (
              <div
                key={cell.date}
                className={calendarCell({ outside: true, className: 'min-h-14 sm:min-h-[4.5rem]' })}
                aria-hidden
              >
                <CalendarDayNumber day={cell.day} outside />
              </div>
            );
          }

          const said = describe(cell, today, childName);
          const chip = marked
            ? {
                tone: STATUS_TONE[marked],
                text: cell.halfDay ? `${STATUS_LABEL[marked]} · ½` : STATUS_LABEL[marked],
              }
            : holiday
              ? { tone: 'muted' as const, text: 'Holiday' }
              : weekOff
                ? { tone: 'muted' as const, text: 'Weekly off' }
                : null;

          return (
            <button
              key={cell.date}
              type="button"
              onClick={() => setSelected(isSelected ? null : cell.date)}
              aria-pressed={isSelected}
              /* The times go into the NAME, not only into the panel: a screen
                 reader walking the grid should not have to tap a day to find
                 out it has an arrival time on it. */
              aria-label={[
                `${said.when} — ${said.badge}`,
                said.times?.inAt ? `reached school ${said.times.inAt}` : null,
                said.times?.outAt ? `left ${said.times.outAt}` : null,
                cell.remark,
              ]
                .filter(Boolean)
                .join('. ')}
              title={`${formatDate(cell.date)} — ${said.badge}${cell.remark ? `: ${cell.remark}` : ''}`}
              className={calendarCell({
                interactive: true,
                className: cn(
                  'min-h-14 sm:min-h-[4.5rem]',
                  (holiday || weekOff) && 'bg-muted/50',
                  isSelected && 'bg-primary-subtle ring-2 ring-primary ring-inset hover:bg-primary-subtle',
                ),
              })}
            >
              <CalendarDayNumber day={cell.day} today={isToday} />

              {chip && (
                <>
                  {/* A phone's cell is too narrow for the word, so it gets the
                      colour as a bar, and a dot beside it on the days worth
                      finding. Wider screens say the status in words. */}
                  <span className="flex items-center gap-1 sm:hidden" aria-hidden>
                    <CalendarChip tone={chip.tone} className="block h-1.5 flex-1 p-0" />
                    {flagged && marked && (
                      <span className={cn('size-1.5 shrink-0 rounded-full', STATUS_DOT[marked])} />
                    )}
                  </span>
                  <CalendarChips className="hidden sm:flex">
                    <CalendarChip tone={chip.tone}>{chip.text}</CalendarChip>
                    {cell.event && (
                      <CalendarChip tone="primary" title={cell.event}>
                        {cell.event}
                      </CalendarChip>
                    )}
                  </CalendarChips>
                </>
              )}
            </button>
          );
        })}
      </CalendarGrid>

      {/* The answer to the tap. Always drawn, so choosing a day does not shove
          the legend and the panel below it down the page. */}
      <div
        className="mt-3 min-h-[4.5rem] rounded-lg border border-border bg-muted/40 px-3 py-2.5"
        aria-live="polite"
      >
        {detail ? (
          <>
            <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
              <span className={cn('size-2 shrink-0 rounded-full', detail.dot)} aria-hidden />
              <p className="text-sm font-semibold">{detail.when}</p>
              <span className="text-xs text-muted-foreground">— {detail.badge}</span>
              {chosen?.date === today && (
                <span className="rounded-full bg-primary/10 px-1.5 py-0.5 text-[11px] font-medium text-primary-strong">
                  Today
                </span>
              )}
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">{detail.line}</p>

            {/* The two facts a parent asks about after the mark itself: what
                time she reached school, and what time she left. Each is drawn
                only if the school recorded it — a labelled "Left —" is worse
                than no row, because it reads as a child who never went home.

                `tabular-nums` so the two times line up under each other, and
                the pair wraps rather than squeezing: "8:35 am" and "3:10 pm"
                plus their labels do not fit one line beside a 44px gutter at
                360px. */}
            {detail.times && (
              <dl className="mt-2 flex flex-wrap gap-x-5 gap-y-1">
                {detail.times.inAt && (
                  <div className="flex items-baseline gap-1.5">
                    <dt className="text-xs text-muted-foreground">Reached school</dt>
                    <dd className="text-xs font-semibold tabular-nums">{detail.times.inAt}</dd>
                  </div>
                )}
                {detail.times.outAt && (
                  <div className="flex items-baseline gap-1.5">
                    <dt className="text-xs text-muted-foreground">Left school</dt>
                    <dd className="text-xs font-semibold tabular-nums">{detail.times.outAt}</dd>
                  </div>
                )}
              </dl>
            )}

            {/* A calendar entry that did not close the school. Said as what it
                is — something on at school that day — never as a closure. */}
            {detail.event && (
              <p className="mt-1.5 text-xs">
                <span className="font-medium">At school that day: </span>
                <span className="text-muted-foreground">{detail.event}</span>
              </p>
            )}

            {detail.note && (
              <p className="mt-1.5 text-xs">
                <span className="font-medium">Teacher’s note: </span>
                <span className="text-muted-foreground">{detail.note}</span>
              </p>
            )}
          </>
        ) : (
          <p className="flex h-full items-center text-xs text-muted-foreground">
            Tap a date. See if your child came to school that day and when they arrived. You can also read any note from the teacher.
          </p>
        )}
      </div>
    </div>
  );
}
