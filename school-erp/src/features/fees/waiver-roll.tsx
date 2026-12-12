'use client';

import { HandCoins, Loader2, Plus } from '@/components/icon-set';
import { useState } from 'react';
import { toast } from 'sonner';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { notifyActionFailure } from '@/components/feedback/notice';
import { writeOffTargets } from '@/features/fees/actions';
import type { ApprovalBand, BandCandidate } from '@/features/fees/approval-band-policy';
import type { PayableLine } from '@/features/fees/collect-fee-dialog';
import type { Standing } from '@/features/fees/dues-standing';
import { WaiverRequestDialog } from '@/features/fees/waiver-request-dialog';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';

/**
 * The roll, with a write-off raised from the row.
 *
 * ── Why this screen exists at all ──────────────────────────────────────────
 * A write-off used to be raisable only from a child's fee card, on the argument
 * that a waiver targets one line and the card is the only screen that knows
 * what those lines are. The argument was right about the LINES and wrong about
 * the WORK: an office writing off a term's transport for eleven families was
 * made to search a name, open a card, write one off, go back, and search the
 * next — six navigations per child, on a task that is one decision taken once.
 *
 * So the line-picking stays exactly where it was, in the same dialog against
 * the same freshly-read card — and that dialog now takes every line the office
 * meant, not one per visit. What moved is the finding: the roll is here, the
 * balance is on it, and the dialog opens over the list instead of replacing it.
 *
 * ── Why the lines are fetched on the click and not with the page ───────────
 * They come from the fee card, which is the heaviest read in the module.
 * Thirty rows would be thirty cards to draw a list where one row gets pressed.
 * The balance shown per row is the batched figure `loadClassDues` already
 * computes for the whole class; the LINES are asked for one student at a time,
 * when somebody asks for them. See `writeOffTargets`.
 *
 * ── Why a fetched-then-opened dialog rather than one per row ───────────────
 * Rendering a dialog per student would mount thirty forms, thirty selects and
 * thirty band previews for a screen that can only ever have one open. One
 * dialog, pointed at whoever was clicked, is the same interaction with none of
 * that.
 */

export interface WaiverRollStudent {
  id: string;
  name: string;
  admissionNo: string | null;
  classSection: string | null;
  photoUrl: string | null;
  /** Null when no class is chosen — the balance is only known per class. */
  standing: Standing | null;
  outstanding: number | null;
  lateFee: number | null;
}

/** The student whose lines have been fetched, and are now being written off. */
type Target = {
  id: string;
  name: string;
  lines: PayableLine[];
  /** The write-off bands of the student's own year (0706). */
  bands: ApprovalBand[];
  kind: 'fee' | 'fine';
};

export function WaiverRoll({
  students,
  approvers,
  canEdit,
  showMoney,
}: {
  students: WaiverRollStudent[];
  approvers: BandCandidate[];
  canEdit: boolean;
  /** Whether a class was chosen, so balances are known. */
  showMoney: boolean;
}) {
  const [target, setTarget] = useState<Target | null>(null);
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [, startTransition] = useTransition();

  function raise(student: WaiverRollStudent, kind: 'fee' | 'fine') {
    setLoadingId(student.id);
    startTransition(async () => {
      const result = await writeOffTargets(student.id);
      setLoadingId(null);

      if (!result.ok) {
        notifyActionFailure(result, { title: 'That student’s fees could not be read.' });
        return;
      }

      /**
       * Nothing to write off is said out loud.
       *
       * The dialog returns null on an empty list, so without this the "+" would
       * simply do nothing — which reads as a broken button rather than as an
       * answer. A fine write-off has its own emptiness: a child can owe fees
       * and carry no penalty at all.
       */
      const lines = result.data.lines;
      const usable =
        kind === 'fine' ? lines.filter((line) => (line.fine ?? 0) > 0) : lines;

      if (usable.length === 0) {
        toast.info(
          kind === 'fine'
            ? `No late fee is standing against ${result.data.name}.`
            : `${result.data.name} has nothing outstanding to write off.`,
        );
        return;
      }

      setTarget({ id: student.id, name: result.data.name, lines, bands: result.data.bands, kind });
    });
  }

  return (
    <>
      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              <th>Student</th>
              <th>Class</th>
              {showMoney && <th className="text-right">Outstanding</th>}
              {showMoney && <th className="text-right">Late fee</th>}
              {showMoney && <th>Standing</th>}
              {canEdit && (
                <th className="text-right">
                  <span className="sr-only">Write off</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {students.map((student) => {
              const busy = loadingId === student.id;

              return (
                <tr key={student.id} className="transition-colors hover:bg-accent/40">
                  <td className="px-4 py-3">
                    <div className="flex items-center gap-3">
                      <Avatar className="size-9">
                        {student.photoUrl && <AvatarImage src={student.photoUrl} alt="" />}
                        <AvatarFallback className="text-xs">
                          {initials(student.name)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <p className="truncate font-medium">{student.name}</p>
                        <p className="text-xs text-muted-foreground">
                          Adm. No: {student.admissionNo ?? '—'}
                        </p>
                      </div>
                    </div>
                  </td>

                  <td className="px-4 py-3">
                    {student.classSection ? (
                      <span className="rounded-md bg-muted px-2 py-1 text-xs font-medium">
                        {student.classSection}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">—</span>
                    )}
                  </td>

                  {showMoney && (
                    <td className="px-4 py-3 text-right tabular-nums">
                      {student.outstanding === null ? '—' : formatCurrency(student.outstanding)}
                    </td>
                  )}

                  {showMoney && (
                    <td className="px-4 py-3 text-right tabular-nums">
                      {/* Zero is drawn as a dash, not ₹0.00: a column of
                          zeroes reads as a charge that was made and settled,
                          and no penalty was ever charged here. */}
                      {student.lateFee ? formatCurrency(student.lateFee) : '—'}
                    </td>
                  )}

                  {showMoney && (
                    <td className="px-4 py-3">
                      {student.standing ? (
                        <Badge variant={student.standing.variant}>{student.standing.label}</Badge>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  )}

                  {canEdit && (
                    <td className="px-4 py-3">
                      <div className="flex justify-end gap-2">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => raise(student, 'fee')}
                        >
                          {busy ? (
                            <Loader2 className="size-3.5 animate-spin" aria-hidden />
                          ) : (
                            <Plus className="size-3.5" aria-hidden />
                          )}
                          Write off
                        </Button>
                        {/* The penalty is a separate act against a separate
                            figure, exactly as on the fee card. Offered on every
                            row rather than only where a fine stands, because
                            the roll does not know per-line penalties until the
                            lines are fetched — and the click says so plainly
                            when there are none. */}
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => raise(student, 'fine')}
                          title={`Write off a late fee for ${student.name}`}
                        >
                          <HandCoins className="size-3.5" aria-hidden />
                          Fine
                        </Button>
                      </div>
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/*
        Keyed on the student AND the kind, so opening a second write-off after
        closing the first gets a fresh form rather than the previous one's
        half-typed reason.
      */}
      {target && (
        <WaiverRequestDialog
          key={`${target.id}:${target.kind}`}
          kind={target.kind}
          studentId={target.id}
          studentName={target.name}
          lines={target.lines}
          bands={target.bands}
          approvers={approvers}
          hideTrigger
          open
          onOpenChange={(next) => {
            if (!next) setTarget(null);
          }}
        />
      )}
    </>
  );
}

function initials(name: string): string {
  return name
    .split(/\s+/)
    .slice(0, 2)
    .map((part) => part.charAt(0).toUpperCase())
    .join('');
}
