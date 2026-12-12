import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ArrowLeft, ReceiptText } from '@/components/icons';
import { ConsolePageHeader, ConsoleSection } from '@/components/console/console-page';
import { StatusPill } from '@/components/console/status-pill';
import { Button } from '@/components/ui/button';
import { can } from '@/features/platform/permissions';
import { getPurchaseOrder } from '@/features/platform/onboarding/queries';
import { listPlanOptions } from '@/features/platform/subscriptions/queries';
import { listPartnerOptions } from '@/features/platform/partners/queries';
import {
  listOrderServices,
  listServiceRates,
} from '@/features/platform/settings/queries';
import {
  CYCLE_LABELS,
  PURCHASE_ORDER_STATUS_LABELS,
} from '@/features/platform/onboarding/types';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatNumber, formatRupees } from '@/lib/format';

import { CommissionPanel } from './commission-panel';
import { OrderServicesPanel } from './services-panel';
import { PurchaseOrderForm } from '../purchase-order-form';
import { PurchaseOrderWorkspace } from './purchase-order-workspace';

export const metadata: Metadata = { title: 'Purchase order · Console' };
export const dynamic = 'force-dynamic';

export default async function PurchaseOrderPage({
  params,
}: {
  params: Promise<{ purchaseOrderId: string }>;
}) {
  const operator = await requireModule('subscriptions', 'view');
  const { purchaseOrderId } = await params;

  const [order, plans, partners, services, catalogue] = await Promise.all([
    getPurchaseOrder(purchaseOrderId),
    listPlanOptions(),
    // The partner module may be denied to this operator; an empty list then
    // renders the panel read-only rather than hiding the fact that a share
    // exists on this order.
    can({ role: operator.role }, 'partners', 'view')
      ? listPartnerOptions()
      : Promise.resolve([]),
    listOrderServices(purchaseOrderId),
    listServiceRates(),
  ]);
  if (!order) notFound();

  const access = { role: operator.role };
  const canEdit = can(access, 'subscriptions', 'edit');
  const canApprove = can(access, 'subscriptions', 'approve');
  const canGenerate = can(access, 'billing', 'create');

  // Frozen by the database the moment it is approved: a re-priced order cannot
  // be reconciled against invoices already raised under it.
  const termsLocked = !['draft', 'submitted', 'rejected'].includes(order.status);

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="subscriptions"
        icon={ReceiptText}
        title={order.poNumber ?? 'Draft purchase order'}
        description={order.schoolName}
        badge={
          <StatusPill
            status={order.status}
            label={PURCHASE_ORDER_STATUS_LABELS[order.status]}
            size="sm"
          />
        }
        meta={[
          {
            label: 'Application',
            value: order.applicationReference ?? '—',
            href: `/master/onboarding/${order.applicationId}`,
          },
          {
            label: 'Rate',
            value: `${formatRupees(order.ratePerStudent)} / student · ${CYCLE_LABELS[order.billingCycle]}`,
          },
          {
            label: 'Minimum',
            value: order.minimumStudents > 0 ? formatNumber(order.minimumStudents) : 'None',
          },
          { label: 'Invoicing from', value: formatDate(order.firstInvoiceOn) },
          {
            label: 'Code',
            value: order.schoolCode ?? 'Not created',
            href: order.schoolId ? `/master/tenants/${order.schoolId}` : undefined,
          },
        ]}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/master/onboarding/purchase-orders">
              <ArrowLeft className="size-4" aria-hidden />
              All orders
            </Link>
          </Button>
        }
      />

      <PurchaseOrderWorkspace
        order={order}
        canEdit={canEdit}
        canApprove={canApprove}
        canGenerate={canGenerate}
      />

      <ConsoleSection
        title="Commercials"
        description={
          termsLocked
            ? 'This order is approved. Create a new order to change the rate.'
            : 'Editable until the order is approved.'
        }
      >
        <div className="surface-card p-4 sm:p-5">
          <PurchaseOrderForm
            applicationId={order.applicationId}
            order={order}
            plans={plans.map((p) => ({ id: p.id, name: p.name }))}
            expectedStudents={order.activeStudents ?? order.estimatedStudents}
            readOnly={termsLocked || !canEdit}
          />
        </div>
      </ConsoleSection>

      <ConsoleSection
        module="subscriptions"
        title="What else this order sells"
        description="SMS, WhatsApp, email, push, storage and one-off charges — each at its own rate, its own GST percentage and its own HSN/SAC. A metered service is billed from what the school actually sent."
      >
        <OrderServicesPanel
          purchaseOrderId={order.id}
          services={services}
          catalogue={catalogue}
          hasSchool={Boolean(order.schoolId)}
          canEdit={canEdit}
          termsLocked={termsLocked}
        />
      </ConsoleSection>

      {can(access, 'partners', 'view') && (
        <ConsoleSection
          module="partners"
          title="Who introduced this school"
          description="Each month of the deal, the partner gets a share of what the school pays us. A change here starts with the next bill. Months already worked out keep the old amount."
        >
          <CommissionPanel
            purchaseOrderId={order.id}
            partners={partners}
            partnerId={order.partnerId ?? null}
            commissionKind={order.commissionKind ?? null}
            commissionValue={order.commissionValue ?? null}
            commissionPeriods={order.commissionPeriods ?? null}
            commissionNote={order.commissionNote ?? null}
            canEdit={can(access, 'partners', 'edit')}
          />
        </ConsoleSection>
      )}
    </div>
  );
}
