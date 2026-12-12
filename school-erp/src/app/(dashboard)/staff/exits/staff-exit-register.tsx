'use client';

import { Check, FileSignature, Loader2, LogOut, Search, Undo2, X } from '@/components/icons';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Button } from '@/components/ui/button';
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
import { Textarea } from '@/components/ui/textarea';
import {
  decideStaffExit,
  relieveStaff,
  reverseStaffRelief,
} from '@/features/staff/exit-actions';
import { ExitLetterDialog, type ExitLetterDesign } from './exit-letter-dialog';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export type StaffExitStatus = 'requested' | 'approved' | 'rejected' | 'relieved';

export interface RegisterStaffExit {
  id: string;
  staffId: string;
  staffName: string;
  employeeNo: string | null;
  department: string | null;
  designation: string | null;
  lastWorkingDay: string;
  reason: string;
  destination: string | null;
  status: StaffExitStatus;
  relievedOn: string | null;
  requestedByName: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
}

/** How many rows sit behind each tab, so the register can be read without opening them. */
export interface StaffExitCounts {
  requested: number;
  approved: number;
  relieved: number;
  rejected: number;
}

/**
 * Each status owns a pill, a rail colour and a sentence.
 *
 * The rail is what makes a page of thirty resignations scannable: the two rows
 * waiting for somebody are amber down their left edge, and the eye finds them
 * before it has read a name.
 */
const STATUS: Record<StaffExitStatus, { label: string; pill: string; rail: string }> = {
  requested: {
    label: 'Waiting',
    pill: 'bg-warning/15 text-warning-strong',
    rail: 'bg-warning',
  },
  approved: {
    label: 'Approved — still working',
    pill: 'bg-primary/10 text-primary-strong',
    rail: 'bg-primary',
  },
  rejected: {
    label: 'Refused',
    pill: 'bg-destructive-subtle text-destructive',
    rail: 'bg-destructive/60',
  },
  relieved: {
    label: 'Relieved',
    pill: 'bg-muted text-muted-foreground',
    rail: 'bg-border',
  },
};

/**
 * Resignations, from the letter to the last day.
 *
 * ── Why "approved" does not say "leaving" ──────────────────────────────────
 * Because they are not. Somebody serving notice is on the timetable, in the
 * staffroom and on payroll, and a register that greys them out the moment the
 * head agrees is a register that has them gone a month early. The status says
 * "still working" for exactly that reason, and the row that removes them is a
 * separate button on a separate day.
 */
export function StaffExitRegister({
  exits,
  counts,
  canDecide,
  canIssue,
  designs,
  missingSamples,
  routedTo,
}: {
  exits: RegisterStaffExit[];
  counts: StaffExitCounts;
  canDecide: boolean;
  /** Whether this person may issue — and design — the letters. */
  canIssue: boolean;
  /** The staff letter designs this school has, for the letter dialog. */
  designs: ExitLetterDesign[];
  /** How many of the three samples it does not have. */
  missingSamples: number;
  /** The people this school routes staff exits to, by name. */
  routedTo: string[];
}) {
  const [deciding, setDeciding] = useState<{ exit: RegisterStaffExit; approve: boolean } | null>(
    null,
  );
  const [relieving, setRelieving] = useState<RegisterStaffExit | null>(null);
  const [lettering, setLettering] = useState<RegisterStaffExit | null>(null);

  return (
    <>
      <Filters counts={counts} />

      {exits.length === 0 ? (
        <p className="rounded-lg border border-border bg-surface/60 px-4 py-12 text-center text-sm text-muted-foreground">
          Nothing here. A resignation is raised from the button above, or from a staff member’s
          own record.
        </p>
      ) : (
        <ul className="space-y-3">
          {exits.map((exit) => (
            <ExitRow
              key={exit.id}
              exit={exit}
              canDecide={canDecide}
              canIssue={canIssue}
              routedTo={routedTo}
              onDecide={(approve) => setDeciding({ exit, approve })}
              onRelieve={() => setRelieving(exit)}
              onLetter={() => setLettering(exit)}
            />
          ))}
        </ul>
      )}

      <DecisionDialog target={deciding} onDone={() => setDeciding(null)} />
      <RelieveDialog exit={relieving} onDone={() => setRelieving(null)} />
      {/*
        One dialog for the whole page rather than one per row. Thirty rows meant
        thirty mounted previews, each holding a merged A4 page — and the letter
        being written is always exactly one.
      */}
      <ExitLetterDialog
        exit={lettering}
        designs={designs}
        missingSamples={missingSamples}
        canDesign={canIssue}
        open={Boolean(lettering)}
        onOpenChange={(next) => {
          if (!next) setLettering(null);
        }}
      />
    </>
  );
}

/** Initials for the avatar — two words is as far as a circle this size reads. */
function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}

/** Whole days from today to a date, negative once it has passed. */
function daysUntil(date: string): number {
  const then = new Date(`${date}T00:00:00`);
  const now = new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00');
  return Math.round((then.getTime() - now.getTime()) / 86_400_000);
}

/**
 * How long is left, said the way a staffroom says it.
 *
 * Only on somebody who is actually going — a refused resignation counting down
 * to a last working day that will never happen is the register contradicting
 * itself, and a relieved one counting down to a day already served is noise.
 */
function noticeLeft(exit: RegisterStaffExit): string | null {
  if (exit.status !== 'approved' && exit.status !== 'requested') return null;

  const days = daysUntil(exit.lastWorkingDay);
  if (days < 0) return `${Math.abs(days)} day${Math.abs(days) === 1 ? '' : 's'} ago`;
  if (days === 0) return 'Today';
  if (days === 1) return 'Tomorrow';
  if (days <= 45) return `In ${days} days`;
  return null;
}

/** One labelled fact from the resignation, or nothing when there is none to state. */
function Fact({ label, value }: { label: string; value: string | null }) {
  if (!value) return null;

  return (
    <div className="min-w-0">
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-0.5 truncate text-sm" title={value}>
        {value}
      </dd>
    </div>
  );
}

/**
 * One resignation, as a card with three bands: who is going and when, what was
 * decided, and what can be done about it.
 *
 * The bands are always in that order, whatever the status, so somebody running
 * down the page reads the same shape thirty times rather than hunting for the
 * button in a layout that moves.
 *
 * ── Why the dates are a labelled grid and not a sentence ───────────────────
 * They were a sentence: "Last working day 14 Sep 2026 — Relocating (going to
 * Pune)". It reads well and it does not SCAN — the date, the reason and the
 * destination are three different questions, and finding the date on row
 * nineteen meant reading nineteen sentences. Labelled cells put every card's
 * date in the same place on the card, which is what turns a page of thirty into
 * something an HR clerk can run an eye down. Empty cells are omitted rather
 * than dashed: a column of "—" is a column that has to be read to be dismissed.
 */
function ExitRow({
  exit,
  canDecide,
  canIssue,
  routedTo,
  onDecide,
  onRelieve,
  onLetter,
}: {
  exit: RegisterStaffExit;
  canDecide: boolean;
  canIssue: boolean;
  routedTo: string[];
  onDecide: (approve: boolean) => void;
  onRelieve: () => void;
  onLetter: () => void;
}) {
  const status = STATUS[exit.status];

  /*
   * A last working day that has been and gone on somebody still on the staff is
   * the one row on this register that costs money: they are off the premises
   * and on payroll until a human presses Relieve. Nothing else on the card says
   * so, because "Approved" reads like the job is done.
   */
  const overdue =
    exit.status === 'approved' && exit.lastWorkingDay < new Date().toISOString().slice(0, 10);

  const countdown = noticeLeft(exit);

  return (
    <li
      className={cn(
        'relative overflow-hidden rounded-none border bg-card pl-5 transition-colors',
        exit.status === 'requested' || overdue ? 'border-warning/40' : 'border-border',
        'hover:border-border/70',
      )}
    >
      <span className={cn('absolute inset-y-0 left-0 w-1', status.rail)} aria-hidden />

      <div className="space-y-3 p-4 pl-0">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 items-start gap-3">
            <Avatar className="mt-0.5 size-9 shrink-0">
              <AvatarFallback className="text-xs">{initials(exit.staffName)}</AvatarFallback>
            </Avatar>

            <div className="min-w-0">
              <p className="font-medium">
                <Link href={`/staff/${exit.staffId}`} className="hover:underline">
                  {exit.staffName}
                </Link>
                {exit.employeeNo && (
                  <span className="ml-2 font-normal text-muted-foreground">{exit.employeeNo}</span>
                )}
              </p>
              <p className="truncate text-sm text-muted-foreground">
                {[exit.designation, exit.department].filter(Boolean).join(' · ') ||
                  'No designation on record'}
              </p>
            </div>
          </div>

          <div className="shrink-0 text-right">
            <span
              className={cn(
                'inline-block rounded-full px-2 py-0.5 text-xs font-medium',
                status.pill,
              )}
            >
              {status.label}
            </span>
            {countdown && (
              <p
                className={cn(
                  'mt-1 text-xs',
                  overdue ? 'font-medium text-warning-strong' : 'text-muted-foreground',
                )}
              >
                {overdue ? `Last day was ${countdown}` : `Last day ${countdown.toLowerCase()}`}
              </p>
            )}
          </div>
        </div>

        <dl className="grid gap-3 border-t border-border/60 pt-3 sm:grid-cols-2 lg:grid-cols-4">
          <Fact label="Last working day" value={formatDate(exit.lastWorkingDay)} />
          <Fact label="Reason" value={exit.reason} />
          <Fact label="Going to" value={exit.destination} />
          <Fact
            label="Relieved on"
            value={exit.relievedOn ? formatDate(exit.relievedOn) : null}
          />
        </dl>

        <p className="text-xs text-muted-foreground">
          Raised by {exit.requestedByName ?? 'somebody since removed'}
          {exit.decidedByName && ` · decided by ${exit.decidedByName}`}
          {exit.decisionNote && ` — ${exit.decisionNote}`}
        </p>

        {overdue && (
          <p className="rounded-md border border-warning/40 bg-warning/5 p-2.5 text-sm">
            Their last working day has passed, but they are still on the staff — on the
            timetable, in the pickers and on payroll. <strong>Relieve</strong> is the step that ends that.
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {exit.status === 'requested' && !canDecide && routedTo.length > 0 && (
            <span className="mr-auto text-xs text-muted-foreground">
              Waiting for {routedTo.join(' or ')}
            </span>
          )}

          {/*
            Offered from the day the resignation is agreed, not only after the
            relief. The acceptance letter is issued on the approval — and the
            picker itself withholds the two designs that state somebody has
            already gone, which is where that rule belongs: it is a fact about
            the WORDS on a design, not about this button.
          */}
          {canIssue && (exit.status === 'approved' || exit.status === 'relieved') && (
            <Button
              size="sm"
              variant={exit.status === 'relieved' ? 'outline' : 'ghost'}
              onClick={onLetter}
            >
              <FileSignature className="size-4" aria-hidden />
              Exit letter
            </Button>
          )}

          {exit.status === 'requested' && canDecide && (
            <>
              <Button size="sm" variant="outline" onClick={() => onDecide(false)}>
                <X className="size-4" aria-hidden />
                Refuse
              </Button>
              <Button size="sm" onClick={() => onDecide(true)}>
                <Check className="size-4" aria-hidden />
                Approve
              </Button>
            </>
          )}

          {exit.status === 'approved' && canDecide && (
            <Button size="sm" onClick={onRelieve}>
              <LogOut className="size-4" aria-hidden />
              Relieve
            </Button>
          )}

          {exit.status === 'relieved' && canDecide && (
            <ReverseButton exitId={exit.id} name={exit.staffName} />
          )}
        </div>
      </div>
    </li>
  );
}

function ReverseButton({ exitId, name }: { exitId: string; name: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={pending}
      title={`Put ${name} back on the staff`}
      onClick={() =>
        startTransition(async () => {
          const result = await reverseStaffRelief(exitId);
          if (toastResult(result, `${name} is back on the staff.`)) router.refresh();
        })
      }
    >
      {pending ? (
        <Loader2 className="size-4 animate-spin" aria-hidden />
      ) : (
        <Undo2 className="size-4" aria-hidden />
      )}
      Put back
    </Button>
  );
}

function DecisionDialog({
  target,
  onDone,
}: {
  target: { exit: RegisterStaffExit; approve: boolean } | null;
  onDone: () => void;
}) {
  const router = useRouter();
  const [note, setNote] = useState('');
  const [pending, startTransition] = useTransition();

  return (
    <Dialog
      open={Boolean(target)}
      onOpenChange={(next) => {
        if (!next) {
          setNote('');
          onDone();
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>
            {target?.approve ? 'Approve' : 'Refuse'} — {target?.exit.staffName}
          </DialogTitle>
          <DialogDescription>
            {target?.approve
              ? `${target?.exit.staffName} stays on the staff, on the timetable and on payroll until somebody relieves them — which is a separate step, on their last day.`
              : 'The request is refused and the record keeps the note. Nothing about their employment changes.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <Label htmlFor="staff-decision-note">Note</Label>
          <Textarea
            id="staff-decision-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={3}
            maxLength={300}
            placeholder={
              target?.approve ? 'Notice period waived by two weeks.' : 'Discussed; staying on.'
            }
          />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Cancel
          </Button>
          <Button
            variant={target?.approve ? 'default' : 'destructive'}
            disabled={pending}
            onClick={() => {
              if (!target) return;
              startTransition(async () => {
                const result = await decideStaffExit({
                  id: target.exit.id,
                  decision: target.approve ? 'approved' : 'rejected',
                  note: note.trim(),
                });
                if (toastResult(result, target.approve ? 'Approved.' : 'Refused.')) {
                  setNote('');
                  onDone();
                  router.refresh();
                }
              });
            }}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {target?.approve ? 'Approve' : 'Refuse'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The write that takes somebody off the staff. */
function RelieveDialog({ exit, onDone }: { exit: RegisterStaffExit | null; onDone: () => void }) {
  const router = useRouter();
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [pending, startTransition] = useTransition();

  return (
    <Dialog
      open={Boolean(exit)}
      onOpenChange={(next) => {
        if (!next) onDone();
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Relieve {exit?.staffName}</DialogTitle>
          <DialogDescription>
            This is the step that takes them off the staff: they become inactive, leave the
            directory’s active list and stop appearing where staff are picked. Their relieving
            letter and experience certificate are issued afterwards, from{' '}
            <strong>Exit letter</strong> on this row.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <Label htmlFor="relieved-on">
            Relieved on<span className="text-destructive"> *</span>
          </Label>
          <Input
            id="relieved-on"
            type="date"
            value={date}
            onChange={(event) => setDate(event.target.value)}
          />
          <p className="text-xs text-muted-foreground">
            Their last working day was {exit ? formatDate(exit.lastWorkingDay) : '—'}. The two are
            usually the same and do not have to be.
          </p>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Not yet
          </Button>
          <Button
            disabled={pending || !date}
            onClick={() => {
              if (!exit) return;
              startTransition(async () => {
                const result = await relieveStaff({ id: exit.id, relieved_on: date });
                if (toastResult(result, `${exit.staffName} has been relieved.`)) {
                  onDone();
                  router.refresh();
                }
              });
            }}
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Relieve
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The tabs, in the order somebody works down them. */
const TABS: { value: string; label: string; of?: keyof StaffExitCounts }[] = [
  { value: 'open', label: 'Open' },
  { value: 'requested', label: 'Waiting', of: 'requested' },
  { value: 'approved', label: 'To relieve', of: 'approved' },
  { value: 'relieved', label: 'Relieved', of: 'relieved' },
  { value: 'rejected', label: 'Refused', of: 'rejected' },
  { value: '__all__', label: 'All' },
];

/**
 * Status as tabs rather than a dropdown, with the counts on them, and a name to
 * search by.
 *
 * The dropdown hid the only question this screen is opened to answer — is there
 * anything waiting for me — behind a click, and answered it with a list whose
 * length you had to count. The counts are read from the same filters the tabs
 * apply, so the number on the tab and the rows behind it cannot disagree.
 */
function Filters({ counts }: { counts: StaffExitCounts }) {
  const router = useRouter();
  const params = useSearchParams();
  const active = params.get('status') ?? 'open';
  const query = params.get('q') ?? '';

  function go(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete('page');
    router.push(next.size ? `?${next.toString()}` : '?');
  }

  const open = counts.requested + counts.approved;

  return (
    <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-surface/60 p-2">
      <div className="flex flex-wrap items-center gap-1" role="tablist" aria-label="Exit status">
        {TABS.map((tab) => {
          const count = tab.value === 'open' ? open : tab.of ? counts[tab.of] : undefined;
          const on = active === tab.value;

          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => go({ status: tab.value === 'open' ? null : tab.value })}
              className={cn(
                'rounded-md px-3 py-1.5 text-sm font-medium transition-colors',
                on
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-accent hover:text-foreground',
              )}
            >
              {tab.label}
              {count !== undefined && (
                <span
                  className={cn(
                    'ml-1.5 tabular-nums',
                    on ? 'text-primary-foreground/80' : 'text-muted-foreground/70',
                  )}
                >
                  {count}
                </span>
              )}
            </button>
          );
        })}
      </div>

      <form
        className="ml-auto flex items-center gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get('q');
          go({ q: typeof value === 'string' && value.trim() ? value.trim() : null });
        }}
      >
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            name="q"
            type="search"
            defaultValue={query}
            placeholder="Name or employee no."
            aria-label="Search resignations"
            className="h-8 w-56 pl-8"
          />
        </div>
        <Button type="submit" size="sm" variant="outline">
          Search
        </Button>
      </form>
    </div>
  );
}
