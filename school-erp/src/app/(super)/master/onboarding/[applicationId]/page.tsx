import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';

import { ArrowLeft, Building2, FileText, Paperclip, ReceiptText } from '@/components/icons';
import { ConsolePageHeader, ConsolePanel, ConsoleSection } from '@/components/console/console-page';
import { StatusPill } from '@/components/console/status-pill';
import { Button } from '@/components/ui/button';
import { can } from '@/features/platform/permissions';
import { getApplication } from '@/features/platform/onboarding/queries';
import { listPlanOptions } from '@/features/platform/subscriptions/queries';
import {
  APPLICATION_STATUS_LABELS,
  CYCLE_LABELS,
  PURCHASE_ORDER_STATUS_LABELS,
  STEP_LABELS,
} from '@/features/platform/onboarding/types';
import { requireModule } from '@/lib/platform/auth';
import { formatDate, formatNumber, formatRupees } from '@/lib/format';

import { ApplicationForm } from '../application-form';
import { ApplicationWorkspace, StageRail } from './application-workspace';

export const metadata: Metadata = { title: 'School application · Console' };
export const dynamic = 'force-dynamic';

/**
 * One school's paperwork, in the order it happens.
 *
 * The page is laid out as the sequence itself — rail, decision, details,
 * documents, orders — so scrolling down is walking forward through the
 * process. The decision bar sits ABOVE the details rather than at the foot:
 * the approver's job is to read and decide, and a decision control parked
 * below a 30-field form is one most people never scroll to.
 */
export default async function ApplicationPage({
  params,
}: {
  params: Promise<{ applicationId: string }>;
}) {
  const operator = await requireModule('tenants', 'view');
  const { applicationId } = await params;

  const [application, plans] = await Promise.all([getApplication(applicationId), listPlanOptions()]);
  if (!application) notFound();

  const access = { role: operator.role };
  const canEdit = can(access, 'tenants', 'edit');
  const canApprove = can(access, 'tenants', 'approve');
  const canCreateTenant = can(access, 'tenants', 'create');
  const canRaiseOrder = can(access, 'subscriptions', 'create');

  // Details are editable until somebody has approved them. After that they are
  // the thing that was approved, and a purchase order has been priced on them.
  const detailsLocked = !['draft', 'submitted', 'rejected'].includes(application.status);

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="tenants"
        icon={application.schoolId ? Building2 : FileText}
        title={application.schoolName}
        description={STEP_LABELS[application.nextStep]}
        badge={
          <StatusPill
            status={application.status}
            label={APPLICATION_STATUS_LABELS[application.status]}
            size="sm"
          />
        }
        meta={[
          { label: 'Reference', value: application.reference ?? 'Not submitted' },
          {
            label: 'Code',
            value: application.schoolCode ?? (application.proposedCode ? `${application.proposedCode} (proposed)` : '—'),
            href: application.schoolId ? `/master/tenants/${application.schoolId}` : undefined,
          },
          {
            label: 'Purchase order',
            value: application.purchaseOrderNumber ?? (application.purchaseOrderId ? 'Draft' : 'None'),
            href: application.purchaseOrderId
              ? `/master/onboarding/purchase-orders/${application.purchaseOrderId}`
              : undefined,
          },
          {
            label: 'Expected roll',
            value: application.expectedStudents === null ? '—' : formatNumber(application.expectedStudents),
          },
        ]}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/master/onboarding">
              <ArrowLeft className="size-4" aria-hidden />
              Back
            </Link>
          </Button>
        }
      />

      <StageRail step={application.nextStep} />

      <ApplicationWorkspace
        application={application}
        canEdit={canEdit}
        canApprove={canApprove}
        canCreateTenant={canCreateTenant}
        canRaiseOrder={canRaiseOrder}
      />

      <ConsoleSection
        title="School details"
        description={
          detailsLocked
            ? 'Approved, and locked. These are the details the purchase order was priced against.'
            : 'Saved as you go. The completeness check runs when you submit.'
        }
      >
        <div className="surface-card p-4 sm:p-5">
          <ApplicationForm
            application={application}
            plans={plans.map((p) => ({ id: p.id, name: p.name }))}
            readOnly={detailsLocked || !canEdit}
          />
        </div>
      </ConsoleSection>

      {application.purchaseOrders.length > 0 && (
        <ConsolePanel
          title="Purchase orders"
          hint="The price. Approving the order is what allows the school to be created."
          module="subscriptions"
          icon={ReceiptText}
          flush
        >
          <ul className="divide-y divide-border">
            {application.purchaseOrders.map((order) => (
              <li key={order.id}>
                <Link
                  href={`/master/onboarding/purchase-orders/${order.id}`}
                  className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-3 transition-colors hover:bg-muted/50 sm:px-5"
                >
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium tabular-nums">
                      {order.poNumber ?? 'Unnumbered draft'}
                    </p>
                    <p className="truncate text-xs text-muted-foreground">
                      {formatRupees(order.ratePerStudent)} per student ·{' '}
                      {CYCLE_LABELS[order.billingCycle]} · from {formatDate(order.firstInvoiceOn)}
                      {order.minimumStudents > 0
                        ? ` · minimum ${formatNumber(order.minimumStudents)}`
                        : ''}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-3">
                    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
                      <Paperclip className="size-3.5" aria-hidden />
                      {order.documentCount}
                    </span>
                    <StatusPill
                      status={order.status}
                      label={PURCHASE_ORDER_STATUS_LABELS[order.status]}
                      size="sm"
                    />
                  </div>
                </Link>
              </li>
            ))}
          </ul>
        </ConsolePanel>
      )}
    </div>
  );
}
