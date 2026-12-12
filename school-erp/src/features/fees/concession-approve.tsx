'use client';

import { Check, Clock, X } from '@/components/icon-set';
import { useMemo, useState } from 'react';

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
import { decideConcession } from '@/features/fees/actions';
import { ApprovalChainCell, type ChainView } from '@/features/fees/approval-chain-cell';
import { OWN_REQUEST_DEADLOCK, OWN_REQUEST_REFUSAL } from '@/features/fees/approval-policy';
import { CONCESSION_KIND_LABELS } from '@/features/fees/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ConcessionKind } from '@/types/database';

import { FEE_RAIL } from './colour';
import { CONCESSION_CHIP, CONCESSION_COLOUR, CONCESSION_STALE_DAYS } from './concession-tone';

/** The minimum the audit wrapper accepts. Restated so the form can say it. */
const MIN_REASON = 10;

/**
 * The sentences a school actually writes here, offered rather than typed.
 *
 * Not a substitute for the reason — the field is still free text and still
 * refuses anything under ten characters — but the first half of one. A picker
 * that fills the box with "Sibling verified against admission no." leaves the
 * one thing worth typing, which is the number.
 */
const REASON_PRESETS: Record<'approved' | 'rejected', string[]> = {
  approved: [
    'Sibling verified against admission no. ',
    'Staff record checked and confirmed.',
    'Approved by the principal on ',
    'Documents seen and filed.',
  ],
  rejected: [
    'No sibling on roll; family may reapply with a transfer certificate.',
    'Not eligible under this concession.',
    'Supporting documents not provided.',
    'Already holds a concession of this kind.',
  ],
};

export interface PendingConcession {
  id: string;
  studentName: string;
  admissionNo: string | null;
  className: string | null;
  concessionName: string;
  kind: ConcessionKind;
  value: string;
  /**
   * The same figure as a number, and whether it is a percentage (0336).
   *
   * `value` above is already formatted for reading; an approver amending the
   * amount needs it back as arithmetic, and needs to know which unit the box is
   * in. Carried rather than parsed out of the string, because "₹1,200.00" is a
   * display and not a source.
   */
  rawValue: number;
  percent: boolean;
  /**
   * A one-off raised at a counter (0334) — the only kind an approver may amend.
   *
   * A catalogue scheme's value is shared by every student holding it, so
   * changing it while approving one child would silently re-price the rest. The
   * box is not offered on those, and the action refuses it too.
   */
  isAdhoc: boolean;
  remark: string | null;
  requestedOn: string;
  requestedBy: string | null;
  /**
   * True when the person reading the queue is the one who assigned it.
   *
   * Carried as a boolean settled on the server rather than a requester id the
   * client compares itself against: the queue already has the requester's NAME
   * for display, and a client-side comparison would have to be told who is
   * signed in for the sole purpose of making a decision the server has already
   * made.
   */
  ownRequest: boolean;
  /**
   * How long this has been waiting, and whether that is too long — both
   * measured on the server. "Now" is not a fact a rendered component may read:
   * the clock moves between the server's render and the browser's, and a queue
   * that says "6 days" on one and "7 days" on the other is a hydration
   * mismatch over a row somebody is about to sign for.
   */
  waited: string;
  stale: boolean;
  /**
   * The signatures this concession's value calls for, and how far along they
   * are. Null when it is not banded — see `ChainView`.
   */
  chain: ChainView | null;
}

/**
 * The approval queue.
 *
 * Each decision takes a reason, and the reason is not a formality: it is stored
 * on the row and written to the audit trail, because a discount is money the
 * school will not collect and somebody will eventually ask who agreed to it.
 *
 * Approve and Refuse are the same weight visually. A queue whose approve button
 * is the only prominent control teaches the reader to clear it, and clearing it
 * is not the job.
 *
 * ── What the queue now says out loud ───────────────────────────────────────
 * How long each request has been waiting. A list ordered newest-first buries
 * the row that has been sitting for a month under the four raised this morning,
 * and that row is the one a parent is ringing about — so anything past a week
 * carries an amber marker rather than a grey date.
 */
export function ConcessionApprove({
  rows,
  canApprove,
  fourEyes,
}: {
  rows: PendingConcession[];
  canApprove: boolean;
  /**
   * Whether the school forbids deciding your own request.
   *
   * Holding the `approve` grant is not the whole question. Somebody who may
   * both assign a discount and approve one is, on their own row, two hats and
   * one signature — and `decideConcession` refuses it. Until this prop the
   * queue did not know, so it offered Approve on your own assignment and the
   * refusal arrived as a toast after a ten-character reason had been typed.
   *
   * Passed rather than assumed, for the reason the refund register gives: a
   * school small enough that one person genuinely is both the clerk and the
   * authority may turn the rule off, and a screen that hid the buttons
   * regardless would be stricter than the school's own policy.
   */
  fourEyes: boolean;
}) {
  const [deciding, setDeciding] = useState<{
    row: PendingConcession;
    decision: 'approved' | 'rejected';
  } | null>(null);
  const [reason, setReason] = useState('');
  /** What the approver is granting, when it is not what was asked for (0336). */
  const [amount, setAmount] = useState('');
  const [pending, startTransition] = useTransition();

  const short = reason.trim().length < MIN_REASON;

  /*
   * ── "Yes, but ₹1,200" ─────────────────────────────────────────────────────
   *
   * Offered only on a one-off, and only when granting. A catalogue scheme's
   * value belongs to every student holding it, so a box here would be a
   * decision about forty families taken on a screen showing one; and there is
   * nothing to amend about a request being refused.
   */
  const amendable = Boolean(
    deciding && deciding.decision === 'approved' && deciding.row.isAdhoc,
  );
  const typed = Number(amount);
  const amended = amendable && amount.trim() !== '' && Number.isFinite(typed);
  const badAmount =
    amended && (typed <= 0 || (deciding!.row.percent && typed > 100));
  const changed = amended && !badAmount && typed !== deciding!.row.rawValue;

  const stale = useMemo(() => rows.filter((row) => row.stale).length, [rows]);

  /**
   * Is this signature the last one?
   *
   * Derived once and read by the title, the description and the button — three
   * independent recalculations of "is this the act that moves the money" is
   * three chances for one dialog to describe one click two different ways.
   */
  const chain = deciding?.row.chain ?? null;
  const midChain = Boolean(chain && chain.total > 0 && chain.signed + 1 < chain.total);

  function open(row: PendingConcession, decision: 'approved' | 'rejected') {
    setDeciding({ row, decision });
    setReason('');
    // Opens at what was asked for, so the box is a figure to edit rather than
    // an empty field somebody has to retype to leave alone.
    setAmount(String(row.rawValue));
  }

  function submit() {
    if (!deciding || short || badAmount) return;
    startTransition(async () => {
      const result = await decideConcession({
        id: deciding.row.id,
        decision: deciding.decision,
        reason: reason.trim(),
        // Sent only when it is actually different. An unchanged figure is not
        // an amendment, and recording one would put "approved at ₹2,000 rather
        // than the ₹2,000 asked for" in a permanent note.
        ...(changed ? { amended_value: typed } : {}),
      });
      const done = toastResult(
        result,
        deciding.decision !== 'approved'
          ? 'Concession refused.'
          : changed
            ? `Approved at ${deciding.row.percent ? `${typed}%` : formatCurrency(typed)}.`
            : 'Concession approved.',
      );
      if (done) setDeciding(null);
    });
  }

  return (
    <>
      {stale > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-lg border border-warning/50 bg-warning-subtle px-4 py-3 text-sm text-warning-strong">
          <Clock className="size-4 shrink-0" aria-hidden />
          <p className="min-w-0 flex-1">
            <strong className="font-semibold tabular-nums">{formatNumber(stale)}</strong>{' '}
            {stale === 1 ? 'request has' : 'requests have'} been waiting more than {CONCESSION_STALE_DAYS}{' '}
            days. A pending concession comes off nothing, so the family is still being billed in
            full.
          </p>
        </div>
      )}

      <div className="overflow-hidden rounded-lg border border-border">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              <th>Student</th>
              <th>Concession</th>
              <th className="w-32 text-right">Value</th>
              <th className="w-44">Waiting</th>
              <th className="w-48">Signatures</th>
              {canApprove && (
                <th className="w-52">
                  <span className="sr-only">Decision</span>
                </th>
              )}
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {rows.map((row) => {
              const old = row.stale;
              const colour = CONCESSION_COLOUR[row.kind] ?? 'sky';

              return (
                <tr key={row.id} className="transition-colors hover:bg-accent/40">
                  {/* The kind's colour, as the rule down the row's leading
                      edge. A queue of thirty is read by kind first — staff
                      claims and sibling claims are checked against different
                      records — and the hue is what groups them without a
                      sort. */}
                  <td className="relative py-3 pr-4 pl-5 align-top">
                    <span
                      className={cn('absolute inset-y-0 left-0 w-1', FEE_RAIL[colour] ?? FEE_RAIL.sky)}
                      aria-hidden
                    />
                    <p className="font-medium">{row.studentName}</p>
                    <p className="text-xs text-muted-foreground">
                      {[row.admissionNo, row.className].filter(Boolean).join(' · ') || '—'}
                    </p>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-medium">{row.concessionName}</p>
                      <span
                        className={cn(
                          'rounded-full px-2 py-0.5 text-[11px] font-medium',
                          CONCESSION_CHIP[row.kind] ?? CONCESSION_CHIP.general,
                        )}
                      >
                        {CONCESSION_KIND_LABELS[row.kind]}
                      </span>
                    </div>
                    {/* The clerk's claim, set as a quotation. It is the whole
                        basis of the decision being asked for, and as a third
                        line of grey text it read as a footnote. */}
                    {row.remark && (
                      <p className="mt-1.5 border-l-2 border-border pl-2.5 text-xs leading-relaxed text-muted-foreground">
                        {row.remark}
                      </p>
                    )}
                  </td>
                  <td className="px-4 py-3 text-right align-top text-base font-semibold tabular-nums">
                    {row.value}
                  </td>
                  <td className="px-4 py-3 align-top">
                    <span
                      className={cn(
                        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
                        old
                          ? 'bg-warning-subtle text-warning-strong'
                          : 'bg-muted text-muted-foreground',
                      )}
                      title={formatDate(row.requestedOn)}
                    >
                      {old && <Clock className="size-3" aria-hidden />}
                      {row.waited}
                    </span>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {row.requestedBy ? `by ${row.requestedBy}` : formatDate(row.requestedOn)}
                    </p>
                  </td>
                  <td className="px-4 py-3 align-top">
                    <ApprovalChainCell chain={row.chain} />
                  </td>
                  {canApprove && (
                    <td className="px-4 py-3 align-top">
                      {/* Not this person's step: the buttons would offer a
                          decision the server refuses, so the row names who it
                          is actually with. Same rule as the waiver queue. */}
                      {row.chain && row.chain.total > 0 && !row.chain.yours ? (
                        <p className="text-end text-xs text-muted-foreground">
                          {row.chain.waitingOn
                            ? `Waiting on ${row.chain.waitingOn}`
                            : 'Fully signed — reload'}
                        </p>
                      ) : row.ownRequest && fourEyes ? (
                        /* Their own, at a school that forbids deciding it.
                           Said rather than left blank: the person who assigned
                           it is exactly the one who needs to know why the
                           buttons are not there, and a cell that is simply
                           empty reads as a permissions fault they go looking
                           for an administrator about.

                           Which sentence depends on whether waiting can fix
                           it. Reached here with `chain.yours`, the band names
                           THEM as this step's approver, so no colleague can
                           sign it either — "somebody else has to decide it"
                           would send them to wait for a person who cannot
                           exist. */
                        <p
                          className={cn(
                            'text-end text-xs',
                            row.chain?.yours ? 'text-warning-strong' : 'text-muted-foreground',
                          )}
                        >
                          {row.chain?.yours ? OWN_REQUEST_DEADLOCK : OWN_REQUEST_REFUSAL}
                        </p>
                      ) : (
                        <div className="flex justify-end gap-2">
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => open(row, 'rejected')}
                            disabled={pending}
                          >
                            <X className="size-4" aria-hidden />
                            Refuse
                          </Button>
                          <Button size="sm" onClick={() => open(row, 'approved')} disabled={pending}>
                            <Check className="size-4" aria-hidden />
                            {row.chain && row.chain.total > 1 ? 'Sign' : 'Approve'}
                          </Button>
                        </div>
                      )}
                    </td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <Dialog open={deciding !== null} onOpenChange={(next) => !next && setDeciding(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              {deciding?.decision !== 'approved'
                ? 'Refuse this concession'
                : midChain
                  ? 'Add your signature'
                  : 'Approve this concession'}
            </DialogTitle>
            <DialogDescription>
              {deciding?.decision !== 'approved'
                ? 'The family may be told this. The reason below is what they will be told. A refusal at any step ends the request — it does not pass to the next signatory.'
                : midChain && chain
                  ? // Nothing comes off any bill yet, so the dialog must not
                    // say it does. See the same note on the waiver queue.
                    `Your signature is step ${chain.signed + 1} of ${chain.total}. The discount reaches no bill until the rest have signed — but your agreement is recorded permanently against your name.`
                  : 'This comes off every bill the concession reaches, from now on.'}
            </DialogDescription>
          </DialogHeader>

          {/* What is being decided, restated as a record rather than a
              sentence. The dialog is the last place this is readable before
              money is given away. */}
          {deciding && (
            <div className="relative overflow-hidden rounded-lg border border-border bg-surface/60 py-3 pr-4 pl-5">
              <span
                className={cn(
                  'absolute inset-y-0 left-0 w-1',
                  FEE_RAIL[CONCESSION_COLOUR[deciding.row.kind]] ?? FEE_RAIL.sky,
                )}
                aria-hidden
              />
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-semibold">{deciding.row.studentName}</p>
                  <p className="mt-0.5 truncate text-xs text-muted-foreground">
                    {deciding.row.concessionName}
                    {deciding.row.className ? ` · ${deciding.row.className}` : ''}
                  </p>
                </div>
                <p className="shrink-0 text-lg font-semibold tabular-nums">{deciding.row.value}</p>
              </div>
            </div>
          )}

          {/* ── Granting a different figure (0336) ──────────────────────────
              The commonest honest answer to a discount request is neither
              button: it is a smaller number. Without this an approver had to
              refuse, telephone the counter and have the whole thing raised
              again — so in practice they approved the larger figure, which is
              the wrong direction for a control to fail in. */}
          {amendable && deciding && (
            <div className="grid gap-2 py-1">
              <Label htmlFor="amended">Amount granted</Label>
              <div className="flex items-center gap-2">
                <span className="text-sm text-muted-foreground">
                  {deciding.row.percent ? '%' : '₹'}
                </span>
                <Input
                  id="amended"
                  type="number"
                  inputMode="decimal"
                  min={0}
                  step="0.01"
                  value={amount}
                  onChange={(event) => setAmount(event.target.value)}
                  aria-invalid={badAmount}
                  disabled={pending}
                />
              </div>
              <p
                className={cn('text-xs', badAmount ? 'text-destructive' : 'text-muted-foreground')}
              >
                {badAmount
                  ? deciding.row.percent
                    ? 'A discount cannot be more than 100% of the line, or nothing at all.'
                    : 'A discount has to be more than nothing.'
                  : changed
                    ? `Granting ${deciding.row.percent ? `${typed}%` : formatCurrency(typed)} instead of the ${deciding.row.value} asked for. Both figures are recorded.`
                    : `Asked for ${deciding.row.value}. Change it to grant a smaller — or larger — discount.`}
              </p>
            </div>
          )}

          {deciding?.decision === 'approved' && deciding.row.isAdhoc === false && (
            <p className="rounded-lg bg-muted/60 px-3.5 py-2.5 text-xs leading-relaxed text-muted-foreground">
              This is a concession from the school’s list, so its value cannot be changed
              here. It is shared by everybody holding it, and editing it would
              re-price them all. Refuse it and raise a one-off at the counter
              if a different figure is meant.
            </p>
          )}

          <div className="grid gap-2 py-1">
            <Label htmlFor="reason">Reason</Label>

            {/* The openings a school writes anyway. They fill the box rather
                than submit anything: the decision is still typed and still
                read back before it is signed. */}
            <div className="flex flex-wrap gap-1.5">
              {REASON_PRESETS[deciding?.decision ?? 'approved'].map((preset) => (
                <button
                  key={preset}
                  type="button"
                  onClick={() => setReason(preset)}
                  className="rounded-full border border-border px-2.5 py-1 text-left text-xs text-muted-foreground transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                >
                  {preset.length > 42 ? `${preset.slice(0, 40)}…` : preset.trim()}
                </button>
              ))}
            </div>

            <Textarea
              id="reason"
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              rows={3}
              maxLength={300}
              placeholder={
                deciding?.decision === 'approved'
                  ? 'Sibling verified against admission no. 2024/118.'
                  : 'No sibling on roll; family may reapply with a transfer certificate.'
              }
            />
            <p
              className={cn(
                'flex items-center justify-between gap-3 text-xs',
                short ? 'text-muted-foreground' : 'text-success-strong',
              )}
            >
              <span>Recorded permanently against this decision.</span>
              <span className="shrink-0 tabular-nums">
                {short
                  ? `${MIN_REASON - reason.trim().length} more`
                  : `${reason.trim().length}/300`}
              </span>
            </p>
          </div>

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDeciding(null)} disabled={pending}>
              Cancel
            </Button>
            <Button
              onClick={submit}
              disabled={pending || short}
              variant={deciding?.decision === 'rejected' ? 'destructive' : 'default'}
            >
              {pending
                ? 'Saving…'
                : deciding?.decision !== 'approved'
                  ? 'Refuse'
                  : midChain
                    ? 'Sign and pass on'
                    : 'Approve'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </>
  );
}
