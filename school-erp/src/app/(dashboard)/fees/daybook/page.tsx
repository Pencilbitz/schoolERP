import { IndianRupee, Printer, TriangleAlert } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { loadDayBook } from '@/features/fees/daybook-data';
import { MODE_LABEL } from '@/features/fees/daybook-labels';
import { DayBookReceipts } from '@/features/fees/daybook-receipts';
import { ExportCsvButton } from '@/features/fees/export-csv-button';
import { RECEIPT_BUNDLE_LIMIT } from '@/features/fees/receipt-bundle';
import { LedgerScreen } from '@/features/fees/ui';
import { canExport, canPrint } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Day book' };

/**
 * What came in, and whether the drawer agrees.
 *
 * Arranged around reconciliation rather than around browsing: the three figures
 * an accountant checks first are at the top, the mode split is next because
 * cash is the one that has to be counted by hand, and the collector split is
 * there because when cash is short somebody has to be asked.
 */
export default async function DayBookPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const session = await requirePage('fees');
  const params = await searchParams;

  // The loader resolves the default range — today in the school's timezone, not
  // the server's — and hands back what it actually queried. Reading the clock
  // here instead would be an impure call during render, and would also let the
  // form show a date the query never used.
  const book = await loadDayBook(params.from, params.to);
  const { from, to } = book;
  const single = from === to;

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Day book"
      description={
        single
          ? `Everything collected on ${formatDate(from)}.`
          : `Everything collected between ${formatDate(from)} and ${formatDate(to)}.`
      }
      crumbs={[{ label: 'Fee Counter', href: '/fees' }, { label: 'Day book' }]}
      actions={
        canExport({ role: session.role, permissions: session.permissions }, 'fees') && (
          <ExportCsvButton
            filename={single ? `daybook-${from}` : `daybook-${from}-to-${to}`}
            headers={[
              'Receipt no',
              'Date',
              'Time',
              'Paid by',
              'Class',
              'Towards',
              'Mode',
              'Reference',
              'Collected by',
              'Amount',
              'Status',
            ]}
            rows={book.rows.map((row) => [
              row.receiptNo,
              // The day the money arrived, which is the day this row is counted
              // under (0277) — not the day it happened to be keyed.
              formatDate(row.paidOn),
              // Split from the date so a spreadsheet can sort and group by
              // day without parsing anything. Still the ENTRY time: on a
              // back-dated receipt this is the pair that shows the delay.
              new Date(row.at).toLocaleTimeString('en-IN', {
                timeZone: 'Asia/Kolkata',
                hour: '2-digit',
                minute: '2-digit',
              }),
              row.payerName,
              row.className,
              row.feeFor,
              // Every part on a split (0317), so the exported column adds up
              // the same way the on-screen breakdown does. One mode, as
              // before, on every ordinary receipt.
              row.parts.length > 0
                ? row.parts
                    .map((part) => `${MODE_LABEL[part.mode] ?? part.mode} ${part.amount}`)
                    .join(' + ')
                : (MODE_LABEL[row.mode] ?? row.mode),
              row.parts.length > 0
                ? row.parts
                    .map((part) => part.reference)
                    .filter(Boolean)
                    .join(' + ')
                : row.reference,
              row.collectedBy,
              // A number, not a formatted string: an accountant's first act
              // is to sum this column, and "₹1,500" does not add up.
              row.amount,
              row.cancelled ? 'Cancelled' : 'Live',
            ])}
          />
        )
      }
    >
      {/* A plain GET form: the range belongs in the URL so a day can be
          bookmarked, mailed to the accountant, and printed as what it says. */}
      <form className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-surface/60 p-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">From</span>
          <input
            type="date"
            name="from"
            defaultValue={from}
            className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">To</span>
          <input
            type="date"
            name="to"
            defaultValue={to}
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
          The receipts themselves print and save below
        </span>
      </form>

      {book.truncated && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
          <span>
            Only the latest 1,000 receipts are shown. Choose fewer days to get totals for a smaller period.
          </span>
        </p>
      )}

      {book.rows.length === 0 ? (
        <EmptyState
          icon={IndianRupee}
          title="Nothing collected in this range"
          description="Receipts appear here on the day they are taken, counted in the school’s own timezone."
        />
      ) : (
        <>
          {/* Four tiles when a wallet was spent today, three otherwise. The
              wallet tile is not shown at zero on purpose: it is the one figure
              here that most schools will never have, and a permanent "₹0.00
              from wallet" reads as something broken rather than as something
              unused. `Collected` is the drawer's figure and excludes it (0281). */}
          <div
            className={cn(
              'grid gap-3',
              book.fromWallet > 0 ? 'sm:grid-cols-4 2xl:grid-fill-4' : 'sm:grid-cols-3 2xl:grid-fill-3',
            )}
          >
            <Figure label="Collected" value={book.net} tone="success" />
            {book.fromWallet > 0 && <Figure label="From wallets" value={book.fromWallet} />}
            <Figure label="Reversed" value={book.reversed} tone={book.reversed > 0 ? 'warning' : undefined} />
            <Figure label="Receipts" value={book.rows.length} count />
          </div>

          <div className="grid gap-4 lg:grid-cols-3 2xl:grid-fill-3">
            <Split title="By payment mode" rows={book.byMode.map((row) => ({ name: MODE_LABEL[row.mode] ?? row.mode, count: row.count, amount: row.amount }))} />
            <Split title="By who collected it" rows={book.byCollector} />
            <Split title="By class" rows={book.byClass} />
          </div>

          {/* The register, and the paper behind it. A client component
              because the ticks are state: which receipts a clerk wants in one
              file is a question only the person at the screen can answer. */}
          <DayBookReceipts
            rows={book.rows}
            from={from}
            to={to}
            canPrint={canPrint({ role: session.role, permissions: session.permissions }, 'fees')}
            limit={RECEIPT_BUNDLE_LIMIT}
          />

          <p className="text-xs text-muted-foreground">
            A day runs from midnight to midnight in the school’s own timezone (IST), not
            the server’s. So an evening payment belongs to the evening it was
            taken. Cancelled receipts are listed, because money that came in
            and went back out is what explains a drawer that does not balance.
            They are left out of Collected. They are also in the printed
            stack, stamped CANCELLED, because a file of the day’s receipts
            with the reversed ones quietly missing is not the day.
          </p>

          <p className="text-xs text-muted-foreground">
            Chasing what has not come in?{' '}
            <Link href="/fees/dues" className="underline">
              Fee dues
            </Link>{' '}
            lists it class by class.
          </p>
        </>
      )}
    </LedgerScreen>
  );
}

function Figure({
  label,
  value,
  tone,
  count,
}: {
  label: string;
  value: number;
  tone?: 'success' | 'warning';
  count?: boolean;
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
      <p className="mt-1 text-2xl font-semibold tabular-nums">
        {count ? value : formatCurrency(value)}
      </p>
    </div>
  );
}

function Split({
  title,
  rows,
}: {
  title: string;
  rows: { name: string; count: number; amount: number }[];
}) {
  return (
    <section className="overflow-hidden rounded-md border border-border">
      <h2 className="border-b border-border bg-muted/40 px-4 py-2.5 text-sm font-semibold">
        {title}
      </h2>
      {rows.length === 0 ? (
        <p className="px-4 py-3 text-sm text-muted-foreground">Nothing</p>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((row) => (
            <li key={row.name} className="flex items-baseline justify-between gap-3 px-4 py-2.5">
              <span className="min-w-0 truncate text-sm">
                {row.name}
                <span className="ml-1.5 text-xs text-muted-foreground">×{row.count}</span>
              </span>
              <span className="shrink-0 text-sm font-medium tabular-nums">
                {formatCurrency(row.amount)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
