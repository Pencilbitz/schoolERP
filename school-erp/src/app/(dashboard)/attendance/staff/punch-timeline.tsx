'use client';

import {
  AlertTriangle,
  Coffee,
  CreditCard,
  Fingerprint,
  KeyRound,
  LogIn,
  LogOut,
  PlusCircle,
  RefreshCw,
  ScanFace,
  Undo2,
} from '@/components/icon-set';
import { useCallback, useEffect, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { fetchPunches } from '@/features/attendance/staff-actions';
import { formatSpan, NO_RECORD, type StaffMark } from '@/features/attendance/staff-marks';
import type { PunchRow, StaffDayRow } from '@/features/attendance/staff-register';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

/**
 * Every punch behind one person's day.
 *
 * ── Why this is a timeline and not a list of times ─────────────────────────
 * The punch table is append-only: a correction does not replace the claim it
 * corrects, it is filed next to it. That is the right way to store the data and
 * a terrible way to read it as a flat list, because two rows a minute apart and
 * two rows five hours apart look identical. What the office is actually asking
 * is "what happened to this person today", which is a question about the gaps —
 * so the gaps are drawn, and each punch says who claimed it and how.
 *
 * ── Why the day's own summary is repeated at the top ───────────────────────
 * The day row is rolled up FROM these punches, and the commonest reason to open
 * this at all is that the rolled-up figure looked wrong. Printing the summary
 * over the evidence it was computed from is what lets somebody see, in one
 * screen, that "on site 9h" came from a 07:12 punch nobody expected rather than
 * from a real early start.
 */

const PUNCH_KIND: Record<
  string,
  { label: string; icon: typeof LogIn; className: string }
> = {
  in: { label: 'In', icon: LogIn, className: 'text-success-strong' },
  out: { label: 'Out', icon: LogOut, className: 'text-info-strong' },
  break_out: { label: 'Break out', icon: Coffee, className: 'text-muted-foreground' },
  break_in: { label: 'Break in', icon: Undo2, className: 'text-muted-foreground' },
  unknown: { label: 'Not stated', icon: Fingerprint, className: 'text-muted-foreground' },
};

/**
 * How the terminal decided it was this person.
 *
 * Worth printing plainly: a month of `card` punches for somebody enrolled with
 * a fingerprint is how a school finds out one person is carrying two cards.
 */
const VERIFY_ICON: Record<string, typeof Fingerprint> = {
  fingerprint: Fingerprint,
  face: ScanFace,
  card: CreditCard,
  password: KeyRound,
};

const MARK_LABEL: Record<StaffMark, { label: string; className: string }> = {
  present: { label: 'Present', className: 'bg-success-subtle text-success-strong ring-success/25' },
  absent: {
    label: 'Absent',
    className: 'bg-destructive-subtle text-destructive ring-destructive/25',
  },
  leave: { label: 'On leave', className: 'bg-info-subtle text-info-strong ring-info/25' },
  holiday: { label: 'Holiday', className: 'bg-muted text-muted-foreground ring-border' },
  [NO_RECORD]: {
    label: 'No record',
    className: 'bg-warning-subtle text-warning-foreground ring-warning/40',
  },
};

function time(value: string | null): string {
  if (!value) return '—';
  return new Date(value).toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

/** `184` → `3h 04m later`. The gap between two claims, in words. */
function gap(previous: string, next: string): string | null {
  const minutes = Math.round((new Date(next).getTime() - new Date(previous).getTime()) / 60000);
  if (minutes < 1) return 'same minute';
  if (minutes < 60) return `${minutes}m later`;
  return `${formatSpan(minutes)} later`;
}

function Figure({ label, value, hint }: { label: string; value: string; hint?: string }) {
  return (
    <div className="min-w-0 rounded-md border border-border bg-surface/50 px-3 py-2">
      <p className="eyebrow truncate">{label}</p>
      <p className="mt-0.5 truncate text-sm font-semibold tabular-nums text-foreground">{value}</p>
      {hint && <p className="truncate text-[0.7rem] text-muted-foreground">{hint}</p>}
    </div>
  );
}

export function PunchTimelineDialog({
  person,
  date,
  canEdit,
  onOpenChange,
  onRecordByHand,
}: {
  /** Null closes the dialog — the person being read IS the open state. */
  person: StaffDayRow | null;
  date: string;
  canEdit: boolean;
  onOpenChange: (open: boolean) => void;
  /** Hands the caller back its own manual-punch dialog, so there is one of it. */
  onRecordByHand: (person: StaffDayRow) => void;
}) {
  /**
   * What was read, and who it was read for.
   *
   * Stamped with the person and the date rather than held as a bare list,
   * because the list on its own cannot say whose it is: a dialog reopened on
   * somebody else while a fetch is in flight would show one person's punches
   * under another person's name. Deriving the visible list from the stamp
   * makes that impossible rather than merely unlikely — anything belonging to
   * a different person simply is not this person's punches, so it renders as
   * still loading, which is the truth.
   */
  const [loaded, setLoaded] = useState<{
    staffId: string;
    date: string;
    punches: PunchRow[];
  } | null>(null);
  const [, startTransition] = useTransition();

  const staffId = person?.staffId;
  const punches =
    loaded && loaded.staffId === staffId && loaded.date === date ? loaded.punches : null;

  const load = useCallback(() => {
    if (!staffId) return;
    startTransition(async () => {
      const result = await fetchPunches(staffId, date);
      setLoaded({ staffId, date, punches: result.ok ? result.data : [] });
      if (!result.ok) toastResult(result);
    });
  }, [staffId, date]);

  // Read on open. Both openers — the row menu and the reload button — go
  // through the same call, so neither can drift from the other.
  useEffect(() => {
    if (staffId) load();
  }, [staffId, load]);

  const status = person ? MARK_LABEL[person.mark] : null;

  const manual = punches?.filter((punch) => punch.source === 'manual').length ?? 0;

  return (
    <Dialog open={Boolean(person)} onOpenChange={(open) => !open && onOpenChange(false)}>
      <DialogContent className="sm:max-w-xl">
        <DialogHeader>
          <DialogTitle className="flex flex-wrap items-center gap-2">
            {person?.name}
            {status && (
              <span
                className={cn(
                  'inline-flex items-center rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset',
                  status.className,
                )}
              >
                {status.label}
              </span>
            )}
          </DialogTitle>
          <DialogDescription>
            {[person?.employeeNo, person?.department].filter(Boolean).join(' · ') || 'Staff'} ·{' '}
            {formatDate(date)}. Nothing here is edited or removed — a correction is a new punch, so
            the original stays readable.
          </DialogDescription>
        </DialogHeader>

        {/* ---------------------------------------------------------------- */}
        {/* The figures the day row was rolled up into                        */}
        {/* ---------------------------------------------------------------- */}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          <Figure label="First in" value={time(person?.firstIn ?? null)} />
          <Figure label="Last out" value={time(person?.lastOut ?? null)} />
          <Figure
            label="On site"
            value={formatSpan(person?.spanMinutes ?? null)}
            hint="Includes breaks"
          />
          <Figure
            label="Punches"
            value={String(punches?.length ?? person?.punches ?? 0)}
            hint={manual > 0 ? `${manual} by hand` : person?.devicePin ? `PIN ${person.devicePin}` : 'Not enrolled'}
          />
        </div>

        {person?.remark && (
          <p className="rounded-md border border-border bg-surface/50 px-3 py-2 text-xs text-muted-foreground">
            <span className="font-medium text-foreground">Office note:</span> {person.remark}
          </p>
        )}

        {/* ---------------------------------------------------------------- */}
        {/* The claims themselves, in order, with the gaps drawn              */}
        {/* ---------------------------------------------------------------- */}
        <div className="max-h-[26rem] overflow-y-auto pr-1">
          {punches === null ? (
            <p className="py-8 text-center text-sm text-muted-foreground">Reading the punches…</p>
          ) : punches.length === 0 ? (
            <div className="rounded-md border border-dashed border-border py-8 text-center">
              <p className="text-sm font-medium text-foreground">No punches</p>
              <p className="mt-1 px-6 text-xs text-muted-foreground">
                No platform saw this person on this day. That does not mean they were not here.
                A platform can be unplugged, and somebody has to say which it
                was.
              </p>
            </div>
          ) : (
            <ol className="relative space-y-0">
              {punches.map((punch, index) => {
                const kind = PUNCH_KIND[punch.punchType] ?? PUNCH_KIND.unknown;
                const KindIcon = kind.icon;
                const VerifyIcon = punch.verifyMode ? VERIFY_ICON[punch.verifyMode] : undefined;
                const previous = index > 0 ? punches[index - 1] : null;
                const skewed =
                  punch.clockSkewSeconds !== null && Math.abs(punch.clockSkewSeconds) > 300;

                return (
                  <li key={punch.id}>
                    {previous && (
                      <div className="flex items-center gap-2 pl-[1.4375rem]">
                        <span className="h-6 w-px bg-border" aria-hidden />
                        <span className="text-[0.7rem] text-muted-foreground">
                          {gap(previous.punchedAt, punch.punchedAt)}
                        </span>
                      </div>
                    )}

                    <div className="flex items-start gap-3">
                      <span
                        className={cn(
                          'mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-full border border-border bg-surface',
                          kind.className,
                        )}
                        aria-hidden
                      >
                        <KindIcon className="size-4" />
                      </span>

                      <div className="min-w-0 flex-1 rounded-md border border-border bg-card px-3 py-2">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-semibold tabular-nums text-foreground">
                            {time(punch.punchedAt)}
                          </span>
                          <span className={cn('text-xs font-medium', kind.className)}>
                            {kind.label}
                          </span>
                          <Badge variant={punch.source === 'manual' ? 'warning' : 'secondary'}>
                            {punch.source === 'manual' ? 'By hand' : 'Platform'}
                          </Badge>
                          {skewed && (
                            <span
                              className="inline-flex items-center gap-1 text-[0.7rem] text-warning-foreground"
                              title="The platform's clock disagreed with ours by this much when the punch arrived. The time above is the platform's."
                            >
                              <AlertTriangle className="size-3" />
                              clock off by {Math.round((punch.clockSkewSeconds ?? 0) / 60)}m
                            </span>
                          )}
                        </div>

                        <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted-foreground">
                          {punch.source === 'manual' ? (
                            <span className="min-w-0">{punch.note || 'No reason was given'}</span>
                          ) : (
                            <>
                              {punch.verifyMode && (
                                <span className="inline-flex items-center gap-1">
                                  {VerifyIcon && <VerifyIcon className="size-3" aria-hidden />}
                                  {punch.verifyMode}
                                </span>
                              )}
                              {punch.deviceSerial && (
                                <span className="font-mono">{punch.deviceSerial}</span>
                              )}
                              {!punch.verifyMode && !punch.deviceSerial && (
                                <span>The platform said nothing about how</span>
                              )}
                            </>
                          )}
                        </p>
                      </div>
                    </div>
                  </li>
                );
              })}
            </ol>
          )}
        </div>

        <DialogFooter className="sm:justify-between">
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setLoaded(null);
              load();
            }}
            disabled={punches === null}
          >
            <RefreshCw className={cn('size-4', punches === null && 'animate-spin')} />
            Reload
          </Button>

          <div className="flex items-center gap-2">
            {canEdit && person && (
              <Button variant="outline" size="sm" onClick={() => onRecordByHand(person)}>
                <PlusCircle className="size-4" /> Record a punch by hand
              </Button>
            )}
            <Button size="sm" onClick={() => onOpenChange(false)}>
              Close
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
