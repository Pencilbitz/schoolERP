import { IndianRupee, Printer, TriangleAlert } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { ExportCsvButton } from '@/features/fees/export-csv-button';
import { MODE_LABELS, type PaymentMode } from '@/features/fees/collection-rules';
import { loadFeeReports, type ReportSlice } from '@/features/fees/reports-data';
import { LedgerScreen } from '@/features/fees/ui';
import { canExport } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Collection dashboard' };

/**
 * The collection dashboard.
 *
 * ── Why this is no longer /fees/reports ────────────────────────────────────
 * It used to BE fee reporting: one screen, one date range, four figures and
 * four breakdowns. It is a good screen and nothing about it has changed — but
 * every other question a school asks about money ("which cheques are still
 * uncleared", "who has not paid", "what did each counter take") had no answer
 * anywhere in the app. `/fees/reports` is now the catalogue those live in, and
 * this is the first card in it.
 *
 * ── How this differs from the Day Book ──────────────────────────────────────
 * The Day Book answers "does the drawer balance today" — one day, receipt by
 * receipt, arranged for counting cash. This answers "how did the term go" — a
 * period, totalled by head, class and mode, arranged for a principal or an
 * auditor. They read the same receipts through the same day boundary, so the
 * two can always be reconciled against each other.
 *
 * ── Why there is no "total demanded" figure ─────────────────────────────────
 * See `reports-data.ts`. What a school charged is computed per student from the
 * price list, schedule and concessions; it is not stored, and a school-wide
 * total would have to be sampled or approximated. It would also be the most
 * trusted number on this page. Fee Dues answers it honestly, a class at a time,
 * and this page links there rather than guessing.
 */
export default async function FeeCollectionDashboardPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const session = await requirePage('fees');
  const params = await searchParams;
  const report = await loadFeeReports(params.from, params.to);
  const mayExport = canExport(
    { role: session.role, permissions: session.permissions },
    'fees',
  );

  const single = report.from === report.to;
  const peak = Math.max(1, ...report.byDay.map((day) => day.amount));

  // Money the school is holding rather than money it earned. Called out because
  // a collection figure that silently includes returnable deposits overstates
  // the year by whatever the school will have to hand back.
  const liabilityTotal = report.byLedger
    .filter((row) => row.group === 'liability')
    .reduce((sum, row) => sum + row.amount + row.fine, 0);

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Collection dashboard"
      description={
        single
          ? `Everything collected on ${formatDate(report.from)}.`
          : `Everything collected between ${formatDate(report.from)} and ${formatDate(report.to)}.`
      }
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Reports', href: '/fees/reports' },
        { label: 'Collection dashboard' },
      ]}
    >
      {/* A plain GET form: the range belongs in the URL so a period can be
          bookmarked, mailed to the accountant, and printed as what it says. */}
      <form className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-surface/60 p-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">From</span>
          <input
            type="date"
            name="from"
            defaultValue={report.from}
            className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">To</span>
          <input
            type="date"
            name="to"
            defaultValue={report.to}
            className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          />
        </label>
        <button
          type="submit"
          className="rounded-md bg-primary px-4 py-1.5 text-sm font-medium text-primary-foreground"
        >
          Show
        </button>
        <span className="ml-auto flex items-center gap-1.5 text-xs text-muted-foreground">
          <Printer className="size-3.5" aria-hidden />
          Use your browser’s print for a paper copy
        </span>
      </form>

      {/* The other register a period has, and the one nothing else links to.
          Put beside the range form because it answers a question this page
          cannot: money that moved between instalments rather than in or out. */}
      <p className="text-sm text-muted-foreground">
        Students re-priced in this period — and what happened to money already collected from
        them — are listed in{' '}
        <Link
          href={`/fees/reports/category-changes?from=${report.from}&to=${report.to}`}
          className="font-medium text-foreground underline underline-offset-2"
        >
          Fee category changes
        </Link>
        .
      </p>

      {report.truncated && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
          <span>
            The totals below cover only the receipts shown. Choose fewer days to see totals for a smaller period.
          </span>
        </p>
      )}

      {report.receiptCount === 0 && report.cancelledCount === 0 ? (
        <EmptyState
          icon={IndianRupee}
          title="Nothing collected in this range"
          description="Receipts appear here on the day they are taken, counted in the school’s own timezone."
        />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 2xl:grid-fill-4">
            <Figure label="Collected" value={report.collected} tone="success" />
            <Figure
              label="Of that, late fees"
              value={report.fineCollected}
              hint={`${report.receiptCount} receipt${report.receiptCount === 1 ? '' : 's'}`}
            />
            <Figure
              label="Cancelled"
              value={report.cancelledAmount}
              tone={report.cancelledCount > 0 ? 'warning' : undefined}
              hint={`${report.cancelledCount} reversed`}
            />
            <Figure
              label="Refunded"
              value={report.refundedAmount}
              tone={report.refundCount > 0 ? 'warning' : undefined}
              hint={`${report.refundCount} approved`}
            />
          </div>

          {report.byDay.length > 1 && (
            <section className="overflow-hidden rounded-md border border-border">
              <h2 className="border-b border-border bg-muted/40 px-4 py-2.5 text-sm font-semibold">
                Day by day
              </h2>
              <div className="flex items-end gap-1 overflow-x-auto px-4 py-4" style={{ height: '9rem' }}>
                {report.byDay.map((day) => (
                  <div
                    key={day.date}
                    className="flex min-w-3 flex-1 flex-col justify-end"
                    title={`${formatDate(day.date)} — ${formatCurrency(day.amount)}`}
                  >
                    <div
                      className="rounded-t-sm bg-primary/70"
                      style={{ height: `${Math.max(2, (day.amount / peak) * 100)}%` }}
                    />
                  </div>
                ))}
              </div>
              <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">
                Tallest bar is {formatCurrency(peak)}. Hover a bar for its day.
              </p>
            </section>
          )}

          <Breakdown
            title="By fee head"
            note="What each head actually brought in, from the lines every receipt settled."
            rows={report.byHead}
            extra={
              report.unattributed > 0
                ? {
                    label: 'Not attributed to a head',
                    amount: report.unattributed,
                    note: 'Taken as a round figure towards fees. Real money, but it closed no named line.',
                  }
                : null
            }
            total={report.collected}
            filename={`fees-by-head-${report.from}-to-${report.to}`}
            mayExport={mayExport}
          />

          {/* The same money, grouped the way the books are kept (0187).
              Directly under "By fee head" because it is that table collapsed —
              a reader comparing the two should not have to scroll between
              them, and the totals must agree to the rupee. */}
          <Breakdown
            title="By ledger"
            note={
              liabilityTotal > 0
                ? `What each account brought in. ${formatCurrency(liabilityTotal)} of this is money the school is holding — deposits returned when a student leaves — and is not income.`
                : 'See the money each account received. Several fee types can be reported under the same account.'
            }
            rows={report.byLedger}
            extra={
              report.unattributed > 0
                ? {
                    label: 'Not attributed to a head',
                    amount: report.unattributed,
                    note: 'This money went towards fees in general. The school has yet to match it to a fee or account.',
                  }
                : null
            }
            total={report.collected}
            filename={`fees-by-ledger-${report.from}-to-${report.to}`}
            mayExport={mayExport}
          />

          <Breakdown
            title="By class"
            note="Where the money came from. A receipt carries the class the student was in when it was taken."
            rows={report.byClass}
            total={report.collected}
            filename={`fees-by-class-${report.from}-to-${report.to}`}
            mayExport={mayExport}
          />

          <Breakdown
            title="By payment mode"
            note="Cash is the line that has to be counted by hand at the end of the day."
            rows={report.byMode.map((row) => ({
              ...row,
              name: MODE_LABELS[row.key as PaymentMode] ?? row.name,
            }))}
            total={report.collected}
            filename={`fees-by-mode-${report.from}-to-${report.to}`}
            mayExport={mayExport}
          />

          <div className="space-y-2 text-xs text-muted-foreground">
            <p>
              A day runs midnight to midnight in the school’s own timezone (IST), not the
              server’s — the same boundary the{' '}
              <Link href="/fees/daybook" className="underline">
                Day Book
              </Link>{' '}
              uses, so the two always reconcile. Cancelled receipts are excluded from Collected
              and reported separately. A refund counts in the period it was approved, which is
              when the money actually left.
            </p>
            <p>
              These are collection figures. What the school has <strong>charged</strong> is
              computed per student from the price list, schedule and concessions —{' '}
              <Link href="/fees/dues" className="underline">
                Fee Dues
              </Link>{' '}
              answers that a class at a time rather than this page estimating it.
            </p>
          </div>
        </>
      )}
    </LedgerScreen>
  );
}

function Figure({
  label,
  value,
  tone,
  hint,
}: {
  label: string;
  value: number;
  tone?: 'success' | 'warning';
  hint?: string;
}) {
  return (
    <div
      className={cn(
        'rounded-md border p-4',
        tone === 'warning'
          ? 'border-warning/40 bg-warning/5'
          : tone === 'success'
            ? 'border-success/40 bg-success-subtle/40'
            : 'border-border',
      )}
    >
      <p className="eyebrow">{label}</p>
      <p className="mt-1 text-2xl font-semibold tabular-nums">{formatCurrency(value)}</p>
      {hint && <p className="mt-0.5 text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}

/**
 * One breakdown table with a share-of-total bar.
 *
 * The bar is proportion of the period's collection, so a reader can see at a
 * glance that transport is a quarter of the term without dividing anything.
 */
function Breakdown({
  title,
  note,
  rows,
  total,
  extra,
  filename,
  mayExport,
}: {
  title: string;
  note: string;
  rows: ReportSlice[];
  total: number;
  extra?: { label: string; amount: number; note: string } | null;
  filename: string;
  mayExport: boolean;
}) {
  const listed = rows.reduce((sum, row) => sum + row.amount + row.fine, 0) + (extra?.amount ?? 0);

  return (
    <section className="overflow-hidden rounded-md border border-border">
      <div className="flex flex-wrap items-center gap-3 border-b border-border bg-muted/40 px-4 py-2.5">
        <h2 className="text-sm font-semibold">{title}</h2>
        {mayExport && (
          <div className="ml-auto">
            <ExportCsvButton
              filename={filename}
              headers={['Name', 'Fee', 'Late fee', 'Total', 'Lines']}
              rows={[
                ...rows.map((row) => [
                  row.name,
                  row.amount,
                  row.fine,
                  row.amount + row.fine,
                  row.count,
                ]),
                ...(extra ? [[extra.label, extra.amount, 0, extra.amount, '']] : []),
              ]}
            />
          </div>
        )}
      </div>

      {rows.length === 0 && !extra ? (
        <p className="px-4 py-6 text-center text-sm text-muted-foreground">
          Nothing to break down in this range.
        </p>
      ) : (
        <table className="w-full text-sm">
          <thead className="text-muted-foreground">
            <tr className="text-left">
              <th className="px-4 py-2 font-medium">Name</th>
              <th className="px-4 py-2 text-right font-medium">Fee</th>
              <th className="px-4 py-2 text-right font-medium">Late fee</th>
              <th className="px-4 py-2 text-right font-medium">Total</th>
              <th className="w-28 px-4 py-2 font-medium">Share</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border border-t border-border">
            {rows.map((row) => {
              const sum = row.amount + row.fine;
              return (
                <tr key={row.key}>
                  <td className="px-4 py-2">{row.name}</td>
                  <td className="px-4 py-2 text-right tabular-nums">
                    {formatCurrency(row.amount)}
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums text-muted-foreground">
                    {row.fine > 0 ? formatCurrency(row.fine) : '—'}
                  </td>
                  <td className="px-4 py-2 text-right font-medium tabular-nums">
                    {formatCurrency(sum)}
                  </td>
                  <td className="px-4 py-2">
                    <div className="h-1.5 w-full rounded-full bg-muted">
                      <div
                        className="h-full rounded-full bg-primary/70"
                        style={{ width: `${total > 0 ? (sum / total) * 100 : 0}%` }}
                      />
                    </div>
                  </td>
                </tr>
              );
            })}

            {extra && (
              <tr className="bg-warning/5">
                <td className="px-4 py-2">
                  {extra.label}
                  <span className="block text-xs text-muted-foreground">{extra.note}</span>
                </td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {formatCurrency(extra.amount)}
                </td>
                <td className="px-4 py-2 text-right text-muted-foreground">—</td>
                <td className="px-4 py-2 text-right font-medium tabular-nums">
                  {formatCurrency(extra.amount)}
                </td>
                <td className="px-4 py-2">
                  <div className="h-1.5 w-full rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-warning-strong/60"
                      style={{ width: `${total > 0 ? (extra.amount / total) * 100 : 0}%` }}
                    />
                  </div>
                </td>
              </tr>
            )}
          </tbody>
          <tfoot>
            <tr className="border-t border-border bg-muted/30 font-medium">
              <td className="px-4 py-2">Total</td>
              <td className="px-4 py-2" />
              <td className="px-4 py-2" />
              <td className="px-4 py-2 text-right tabular-nums">{formatCurrency(listed)}</td>
              <td className="px-4 py-2" />
            </tr>
          </tfoot>
        </table>
      )}
      <p className="border-t border-border px-4 py-2 text-xs text-muted-foreground">{note}</p>
    </section>
  );
}
