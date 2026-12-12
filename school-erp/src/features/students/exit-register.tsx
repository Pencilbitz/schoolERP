'use client';

import {
  Check,
  CircleCheck,
  CircleX,
  Clock,
  FileText,
  Inbox,
  Layers,
  Loader2,
  Search,
  TriangleAlert,
  X,
} from '@/components/icons';
import type { AppIcon } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { DocumentRowActions } from '@/components/shared/document-row-actions';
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
import { decideExit, reprintTransferCertificate } from '@/features/students/actions';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ExitStatus } from '@/types/database';

export interface RegisterExit {
  id: string;
  studentId: string;
  studentName: string;
  admissionNo: string | null;
  classSection: string | null;
  leavingDate: string;
  reason: string;
  destination: string | null;
  status: ExitStatus;
  tcNo: string | null;
  issuedOn: string | null;
  duesAtIssue: number | null;
  duesWaivedReason: string | null;
  requestedByName: string | null;
  decidedByName: string | null;
  decisionNote: string | null;
  /** What the family owes RIGHT NOW — only meaningful before issue. */
  outstanding: number;
  ownRequest: boolean;
}

/** How many rows sit behind each tab, so the register can be read without opening them. */
export interface ExitCounts {
  requested: number;
  approved: number;
  issued: number;
  rejected: number;
}

/**
 * Each status owns a pill, a rail colour and a sentence.
 *
 * The rail is what makes a page of thirty exits scannable: the two rows waiting
 * for somebody are amber down their left edge, and the eye finds them before it
 * has read a name.
 */
const STATUS: Record<ExitStatus, { label: string; pill: string; rail: string }> = {
  requested: {
    label: 'Waiting',
    pill: 'bg-warning/15 text-warning-strong',
    rail: 'bg-warning',
  },
  approved: {
    label: 'Approved — TC not yet issued',
    pill: 'bg-primary/10 text-primary-strong',
    rail: 'bg-primary',
  },
  rejected: {
    label: 'Refused',
    pill: 'bg-destructive-subtle text-destructive',
    rail: 'bg-destructive/60',
  },
  issued: {
    label: 'Issued',
    pill: 'bg-success-subtle text-success-strong',
    rail: 'bg-success',
  },
};

/**
 * The exit register.
 *
 * ── Why the outstanding balance is on every open row ────────────────────────
 * A transfer certificate is the school's last leverage over an unpaid balance.
 * Whoever approves an exit needs to know what is owed BEFORE they agree, not at
 * the moment the certificate prints — by then the parent is at the counter with
 * their coat on.
 *
 * ── Why the certificate is not opened from here ────────────────────────────
 * It used to be: a dialog inside a dialog inside a pop-up. Issuing now happens
 * on the certificate's own page, where the paper is visible at the size it will
 * print and the lines a person has to type are boxes on it. This screen keeps
 * what a register is for — deciding, and finding the one row that needs you —
 * and hands the document itself over to the page that is only about the
 * document. Reprinting and saving a copy stay here, because neither needs the
 * paper on screen to be worth doing.
 */
export function ExitRegister({
  exits,
  counts,
  canDecide,
  routedTo,
  canPrint,
}: {
  exits: RegisterExit[];
  counts: ExitCounts;
  canDecide: boolean;
  /** The people this school routes exits to, by name. Empty means anyone with
   *  the grant — which is how this worked before 0085. */
  routedTo: string[];
  canPrint: boolean;
}) {
  const router = useRouter();
  const [deciding, setDeciding] = useState<{ exit: RegisterExit; approve: boolean } | null>(null);
  const [switching, startSwitch] = useTransition();

  return (
    <>
      <Filters
        counts={counts}
        routedTo={routedTo}
        pending={switching}
        navigate={(href) => startSwitch(() => router.push(href))}
      />

      {exits.length === 0 ? (
        <p
          className={cn(
            'rounded-lg border border-border bg-surface/60 px-4 py-12 text-center text-sm text-muted-foreground transition-opacity',
            switching && 'opacity-50',
          )}
        >
          Nothing here. Start one with Initiate TC above, from a student’s record, or in a batch.
        </p>
      ) : (
        <ul
          aria-busy={switching}
          className={cn('space-y-3 transition-opacity', switching && 'opacity-50')}
        >
          {exits.map((exit) => (
            <ExitRow
              key={exit.id}
              exit={exit}
              canDecide={canDecide}
              canPrint={canPrint}
              routedTo={routedTo}
              onDecide={(approve) => setDeciding({ exit, approve })}
            />
          ))}
        </ul>
      )}

      <DecisionDialog target={deciding} onDone={() => setDeciding(null)} />
    </>
  );
}

/**
 * One exit, as a card with three bands: who and where they are going, what the
 * money says, and what can be done about it.
 *
 * The bands are always in that order, whatever the status, so a clerk running
 * down the page reads the same shape thirty times rather than hunting for the
 * button in a layout that moves.
 */
function ExitRow({
  exit,
  canDecide,
  canPrint,
  routedTo,
  onDecide,
}: {
  exit: RegisterExit;
  canDecide: boolean;
  canPrint: boolean;
  routedTo: string[];
  onDecide: (approve: boolean) => void;
}) {
  const status = STATUS[exit.status];
  const open = exit.status === 'requested' || exit.status === 'approved';

  return (
    <li
      className={cn(
        'relative overflow-hidden rounded-none border bg-card pl-5 transition-colors',
        exit.status === 'requested' ? 'border-warning/40' : 'border-border',
        'hover:border-border/70',
      )}
    >
      <span className={cn('absolute inset-y-0 left-0 w-1', status.rail)} aria-hidden />

      <div className="space-y-3 p-4 pl-0">
        <div className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="min-w-0">
            <p className="font-medium">
              <Link href={`/students/${exit.studentId}`} className="hover:underline">
                {exit.studentName}
              </Link>
              {exit.admissionNo && (
                <span className="ml-2 font-normal text-muted-foreground">{exit.admissionNo}</span>
              )}
              {exit.classSection && (
                <span className="ml-2 font-normal text-muted-foreground">
                  · {exit.classSection}
                </span>
              )}
            </p>
            <p className="mt-1 text-sm text-muted-foreground">
              Leaving {formatDate(exit.leavingDate)} — {exit.reason}
              {exit.destination && ` (moving to ${exit.destination})`}
            </p>
            <p className="mt-1 text-xs text-muted-foreground">
              Raised by {exit.requestedByName ?? 'somebody since removed'}
              {exit.decidedByName && ` · decided by ${exit.decidedByName}`}
              {exit.decisionNote && ` — ${exit.decisionNote}`}
            </p>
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
            {exit.tcNo && <p className="mt-1 font-mono text-sm font-medium">{exit.tcNo}</p>}
            {exit.issuedOn && (
              <p className="text-xs text-muted-foreground">issued {formatDate(exit.issuedOn)}</p>
            )}
            {open && exit.outstanding > 0 && (
              <p className="mt-1 text-xs text-warning-strong">
                {formatCurrency(exit.outstanding)} outstanding
              </p>
            )}
          </div>
        </div>

        {open && exit.outstanding > 0 && (
          <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-2.5 text-sm">
            <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
            <span>
              This family still owes <strong>{formatCurrency(exit.outstanding)}</strong>. A
              certificate can still be issued, but somebody has to say why.
            </span>
          </p>
        )}

        {exit.status === 'issued' && (exit.duesAtIssue ?? 0) > 0 && (
          <p className="rounded-md border border-border bg-muted/40 p-2.5 text-sm">
            Issued with <strong>{formatCurrency(exit.duesAtIssue ?? 0)}</strong> outstanding —{' '}
            {exit.duesWaivedReason}
          </p>
        )}

        <div className="flex flex-wrap items-center justify-end gap-2">
          {exit.status === 'requested' && !canDecide && routedTo.length > 0 && (
            <span className="mr-auto text-xs text-muted-foreground">
              Waiting for {routedTo.join(' or ')}
            </span>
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

          {exit.status === 'approved' && (
            <Button asChild size="sm" variant={canDecide ? 'default' : 'outline'}>
              <Link href={`/students/exits/${exit.id}`}>
                <FileText className="size-4" aria-hidden />
                {canDecide ? 'Open the certificate' : 'See the certificate'}
              </Link>
            </Button>
          )}

          {exit.status === 'issued' && (
            <>
              <Button asChild size="sm" variant="outline">
                <Link href={`/students/exits/${exit.id}`}>
                  <FileText className="size-4" aria-hidden />
                  Certificate
                </Link>
              </Button>
              {canPrint && <CopyButtons exit={exit} />}
            </>
          )}
        </div>
      </div>
    </li>
  );
}

/**
 * Another copy of a certificate already issued — on paper or as a file.
 *
 * Neither writes anything and neither mints a number: handing a family a second
 * copy of the document they already hold is not a second certificate. Both go
 * through the register's shared pair, so a transfer certificate reprinted from
 * here and a bonafide reprinted from the letters register behave identically —
 * printed from a hidden frame on the page rather than a pop-up, and downloaded
 * as the very same markup that was printed.
 */
function CopyButtons({ exit }: { exit: RegisterExit }) {
  return (
    <DocumentRowActions
      appearance="labelled"
      label={`transfer certificate ${exit.tcNo ?? ''}`.trim()}
      load={() => reprintTransferCertificate(exit.id)}
      /* Download only. A transfer certificate is a document a family keeps,
         forwards and produces at the next school's counter — a PDF does all
         three and a print dialog does none of them. The office can still print
         the file it downloaded; what is gone is the button that went straight
         to a printer and left nothing behind. */
      offer="download"
    />
  );
}

function DecisionDialog({
  target,
  onDone,
}: {
  target: { exit: RegisterExit; approve: boolean } | null;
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
            {target?.approve ? 'Approve' : 'Refuse'} — {target?.exit.studentName}
          </DialogTitle>
          <DialogDescription>
            {target?.approve
              ? 'Approving agrees the student may leave. It does NOT take them off the roll, and it does not issue a certificate. Those happen on the certificate’s own page — a separate act on a separate day.'
              : 'The request is refused. The student stays on the roll and a fresh exit can be started later.'}
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-2">
          <Label htmlFor="exit-note">Note (optional)</Label>
          <Textarea
            id="exit-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            rows={2}
            maxLength={300}
          />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onDone} disabled={pending}>
            Back
          </Button>
          <Button
            variant={target?.approve ? 'default' : 'destructive'}
            disabled={pending}
            onClick={() =>
              startTransition(async () => {
                if (!target) return;
                const done = toastResult(
                  await decideExit({
                    id: target.exit.id,
                    decision: target.approve ? 'approved' : 'rejected',
                    note: note.trim(),
                  }),
                  target.approve ? 'Approved.' : 'Refused.',
                );
                if (done) {
                  setNote('');
                  onDone();
                  router.refresh();
                }
              })
            }
          >
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {target?.approve ? 'Approve' : 'Refuse'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/**
 * Each tone's wash for the icon square — the same pairs `StatCard` uses, so a
 * tab here reads as the figure tile it replaced.
 */
const WASH = {
  primary: 'bg-primary-subtle text-primary-subtle-foreground',
  warning: 'bg-warning-subtle text-warning-foreground',
  info: 'bg-info-subtle text-info-strong',
  success: 'bg-success-subtle text-success-strong',
  destructive: 'bg-destructive-subtle text-destructive',
  neutral: 'bg-muted text-muted-foreground',
} as const;

/** The tabs, in the order a clerk works down them. */
const TABS: {
  value: string;
  label: string;
  hint: string;
  icon: AppIcon;
  tone: keyof typeof WASH;
  count: (counts: ExitCounts) => number;
}[] = [
  {
    value: 'open',
    label: 'Open',
    hint: 'Waiting, or approved without the paper',
    icon: Inbox,
    tone: 'primary',
    count: (c) => c.requested + c.approved,
  },
  {
    value: 'requested',
    label: 'Waiting for a decision',
    hint: 'Anyone who may approve',
    icon: Clock,
    tone: 'warning',
    count: (c) => c.requested,
  },
  {
    value: 'approved',
    label: 'Approved, TC not issued',
    hint: 'Told they may leave, still without the paper',
    icon: FileText,
    tone: 'info',
    count: (c) => c.approved,
  },
  {
    value: 'issued',
    label: 'Certificates issued',
    hint: 'Numbers created, students off the roll',
    icon: CircleCheck,
    tone: 'success',
    count: (c) => c.issued,
  },
  {
    value: 'rejected',
    label: 'Refused',
    hint: 'Turned down — the student stays on the roll',
    icon: CircleX,
    tone: 'destructive',
    count: (c) => c.rejected,
  },
  {
    value: '__all__',
    label: 'All exits',
    hint: 'Every exit, whatever its state',
    icon: Layers,
    tone: 'neutral',
    count: (c) => c.requested + c.approved + c.issued + c.rejected,
  },
];

/**
 * The figure tiles ARE the tabs.
 *
 * There used to be a row of figure tiles and, under it, a strip of tabs saying
 * the same numbers again in smaller type. One set now: the tile is what you
 * click, and the one you are on carries the ring. The highlight moves the
 * moment it is clicked rather than when the server answers — `target` holds
 * the click while the navigation is in flight — so the page never looks like it
 * ignored the press.
 *
 * The counts are read from the same filters the tabs apply, so the number on
 * the tile and the rows behind it cannot disagree.
 */
function Filters({
  counts,
  routedTo,
  pending,
  navigate,
}: {
  counts: ExitCounts;
  routedTo: string[];
  pending: boolean;
  navigate: (href: string) => void;
}) {
  const params = useSearchParams();
  const active = params.get('status') ?? 'open';
  const query = params.get('q') ?? '';
  const [target, setTarget] = useState<string | null>(null);
  const shown = pending && target ? target : active;

  function go(changes: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(changes)) {
      if (value) next.set(key, value);
      else next.delete(key);
    }
    next.delete('page');
    navigate(next.size ? `?${next.toString()}` : '?');
  }

  return (
    <div className="space-y-3">
      <div
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3"
        role="tablist"
        aria-label="Exit status"
      >
        {TABS.map((tab) => {
          const on = shown === tab.value;
          const loading = pending && target === tab.value;
          const Icon = tab.icon;
          const hint =
            tab.value === 'requested' && routedTo.length
              ? `Routed to ${routedTo.join(' or ')}`
              : tab.hint;

          return (
            <button
              key={tab.value}
              type="button"
              role="tab"
              aria-selected={on}
              onClick={() => {
                if (on) return;
                setTarget(tab.value);
                go({ status: tab.value === 'open' ? null : tab.value });
              }}
              className={cn(
                'surface-card surface-lift flex h-full min-w-0 items-center gap-4 px-4 py-4 text-left',
                'outline-none focus-visible:ring-2 focus-visible:ring-ring',
                on
                  ? 'border-primary bg-primary/5 ring-2 ring-primary/30'
                  : 'hover:border-primary/40',
              )}
            >
              <span
                className={cn(
                  'flex size-11 shrink-0 items-center justify-center rounded-[0.75rem]',
                  WASH[tab.tone],
                )}
              >
                {loading ? (
                  <Loader2 className="size-5 animate-spin" aria-hidden />
                ) : (
                  <Icon className="size-5" aria-hidden />
                )}
              </span>

              <span className="min-w-0 space-y-0.5">
                <span className="block truncate text-[1.75rem] leading-none font-semibold tabular-nums tracking-tight">
                  {tab.count(counts)}
                </span>
                <span
                  className={cn(
                    'block truncate text-sm',
                    on ? 'font-medium text-foreground' : 'text-muted-foreground',
                  )}
                >
                  {tab.label}
                </span>
                <span className="block truncate text-xs text-muted-foreground/80">{hint}</span>
              </span>
            </button>
          );
        })}
      </div>

      <form
        className="flex items-center justify-end gap-2"
        onSubmit={(event) => {
          event.preventDefault();
          const value = new FormData(event.currentTarget).get('q');
          setTarget(null);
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
            placeholder="Name or admission no."
            aria-label="Search exits"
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
