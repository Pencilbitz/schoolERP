'use client';

import { ExternalLink, Loader2, TriangleAlert } from '@/components/icons';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';

import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import type { FeeDues, PendingFeeYear } from '@/features/students/tc-dues';
import { formatCurrency, formatDate } from '@/lib/format';

/** The shortest reason `issueTransferCertificate` accepts. Same figure, both sides. */
const MIN_REASON = 10;

/**
 * "Issue the certificate", when the family still owes something.
 *
 * ── Why the list is in the confirmation ────────────────────────────────────
 * The page said "₹18,400 is still outstanding" and asked for a reason, and
 * the clerk wrote one against a number. Which fees make it up — a term's
 * tuition, or a bus fare from a year the child has since been promoted out of
 * — is what decides whether to collect at the window first or to issue
 * anyway, and it lived on another screen. So the moment that cannot be undone
 * shows every pending fee by name, and the reason is asked for under it.
 *
 * ── Why the reason lives here and not beside the certificate ──────────────
 * It is the answer to this question, and it is recorded with this decision.
 * Asked for in the sidebar it was a box the Issue button stayed grey behind,
 * with nothing on the button to say why.
 */
export function IssueWithDuesDialog({
  trigger,
  studentId,
  studentName,
  dues,
  booksOut,
  blanks,
  onConfirm,
}: {
  trigger: ReactNode;
  studentId: string;
  studentName: string;
  dues: FeeDues;
  booksOut: number;
  /** Lines on the certificate still blank, for the same warning the plain confirmation gives. */
  blanks: number;
  /** Resolves true once issued; false leaves the dialog open with the reason still typed. */
  onConfirm: (reason: string) => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const [pending, setPending] = useState(false);

  const owes = dues.total > 0;
  const short = reason.trim().length < MIN_REASON;
  const years = dues.years.length;

  async function confirm(event: React.MouseEvent) {
    // Radix closes an alert dialog on its Action by default. This one stays
    // open until the number has been minted, or until the server says no.
    event.preventDefault();
    if (short || pending) return;

    setPending(true);
    try {
      if (await onConfirm(reason.trim())) setOpen(false);
    } finally {
      setPending(false);
    }
  }

  return (
    <AlertDialog open={open} onOpenChange={(next) => !pending && setOpen(next)}>
      <AlertDialogTrigger asChild>{trigger}</AlertDialogTrigger>
      <AlertDialogContent className="data-[size=default]:sm:max-w-xl">
        <AlertDialogHeader tone="warning" icon={TriangleAlert}>
          <AlertDialogTitle>
            {owes ? 'Fees are still pending' : 'Library books are still out'}
          </AlertDialogTitle>
        </AlertDialogHeader>

        <AlertDialogDescription asChild>
          <div className="text-sm leading-relaxed text-foreground/80">
            {owes ? (
              <>
                {studentName} has <strong>{formatCurrency(dues.total)}</strong> pending in fees.
                The certificate will print this figure as outstanding.
              </>
            ) : (
              <>{studentName} owes no fees, but the library has not had everything back.</>
            )}
          </div>
        </AlertDialogDescription>

        {owes && (
          <div className="max-h-[40vh] space-y-4 overflow-y-auto rounded-lg border border-border p-3">
            {dues.years.map((year) => (
              <YearBlock
                key={`${year.current ? 'now' : 'then'}:${year.sessionName ?? ''}`}
                year={year}
                labelled={years > 1 || !year.current}
              />
            ))}

            <div className="flex items-baseline justify-between gap-3 border-t border-border pt-2">
              <span className="text-sm font-semibold">Pending in total</span>
              <span className="text-base font-semibold tabular-nums">
                {formatCurrency(dues.total)}
              </span>
            </div>
          </div>
        )}

        {(dues.lateFee > 0 || dues.notRead > 0 || booksOut > 0) && (
          <ul className="space-y-1 text-xs text-muted-foreground">
            {dues.lateFee > 0 && (
              <li>
                Late fees of {formatCurrency(dues.lateFee)} also apply today on overdue fees. They
                are settled at the counter and are not part of the figure above.
              </li>
            )}
            {dues.notRead > 0 && (
              <li>
                {dues.notRead === 1
                  ? 'One older year was not checked.'
                  : `${dues.notRead} older years were not checked.`}{' '}
                Look at the fee card if the family was here longer.
              </li>
            )}
            {booksOut > 0 && (
              <li className="font-medium text-warning-strong">
                {booksOut === 1
                  ? 'One library book is still out.'
                  : `${booksOut} library books are still out.`}
              </li>
            )}
          </ul>
        )}

        {owes && (
          <Link
            href={`/students/${studentId}/fees`}
            target="_blank"
            rel="noopener"
            className="inline-flex items-center gap-1.5 text-sm font-medium text-primary-strong hover:underline"
          >
            Collect at the fee card
            <ExternalLink className="size-3.5" aria-hidden />
          </Link>
        )}

        <p className="text-sm text-foreground/80">
          Issuing mints a TC number and takes {studentName} off the roll. Neither can be undone.
          {blanks > 0 && (
            <>
              {' '}
              <strong>
                {blanks === 1 ? 'One line is still blank' : `${blanks} lines are still blank`}
              </strong>{' '}
              and will print empty.
            </>
          )}
        </p>

        <div className="space-y-1.5">
          <Label htmlFor="tc-waive-reason">Why issue it anyway?</Label>
          <Textarea
            id="tc-waive-reason"
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            rows={3}
            maxLength={300}
            disabled={pending}
            placeholder="The family has moved to another city, so the balance is being written off."
          />
          <p className="text-xs text-muted-foreground">
            Recorded permanently against the certificate. {MIN_REASON} characters minimum.
          </p>
        </div>

        <AlertDialogFooter>
          <AlertDialogCancel disabled={pending}>Not now</AlertDialogCancel>
          <AlertDialogAction onClick={confirm} disabled={pending || short}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            {owes ? 'Issue with fees pending' : 'Issue anyway'}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** One year's pending fees: each head, its open instalments, and what the year comes to. */
function YearBlock({ year, labelled }: { year: PendingFeeYear; labelled: boolean }) {
  return (
    <section className="space-y-2">
      {labelled && (
        <p className="flex items-baseline justify-between gap-3 text-xs font-medium tracking-wide text-muted-foreground uppercase">
          <span>
            {year.sessionName ?? 'Year'} · {year.current ? 'this year' : 'earlier year'}
          </span>
          <span className="tabular-nums">{formatCurrency(year.total)}</span>
        </p>
      )}

      <ul className="space-y-2">
        {year.heads.map((head) => (
          <li key={head.name}>
            <div className="flex items-baseline justify-between gap-3">
              <span className="min-w-0 truncate text-sm font-medium">{head.name}</span>
              <span className="text-sm font-medium tabular-nums">
                {formatCurrency(head.amount)}
              </span>
            </div>

            <ul className="mt-0.5 space-y-0.5 border-l border-border pl-3">
              {head.lines.map((line, index) => (
                <li
                  // An adhoc charge has no instalment name of its own to key on,
                  // and two of them on one head share the head's.
                  key={`${line.name}:${index}`}
                  className="flex items-baseline justify-between gap-3 text-xs text-muted-foreground"
                >
                  <span className="min-w-0">
                    {line.name}
                    {line.dueOn && ` · due ${formatDate(line.dueOn)}`}
                    {year.current && line.overdue && (
                      <span className="ml-1.5 rounded-full bg-warning/15 px-1.5 py-px font-medium text-warning-strong">
                        overdue
                      </span>
                    )}
                    {line.fine > 0 && ` · incl. ${formatCurrency(line.fine)} late fee`}
                  </span>
                  {/* A head with one open instalment already shows its figure
                      on the head's own line; printing it twice reads as two
                      charges. */}
                  {head.lines.length > 1 && (
                    <span className="tabular-nums">{formatCurrency(line.amount)}</span>
                  )}
                </li>
              ))}
            </ul>
          </li>
        ))}

        {Math.abs(year.adjustment) >= 0.01 && (
          <li className="flex items-baseline justify-between gap-3 text-sm">
            <span className="text-muted-foreground">
              {year.adjustment < 0 ? 'Paid without naming a fee' : 'Refunds and other adjustments'}
            </span>
            <span className="tabular-nums">
              {year.adjustment < 0 ? '−' : '+'}
              {formatCurrency(Math.abs(year.adjustment))}
            </span>
          </li>
        )}
      </ul>
    </section>
  );
}
