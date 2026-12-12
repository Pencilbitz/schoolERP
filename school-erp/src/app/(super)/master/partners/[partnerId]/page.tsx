import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import {
  ArrowRight,
  Building2,
  HandCoins,
  ReceiptText,
  Wallet,
} from '@/components/icons';
import {
  ConsoleEmpty,
  ConsolePageHeader,
  ConsolePanel,
  ConsoleSection,
} from '@/components/console/console-page';
import { StatusPill } from '@/components/console/status-pill';
import { Button } from '@/components/ui/button';
import {
  getPartner,
  listCommissions,
  listPartnerSchools,
  listPayouts,
} from '@/features/platform/partners/queries';
import {
  COMMISSION_STATUS_LABELS,
  describeCommission,
  monthLabel,
  PARTNER_STATUS_LABELS,
  PAYOUT_STATUS_LABELS,
} from '@/features/platform/partners/types';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatNumber, formatRupees } from '@/lib/format';

export const metadata: Metadata = { title: 'Partner · Console' };
export const dynamic = 'force-dynamic';

interface PageProps {
  params: Promise<{ partnerId: string }>;
}

/**
 * One partner: who they brought, what each school has earned them, and the
 * months we have settled.
 *
 * The three panels answer the three questions in the order they get asked —
 * "which schools are mine", "what am I owed", "when was I last paid" — and
 * every figure traces back to an invoice, because that is the only answer that
 * ends an argument about a commission.
 */
export default async function PartnerDetailPage({ params }: PageProps) {
  await requireModule('partners', 'view');
  const { partnerId } = await params;

  const partner = await getPartner(partnerId);
  if (!partner) notFound();

  const [schools, earnings, payouts] = await Promise.all([
    listPartnerSchools(partnerId),
    listCommissions({ partnerId }),
    listPayouts(partnerId),
  ]);

  const unpaid = earnings.filter((row) => row.status === 'accrued' || row.status === 'payable');

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="partners"
        icon={HandCoins}
        title={partner.name}
        description={[
          partner.code,
          PARTNER_STATUS_LABELS[partner.status],
          describeCommission(partner.defaultCommissionKind, partner.defaultCommissionValue),
          partner.tdsPercent > 0 ? `${partner.tdsPercent}% TDS` : null,
        ]
          .filter(Boolean)
          .join(' · ')}
        actions={
          <Button asChild size="sm" variant="outline">
            <Link href="/master/partners/payouts">
              <Wallet className="size-4" aria-hidden />
              Payouts
            </Link>
          </Button>
        }
        meta={[
          { label: 'Schools', value: formatNumber(partner.liveSchoolCount) },
          { label: 'Earned', value: formatRupees(partner.earnedTotal) },
          { label: 'Paid', value: formatRupees(partner.paidTotal) },
          { label: 'We owe', value: formatRupees(partner.owedTotal) },
          ...(partner.phone ? [{ label: 'Phone', value: partner.phone }] : []),
          ...(partner.email ? [{ label: 'Email', value: partner.email }] : []),
        ]}
      />

      <ConsolePanel
        module="partners"
        icon={Building2}
        title="Schools they brought"
        hint="The partner earns a share from each school for the period in its purchase order."
        flush
      >
        {schools.length === 0 ? (
          <ConsoleEmpty
            className="m-4 sm:m-5"
            title="No school is tagged to this partner yet"
            description="Open a purchase order and name them on it. The share is worked out from the invoices after that."
            action={
              <Button asChild size="sm" variant="outline">
                <Link href="/master/onboarding/purchase-orders">Open purchase orders</Link>
              </Button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="eyebrow border-b text-left">
                  <th scope="col" className="px-4 py-2 font-medium">School</th>
                  <th scope="col" className="px-4 py-2 font-medium">Order</th>
                  <th scope="col" className="px-4 py-2 font-medium">Their share</th>
                  <th scope="col" className="px-4 py-2 font-medium">Runs until</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Earned</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">We owe</th>
                </tr>
              </thead>
              <tbody>
                {schools.map((school) => (
                  <tr key={school.purchaseOrderId} className="border-b last:border-0">
                    <td className="px-4 py-2">
                      {school.schoolId ? (
                        <Link
                          href={`/master/tenants/${school.schoolId}`}
                          className="font-medium hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          {school.schoolName}
                        </Link>
                      ) : (
                        <span className="font-medium">{school.schoolName}</span>
                      )}
                      <p className="text-xs text-muted-foreground">
                        {school.schoolCode ?? 'No code yet'} · ₹{school.ratePerStudent} per student
                      </p>
                    </td>
                    <td className="px-4 py-2">
                      <Link
                        href={`/master/onboarding/purchase-orders/${school.purchaseOrderId}`}
                        className="tabular-nums hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                      >
                        {school.poNumber ?? 'Draft'}
                      </Link>
                      <p className="text-xs text-muted-foreground capitalize">{school.poStatus}</p>
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">
                      {describeCommission(school.commissionKind, school.commissionValue)}
                    </td>
                    <td className="px-4 py-2 text-muted-foreground">
                      {school.commissionPeriods
                        ? `${school.commissionPeriods} billing periods`
                        : school.contractEnd
                          ? formatDate(school.contractEnd)
                          : 'As long as they pay'}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatRupees(school.earnedTotal)}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {school.owedTotal > 0 ? (
                        <span className="text-warning-strong">{formatRupees(school.owedTotal)}</span>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </ConsolePanel>

      <div className="grid gap-4 xl:grid-cols-2">
        <ConsolePanel
          module="partners"
          icon={ReceiptText}
          title="Earnings not yet paid"
          hint="One line per invoice. The working is kept, so any figure can be explained."
          flush
        >
          {unpaid.length === 0 ? (
            <ConsoleEmpty
              className="m-4 sm:m-5"
              tone="success"
              title="Nothing outstanding"
              description="Every commission this partner has earned has been paid."
            />
          ) : (
            <ul className="divide-y divide-border">
              {unpaid.slice(0, 12).map((earning) => (
                <li key={earning.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{earning.schoolName}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {monthLabel(earning.periodStart)}
                      {earning.invoiceNumber ? ` · ${earning.invoiceNumber}` : ''}
                      {earning.basisKind === 'per_student' && earning.students
                        ? ` · ${formatNumber(earning.students)} students × ₹${earning.basisValue}`
                        : earning.basisKind === 'percent'
                          ? ` · ${earning.basisValue}% of ${formatRupees(earning.invoiceSubtotal)}`
                          : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-sm font-medium tabular-nums">
                    {formatRupees(earning.amount)}
                  </span>
                  <StatusPill
                    status={earning.status === 'payable' ? 'pending_approval' : 'open'}
                    label={COMMISSION_STATUS_LABELS[earning.status]}
                    size="sm"
                    showIcon={false}
                  />
                </li>
              ))}
            </ul>
          )}
        </ConsolePanel>

        <ConsolePanel
          module="partners"
          icon={Wallet}
          title="Months we have settled"
          hint="One payment per month, covering everything earned in it."
          action={
            <Button asChild variant="ghost" size="sm">
              <Link href="/master/partners/payouts">
                All payouts
                <ArrowRight className="size-4" aria-hidden />
              </Link>
            </Button>
          }
          flush
        >
          {payouts.length === 0 ? (
            <ConsoleEmpty
              className="m-4 sm:m-5"
              title="No payout yet"
              description="Prepare one from the payouts board when the month is done."
            />
          ) : (
            <ul className="divide-y divide-border">
              {payouts.slice(0, 12).map((payout) => (
                <li key={payout.id} className="flex items-center gap-3 px-4 py-2.5 sm:px-5">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{monthLabel(payout.periodStart)}</p>
                    <p className="truncate text-xs text-muted-foreground">
                      {payout.reference ?? 'Not numbered'} · {payout.lineCount} school
                      {payout.lineCount === 1 ? '' : 's'}
                      {payout.paidOn ? ` · paid ${formatDate(payout.paidOn)}` : ''}
                    </p>
                  </div>
                  <span className="shrink-0 text-right text-sm">
                    <span className="block font-medium tabular-nums">
                      {formatRupees(payout.netAmount)}
                    </span>
                    {payout.tdsAmount > 0 && (
                      <span className="block text-xs text-muted-foreground tabular-nums">
                        after {formatRupees(payout.tdsAmount)} TDS
                      </span>
                    )}
                  </span>
                  <StatusPill
                    status={
                      payout.status === 'paid'
                        ? 'paid'
                        : payout.status === 'approved'
                          ? 'approved'
                          : payout.status === 'cancelled'
                            ? 'cancelled'
                            : 'draft'
                    }
                    label={PAYOUT_STATUS_LABELS[payout.status]}
                    size="sm"
                  />
                </li>
              ))}
            </ul>
          )}
        </ConsolePanel>
      </div>

      {earnings.length > 0 && (
        <ConsoleSection
          module="partners"
          title="Every earning"
          description="Oldest invoices at the bottom. A cancelled line means the school's invoice was voided."
        >
          <div className="surface-card overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="eyebrow border-b text-left">
                  <th scope="col" className="px-4 py-2 font-medium">Month</th>
                  <th scope="col" className="px-4 py-2 font-medium">School</th>
                  <th scope="col" className="px-4 py-2 font-medium">Invoice</th>
                  <th scope="col" className="px-4 py-2 font-medium">Worked out from</th>
                  <th scope="col" className="px-4 py-2 text-right font-medium">Amount</th>
                  <th scope="col" className="px-4 py-2 font-medium">Status</th>
                </tr>
              </thead>
              <tbody>
                {earnings.slice(0, 200).map((earning) => (
                  <tr key={earning.id} className="border-b last:border-0">
                    <td className="px-4 py-2 whitespace-nowrap">{monthLabel(earning.periodStart)}</td>
                    <td className="px-4 py-2">{earning.schoolName}</td>
                    <td className="px-4 py-2">
                      {earning.invoiceId ? (
                        <Link
                          href={`/master/billing/invoices/${earning.invoiceId}`}
                          className="tabular-nums hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        >
                          {earning.invoiceNumber ?? 'Not numbered'}
                        </Link>
                      ) : (
                        <span className="text-muted-foreground">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2 text-xs text-muted-foreground">
                      {earning.basisKind === 'per_student'
                        ? `${formatNumber(earning.students ?? 0)} students × ₹${earning.basisValue}`
                        : earning.basisKind === 'percent'
                          ? `${earning.basisValue}% of ${formatRupees(earning.invoiceSubtotal)}`
                          : `₹${earning.basisValue} fixed`}
                    </td>
                    <td className="px-4 py-2 text-right tabular-nums">
                      {formatRupees(earning.amount)}
                    </td>
                    <td className="px-4 py-2">
                      <span className="text-xs text-muted-foreground">
                        {COMMISSION_STATUS_LABELS[earning.status]}
                        {earning.payoutReference ? ` · ${earning.payoutReference}` : ''}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </ConsoleSection>
      )}
    </div>
  );
}
