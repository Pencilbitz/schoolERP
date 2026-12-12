import { ArrowRight, Layers } from '@/components/icon-set';

import { Badge } from '@/components/ui/badge';
import type { CategoryChangeEntry } from '@/features/fees/reallocation-data';
import { formatCurrency, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * Why this card does not match the receipt in the parent's hand.
 *
 * ── The question this answers ──────────────────────────────────────────────
 * A family paid ₹10,000 in April against a bill of ₹12,000. In October the
 * child moved to Staff Ward, the year became ₹5,000, ₹5,000 of what they paid
 * was re-attached to the new plan and the other ₹5,000 went back as a voucher.
 * Every figure on the fee card above is now correct and none of them match the
 * paper the family is holding — and without this panel there is nothing on any
 * screen that explains the difference.
 *
 * ── Why the old figures are shown at all ───────────────────────────────────
 * A trail that said only "moved to Staff Ward on 14 October" would send the
 * clerk to the day book. The row shows the money: what was in hand, how much of
 * it the new price list had room for, what left, and what is still owed — and
 * the lines under it show which instalment each rupee moved from and to.
 */
export function CategoryChangeHistory({ changes }: { changes: CategoryChangeEntry[] }) {
  if (changes.length === 0) return null;

  return (
    <section className="space-y-3">
      <div className="flex items-center gap-2">
        <Layers aria-hidden className="size-4 text-muted-foreground" />
        <h2 className="text-sm font-semibold">Fee category changes</h2>
        <span className="text-xs text-muted-foreground">
          What happened to money already collected each time this student was re-priced.
        </span>
      </div>

      <div className="space-y-3">
        {changes.map((change) => (
          <article key={change.id} className="overflow-hidden rounded-md border border-border">
            <header className="flex flex-wrap items-center gap-x-2 gap-y-1 border-b border-border bg-surface px-4 py-3">
              <span className="font-medium">{change.fromName ?? 'No category'}</span>
              <ArrowRight aria-hidden className="size-3.5 text-muted-foreground" />
              <span className="font-medium">{change.toName ?? 'No category'}</span>
              <span className="text-xs text-muted-foreground">
                · {formatDate(change.changedAt)}
                {change.byName ? ` · ${change.byName}` : ''}
              </span>

              {change.refunded > 0 && (
                <Badge variant="outline" className="ml-auto border-amber-500/40 text-amber-700 dark:text-amber-400">
                  {formatCurrency(change.refunded)} refunded
                </Badge>
              )}
            </header>

            <dl className="grid gap-px bg-border sm:grid-cols-4">
              {[
                { label: 'Was charged', value: change.previousPayable },
                { label: 'Now charged', value: change.newPayable },
                { label: 'Collected then', value: change.collected },
                { label: 'Re-attached', value: change.reallocated },
              ].map((tile) => (
                <div key={tile.label} className="bg-background px-4 py-2.5">
                  <dt className="text-[11px] font-medium text-muted-foreground">{tile.label}</dt>
                  <dd className="text-sm font-semibold tabular-nums">{formatCurrency(tile.value)}</dd>
                </div>
              ))}
            </dl>

            {change.refunds.length > 0 && (
              <p className="border-t border-border px-4 py-2.5 text-sm">
                Refund
                {change.refunds.length === 1 ? '' : 's'}{' '}
                {change.refunds.map((refund, index) => (
                  <span key={refund.id}>
                    {index > 0 && ', '}
                    <span className="font-medium">{refund.refundNo ?? 'unnumbered'}</span> ·{' '}
                    {formatCurrency(refund.amount)}
                    <span className="text-muted-foreground"> ({refund.status})</span>
                  </span>
                ))}
              </p>
            )}

            {change.reason && (
              <p className="border-t border-border px-4 py-2.5 text-sm text-muted-foreground">
                {change.reason}
              </p>
            )}

            {(change.lines.length > 0 || change.moves.length > 0) && (
              <details className="border-t border-border">
                <summary className="cursor-pointer px-4 py-2.5 text-sm text-muted-foreground hover:text-foreground">
                  Line by line ({change.lines.length})
                  {change.moves.length > 0 &&
                    `, and receipt by receipt (${change.moves.length})`}
                </summary>
                <div className="overflow-x-auto border-t border-border">
                  <table className="w-full text-sm">
                    <thead className="bg-surface">
                      <tr className="text-left [&>th]:px-4 [&>th]:py-2 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:uppercase [&>th]:text-surface-foreground">
                        <th>Head · instalment</th>
                        <th className="text-right">Was</th>
                        <th className="text-right">Paid</th>
                        <th className="text-right">Became</th>
                        <th className="text-right">Re-attached</th>
                        <th className="text-right">Pending</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-border">
                      {change.lines.map((line) => (
                        <tr
                          key={line.id}
                          className={cn(line.disposition === 'dropped' && 'text-muted-foreground')}
                        >
                          <td className="px-4 py-2">
                            {line.feeTypeName}
                            {line.installmentName && (
                              <span className="text-muted-foreground"> · {line.installmentName}</span>
                            )}
                            {line.disposition !== 'carried' && (
                              <span className="ml-1.5 text-[11px] uppercase tracking-wide text-muted-foreground">
                                {line.disposition}
                              </span>
                            )}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {formatCurrency(line.previousPayable)}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {formatCurrency(line.previousPaid)}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {formatCurrency(line.newPayable)}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {formatCurrency(line.newPaid)}
                          </td>
                          <td className="px-4 py-2 text-right tabular-nums">
                            {formatCurrency(line.newPending)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {/* And the same act seen from the paper the family is holding:
                    what each receipt said it settled, and what it says now. */}
                {change.moves.length > 0 && (
                  <div className="overflow-x-auto border-t border-border">
                    <table className="w-full text-sm">
                      <thead className="bg-surface">
                        <tr className="text-left [&>th]:px-4 [&>th]:py-2 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:uppercase [&>th]:text-surface-foreground">
                          <th>Receipt</th>
                          <th>Settled</th>
                          <th className="text-right">Before</th>
                          <th className="text-right">After</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-border">
                        {change.moves.map((move) => (
                          <tr key={move.id}>
                            <td className="px-4 py-2 font-medium">
                              {move.receiptNo ?? 'Unnumbered'}
                            </td>
                            <td className="px-4 py-2">
                              {move.feeTypeName}
                              {move.installmentName && (
                                <span className="text-muted-foreground">
                                  {' '}
                                  · {move.installmentName}
                                </span>
                              )}
                            </td>
                            <td className="px-4 py-2 text-right tabular-nums">
                              {formatCurrency(move.previousAmount)}
                            </td>
                            <td
                              className={cn(
                                'px-4 py-2 text-right tabular-nums',
                                move.newAmount === 0 && 'text-muted-foreground',
                              )}
                            >
                              {formatCurrency(move.newAmount)}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </details>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}
