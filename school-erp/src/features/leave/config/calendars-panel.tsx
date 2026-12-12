'use client';

import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { CalendarRange, Check, Loader2, Lock, LockOpen, Pencil, Plus, Trash2 } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  deleteLeaveCalendar,
  saveLeaveCalendar,
  setLeaveCalendarClosed,
} from '@/features/leave/actions';
import type { LeaveCalendarSummary } from '@/features/leave/config/queries';
import { suggestCalendarName } from '@/features/leave/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export interface CalendarsPanelProps {
  calendars: LeaveCalendarSummary[];
  /** Opening and closing dates the school's own rule would give the next year. */
  suggested: { starts_on: string; ends_on: string };
  canEdit: boolean;
}

interface CalendarDraft {
  id?: string;
  name: string;
  starts_on: string;
  ends_on: string;
  /** False once somebody types over the suggestion, so it stops being rewritten. */
  autoName: boolean;
}

/**
 * The leave years themselves — created, not derived.
 *
 * ── Why this screen exists ───────────────────────────────────────────────────
 * Until 0510 a leave year was a calculation, not a record: `leave_settings`
 * held a start month and everything else worked the period out from it. That
 * made three things impossible and one thing dangerous. A year could not run
 * for anything but twelve months; a year could never be marked finished; and
 * changing the start month silently re-labelled every balance already written,
 * because the same arithmetic that decided which year a date belonged to
 * yesterday now answered differently.
 *
 * So the period is a row, and this is where it is made. The settings under
 * Year & Rules survive as the DEFAULT this screen pre-fills from — a school
 * that runs April to March still only has to confirm the dates — but the row is
 * what the ledger keys on.
 *
 * ── Why the label is not a field ─────────────────────────────────────────────
 * `leave_year` is half of the balance ledger's key and the target of its
 * foreign key. A hand-typed one that disagreed with the opening date would file
 * a year's balances under a period whose dates say otherwise, so the action
 * derives it from `starts_on` and nothing on this screen can touch it. `name`
 * is free text because it is only ever shown.
 */
export function LeaveCalendarsPanel({ calendars, suggested, canEdit }: CalendarsPanelProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [draft, setDraft] = useState<CalendarDraft | null>(null);

  function openNew() {
    setDraft({
      name: suggestCalendarName(suggested.starts_on, suggested.ends_on),
      starts_on: suggested.starts_on,
      ends_on: suggested.ends_on,
      autoName: true,
    });
  }

  function openEdit(row: LeaveCalendarSummary) {
    setDraft({
      id: row.id,
      name: row.name,
      starts_on: row.startsOn,
      ends_on: row.endsOn,
      autoName: false,
    });
  }

  /** Retitle along with the dates until somebody names it themselves. */
  function setDates(next: Partial<Pick<CalendarDraft, 'starts_on' | 'ends_on'>>) {
    setDraft((current) => {
      if (!current) return current;
      const merged = { ...current, ...next };
      return merged.autoName
        ? { ...merged, name: suggestCalendarName(merged.starts_on, merged.ends_on) }
        : merged;
    });
  }

  function save() {
    if (!draft) return;
    startTransition(async () => {
      const result = await saveLeaveCalendar({
        id: draft.id,
        name: draft.name,
        starts_on: draft.starts_on,
        ends_on: draft.ends_on,
      });
      if (toastResult(result, draft.id ? 'Leave year updated.' : 'Leave year created.') !== undefined) {
        setDraft(null);
        router.refresh();
      }
    });
  }

  function toggleClosed(row: LeaveCalendarSummary) {
    startTransition(async () => {
      const result = await setLeaveCalendarClosed({ id: row.id, is_closed: !row.isClosed });
      const message = row.isClosed
        ? `${row.name} is open again.`
        : `${row.name} is closed. No balance in it can change until it is re-opened.`;
      if (toastResult(result, message) !== undefined) router.refresh();
    });
  }

  function remove(row: LeaveCalendarSummary) {
    startTransition(async () => {
      const result = await deleteLeaveCalendar({ id: row.id, is_closed: row.isClosed });
      if (toastResult(result, `${row.name} removed.`) !== undefined) router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Leave years</CardTitle>
            <CardDescription>
              Each leave year is created once, with the day it opens and the day it closes.
              Every balance, quota and request is filed under the year its
              dates cover. So next year starts empty, instead of inheriting a
              number nobody confirmed.
            </CardDescription>
          </div>
          {canEdit && (
            <Button size="sm" onClick={openNew}>
              <Plus className="size-4" aria-hidden />
              Create leave year
            </Button>
          )}
        </CardHeader>

        <CardContent>
          {calendars.length === 0 ? (
            <EmptyState
              icon={CalendarRange}
              title="No leave year has been created yet"
              description="Leave still works, and falls back to the start month set under Year and Rules. But nothing can be closed off or carried forward until the period is set here."
              action={
                canEdit ? (
                  <Button size="sm" onClick={openNew}>
                    <Plus className="size-4" aria-hidden />
                    Create the first leave year
                  </Button>
                ) : undefined
              }
              className="border-0 bg-transparent py-10"
            />
          ) : (
            <ul className="grid gap-3 lg:grid-cols-2">
              {calendars.map((row) => (
                <li
                  key={row.id}
                  className={cn(
                    'rounded-none border bg-card p-3 transition-colors hover:border-border/60',
                    row.isCurrent && 'border-primary/40 bg-primary-subtle/20',
                    row.isClosed && 'opacity-75',
                  )}
                >
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="font-semibold">{row.name}</span>
                        <StateBadge row={row} />
                      </div>
                      <p className="mt-0.5 text-sm text-muted-foreground">
                        {formatDate(row.startsOn)} — {formatDate(row.endsOn)}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {row.balanceCount === 0
                          ? 'Nothing filed against it yet'
                          : `${row.balanceCount} balance row${row.balanceCount === 1 ? '' : 's'}`}
                      </p>
                    </div>

                    {canEdit && (
                      <div className="flex shrink-0 items-center gap-1">
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={pending || row.isClosed}
                          onClick={() => openEdit(row)}
                          title={row.isClosed ? 'Re-open the year before changing its dates' : undefined}
                        >
                          <Pencil className="size-4" aria-hidden />
                          <span className="sr-only">Edit {row.name}</span>
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={pending}
                          onClick={() => toggleClosed(row)}
                        >
                          {row.isClosed ? (
                            <LockOpen className="size-4" aria-hidden />
                          ) : (
                            <Lock className="size-4" aria-hidden />
                          )}
                          <span className="sr-only">
                            {row.isClosed ? 'Re-open' : 'Close'} {row.name}
                          </span>
                        </Button>
                        {row.balanceCount === 0 && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => remove(row)}
                          >
                            <Trash2 className="size-4 text-destructive" aria-hidden />
                            <span className="sr-only">Delete {row.name}</span>
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Dialog open={draft !== null} onOpenChange={(open) => !open && setDraft(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>{draft?.id ? 'Edit leave year' : 'Create leave year'}</DialogTitle>
            <DialogDescription>
              The opening date decides which year the balances are filed under. So it cannot
              be changed once anything has been written against it.
            </DialogDescription>
          </DialogHeader>

          {draft && (
            <div className="grid gap-3">
              <div className="grid gap-1.5">
                <Label htmlFor="leave-calendar-name">Name</Label>
                <Input
                  id="leave-calendar-name"
                  value={draft.name}
                  onChange={(event) =>
                    setDraft({ ...draft, name: event.target.value, autoName: false })
                  }
                  placeholder="2026-27"
                />
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="leave-calendar-start">Opens on</Label>
                  <Input
                    id="leave-calendar-start"
                    type="date"
                    value={draft.starts_on}
                    onChange={(event) => setDates({ starts_on: event.target.value })}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="leave-calendar-end">Closes on</Label>
                  <Input
                    id="leave-calendar-end"
                    type="date"
                    value={draft.ends_on}
                    onChange={(event) => setDates({ ends_on: event.target.value })}
                  />
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                Two leave years cannot cover the same day. A period that overlaps one already here
                is refused, and it says which.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button variant="outline" onClick={() => setDraft(null)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={save} disabled={pending || !draft?.name || !draft?.starts_on || !draft?.ends_on}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Check className="size-4" aria-hidden />
              )}
              {draft?.id ? 'Save' : 'Create'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/** Where this period sits relative to today, and whether it is still writable. */
function StateBadge({ row }: { row: LeaveCalendarSummary }) {
  if (row.isClosed) {
    return (
      <Badge variant="secondary">
        <Lock className="size-3" aria-hidden />
        Closed
      </Badge>
    );
  }
  if (row.isCurrent) return <Badge>Current</Badge>;

  // Local date rather than `toISOString()`: IST turns local midnight into
  // yesterday, which would call the current year "upcoming" for six hours a day.
  const now = new Date();
  const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(
    now.getDate(),
  ).padStart(2, '0')}`;

  return <Badge variant="outline">{row.startsOn > today ? 'Upcoming' : 'Ended'}</Badge>;
}
