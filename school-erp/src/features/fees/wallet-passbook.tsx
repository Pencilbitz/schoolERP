'use client';

import {
  ArrowDownLeft,
  ArrowUpRight,
  ArrowLeftRight,
  CircleOff,
  Pencil,
  Plus,
  Undo2,
} from '@/components/icons';
import Link from 'next/link';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import type { ApprovalBand } from '@/features/fees/approval-band-policy';
import type { CollectableMode } from '@/features/fees/collection-rules';
import { WALLET_KIND_HINTS, WALLET_KIND_LABELS, spendable } from '@/features/fees/wallet';
import type { WalletPassbook as PassbookData } from '@/features/fees/wallet-data';
import {
  WalletAdjustDialog,
  WalletCloseDialog,
  WalletDepositDialog,
  WalletPayoutDialog,
  WalletTransferDialog,
} from '@/features/fees/wallet-dialogs';
import { PrintWalletReceiptButton } from '@/features/fees/print-wallet-receipt-button';
import { LedgerFigures, LedgerNote, LedgerSheet } from '@/features/fees/ui';
import { formatCurrency, formatDateTime } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * One family's passbook.
 *
 * ── Why a running balance and not just a list ──────────────────────────────
 * Because the question asked of a wallet is never "what is the balance" — that
 * is one number, printed at the top — it is "how did it come to be that", and
 * that question is answered by reading a column, not by adding up a list. A
 * family disputing a figure is pointing at a line, and the line has to say what
 * the balance was immediately after it.
 *
 * ── Why reversed lines are ruled through rather than removed ───────────────
 * A cancelled deposit that vanished would leave a passbook whose running total
 * jumps, and a family arguing against a register with no record of ever having
 * said otherwise. The line stays, struck; the reversal is a line of its own
 * facing the other way; and the two together are what actually happened.
 */
export function WalletPassbook({
  data,
  modes,
  banks,
  requireBank,
  needsApproval,
  bands,
  approverNames,
  canEdit,
  canApprove,
  canPrint,
  walletCap,
  walletEnabled,
}: {
  data: PassbookData;
  modes: CollectableMode[];
  banks: { id: string; name: string }[];
  requireBank: boolean;
  needsApproval: boolean;
  bands: ApprovalBand[];
  approverNames: Record<string, string>;
  canEdit: boolean;
  /** The `approve` grant — needed to move a balance by hand, or to shut it. */
  canApprove: boolean;
  /**
   * The `print` grant. Reading the passbook and producing the paper that says
   * the school holds this family's money are deliberately different
   * permissions — the same split every fee document is under.
   */
  canPrint: boolean;
  /** The ceiling on what one family may hold, or 0 for none (0281). */
  walletCap: number;
  /**
   * Whether the school takes money in at all (0281).
   *
   * Off hides the two buttons that ADD to a balance and leaves everything that
   * spends one down alone: a school that has switched the wallet off must still
   * be able to pay back what it is already holding, or the families are owed
   * money nobody can reach.
   */
  walletEnabled: boolean;
}) {
  const [open, setOpen] = useState<
    'deposit' | 'payout' | 'transfer' | 'adjust' | 'close' | null
  >(null);
  const { wallet } = data;
  const available = spendable(wallet);

  return (
    <>
      <LedgerFigures
        items={[
          {
            label: 'Balance',
            value: formatCurrency(wallet.balance),
            hint: wallet.closedAt ? 'This wallet is closed' : 'What the school is holding',
            tone: wallet.balance > 0 ? 'success' : 'default',
          },
          {
            label: 'May be returned',
            value: formatCurrency(available),
            hint:
              wallet.claimed > 0
                ? `${formatCurrency(wallet.claimed)} is on a voucher waiting to be signed`
                : 'Balance, less anything already promised',
            tone: wallet.claimed > 0 ? 'warning' : 'default',
          },
          {
            label: 'Put in',
            value: formatCurrency(wallet.credited),
            hint: 'Everything ever held on account',
          },
          {
            label: 'Taken out',
            value: formatCurrency(wallet.debited),
            hint: 'Spent on fees, paid back, or reversed',
          },
        ]}
      />

      {!walletEnabled && !wallet.closedAt && (
        <LedgerNote>
          This school is not taking money on account at the moment. This balance can still be spent
          at the counter and can still be paid back — switching it on again is under Settings → Fee
          Collection → Wallet.
        </LedgerNote>
      )}

      {wallet.closedAt && (
        <LedgerNote tone="warning">
          {`This wallet was closed — ${wallet.closeReason || 'no reason recorded'}. Nothing more goes in or out of it. Anything left on it is still shown above.`}
        </LedgerNote>
      )}

      {data.waiting.length > 0 && (
        <LedgerSheet
          caption="Waiting to be signed for"
          note="Raised, not yet decided. The money is still on the wallet and cannot be promised twice."
          tone="warning"
        >
          {data.waiting.map((voucher) => (
            <div
              key={voucher.id}
              className="flex items-start justify-between gap-4 border-b border-border px-5 py-3 last:border-b-0"
            >
              <div className="min-w-0">
                <p className="text-sm font-medium">{voucher.refundNo ?? 'Unnumbered voucher'}</p>
                <p className="text-xs text-muted-foreground">{voucher.reason}</p>
              </div>
              <div className="shrink-0 text-right">
                <p className="font-semibold tabular-nums">{formatCurrency(voucher.amount)}</p>
                <Link
                  href="/fees/refunds?status=pending"
                  className="text-xs text-muted-foreground hover:underline"
                >
                  Decide it
                </Link>
              </div>
            </div>
          ))}
        </LedgerSheet>
      )}

      <LedgerSheet
        caption="Passbook"
        note="Every movement, newest first. A line is never edited or removed. Undoing one posts a reversal in the opposite direction."
        aside={
          <div className="flex flex-wrap gap-1">
            {canEdit && walletEnabled && !wallet.closedAt && (
              <Button size="sm" variant="secondary" onClick={() => setOpen('deposit')}>
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Hold money
              </Button>
            )}
            {canEdit && !wallet.closedAt && available > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setOpen('payout')}>
                <Undo2 className="mr-1.5 h-3.5 w-3.5" />
                Pay back
              </Button>
            )}
            {/* Held to the approve permission, not `canEdit`, and it is the same
                rule an adjustment is under: this is the second movement in the
                module with no document behind it, and the only one that takes
                money from one family and gives it to another (0286).

                Offered whether or not the wallet is switched on, like the
                adjustment beside it — a transfer takes no new money in, it only
                changes whose money the school is already holding. */}
            {canApprove && !wallet.closedAt && available > 0 && (
              <Button size="sm" variant="ghost" onClick={() => setOpen('transfer')}>
                <ArrowLeftRight className="mr-1.5 h-3.5 w-3.5" />
                Move to another student
              </Button>
            )}
            {canApprove && !wallet.closedAt && (
              <>
                {/* An adjustment survives the switch being off, deliberately:
                    the commonest one of all is a school entering the balances
                    it carried in from a paper register, which is a school in
                    exactly that state. See `adjustWallet`. */}
                <Button size="sm" variant="ghost" onClick={() => setOpen('adjust')}>
                  <Pencil className="mr-1.5 h-3.5 w-3.5" />
                  Adjust
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setOpen('close')}>
                  <CircleOff className="mr-1.5 h-3.5 w-3.5" />
                  Close
                </Button>
              </>
            )}
          </div>
        }
      >
        {data.lines.length === 0 ? (
          <LedgerNote>Nothing has moved on this wallet yet.</LedgerNote>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="border-b border-border">
                <tr className="text-left [&>th]:px-5 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-muted-foreground [&>th]:uppercase">
                  <th>When</th>
                  <th>What</th>
                  <th>Against</th>
                  <th className="text-right">In</th>
                  <th className="text-right">Out</th>
                  <th className="text-right">Balance</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-border">
                {data.lines.map((line) => (
                  <tr
                    key={line.id}
                    className={cn('[&>td]:px-5 [&>td]:py-3', line.reversed && 'opacity-55')}
                  >
                    <td className="whitespace-nowrap text-xs text-muted-foreground">
                      {formatDateTime(line.at)}
                      {line.sessionName && <div>{line.sessionName}</div>}
                    </td>
                    <td>
                      <span
                        className={cn(
                          'inline-flex items-center gap-1.5 font-medium',
                          line.reversed && 'line-through',
                        )}
                      >
                        {line.direction === 'in' ? (
                          <ArrowDownLeft className="h-3.5 w-3.5 text-success-strong" />
                        ) : (
                          <ArrowUpRight className="h-3.5 w-3.5 text-warning-strong" />
                        )}
                        {WALLET_KIND_LABELS[line.kind]}
                      </span>
                      <p className="mt-0.5 text-xs text-muted-foreground">
                        {line.note ?? WALLET_KIND_HINTS[line.kind]}
                      </p>
                      {line.byName && (
                        <p className="text-xs text-muted-foreground">{`by ${line.byName}`}</p>
                      )}
                    </td>
                    <td className="text-xs text-muted-foreground">
                      {line.receiptNo ?? line.refundNo ?? '—'}
                      {/* Only on a `deposit`, which is the one line that has a
                          paper of its own (0283). An `overpayment` is the tail
                          of an ordinary payment and prints on the fee receipt;
                          a spend, a payout and a reversal each have their own
                          document elsewhere. */}
                      {canPrint && line.kind === 'deposit' && line.receiptId && !line.reversed && (
                        <div className="-ml-2 mt-0.5">
                          <PrintWalletReceiptButton receiptId={line.receiptId} label="Receipt" />
                        </div>
                      )}
                    </td>
                    <td className="text-right tabular-nums text-success-strong">
                      {line.direction === 'in' ? formatCurrency(line.amount) : ''}
                    </td>
                    <td className="text-right tabular-nums text-warning-strong">
                      {line.direction === 'out' ? formatCurrency(line.amount) : ''}
                    </td>
                    <td className="text-right font-medium tabular-nums">
                      {formatCurrency(line.running)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {data.truncated && (
          <LedgerNote>
            This passbook is longer than a thousand lines and has been cut. The balance above is
            the stored one and is still right.
          </LedgerNote>
        )}
      </LedgerSheet>

      <WalletDepositDialog
        open={open === 'deposit'}
        studentId={wallet.studentId}
        studentName={data.studentName}
        modes={modes}
        banks={banks}
        requireBank={requireBank}
        wallet={wallet}
        onDone={() => setOpen(null)}
      />

      {open === 'payout' && (
        <WalletPayoutDialog
          open
          wallet={wallet}
          studentName={data.studentName}
          modes={modes}
          banks={banks}
          needsApproval={needsApproval}
          bands={bands}
          approverNames={approverNames}
          onDone={() => setOpen(null)}
        />
      )}

      {open === 'transfer' && (
        <WalletTransferDialog
          open
          fromStudentId={wallet.studentId}
          fromName={data.studentName}
          wallet={wallet}
          cap={walletCap}
          onDone={() => setOpen(null)}
        />
      )}

      <WalletAdjustDialog
        open={open === 'adjust'}
        studentId={wallet.studentId}
        studentName={data.studentName}
        wallet={wallet}
        onDone={() => setOpen(null)}
      />

      {open === 'close' && (
        <WalletCloseDialog
          open
          wallet={wallet}
          studentName={data.studentName}
          onDone={() => setOpen(null)}
        />
      )}
    </>
  );
}
