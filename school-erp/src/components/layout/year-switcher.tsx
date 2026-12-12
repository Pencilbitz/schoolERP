'use client';

import { CalendarRange, Check, ChevronDown, Loader2, Lock } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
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
import { selectAcademicYear } from '@/features/academic-year/actions';
import { useTransition } from '@/hooks/use-transition';
import type { AcademicYearOption } from '@/lib/academic-year';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * The one control that decides which academic year the whole app is showing.
 *
 * It sits directly under the school name because that is the pair which answers
 * "whose data, and from when" — the two questions a reader needs settled before
 * anything else on screen means anything. Per-page pickers could not make that
 * promise: each screen quietly reset to the current year, so opening Students in
 * 2024-25 and then clicking Fees put you back in the present without a word.
 *
 * Choosing a year that is not the active one puts the app into read-only, which
 * this says out loud rather than leaving the user to discover it from a failed
 * save. The lock itself is enforced on the server; this is the part that
 * explains it.
 */
export function YearSwitcher({
  years,
  selected,
  active,
  isHistorical,
}: {
  years: AcademicYearOption[];
  selected: AcademicYearOption | null;
  active: AcademicYearOption | null;
  isHistorical: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

  if (years.length === 0) return null;

  function choose(id: string) {
    if (id === selected?.id) return setOpen(false);
    startTransition(async () => {
      // Checked on `ok` rather than through `toastResult`'s return: this action
      // resolves to `null` on success, which is falsy, so a truthiness test
      // would treat every successful switch as a failure.
      const result = await selectAcademicYear(id);
      if (!result.ok) return void toastResult(result);
      setOpen(false);
      // The action revalidates the whole layout, so the shell, the page and the
      // read-only badge all come back agreeing on the new year.
      router.refresh();
    });
  }

  return (
    <DropdownMenu open={open} onOpenChange={setOpen}>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          suppressHydrationWarning
          disabled={pending}
          aria-label={`Academic year: ${selected?.name ?? 'not set'}`}
          className={cn(
            'flex items-center gap-1.5 rounded-full py-1 pr-2 pl-2.5 text-left text-xs transition-colors',
            'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
            // A tinted pill rather than muted text. This scopes every figure on
            // every screen, and in a bar of grey controls the one thing that
            // silently changes what all of them mean should not be the quietest
            // thing in it. The historical state keeps its own warning colour —
            // that is a stronger claim than "this is important", it is "this is
            // read-only", and it has to beat the tint rather than blend into it.
            isHistorical
              ? 'bg-warning-subtle text-warning-strong ring-1 ring-warning/50 ring-inset hover:bg-warning/25'
              : 'bg-primary-subtle text-primary-subtle-foreground ring-1 ring-primary/20 ring-inset hover:bg-primary/15',
          )}
        >
          {isHistorical ? (
            <Lock className="size-3.5 shrink-0" aria-hidden />
          ) : (
            <CalendarRange className="size-3.5 shrink-0 opacity-80" aria-hidden />
          )}
          <span className="truncate font-semibold tracking-tight">
            {selected?.name ?? 'Session not set'}
          </span>
          {pending ? (
            <Loader2 className="size-3 shrink-0 animate-spin" aria-hidden />
          ) : (
            <ChevronDown className="size-3 shrink-0 opacity-70" aria-hidden />
          )}
        </button>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="start" className="w-64">
        <DropdownMenuLabel className="text-xs font-normal text-muted-foreground">
          Everything in the app follows this year
        </DropdownMenuLabel>
        <DropdownMenuSeparator />
        {years.map((year) => (
          <DropdownMenuItem
            key={year.id}
            onSelect={(event) => {
              event.preventDefault();
              choose(year.id);
            }}
            className="gap-2"
          >
            <Check
              className={cn(
                'size-4 shrink-0',
                year.id === selected?.id ? 'opacity-100' : 'opacity-0',
              )}
              aria-hidden
            />
            <span className="flex-1 truncate">{year.name}</span>
            {year.is_active ? (
              <Badge variant="secondary" className="text-[0.65rem]">
                Current
              </Badge>
            ) : (
              <Lock className="size-3 text-muted-foreground" aria-hidden />
            )}
          </DropdownMenuItem>
        ))}

        {isHistorical && active && (
          <>
            <DropdownMenuSeparator />
            <p className="px-2 py-1.5 text-xs text-muted-foreground">
              {selected?.name} has closed. Its records can be read and printed, but not changed.
            </p>
          </>
        )}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
