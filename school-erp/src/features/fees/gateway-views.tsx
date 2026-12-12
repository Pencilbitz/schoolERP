'use client';

import { AlertTriangle, CheckCircle2, Inbox, Landmark } from '@/components/icon-set';
import Link from 'next/link';
import { useState, type ReactNode } from 'react';

import { Button } from '@/components/ui/button';
import {
  ResolvePaymentDialog,
  SettlementDetailDialog,
  TransactionDetailDialog,
} from '@/features/fees/gateway-dialogs';

import { Badge } from '@/components/ui/badge';
import { LedgerNote, LedgerSheet } from '@/features/fees/ui';
import { formatCurrency } from '@/lib/format';
import { cn } from '@/lib/utils';

import type {
  GatewayAdjustment,
  GatewaySettlement,
  GatewayTransaction,
} from '@/features/fees/gateway-data';

/**
 * The payment-gateway module's furniture.
 *
 * ── Client components, and only because of the dialogs ────────────────────
 * These were server-rendered with no JavaScript at all, which was right while
 * every screen was read and not manipulated. Opening a payment to see what it
 * was for, and resolving one that has no receipt, both need state — so the
 * tables became client components. The pages that render them are still server
 * components doing the reading, and the filters are still plain links: nothing
 * here fetches, and nothing re-renders while a bursar sits on it.
 *
 * ── The look is the fee module's, deliberately ─────────────────────────────
 * `LedgerStatement`'s own header explains the choice and it applies doubly
 * here: these figures are checked against a bank statement, so they are set as
 * a statement of account — lining figures, ruled columns, nothing decorative
 * competing with the digits. No tiles with icons in rounded squares, no delta
 * chips, no sparklines. The one piece of colour in the whole module is reserved
 * for the single thing that is always wrong when it appears: a payment with no
 * receipt.
 */

/* -------------------------------------------------------------------------- */
/* Shared table furniture                                                     */
/*                                                                            */
/* Written once because six tables that scroll differently, align money        */
/* differently and break differently on a phone read as six screens built by   */
/* six people. The rules: money is right-aligned and never wraps, the header   */
/* sticks so a long list keeps its column names, and the columns that drop on  */
/* a narrow screen are chosen per table rather than by letting the browser     */
/* squash everything equally.                                                  */
/* -------------------------------------------------------------------------- */

function Table({ children, minWidth = '52rem' }: { children: ReactNode; minWidth?: string }) {
  return (
    // The scroll container is the table's own, so a wide table scrolls inside
    // the sheet instead of pushing the whole page sideways.
    <div className="overflow-x-auto">
      <table className="w-full text-sm" style={{ minWidth }}>
        {children}
      </table>
    </div>
  );
}

function Head({ children }: { children: ReactNode }) {
  return (
    <thead className="sticky top-0 z-10 bg-muted/80 backdrop-blur supports-[backdrop-filter]:bg-muted/60">
      <tr className="text-left">{children}</tr>
    </thead>
  );
}

function Th({
  children,
  align = 'left',
  className,
}: {
  children: ReactNode;
  align?: 'left' | 'right';
  className?: string;
}) {
  return (
    <th
      className={cn(
        'px-4 py-2.5 text-[0.68rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase',
        align === 'right' && 'text-right',
        className,
      )}
    >
      {children}
    </th>
  );
}

function Row({
  children,
  tone = 'default',
}: {
  children: ReactNode;
  /** `alert` tints a row that is always a problem — never merely unusual. */
  tone?: 'default' | 'alert';
}) {
  return (
    <tr
      className={cn(
        'transition-colors',
        tone === 'alert' ? 'bg-destructive-subtle/25 hover:bg-destructive-subtle/40' : 'hover:bg-muted/40',
      )}
    >
      {children}
    </tr>
  );
}

/** A money cell. Right-aligned, lining figures, never wrapped. */
function Money({
  value,
  strong = false,
  tone = 'default',
  prefix,
}: {
  value: number;
  strong?: boolean;
  tone?: 'default' | 'muted' | 'positive' | 'negative';
  prefix?: string;
}) {
  return (
    <td
      className={cn(
        'px-4 py-3 text-right whitespace-nowrap tabular-nums',
        strong && 'font-semibold',
        tone === 'muted' && 'text-muted-foreground',
        tone === 'positive' && 'font-medium text-success-strong',
        tone === 'negative' && 'font-medium text-destructive',
      )}
    >
      {prefix}
      {formatCurrency(value)}
    </td>
  );
}

/** A two-line cell: the thing, and what qualifies it. */
function Stack({ top, under }: { top: ReactNode; under?: ReactNode }) {
  return (
    <td className="px-4 py-3">
      <div className="font-medium">{top}</div>
      {under && <div className="mt-0.5 text-xs text-muted-foreground">{under}</div>}
    </td>
  );
}

/** Hidden below `md`. For a column that is useful but not load-bearing. */
const SECONDARY = 'hidden md:table-cell';

function when(value: string | null): string {
  if (!value) return '—';
  // Rendered from the local date parts. `toISOString()` in IST turns a local
  // midnight into the previous day, which on a settlement report files a payout
  // against the wrong date.
  return new Date(value).toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

/* -------------------------------------------------------------------------- */
/* Navigation                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * The module's tabs, with the one count that matters carried on the tab.
 *
 * A badge on "Paid, not receipted" rather than a number on every tab: a count
 * beside each label turns the nav into a second dashboard and buries the only
 * figure that is a problem at any size. Everything else is reachable in a click,
 * and its total is at the top of the page it leads to.
 */
export function GatewayNav({ active, unreceipted = 0 }: { active: string; unreceipted?: number }) {
  const tabs = [
    { href: '/fees/gateway', label: 'Overview' },
    { href: '/fees/gateway/transactions', label: 'Online transactions' },
    { href: '/fees/gateway/settlements', label: 'Settlements' },
    { href: '/fees/gateway/adjustments', label: 'Adjustments' },
    { href: '/fees/gateway/unreceipted', label: 'Paid, not receipted', count: unreceipted },
    { href: '/fees/gateway/reports', label: 'Reports' },
  ];

  return (
    // Scrolls rather than wraps: a nav that becomes two lines on a laptop moves
    // the content down and reads as a different page on every screen size.
    <nav className="-mx-1 overflow-x-auto px-1 pb-1">
      <div className="flex w-max min-w-full gap-1 rounded-lg border border-border bg-muted/40 p-1">
        {tabs.map((tab) => {
          const on = tab.href === active;
          return (
            <Link
              key={tab.href}
              href={tab.href}
              aria-current={on ? 'page' : undefined}
              className={cn(
                'flex items-center gap-1.5 rounded-md px-3 py-1.5 text-sm font-medium whitespace-nowrap transition-colors',
                on
                  ? 'bg-background text-foreground shadow-sm'
                  : 'text-muted-foreground hover:bg-background/60 hover:text-foreground',
              )}
            >
              {tab.label}
              {tab.count ? (
                <span className="rounded-full bg-destructive px-1.5 py-px text-[0.65rem] font-semibold text-destructive-foreground tabular-nums">
                  {tab.count}
                </span>
              ) : null}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}

/* -------------------------------------------------------------------------- */
/* Period filter                                                              */
/*                                                                            */
/* A plain GET form. No client state, no router push, and the result is a URL  */
/* somebody can bookmark or paste into an email — which is what a bursar       */
/* actually does with "the September figures".                                 */
/* -------------------------------------------------------------------------- */

export function PeriodFilter({
  action,
  from,
  to,
}: {
  action: string;
  from?: string;
  to?: string;
}) {
  return (
    <form
      action={action}
      className="flex flex-wrap items-end gap-3 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] px-4 py-3"
    >
      <div className="space-y-1">
        <label
          htmlFor="from"
          className="block text-[0.68rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase"
        >
          From
        </label>
        <input
          id="from"
          type="date"
          name="from"
          defaultValue={from ?? ''}
          className="h-9 rounded-md border border-border bg-background px-2.5 text-sm"
        />
      </div>
      <div className="space-y-1">
        <label
          htmlFor="to"
          className="block text-[0.68rem] font-semibold tracking-[0.08em] text-muted-foreground uppercase"
        >
          To
        </label>
        <input
          id="to"
          type="date"
          name="to"
          defaultValue={to ?? ''}
          className="h-9 rounded-md border border-border bg-background px-2.5 text-sm"
        />
      </div>
      <button
        type="submit"
        className="h-9 rounded-md bg-primary px-4 text-sm font-medium text-primary-foreground transition-colors hover:bg-primary/90"
      >
        Apply
      </button>
      {(from || to) && (
        <Link
          href={action}
          className="h-9 rounded-md border border-border px-4 text-sm leading-9 font-medium transition-colors hover:bg-muted"
        >
          Clear
        </Link>
      )}
      <p className="ml-auto max-w-sm text-xs leading-relaxed text-muted-foreground">
        Payments are counted on the day the family paid; payouts on the day the money reached the
        bank. The two rarely fall in the same week.
      </p>
    </form>
  );
}

/* -------------------------------------------------------------------------- */
/* Empty states                                                               */
/* -------------------------------------------------------------------------- */

/**
 * The empty state that has to distinguish two things.
 *
 * "No payments in September" and "this school has never taken an online
 * payment" look identical and lead to opposite next actions — the first is a
 * date filter, the second is a setup step nobody has done. Getting it wrong
 * sends a bursar hunting for money that was never collected.
 */
export function GatewayEmpty({ neverUsed, what }: { neverUsed: boolean; what: string }) {
  return (
    <div className="rounded-none border border-dashed border-border bg-card px-6 py-12 text-center">
      <Inbox className="mx-auto size-6 text-muted-foreground/60" aria-hidden />
      <p className="mt-3 text-sm font-medium">
        {neverUsed ? 'No online payment has ever been taken' : `No ${what} in this period`}
      </p>
      <p className="mx-auto mt-1.5 max-w-md text-sm leading-relaxed text-muted-foreground">
        {neverUsed
          ? 'Online collection needs a merchant account under Payment accounts, and the switch under Settings → Fee Collection → Global.'
          : 'Widen the dates, or clear the filter to see everything on record.'}
      </p>
    </div>
  );
}

function Settled({ children }: { children: ReactNode }) {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-success/30 bg-success-subtle px-5 py-6">
      <CheckCircle2 className="mt-0.5 size-5 shrink-0 text-success-strong" aria-hidden />
      <p className="text-sm leading-relaxed font-medium text-success-strong">{children}</p>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* Online transactions                                                        */
/* -------------------------------------------------------------------------- */

function StatusBadge({ status }: { status: GatewayTransaction['status'] }) {
  if (status === 'paid') return <Badge>Paid</Badge>;
  if (status === 'failed')
    return (
      <Badge variant="outline" className="border-destructive/40 text-destructive">
        Failed
      </Badge>
    );
  if (status === 'expired') return <Badge variant="outline">Expired</Badge>;
  return <Badge variant="outline">Abandoned</Badge>;
}

export function TransactionsTable({
  rows,
  neverUsed,
  caption = 'Online transactions',
}: {
  rows: GatewayTransaction[];
  neverUsed: boolean;
  caption?: string;
}) {
  const [open, setOpen] = useState<GatewayTransaction | null>(null);

  if (rows.length === 0) return <GatewayEmpty neverUsed={neverUsed} what="online payments" />;

  return (
    <LedgerSheet
      caption={caption}
      note="Every order sent to a gateway, whatever the outcome. An abandoned row is a checkout someone opened and did not complete. It is not money, and it is not a fault."
      aside={
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          {rows.length} shown
        </span>
      }
    >
      <Table minWidth="58rem">
        <Head>
          <Th>Payer</Th>
          <Th align="right">Amount</Th>
          <Th>Status</Th>
          <Th className={SECONDARY}>Settles into</Th>
          <Th className={SECONDARY}>Payout</Th>
          <Th>Receipt</Th>
          <Th className={SECONDARY}>Raised</Th>
        </Head>
        <tbody className="divide-y divide-border">
          {rows.map((row) => {
            const orphan = row.status === 'paid' && row.receiptId === null;
            return (
              <Row key={row.id} tone={orphan ? 'alert' : 'default'}>
                {/*
                  The name is the control. A separate "view" icon at the end of
                  the row is a smaller target and puts the action furthest from
                  the thing it acts on — and this row is read left to right.
                */}
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setOpen(row)}
                    className="text-left font-medium underline-offset-2 hover:underline"
                  >
                    {row.studentName}
                  </button>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {row.className ?? '—'} · {row.provider}
                    {row.method ? ` · ${row.method}` : ''}
                  </div>
                </td>
                <Money value={row.amount} strong />
                <td className="px-4 py-3">
                  <StatusBadge status={row.status} />
                  {row.failureReason && (
                    <p className="mt-1 max-w-[15rem] text-xs leading-snug text-muted-foreground">
                      {row.failureReason}
                    </p>
                  )}
                </td>
                <td className={cn('px-4 py-3 text-muted-foreground', SECONDARY)}>
                  <div>{row.bankName ?? 'The school default'}</div>
                  {/* Only when the money actually splits — a school running no
                      linked accounts should not read a column of dashes. */}
                  {row.destinationName && (
                    <div className="mt-0.5 flex items-center gap-1 text-xs">
                      <Landmark className="size-3" aria-hidden />
                      {row.destinationName}
                    </div>
                  )}
                </td>
                <td className={cn('px-4 py-3 font-mono text-xs whitespace-nowrap', SECONDARY)}>
                  {row.settlementUtr ?? (
                    <span className="text-muted-foreground">
                      {row.status === 'paid' ? 'Awaiting' : '—'}
                    </span>
                  )}
                </td>
                <td className="px-4 py-3 whitespace-nowrap">
                  {row.receiptNo ? (
                    <span className="font-mono text-xs">{row.receiptNo}</span>
                  ) : row.status === 'paid' ? (
                    <Badge variant="outline" className="border-destructive/40 text-destructive">
                      None
                    </Badge>
                  ) : (
                    <span className="text-muted-foreground">—</span>
                  )}
                </td>
                <td
                  className={cn(
                    'px-4 py-3 text-xs whitespace-nowrap text-muted-foreground',
                    SECONDARY,
                  )}
                >
                  {when(row.createdAt)}
                </td>
              </Row>
            );
          })}
        </tbody>
      </Table>

      {open && <TransactionDetailDialog row={open} onClose={() => setOpen(null)} />}
    </LedgerSheet>
  );
}

/* -------------------------------------------------------------------------- */
/* Settlements                                                                */
/* -------------------------------------------------------------------------- */

export function SettlementsTable({
  rows,
  payments = [],
  neverUsed,
}: {
  rows: GatewaySettlement[];
  /**
   * Every payment on the board, so a payout can show the fees inside it.
   *
   * Passed whole and filtered here rather than grouped by the caller: the
   * grouping is only needed when a dialog opens, and pre-building a map per
   * payout costs the page work it usually throws away.
   */
  payments?: GatewayTransaction[];
  neverUsed: boolean;
}) {
  const [open, setOpen] = useState<GatewaySettlement | null>(null);

  if (rows.length === 0) return <GatewayEmpty neverUsed={neverUsed} what="payouts" />;

  return (
    <LedgerSheet
      caption="Settlements"
      note="What the gateway actually paid into the bank, and what it kept. The UTR is the column a bank statement shows, so that is what these are matched on."
      aside={
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          {rows.length} payout{rows.length === 1 ? '' : 's'}
        </span>
      }
    >
      <Table minWidth="60rem">
        <Head>
          <Th>Payout</Th>
          <Th className={SECONDARY}>Into</Th>
          <Th align="right">Gross</Th>
          <Th align="right">Deducted</Th>
          <Th align="right">Arrived</Th>
          <Th align="right">Our records</Th>
          <Th className={SECONDARY}>Date</Th>
        </Head>
        <tbody className="divide-y divide-border">
          {rows.map((row) => {
            const deducted = row.fee_amount + row.tax_amount - row.adjustment_amount;
            /*
             * The variance, and why it earns a column rather than a footnote.
             *
             * `gross_amount` is what the gateway says this payout contained;
             * `matchedAmount` is what our own paid orders assigned to it add up
             * to. A gap is either a payment nobody assigned or one the gateway
             * settled that this system never raised. Both cost a morning;
             * neither is visible from either number alone.
             */
            const variance = Number((row.matchedAmount - row.gross_amount).toFixed(2));
            const ties = variance === 0;
            return (
              <Row key={row.id} tone={ties ? 'default' : 'alert'}>
                <td className="px-4 py-3">
                  <button
                    type="button"
                    onClick={() => setOpen(row)}
                    className="text-left font-mono text-xs font-medium underline-offset-2 hover:underline"
                  >
                    {row.utr ?? 'No UTR recorded'}
                  </button>
                  <div className="mt-0.5 text-xs text-muted-foreground">
                    {row.provider_settlement_id ?? 'Not from a gateway report'}
                  </div>
                </td>
                <td className={cn('px-4 py-3 text-muted-foreground', SECONDARY)}>
                  <div>{row.bankName ?? '—'}</div>
                  {row.destinationName && (
                    <div className="mt-0.5 flex items-center gap-1 text-xs">
                      <Landmark className="size-3" aria-hidden />
                      {row.destinationName}
                    </div>
                  )}
                </td>
                <Money value={row.gross_amount} />
                {deducted === 0 ? (
                  <td className="px-4 py-3 text-right text-muted-foreground">—</td>
                ) : (
                  <Money value={deducted} tone="muted" prefix="−" />
                )}
                <Money value={row.net_amount} strong />
                <td className="px-4 py-3 text-right whitespace-nowrap">
                  <div className="tabular-nums">{formatCurrency(row.matchedAmount)}</div>
                  <div
                    className={cn(
                      'mt-0.5 text-xs',
                      ties ? 'text-success-strong' : 'font-medium text-destructive',
                    )}
                  >
                    {ties
                      ? `${row.matchedCount} payment${row.matchedCount === 1 ? '' : 's'} · agrees`
                      : `${variance > 0 ? '+' : '−'}${formatCurrency(Math.abs(variance))} unexplained`}
                  </div>
                </td>
                <td
                  className={cn(
                    'px-4 py-3 text-xs whitespace-nowrap text-muted-foreground',
                    SECONDARY,
                  )}
                >
                  {when(row.settled_on)}
                </td>
              </Row>
            );
          })}
        </tbody>
      </Table>

      {open && (
        <SettlementDetailDialog
          settlement={open}
          payments={payments.filter(
            (payment) => payment.settlementId === open.id && payment.status === 'paid',
          )}
          onClose={() => setOpen(null)}
        />
      )}
    </LedgerSheet>
  );
}

/* -------------------------------------------------------------------------- */
/* Adjustments                                                                */
/* -------------------------------------------------------------------------- */

const KIND_LABELS: Record<GatewayAdjustment['kind'], string> = {
  fee: 'Commission',
  tax: 'GST on commission',
  chargeback: 'Chargeback',
  refund: 'Refund',
  reversal: 'Reversal',
  hold: 'Held back',
  release: 'Hold released',
  other: 'Other',
};

export function AdjustmentsTable({
  rows,
  neverUsed,
}: {
  rows: GatewayAdjustment[];
  neverUsed: boolean;
}) {
  if (rows.length === 0) return <GatewayEmpty neverUsed={neverUsed} what="adjustments" />;

  return (
    <LedgerSheet
      caption="Adjustments"
      note="Why a payout differs from the payments in it. A negative figure was deducted, and a positive one was added back."
      aside={
        <span className="text-xs font-medium text-muted-foreground tabular-nums">
          {rows.length} entr{rows.length === 1 ? 'y' : 'ies'}
        </span>
      }
    >
      <Table minWidth="52rem">
        <Head>
          <Th>Kind</Th>
          <Th align="right">Amount</Th>
          <Th>Reason</Th>
          <Th className={SECONDARY}>Payout</Th>
          <Th className={SECONDARY}>Date</Th>
        </Head>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <Row key={row.id} tone={row.kind === 'chargeback' ? 'alert' : 'default'}>
              <Stack top={KIND_LABELS[row.kind]} under={row.reference ?? undefined} />
              <Money
                value={Math.abs(row.amount)}
                tone={row.amount < 0 ? 'negative' : 'positive'}
                prefix={row.amount < 0 ? '−' : '+'}
              />
              <td className="max-w-[22rem] px-4 py-3 text-muted-foreground">{row.reason ?? '—'}</td>
              <td className={cn('px-4 py-3 font-mono text-xs whitespace-nowrap', SECONDARY)}>
                {row.settlementUtr ?? <span className="text-muted-foreground">Not on a payout</span>}
              </td>
              <td
                className={cn('px-4 py-3 text-xs whitespace-nowrap text-muted-foreground', SECONDARY)}
              >
                {when(row.occurred_on)}
              </td>
            </Row>
          ))}
        </tbody>
      </Table>
    </LedgerSheet>
  );
}

/* -------------------------------------------------------------------------- */
/* Paid, not receipted                                                        */
/* -------------------------------------------------------------------------- */

export function UnreceiptedTable({
  rows,
  neverUsed,
}: {
  rows: GatewayTransaction[];
  neverUsed: boolean;
}) {
  const [detail, setDetail] = useState<GatewayTransaction | null>(null);
  const [resolving, setResolving] = useState<GatewayTransaction | null>(null);

  if (rows.length === 0) {
    return (
      <Settled>
        {neverUsed
          ? 'No online payments have been taken, so nothing can be missing a receipt.'
          : 'Every online payment on record has a receipt against it. Nothing is unaccounted for.'}
      </Settled>
    );
  }

  const total = rows.reduce((sum, row) => sum + row.amount, 0);

  return (
    <LedgerSheet
      tone="danger"
      caption="Paid, but no receipt"
      note="The family has been charged and the ledger has no record of it. The usual cause is a webhook that failed after the payment succeeded, so the money is real and the receipt was never written."
      aside={
        <span className="text-xs font-semibold text-destructive tabular-nums">
          {formatCurrency(total)} · {rows.length} to resolve
        </span>
      }
    >
      <LedgerNote tone="danger" icon={<AlertTriangle className="size-4" aria-hidden />}>
        Confirm each payment in the gateway&rsquo;s own dashboard using the reference below before
        writing a receipt by hand. Two receipts for one payment is a worse problem than none.
      </LedgerNote>

      <Table minWidth="56rem">
        <Head>
          <Th>Payer</Th>
          <Th align="right">Amount</Th>
          <Th>Gateway reference</Th>
          <Th className={SECONDARY}>Paid on</Th>
          <Th className={SECONDARY}>Settled</Th>
          <Th align="right">
            <span className="sr-only">Resolve</span>
          </Th>
        </Head>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <Row key={row.id} tone="alert">
              <td className="px-4 py-3">
                <button
                  type="button"
                  onClick={() => setDetail(row)}
                  className="text-left font-medium underline-offset-2 hover:underline"
                >
                  {row.studentName}
                </button>
                <div className="mt-0.5 text-xs text-muted-foreground">
                  {row.className ?? '—'}
                  {row.method ? ` · ${row.method}` : ''}
                </div>
              </td>
              <Money value={row.amount} strong />
              <td className="px-4 py-3">
                {/* The PAYMENT id first, not the order id: it is what the
                    gateway's dashboard searches on, which is where somebody has
                    to go to confirm the money is really there. */}
                <div className="font-mono text-xs">{row.providerPaymentId ?? '—'}</div>
                <div className="mt-0.5 font-mono text-xs text-muted-foreground">
                  {row.providerOrderId ?? '—'}
                </div>
              </td>
              <td
                className={cn('px-4 py-3 text-xs whitespace-nowrap text-muted-foreground', SECONDARY)}
              >
                {when(row.settledAt ?? row.createdAt)}
              </td>
              <td
                className={cn('px-4 py-3 font-mono text-xs whitespace-nowrap', SECONDARY)}
              >
                {row.settlementUtr ?? <span className="text-muted-foreground">Awaiting payout</span>}
              </td>
              <td className="px-4 py-3 text-right whitespace-nowrap">
                <Button size="sm" onClick={() => setResolving(row)}>
                  Resolve
                </Button>
              </td>
            </Row>
          ))}
        </tbody>
      </Table>

      {detail && <TransactionDetailDialog row={detail} onClose={() => setDetail(null)} />}
      {resolving && (
        <ResolvePaymentDialog row={resolving} onClose={() => setResolving(null)} />
      )}
    </LedgerSheet>
  );
}

/* -------------------------------------------------------------------------- */
/* Report tables                                                              */
/* -------------------------------------------------------------------------- */

export function ByMonthTable({
  rows,
}: {
  rows: { key: string; label: string; amount: number; count: number }[];
}) {
  const total = rows.reduce((sum, row) => sum + row.amount, 0);

  return (
    <LedgerSheet
      caption="By month"
      note="What families paid online, by the month they paid, counted on the payment date rather than the payout date. A payment taken on the last day of a month settles in the next one."
    >
      <Table minWidth="34rem">
        <Head>
          <Th>Month</Th>
          <Th align="right">Payments</Th>
          <Th align="right">Collected</Th>
        </Head>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <Row key={row.key}>
              <td className="px-4 py-3 font-medium whitespace-nowrap">{row.label}</td>
              <td className="px-4 py-3 text-right tabular-nums">{row.count}</td>
              <Money value={row.amount} strong />
            </Row>
          ))}
        </tbody>
        {/* A total row, because the question under "by month" is always "and
            altogether?" — and adding a column by eye is how a figure gets
            misquoted in a trustee meeting. */}
        <tfoot className="border-t-2 border-border bg-muted/40">
          <tr>
            <td className="px-4 py-3 text-sm font-semibold">Total</td>
            <td className="px-4 py-3 text-right text-sm font-semibold tabular-nums">
              {rows.reduce((sum, row) => sum + row.count, 0)}
            </td>
            <td className="px-4 py-3 text-right text-sm font-semibold whitespace-nowrap tabular-nums">
              {formatCurrency(total)}
            </td>
          </tr>
        </tfoot>
      </Table>
    </LedgerSheet>
  );
}

export function ByDestinationTable({
  rows,
}: {
  rows: { name: string; amount: number; count: number; unreceipted: number }[];
}) {
  return (
    <LedgerSheet
      caption="By destination account"
      note="Where online money was mapped to be credited. This is the report that proves the routing works, because transport money should appear against the transport account and nowhere else."
    >
      <Table minWidth="42rem">
        <Head>
          <Th>Account</Th>
          <Th align="right">Payments</Th>
          <Th align="right">Collected</Th>
          <Th align="right">Unreceipted</Th>
        </Head>
        <tbody className="divide-y divide-border">
          {rows.map((row) => (
            <Row key={row.name} tone={row.unreceipted > 0 ? 'alert' : 'default'}>
              <td className="px-4 py-3 font-medium">{row.name}</td>
              <td className="px-4 py-3 text-right tabular-nums">{row.count}</td>
              <Money value={row.amount} strong />
              <td
                className={cn(
                  'px-4 py-3 text-right whitespace-nowrap tabular-nums',
                  row.unreceipted > 0 ? 'font-semibold text-destructive' : 'text-muted-foreground',
                )}
              >
                {row.unreceipted === 0 ? '—' : row.unreceipted}
              </td>
            </Row>
          ))}
        </tbody>
      </Table>
    </LedgerSheet>
  );
}
