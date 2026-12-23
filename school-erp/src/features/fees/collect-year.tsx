'use client';

import { CalendarRange } from '@/components/icons';
import { useRouter, useSearchParams } from 'next/navigation';

import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';

/**
 * "All years" is a value in the URL, not the absence of one.
 *
 * The list defaults to the year the app is in — see the page — so an absent
 * parameter already means "this year". Somebody who deliberately widens the
 * roll to every enrolment needs to say so in a way that survives the round trip
 * back from a receipt, and an empty parameter cannot say it.
 */
const ALL = 'all';

/**
 * The academic year OF THIS LIST — and of nothing else.
 *
 * ── Why it is not the year switcher in the masthead ─────────────────────────
 * There are two different years in play on this screen. The switcher under the
 * school name in the shell is the app's year: a cookie every screen in the ERP
 * reads, and changing it changes what the whole building is looking at. This
 * one is a filter on `students.academic_session_id` — it decides which
 * enrolments appear in the roll below and touches nothing else.
 *
 * The app's year is deliberately NOT repeated on this page. It was, briefly,
 * and two year controls a hand's width apart is how a clerk changes the wrong
 * one: the shell's is the only place it lives.
 *
 * ── Why it sits on the list instead of in the filter bar ────────────────────
 * It used to be the first control in the filter bar, where it read as a fifth
 * way to narrow a search and a clerk could reasonably think it was the app's
 * year moved. On the list's own header, above the rows it governs and captioned
 * as such, it is obviously scoped to the thing underneath it.
 */
export function CollectListYear({
  sessions,
  selected,
  className,
}: {
  sessions: { id: string; name: string }[];
  /** The year the roll below is actually showing: an id, or `all`. */
  selected: string;
  className?: string;
}) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const value = selected;
  const current = sessions.find((row) => row.id === value);

  function choose(next: string) {
    const search = new URLSearchParams(params.toString());
    search.set('session', next);
    // A different year is a different roll, so page 3 of the old one is gone,
    // and so is its class: classes are set up again for each year. Balances
    // are only loaded for a chosen class, so that filter goes with it.
    for (const key of ['page', 'class', 'section', 'dues']) search.delete(key);
    startTransition(() => router.push(`?${search.toString()}`));
  }

  if (sessions.length === 0) return null;

  return (
    <div className={cn('flex items-center gap-2', className)}>
      <CalendarRange className="size-4 shrink-0 text-surface-foreground" aria-hidden />
      <div className="leading-tight">
        <p className="text-xs font-medium text-surface-foreground">Academic year</p>
        {/* The caption doubles as the loading line. A separate "Loading…"
            after the picker held its width even while invisible, so the
            picker stopped short of the card's right edge. */}
        <p aria-live="polite" className="text-[0.7rem] text-muted-foreground">
          {pending ? 'Loading…' : 'This list only'}
        </p>
      </div>
      <Select value={value} onValueChange={choose}>
        {/* Label passed as children — a trigger left to fill itself from an
            unmounted `SelectItem` paints blank on first render. */}
        <SelectTrigger size="sm" className="w-44 bg-background" aria-label="Academic year of this list">
          <SelectValue>{current?.name ?? 'All years'}</SelectValue>
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All years</SelectItem>
          {sessions.map((session) => (
            <SelectItem key={session.id} value={session.id}>
              {session.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}
