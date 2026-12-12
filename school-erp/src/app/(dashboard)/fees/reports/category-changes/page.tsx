import { Layers, Printer, TriangleAlert } from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { EmptyState } from '@/components/shared/states';
import { ExportCsvButton } from '@/features/fees/export-csv-button';
import { CategoryChangeRegisterTable } from '@/features/fees/category-change-register';
import { loadCategoryChangeRegister } from '@/features/fees/reallocation-data';
import { LedgerScreen } from '@/features/fees/ui';
import { canExport } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { formatCurrency, formatDate } from '@/lib/format';

export const metadata: Metadata = { title: 'Fee category changes' };

/**
 * Every re-pricing of a paid year, in one register.
 *
 * ── The question this exists for ───────────────────────────────────────────
 * A category move after collection has started is the one routine act in Fees
 * that rewrites what a receipt settled. The receipt keeps its number, its date
 * and its amount — but the instalments it closes change, and money can leave
 * the school as a refund at the end of it. That is precisely the shape of thing
 * an auditor asks to see listed: who was moved, when, by whom, how much was in
 * hand at the time, how much of it the new price list absorbed, and what went
 * back under which voucher.
 *
 * ── Why it is not the audit log ────────────────────────────────────────────
 * `audit_logs` can say the column changed. It cannot say what the money did,
 * because the collected figure at the moment of the move is not a column on any
 * table — it is computed, and only 0274 wrote it down at the time. Every figure
 * here is read from that snapshot, never recomputed, so a schedule edited in
 * November does not silently restate a move made in July.
 */
export default async function FeeCategoryChangeReportPage({
  searchParams,
}: {
  searchParams: Promise<{ from?: string; to?: string }>;
}) {
  const session = await requirePage('fees');
  const params = await searchParams;
  const register = await loadCategoryChangeRegister(params.from, params.to);

  const mayExport = canExport({ role: session.role, permissions: session.permissions }, 'fees');

  /*
   * One row per line of every move, not one per move.
   *
   * A spreadsheet of totals answers "how many were moved"; the question that
   * actually gets asked is "what happened to Tuition Quarter 1 on this child",
   * and that has to be a row. The move's own figures repeat down its lines,
   * which is what makes the file pivotable.
   */
  const csvRows = register.rows.flatMap((row) =>
    (row.lines.length > 0
      ? row.lines
      : [null]
    ).map((line) => [
      formatDate(row.changedAt),
      row.studentName,
      row.admissionNo ?? '',
      row.className ?? '',
      row.fromName ?? 'No category',
      row.toName ?? 'No category',
      row.collected,
      row.reallocated,
      row.refunded,
      row.pending,
      row.refunds.map((refund) => refund.refundNo ?? '—').join(' '),
      row.byName ?? '',
      row.reason ?? '',
      line?.feeTypeName ?? '',
      line?.installmentName ?? '',
      line?.disposition ?? '',
      line?.previousPayable ?? '',
      line?.previousPaid ?? '',
      line?.newPayable ?? '',
      line?.newPaid ?? '',
      line?.newPending ?? '',
    ]),
  );

  return (
    <LedgerScreen
      nav="work"
      eyebrow="Fees"
      title="Fee category changes"
      description={`Every student re-priced between ${formatDate(register.from)} and ${formatDate(register.to)}, and what happened to money already collected.`}
      crumbs={[
        { label: 'Fee Counter', href: '/fees' },
        { label: 'Reports', href: '/fees/reports' },
        { label: 'Category changes' },
      ]}
      actions={
        mayExport ? (
          <ExportCsvButton
            filename="fee-category-changes"
            headers={[
              'Date',
              'Student',
              'Admission no',
              'Class',
              'From',
              'To',
              'Collected',
              'Re-attached',
              'Refunded',
              'Pending',
              'Vouchers',
              'Changed by',
              'Reason',
              'Head',
              'Instalment',
              'Line',
              'Charged before',
              'Paid before',
              'Charged after',
              'Re-attached to line',
              'Pending after',
            ]}
            rows={csvRows}
          />
        ) : undefined
      }
    >
      {/* A plain GET form: the range belongs in the URL so a period can be
          bookmarked, mailed to the accountant, and printed as what it says. */}
      <form className="flex flex-wrap items-end gap-3 rounded-md border border-border bg-surface/60 p-3">
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">From</span>
          <input
            type="date"
            name="from"
            defaultValue={register.from}
            className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          />
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-xs text-muted-foreground">To</span>
          <input
            type="date"
            name="to"
            defaultValue={register.to}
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

      {register.truncated && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
          <span>
            The totals below cover only the moves shown. Choose fewer days to see totals for a smaller period.
          </span>
        </p>
      )}

      {register.rows.length === 0 ? (
        <EmptyState
          icon={Layers}
          title="No fee category was changed in this range"
          description="If a student changed category before any payment was made, they are not listed here. No money was affected, so there is nothing to report."
        />
      ) : (
        <>
          <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {[
              { label: 'Moves', value: register.rows.length, money: false },
              { label: 'Collected at the time', value: register.collected, money: true },
              { label: 'Re-attached', value: register.reallocated, money: true },
              { label: 'Refunded', value: register.refunded, money: true },
            ].map((tile) => (
              <div key={tile.label} className="rounded-md border border-border bg-surface p-3">
                <dt className="eyebrow">{tile.label}</dt>
                <dd className="mt-0.5 text-xl font-semibold tabular-nums">
                  {tile.money ? formatCurrency(Number(tile.value)) : tile.value}
                </dd>
              </div>
            ))}
          </dl>

          <CategoryChangeRegisterTable rows={register.rows} />

          <p className="text-xs text-muted-foreground">
            Every figure is the one recorded at the moment of the move, never recomputed. A price
            list edited afterwards does not restate what a family was holding on the day they were
            re-priced. The receipts themselves are untouched by any of this — their numbers,
            amounts and dates are exactly as issued; what changed is which instalments they
            settle, and each of those changes is listed under its move.{' '}
            <Link href="/fees/refunds" className="underline underline-offset-2">
              Refund vouchers
            </Link>{' '}
            raised by a move are approved on their own screen like any other.
          </p>
        </>
      )}
    </LedgerScreen>
  );
}
