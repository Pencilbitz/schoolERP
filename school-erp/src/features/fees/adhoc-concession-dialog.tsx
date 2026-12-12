'use client';

import { Loader2, Percent, Tag } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { raiseAdhocConcession } from '@/features/fees/actions';
import { OPEN_ENDED_VALUE, chainFor, type ApprovalBand } from '@/features/fees/approval-band-policy';
import { FEE_SWATCH } from '@/features/fees/colour';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { FeeColour } from '@/types/database';

/** One priced line of the bill, offered as something a discount may come off. */
export interface DiscountableLine {
  key: string;
  feeTypeId: string;
  installmentId: string | null;
  head: string;
  installment: string;
  colour: FeeColour;
  /** What this line is charged, before any concession. The ceiling. */
  gross: number;
}

/**
 * A one-off discount, given at the counter, against named lines (0334).
 *
 * ── Why this exists beside "Assign a concession" ───────────────────────────
 * The concession list is a CATALOGUE: schemes a school wrote down once and
 * grants many times — staff ward, sibling, RTE. That is the right shape for a
 * policy and the wrong shape for what actually happens at a window: a parent
 * explains a situation, somebody with authority says "take ₹2,000 off the
 * transport for this quarter", and there is no scheme for it and never will be.
 * The clerk's only options were to invent a permanent scheme nobody would use
 * again — which is how a catalogue of nine becomes a catalogue of four hundred
 * — or to write it in a notebook and hope.
 *
 * ── Why it names lines and not a head ──────────────────────────────────────
 * Because the fee card applies a concession's value once PER INSTALMENT. A
 * scheme reading "₹2,000 off Tuition" takes ₹2,000 off each of four quarters:
 * correct for a policy, and a ₹6,000 accident for a clerk who meant "off the
 * tuition this year". So the discount is ticked against the actual lines of the
 * bill, and the total it comes to is quoted before it can be raised — because
 * the figure a fixed amount multiplies into is the one thing about this
 * feature somebody can get wrong without noticing.
 *
 * ── Why it does not take the money ─────────────────────────────────────────
 * Same division as the adhoc CHARGE beside it. This changes what is owed; the
 * receipt is the money. When the school asks for a second signature it changes
 * nothing at all until somebody signs, and the counter says so rather than
 * showing a clerk a bill that has not moved and letting them wonder.
 */
export function AdhocConcessionDialog({
  studentId,
  studentName,
  classId,
  sessionId,
  lines,
  /** Whether this school queues a counter discount for approval (0334). */
  needsApproval,
  bands,
  approverNames,
}: {
  studentId: string;
  studentName: string;
  classId: string;
  sessionId: string;
  lines: DiscountableLine[];
  needsApproval: boolean;
  /**
   * The school's own scale for THIS act (0335) — who signs, above what.
   *
   * Empty means the school has set none, and the switch above decides instead.
   * That distinction is `chainFor`'s null-versus-empty and it is load-bearing:
   * "no bands" falls back to the switch, while "a band that names nobody" is a
   * school saying this much may go through unsigned.
   */
  bands: ApprovalBand[];
  /** Approver id → name, so the dialog can say WHO rather than "somebody". */
  approverNames: Record<string, string>;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [kind, setKind] = useState<'amount' | 'percent'>('amount');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  const [pending, startTransition] = useTransition();

  const chosen = useMemo(
    () => lines.filter((line) => picked.has(line.key)),
    [lines, picked],
  );

  const typed = Number(value);
  const valid = Number.isFinite(typed) && typed > 0;

  /*
   * The ceiling is the SMALLEST line picked, not their sum.
   *
   * A fixed amount comes off each line separately, so ₹2,000 ticked against a
   * ₹3,000 quarter and a ₹500 one would discount the second by more than it is
   * charged. The server refuses the same figure by the same rule; this is so
   * the clerk is told before they press it rather than after.
   */
  const smallest = chosen.length > 0 ? Math.min(...chosen.map((line) => line.gross)) : 0;
  const overCeiling = kind === 'amount' && valid && typed > smallest;
  const overPercent = kind === 'percent' && valid && typed > 100;

  /** What the school is actually giving away, said out loud before it is given. */
  const total = valid
    ? chosen.reduce(
        (sum, line) =>
          sum + (kind === 'percent' ? (line.gross * typed) / 100 : Math.min(typed, line.gross)),
        0,
      )
    : 0;

  /**
   * Whether THIS discount waits, and for whom — worked out as the clerk types.
   *
   * ── Why the switch alone was not enough ────────────────────────────────────
   * It said "this school asks for a second signature" on every discount,
   * because that is all it knew. But the settings page states the rule plainly:
   * where a school sets bands, the bands decide, and the switch is only for
   * schools that set none. So on a school with a ₹1,000 free band, a clerk
   * giving ₹500 was told it would wait — and it did not. A sentence about money
   * that is wrong is worse than no sentence.
   *
   * The same matcher the server runs, which is the entire reason `chainFor`
   * lives on the client side of the `server-only` line. A percentage is banded
   * open-ended, exactly as `raiseAdhocConcession` bands it: 20% is a different
   * sum on every bill, so the school's top band signs for it.
   */
  const bandedOn = kind === 'percent' ? OPEN_ENDED_VALUE : typed;
  const chain = valid ? chainFor(bands, bandedOn) : null;
  const willWait = chain === null ? needsApproval : chain.length > 0;
  const signatories = (chain ?? []).map(
    (id) => approverNames[id] ?? 'somebody who has since left',
  );

  const blocked =
    chosen.length === 0 ||
    !valid ||
    overCeiling ||
    overPercent ||
    reason.trim().length < 3 ||
    pending;

  function toggle(key: string) {
    setPicked((current) => {
      const next = new Set(current);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function submit() {
    if (blocked) return;

    startTransition(async () => {
      const done = toastResult(
        await raiseAdhocConcession({
          student_id: studentId,
          class_id: classId,
          academic_session_id: sessionId,
          lines: chosen.map((line) => ({
            fee_type_id: line.feeTypeId,
            installment_id: line.installmentId,
          })),
          concession_type: kind,
          value: typed,
          reason: reason.trim(),
        }),
        willWait
          ? `${formatCurrency(total)} discount sent for approval. It takes nothing off the bill until it is granted.`
          : `${formatCurrency(total)} taken off ${studentName}'s bill.`,
      );

      if (done) {
        setOpen(false);
        setPicked(new Set());
        setValue('');
        setReason('');
        // Approved, the bill behind this dialog has moved and the clerk's next
        // act is to tick the cheaper lines. Pending, it has not — and the
        // mapping panel above the roll now says a discount is waiting, which is
        // the answer to the question the parent is about to ask.
        router.refresh();
      }
    });
  }

  if (lines.length === 0) return null;

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <button
          type="button"
          className="group flex w-full flex-col items-start gap-2 rounded-lg border border-border bg-background p-3 text-left transition-colors hover:border-primary/40 hover:bg-accent/40"
        >
          <span
            className="flex size-8 items-center justify-center rounded-lg bg-violet-100 text-violet-700 dark:bg-violet-500/20 dark:text-violet-200"
            aria-hidden
          >
            <Tag className="size-4" />
          </span>
          <span className="text-xs leading-snug font-medium">Give a discount</span>
        </button>
      </DialogTrigger>

      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Give {studentName} a discount</DialogTitle>
          <DialogDescription>
            A one-off, for a case with no scheme behind it. Tick the lines it comes off — it does
            not take any money, it changes what is owed.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label>Which lines</Label>
            <ul className="max-h-56 divide-y divide-border overflow-y-auto rounded-lg border border-border">
              {lines.map((line) => (
                <li key={line.key}>
                  <div
                    className={cn(
                      'flex items-center gap-2.5 px-3 py-2 text-sm transition-colors',
                      picked.has(line.key) ? 'bg-primary/[0.06]' : 'hover:bg-accent/40',
                    )}
                  >
                    {/* Tick and row are PAIRED by id, never nested. Radix draws
                        the box as a `<button>`, a button is a labelable
                        element, and a `<label>` wrapped around one re-fires the
                        click it just received back at it — the two loop until
                        the tab stops answering. The label still carries the
                        rest of the row, so everything but the box is clickable
                        exactly as before. */}
                    <Checkbox
                      id={`discount-line-${line.key}`}
                      checked={picked.has(line.key)}
                      onCheckedChange={() => toggle(line.key)}
                      disabled={pending}
                    />
                    <label
                      htmlFor={`discount-line-${line.key}`}
                      className="flex min-w-0 flex-1 cursor-pointer items-center gap-2.5"
                    >
                      <span
                        className={cn('size-2.5 shrink-0 rounded-full', FEE_SWATCH[line.colour])}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1 truncate">
                        <span className="font-medium">{line.head}</span>
                        <span className="text-muted-foreground"> · {line.installment}</span>
                      </span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {formatCurrency(line.gross)}
                      </span>
                    </label>
                  </div>
                </li>
              ))}
            </ul>
            <p className="text-xs text-muted-foreground">
              Only priced instalments. A charge raised at the counter is reduced by writing it
              off, not by a discount.
            </p>
          </div>

          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>How it is measured</Label>
              <div className="flex items-center gap-1 rounded-lg bg-muted p-0.5">
                {(
                  [
                    ['amount', 'A fixed amount'],
                    ['percent', 'A percentage'],
                  ] as const
                ).map(([option, label]) => (
                  <button
                    key={option}
                    type="button"
                    onClick={() => setKind(option)}
                    aria-pressed={kind === option}
                    className={cn(
                      'flex-1 rounded-md px-2.5 py-1.5 text-sm transition-colors',
                      kind === option
                        ? 'bg-card font-medium text-foreground shadow-sm'
                        : 'text-muted-foreground hover:text-foreground',
                    )}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-1.5">
              <Label htmlFor="adhoc-concession-value">
                {kind === 'amount' ? 'Off each line' : 'Off each line, as a percentage'}
              </Label>
              <div className="flex items-center gap-1.5">
                <span className="text-sm text-muted-foreground">
                  {kind === 'amount' ? '₹' : <Percent className="size-3.5" aria-hidden />}
                </span>
                <Input
                  id="adhoc-concession-value"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={value}
                  onChange={(event) => setValue(event.target.value)}
                  placeholder={kind === 'amount' ? '2000' : '20'}
                  aria-invalid={overCeiling || overPercent}
                  disabled={pending}
                />
              </div>
              <p
                className={cn(
                  'text-xs',
                  overCeiling || overPercent ? 'text-destructive' : 'text-muted-foreground',
                )}
              >
                {overPercent
                  ? 'A discount cannot be more than 100% of the line.'
                  : overCeiling
                    ? `More than the ${formatCurrency(smallest)} charged on the smallest line picked.`
                    : chosen.length > 1 && kind === 'amount'
                      ? 'This comes off each line picked, separately.'
                      : 'What the school is giving up on this bill.'}
              </p>
            </div>
          </div>

          {/* ── The figure somebody is actually approving ────────────────────
              A fixed amount ticked against four quarters is four times the
              number typed, and that multiplication is the one thing about this
              screen a person can get wrong without noticing. So it is stated,
              in money, before the button can be pressed. */}
          {chosen.length > 0 && valid && !overCeiling && !overPercent && (
            <p className="rounded-lg border border-primary/40 bg-primary/[0.06] px-3.5 py-2.5 text-sm">
              <strong className="tabular-nums">{formatCurrency(total)}</strong> comes off{' '}
              {chosen.length === 1
                ? 'one line'
                : `${chosen.length} lines`}
              {kind === 'amount' && chosen.length > 1
                ? ` — ${formatCurrency(typed)} off each.`
                : '.'}
            </p>
          )}

          <div className="space-y-1.5">
            <Label htmlFor="adhoc-concession-reason">Reason</Label>
            <Textarea
              id="adhoc-concession-reason"
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="The father was hospitalised, and the principal agreed to halve this term's transport fee"
              disabled={pending}
            />
            <p className="text-xs text-muted-foreground">
              This names the discount on the fee card, on the receipt and in the approval queue.
              It is what somebody reads a year from now.
            </p>
          </div>

          {/* ── What pressing the button will actually do ──────────────────
              Named people where the school has named them, because "it needs
              approval" and "it needs the principal, because it is over ₹1,000"
              are different amounts of help to somebody deciding whether to
              promise a parent anything. */}
          <p
            className={cn(
              'rounded-lg px-3.5 py-2.5 text-xs leading-relaxed',
              willWait
                ? 'bg-warning-subtle/50 text-warning-strong'
                : 'bg-muted/60 text-muted-foreground',
            )}
          >
            {willWait
              ? signatories.length > 0
                ? `${signatories.join(', then ')} ${signatories.length === 1 ? 'has' : 'have'} to sign for a discount this size. It waits in Fees → Concessions → Approve and takes nothing off the bill until then.`
                : 'This school asks for a second signature. The discount will wait in Fees → Concessions → Approve and take nothing off the bill until it is granted.'
              : chain === null
                ? 'This school grants counter discounts as they are given. The bill drops at once, and you are recorded as the approver.'
                : 'A discount this size goes through unsigned at this school. The bill drops at once, and you are recorded as the approver.'}
          </p>
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={() => setOpen(false)} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" onClick={submit} disabled={blocked}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {willWait ? 'Send for approval' : 'Give the discount'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
