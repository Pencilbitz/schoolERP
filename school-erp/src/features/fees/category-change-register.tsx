import Link from 'next/link';
import { Fragment } from 'react';

import { Badge } from '@/components/ui/badge';
import type { RegisterRow } from '@/features/fees/reallocation-data';
import { formatCurrency, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

/**
 * The register: one move to a row, with the whole story folded underneath it.
 *
 * ── Why the detail is a `<details>` and not another page ───────────────────
 * The two questions are asked in one sitting. "How many children were re-priced
 * this term and what did it cost us" is the list; "and what exactly happened to
 * RCP0003" is the very next sentence, asked with the receipt in hand. A link to
 * a second screen puts a page load and a lost scroll position between them.
 *
 * ── Why it is a second ROW and not a nested cell ───────────────────────────
 * The detail is a six-column money table. Nested inside the student cell it was
 * squeezed into a fifth of the page and the figures ran together —
 * "₹1,500.00₹1,500.00" — and a money column that has to be read twice is a
 * money column that gets read wrong. So each move renders two `<tr>`s and the
 * second spans the table.
 *
 * Server-rendered throughout: `<details>` needs no JavaScript to open, so a
 * printed copy carries every line whether or not anybody clicked.
 */
export function CategoryChangeRegisterTable({ rows }: { rows: RegisterRow[] }) {
  return (
    <div className="overflow-x-auto rounded-md border border-border">
      <table className="w-full text-sm">
        <thead className="border-b border-border bg-surface">
          <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:uppercase [&>th]:text-surface-foreground">
            <th>Student</th>
            <th>Moved</th>
            <th className="text-right">Collected</th>
            <th className="text-right">Re-attached</th>
            <th className="text-right">Refunded</th>
            <th className="text-right">Pending</th>
            <th>Voucher</th>
            <th>By</th>
          </tr>
        </thead>

        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <Fragment key={row.id}>
              <tr className="align-top">
                <td className="px-4 py-3">
                  <Link
                    href={`/students/${row.studentId}/fees`}
                    className="font-medium underline-offset-2 hover:underline"
                  >
                    {row.studentName}
                  </Link>
                  <p className="text-xs text-muted-foreground">
                    {[row.admissionNo, row.className].filter(Boolean).join(' · ') ||
                      'No admission number'}
                  </p>
                </td>

                <td className="px-4 py-3">
                  <p>
                    <span className="text-muted-foreground">{row.fromName ?? 'No category'}</span>
                    {' → '}
                    <span className="font-medium">{row.toName ?? 'No category'}</span>
                  </p>
                  <p className="text-xs text-muted-foreground">{formatDate(row.changedAt)}</p>
                  {row.reason && <p className="mt-1 text-xs text-muted-foreground">{row.reason}</p>}
                </td>

                <td className="px-4 py-3 text-right tabular-nums">
                  {formatCurrency(row.collected)}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">
                  {formatCurrency(row.reallocated)}
                </td>
                <td
                  className={cn(
                    'px-4 py-3 text-right tabular-nums',
                    row.refunded > 0 && 'font-medium text-warning-strong',
                  )}
                >
                  {row.refunded > 0 ? formatCurrency(row.refunded) : '—'}
                </td>
                <td className="px-4 py-3 text-right tabular-nums">{formatCurrency(row.pending)}</td>

                <td className="px-4 py-3">
                  {row.refunds.length === 0 ? (
                    <span className="text-muted-foreground">—</span>
                  ) : (
                    <ul className="space-y-1">
                      {row.refunds.map((refund) => (
                        <li key={refund.id} className="whitespace-nowrap">
                          <span className="font-medium">{refund.refundNo ?? 'Unnumbered'}</span>{' '}
                          <Badge
                            variant="outline"
                            className={cn(
                              'border-0 px-1.5 py-0 text-[10px]',
                              refund.status === 'approved'
                                ? 'bg-emerald-500/10 text-emerald-700 dark:text-emerald-400'
                                : 'bg-amber-500/10 text-amber-700 dark:text-amber-500',
                            )}
                          >
                            {refund.status}
                          </Badge>
                        </li>
                      ))}
                    </ul>
                  )}
                </td>

                <td className="px-4 py-3 text-muted-foreground">{row.byName ?? 'Unknown'}</td>
              </tr>

              {(row.lines.length > 0 || row.moves.length > 0) && (
                <tr>
                  <td colSpan={8} className="px-4 pb-4">
                    <details>
                      <summary className="cursor-pointer text-xs text-muted-foreground hover:text-foreground">
                        What moved — {row.lines.length} line
                        {row.lines.length === 1 ? '' : 's'}
                        {row.moves.length > 0 &&
                          `, ${row.moves.length} receipt line${row.moves.length === 1 ? '' : 's'}`}
                      </summary>

                      {/* The student's side: what each head cost, and now costs. */}
                      {row.lines.length > 0 && (
                        <table className="mt-2 w-full text-xs">
                          <thead>
                            <tr className="text-left text-muted-foreground">
                              <th className="py-1 font-medium">Head · instalment</th>
                              <th className="py-1 text-right font-medium">Was charged</th>
                              <th className="py-1 text-right font-medium">Was paid</th>
                              <th className="py-1 text-right font-medium">Now charged</th>
                              <th className="py-1 text-right font-medium">Re-attached</th>
                              <th className="py-1 text-right font-medium">Pending</th>
                            </tr>
                          </thead>
                          <tbody>
                            {row.lines.map((line) => (
                              <tr
                                key={line.id}
                                className={cn(
                                  'border-t border-border/60',
                                  line.disposition === 'dropped' && 'text-muted-foreground',
                                )}
                              >
                                <td className="py-1 pr-4">
                                  {line.feeTypeName}
                                  {line.installmentName && ` · ${line.installmentName}`}
                                  {line.disposition !== 'carried' && (
                                    <span className="ml-1.5 uppercase tracking-wide">
                                      {line.disposition}
                                    </span>
                                  )}
                                </td>
                                <td className="py-1 text-right tabular-nums">
                                  {formatCurrency(line.previousPayable)}
                                </td>
                                <td className="py-1 text-right tabular-nums">
                                  {formatCurrency(line.previousPaid)}
                                </td>
                                <td className="py-1 text-right tabular-nums">
                                  {formatCurrency(line.newPayable)}
                                </td>
                                <td className="py-1 text-right tabular-nums">
                                  {formatCurrency(line.newPaid)}
                                </td>
                                <td className="py-1 text-right tabular-nums">
                                  {formatCurrency(line.newPending)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}

                      {/* And the receipt's side: what the paper said, and says now. */}
                      {row.moves.length > 0 && (
                        <table className="mt-4 w-full text-xs">
                          <thead>
                            <tr className="text-left text-muted-foreground">
                              <th className="py-1 font-medium">Receipt</th>
                              <th className="py-1 font-medium">Settled</th>
                              <th className="py-1 text-right font-medium">Before</th>
                              <th className="py-1 text-right font-medium">After</th>
                            </tr>
                          </thead>
                          <tbody>
                            {row.moves.map((move) => (
                              <tr key={move.id} className="border-t border-border/60">
                                <td className="py-1 pr-4 font-medium">
                                  {move.receiptNo ?? 'Unnumbered'}
                                </td>
                                <td className="py-1 pr-4">
                                  {move.feeTypeName}
                                  {move.installmentName && ` · ${move.installmentName}`}
                                </td>
                                <td className="py-1 text-right tabular-nums">
                                  {formatCurrency(move.previousAmount)}
                                </td>
                                <td
                                  className={cn(
                                    'py-1 text-right tabular-nums',
                                    move.newAmount === 0 && 'text-muted-foreground',
                                  )}
                                >
                                  {formatCurrency(move.newAmount)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      )}
                    </details>
                  </td>
                </tr>
              )}
            </Fragment>
          ))}
        </tbody>
      </table>
    </div>
  );
}
