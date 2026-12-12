'use client';

import { CalendarRange, Check, ChevronDown, Loader2 } from '@/components/icons';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { Badge } from '@/components/ui/badge';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { counterHref, RETURN_PARAM } from '@/features/fees/collect-return';
import type { CounterYear } from '@/features/fees/counter-years';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * Which of THIS student's years the counter is open on.
 *
 * ── Why it is not the switcher under the school name ────────────────────────
 * That one writes a cookie every screen in the ERP reads. Pressing it here to
 * check what a family owed last year would re-point the whole building —
 * Students, Attendance, Exams — and leave the clerk to remember to put it back
 * afterwards, mid-payment, with a parent waiting. This one navigates and
 * nothing else: it is a link to another counter, dressed as a picker.
 *
 * ── Why it sits on the student strip ────────────────────────────────────────
 * Beside "Session 2027 - 2028", which is the fact it changes. It was briefly in
 * the page header at the top right, where it looked exactly like the app-wide
 * control it must not be confused with — two year pills a hand's width apart is
 * how a clerk changes the wrong one.
 *
 * ── Why arrears do not make it redundant ────────────────────────────────────
 * The panel above the bill lists what is still OPEN in earlier years and lets
 * it be settled from here, which is the common job. This is for the other one:
 * reading a closed year in full — what was charged, what was received, what was
 * waived — when a parent disputes it. That is the whole counter, not a summary,
 * and it lives at that year's own URL.
 */
export function CounterYearSwitch({ years }: { years: CounterYear[] }) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

  // One year is not a choice. A school in its first year, or a child who has
  // never been promoted, gets nothing rather than a dropdown of one.
  if (years.length < 2) return null;

  const here = years.find((year) => year.current) ?? years[years.length - 1];

  function choose(year: CounterYear) {
    if (year.current) return setOpen(false);
    setOpen(false);
    /*
     * A different year is a different `students` row and therefore a different
     * URL. Pushed rather than replaced: Back should return the clerk to the
     * year they came from, which is usually the one they were collecting for.
     *
     * The roll comes along (`collect-return.ts`). This is a move between two
     * enrolments of the same child, not a way out of the list the clerk is
     * working — so arriving in last year's card with the way back to II-A
     * quietly dropped would undo the round trip one step before the receipt.
     */
    const href = counterHref(year.studentId, params.get(RETURN_PARAM) ?? '');
    startTransition(() => router.push(href));
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          disabled={pending}
          aria-label={`Academic year for this student: ${here.name}`}
          className={cn(
            'flex items-center gap-1.5 rounded-full bg-primary-subtle py-1 pr-2 pl-2.5 text-xs',
            'text-primary-subtle-foreground ring-1 ring-primary/20 ring-inset transition-colors',
            'hover:bg-primary/15 focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
          )}
        >
          <CalendarRange className="size-3.5 shrink-0 opacity-80" aria-hidden />
          <span className="font-semibold tracking-tight">{here.name}</span>
          {pending ? (
            <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden />
          ) : (
            <ChevronDown className="size-3 shrink-0 opacity-70" aria-hidden />
          )}
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          This student&rsquo;s years. Only this screen follows it.
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {years.map((year, index) => (
          <DropdownMenuItem
            key={year.studentId}
            onSelect={(event) => {
              event.preventDefault();
              choose(year);
            }}
            className="gap-2"
          >
            <Check
              className={cn('size-4 shrink-0', year.current ? 'opacity-100' : 'opacity-0')}
              aria-hidden
            />
            <span className="flex-1 truncate">{year.name}</span>
            {/* The year they joined in, named once. It is the answer to "how far
                back does this go", which is the question the list raises. */}
            {index === 0 && (
              <Badge variant="secondary" className="text-[0.65rem]">
                Joined
              </Badge>
            )}
          </DropdownMenuItem>
        ))}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
