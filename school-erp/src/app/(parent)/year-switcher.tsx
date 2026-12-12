'use client';

import { useRouter } from 'next/navigation';

import { Check, ChevronsUpDown, Loader2 } from '@/components/icons';
import { CalendarDays } from '@/components/icon-set';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { selectAcademicYear } from '@/features/parents/portal-actions';
import { useTransition } from '@/hooks/use-transition';
import type { PortalYear } from '@/lib/auth/parent-session';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Which academic year — and so which CLASS — every page on the screen is about.
 *
 * ── Why a family needs this at all ─────────────────────────────────────────
 * A promotion copies a child into a new `students` row and every record — the
 * attendance register, the fee ledger, the mark sheet, the bus pass — is keyed
 * on that row. So last year's data is not hidden behind a filter; it belongs to
 * a different row that the portal simply was not pointing at. A parent asking
 * "what was her attendance last year" had no way to reach it, and the switcher
 * beside this one listed her twice with the same name because both enrolments
 * were in it.
 *
 * ── Why it hides itself ────────────────────────────────────────────────────
 * A dropdown with one entry is a control that does nothing, and it invites the
 * reader to look for the year that is not there. A family in their first year at
 * the school sees a portal with no year control, which is correct: there is no
 * choice to make. Same rule the child switcher follows.
 *
 * ── Why another year is marked and not merely selected ─────────────────────
 * Because every page under it will look like the current one — an attendance
 * table is an attendance table — and a parent who does not notice which year
 * they are in will read a settled fee balance as an outstanding one. The
 * trigger stays tinted for as long as the portal is off the current year, and
 * `OtherYearBanner` says so again above the page content.
 *
 * A school that has already opened next year's session and promoted children
 * into it gives a family a year that is neither current nor past, so the
 * wording follows `PortalYear.tense` rather than assuming backwards.
 *
 * ── Why the CLASS is on it ─────────────────────────────────────────────────
 * The year is the key the data hangs off, but it is not what a family
 * remembers. A parent wanting last year's report card thinks "when she was in
 * LKG", not "2025-2026", and a list of four-digit spans makes them count
 * backwards to find the record they came for. So each entry leads with the class
 * that child was in — this is the previous-class switch, and the year is the
 * caption under it rather than the other way round.
 *
 * ── What survives on a phone ───────────────────────────────────────────────
 * At 390px this control, the child pill, the school's mark, the bell and the
 * account menu do not all fit, and the one that must not be squeezed is the
 * child — the name rendered as "Nity…" while a nine-character span beside it
 * had room to spare. So below `sm` the trigger is its glyph and its chevron:
 * the digits and the class join it from `sm` and `lg` respectively.
 *
 * The off-year warning is not lost with them, because it was never carried by
 * the digits. The pill stays AMBER at every width, and `isReadOnlyYear` — which
 * is precisely `activeYear && !isCurrent`, the same condition that tints it —
 * puts `OtherYearBanner` directly underneath, at full width, naming the year
 * and the class in a sentence. Spending the child's name on a second copy of
 * something already written two centimetres below it is the wrong trade.
 *
 * The chevron stays at every width. Without a label the glyph alone sits one
 * row above a strip whose ninth app icon is also a calendar, and a parent would
 * tap it expecting the school's events; the chevron is what says "this changes
 * something" rather than "this goes somewhere".
 */
export function YearSwitcher({
  years,
  activeId,
}: {
  years: PortalYear[];
  activeId: string | null;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const active = years.find((year) => year.id === activeId) ?? years[0] ?? null;

  // Nothing to choose between: one year, or a preview login with no children.
  if (!active || years.length < 2) return null;

  function switchTo(sessionId: string) {
    if (sessionId === active?.id) return;
    startTransition(async () => {
      if (toastResult(await selectAcademicYear({ sessionId }))) router.refresh();
    });
  }

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          disabled={pending}
          aria-label="Switch academic year"
          className={cn(
            'h-9 min-w-0 shrink-0 gap-1.5 rounded-full border px-2 sm:px-2.5',
            active.isCurrent
              ? 'border-border/60 bg-card/80 shadow-sm hover:border-primary/40 hover:bg-card'
              : 'border-warning/40 bg-warning-subtle text-warning-foreground hover:bg-warning-subtle',
          )}
        >
          <CalendarDays className="size-4 shrink-0" aria-hidden />
          {/* Below `sm` the child's name gets this width — see the note above.
              The tint, and the banner under the header, carry the warning. */}
          <span className="hidden truncate text-xs font-medium tabular-nums sm:inline">
            {active.name}
          </span>
          {active.classLabel && (
            <span className="hidden truncate text-xs text-muted-foreground lg:inline">
              · {active.classLabel}
            </span>
          )}
          {pending ? (
            <Loader2 className="size-3.5 shrink-0 animate-spin" aria-hidden />
          ) : (
            <ChevronsUpDown className="size-3.5 shrink-0 opacity-60" aria-hidden />
          )}
        </Button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-60">
        <DropdownMenuLabel>Year and class</DropdownMenuLabel>
        <DropdownMenuSeparator />
        {years.map((year) => (
          <DropdownMenuItem key={year.id} onSelect={() => switchTo(year.id)} className="gap-2">
            <span className="min-w-0 flex-1">
              {/* The class leads, because it is what a parent is actually
                  choosing between. A year with no class on it falls back to the
                  year name in this slot rather than rendering an empty line. */}
              <span className="block truncate text-sm font-medium">
                {year.classLabel ?? year.name}
              </span>
              <span className="block truncate text-xs text-muted-foreground">
                {year.classLabel && <span className="tabular-nums">{year.name} · </span>}
                {year.tense === 'current'
                  ? 'This year'
                  : year.tense === 'past'
                    ? 'Past year — records only'
                    : 'Next year — records only'}
              </span>
            </span>
            <Check
              className={cn('size-4 shrink-0', year.id === active.id ? 'opacity-100' : 'opacity-0')}
              aria-hidden
            />
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

/**
 * The reminder that this is not the current year.
 *
 * Rendered by the portal layout above whatever page is showing, because the
 * page itself cannot tell: an attendance table for last September is the same
 * component as one for this September, and the difference — that the figure is
 * settled, that the balance is not owed, that nothing here can be acted on — is
 * exactly what a parent needs told before they read it.
 */
export function OtherYearBanner({
  year,
  tense,
  classLabel,
}: {
  year: string;
  tense: 'past' | 'future';
  /** The class the child was in that year — the half a parent recognises. */
  classLabel?: string | null;
}) {
  return (
    <div className="mb-4 flex items-start gap-2.5 rounded-lg border border-warning/40 bg-warning/5 p-3 text-sm">
      <CalendarDays className="mt-0.5 size-4 shrink-0 text-warning-foreground" aria-hidden />
      <p className="min-w-0">
        You are looking at <span className="font-medium">{year}</span>
        {classLabel ? <> — <span className="font-medium">{classLabel}</span></> : null}
        {tense === 'past' ? ', a past academic year. ' : ', next academic year. '}
        {tense === 'past'
          ? 'Everything below is your child’s record for that year.'
          : 'Everything below is your child’s enrolment for that year.'}{' '}
        To ask for leave or pay fees, tap the year at the top. Choose the current school year.
      </p>
    </div>
  );
}
