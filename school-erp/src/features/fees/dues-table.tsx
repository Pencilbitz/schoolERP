'use client';

import { Search, Send, X } from '@/components/icons';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import type { ReachMap } from '@/features/fees/dues-recipients';
import {
  DuesReminderDialog,
  type LiveChannels,
  type ReminderTarget,
} from '@/features/fees/dues-reminder-dialog';
import { standingOf } from '@/features/fees/dues-standing';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { DuesRow } from '@/features/fees/student-fee-data';

/** Kept in step with REMINDER_LIMIT in the action, which is the real bound. */
const LIMIT = 40;

/**
 * The dues list, and chasing it.
 *
 * Selection is the whole reason this is a client component. A school does not
 * message a class — it messages the six families who have not paid, having
 * looked at the list and decided. A "remind everyone overdue" button with no
 * selection would send to a family who paid at the counter this morning and has
 * not been keyed in yet, which is how a school teaches parents to ignore it.
 *
 * "Select every defaulter" is offered as a starting point precisely because it
 * is a starting point: it ticks boxes the clerk can then untick.
 *
 * ── Why one row can be chased on its own ───────────────────────────────────
 * The commonest act on this screen is not a bulk send. It is a clerk with a
 * parent on the phone, or a class teacher who has just been asked about one
 * child. Making that person tick a box, scroll to a toolbar and press a button
 * meant for forty families is three steps for a job that is one — so every row
 * with money outstanding carries its own Remind, opening the same dialog with
 * the same choices, pre-loaded with that family alone.
 */
export function DuesTable({
  classId,
  rows,
  canRemind,
  live,
  reach,
  schoolName,
}: {
  classId: string;
  rows: DuesRow[];
  canRemind: boolean;
  live: LiveChannels;
  /** Which addresses each chaseable family holds. Booleans, never addresses. */
  reach: ReachMap;
  /** Signs the chat message and the email, exactly as the send will. */
  schoolName: string;
}) {
  const router = useRouter();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [query, setQuery] = useState('');
  const [targets, setTargets] = useState<ReminderTarget[] | null>(null);

  /**
   * Searching in the browser rather than in the URL.
   *
   * The class is already loaded — every row of it, priced and totalled — so
   * narrowing to "sha" is a filter over an array the page is holding, not a
   * round trip. A `?q=` parameter here would refetch forty students and
   * recompute forty fee structures to hide thirty-eight rows.
   */
  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return rows;
    return rows.filter(
      (row) =>
        row.name.toLowerCase().includes(needle) ||
        (row.admissionNo ?? '').toLowerCase().includes(needle),
    );
  }, [rows, query]);

  const chaseable = useMemo(
    () => visible.filter((row) => row.outstanding > 0).map((row) => row.studentId),
    [visible],
  );
  const defaulters = useMemo(
    () => visible.filter((row) => row.overdue > 0).map((row) => row.studentId),
    [visible],
  );

  const byId = useMemo(() => new Map(rows.map((row) => [row.studentId, row])), [rows]);

  function toggle(id: string, on: boolean) {
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function selectAll(ids: string[]) {
    setPicked(new Set(ids.slice(0, LIMIT)));
    if (ids.length > LIMIT) {
      toast.info(`Selected the first ${LIMIT}. Send those, then select the rest.`);
    }
  }

  function targetsFor(ids: string[]): ReminderTarget[] {
    return ids
      .map((id) => byId.get(id))
      .filter((row): row is DuesRow => row != null && row.outstanding > 0)
      .map((row) => ({
        studentId: row.studentId,
        name: row.name,
        outstanding: row.outstanding,
        overdue: row.overdue,
      }));
  }

  return (
    <>
      {/* One band above the table carrying both jobs it has: finding a child,
          and picking a set of them. Two bands would put a rule between a search
          box and the rows it filters. */}
      <div className="flex flex-wrap items-center gap-2 border-b border-border bg-surface px-4 py-3">
        <div className="relative min-w-56 flex-1">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Find a name or admission number…"
            aria-label="Search this class"
            className="h-9 pl-8"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Clear the search"
              className="absolute top-1/2 right-2 -translate-y-1/2 rounded-sm p-0.5 text-muted-foreground hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
            >
              <X className="size-3.5" aria-hidden />
            </button>
          )}
        </div>

        {/* Absent, not disabled, when there is nothing to select.

            "Select 0 defaulters" beside "Select all 0 with dues" is two greyed
            buttons offering to do nothing, and a cleared class is the commonest
            state of a class late in the year — so the screen a school sees most
            often was the one carrying the most dead furniture. The count is
            already on the tab strip; a button is for acting, and here there is
            no action. */}
        {canRemind && chaseable.length > 0 && (
          <div className="flex flex-wrap items-center gap-2">
            {defaulters.length > 0 && (
              <Button variant="outline" size="sm" onClick={() => selectAll(defaulters)}>
                Select {defaulters.length} defaulter{defaulters.length === 1 ? '' : 's'}
              </Button>
            )}
            <Button variant="ghost" size="sm" onClick={() => selectAll(chaseable)}>
              Select all {chaseable.length} with dues
            </Button>
          </div>
        )}
      </div>

      {/* The selection bar exists only while there is a selection. A permanent
          "0 selected · Send" strip is a button that does nothing sitting above
          every class the school opens. */}
      {canRemind && picked.size > 0 && (
        <div className="flex flex-wrap items-center gap-2 border-b border-border bg-primary-subtle/50 px-4 py-2.5">
          <span className="text-sm font-medium">
            {picked.size} {picked.size === 1 ? 'family' : 'families'} selected
          </span>
          <span className="text-sm text-muted-foreground tabular-nums">
            ·{' '}
            {formatCurrency(
              [...picked].reduce((sum, id) => sum + (byId.get(id)?.outstanding ?? 0), 0),
            )}{' '}
            outstanding
          </span>
          <span className="ml-auto flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setPicked(new Set())}>
              Clear
            </Button>
            <Button size="sm" onClick={() => setTargets(targetsFor([...picked]))}>
              <Send className="size-4" aria-hidden />
              Send reminder
            </Button>
          </span>
        </div>
      )}

      {/* No frame of its own: this table is rendered inside a `LedgerSheet`,
          and a second border inside the first reads as a table dropped onto a
          card rather than a page of the same ledger. */}
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              {canRemind && (
                <th className="w-10">
                  <span className="sr-only">Select</span>
                </th>
              )}
              <th>Student</th>
              <th>Category</th>
              <th className="text-right">Charged</th>
              <th className="text-right">Received</th>
              <th className="text-right">Outstanding</th>
              <th className="text-right">Overdue</th>
              <th className="text-right">Late fee</th>
              {canRemind && (
                <th className="w-24 text-right">
                  <span className="sr-only">Remind</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {visible.map((row) => {
              const standing = standingOf(row);
              const on = picked.has(row.studentId);

              return (
                <tr
                  key={row.studentId}
                  className={cn(
                    'transition-colors',
                    row.unpriced && 'opacity-70',
                    on ? 'bg-primary-subtle/30' : 'hover:bg-accent/40',
                  )}
                >
                  {canRemind && (
                    <td className="px-4 py-3">
                      <Checkbox
                        checked={on}
                        onCheckedChange={(value) => toggle(row.studentId, value === true)}
                        // Nothing owed, nothing to chase.
                        disabled={row.outstanding <= 0}
                        aria-label={`Select ${row.name}`}
                      />
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <Link
                      href={`/students/${row.studentId}/fees`}
                      className="font-medium hover:underline"
                    >
                      {row.name}
                    </Link>
                    <p className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
                      <span>{row.admissionNo ?? 'No admission number'}</span>
                      <Badge variant={standing.variant}>{standing.label}</Badge>
                    </p>
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {row.unpriced ? (
                      <span className="text-warning-strong">Not priced</span>
                    ) : (
                      (row.categoryName ?? 'Not allocated')
                    )}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatCurrency(row.payable)}
                  </td>
                  <td className="px-4 py-3 text-right tabular-nums">
                    {formatCurrency(row.received)}
                  </td>
                  <td
                    className={cn(
                      'px-4 py-3 text-right font-semibold tabular-nums',
                      row.outstanding > 0
                        ? 'text-warning-strong'
                        : row.outstanding < 0
                          ? 'text-info-strong'
                          : 'text-success-strong',
                    )}
                  >
                    {row.outstanding < 0
                      ? `${formatCurrency(Math.abs(row.outstanding))} cr`
                      : formatCurrency(row.outstanding)}
                  </td>
                  <td
                    className={cn(
                      'px-4 py-3 text-right tabular-nums',
                      row.overdue > 0 ? 'font-semibold text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {row.overdue > 0 ? formatCurrency(row.overdue) : '—'}
                  </td>
                  <td
                    className={cn(
                      'px-4 py-3 text-right tabular-nums',
                      row.lateFee > 0 ? 'text-destructive' : 'text-muted-foreground',
                    )}
                  >
                    {row.lateFee > 0 ? formatCurrency(row.lateFee) : '—'}
                  </td>
                  {canRemind && (
                    <td className="px-4 py-3 text-right">
                      {row.outstanding > 0 && (
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => setTargets(targetsFor([row.studentId]))}
                        >
                          <Send className="size-3.5" aria-hidden />
                          Remind
                        </Button>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}

            {visible.length === 0 && (
              <tr>
                <td
                  colSpan={canRemind ? 9 : 7}
                  className="px-4 py-10 text-center text-sm text-muted-foreground"
                >
                  Nobody in this class matches “{query}”.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <DuesReminderDialog
        classId={classId}
        targets={targets}
        live={live}
        reach={reach}
        schoolName={schoolName}
        onOpenChange={(open) => !open && setTargets(null)}
        onSent={() => {
          setPicked(new Set());
          // The action revalidates the path; this is what makes the open page
          // pick that up without the clerk reloading it.
          router.refresh();
        }}
      />
    </>
  );
}
