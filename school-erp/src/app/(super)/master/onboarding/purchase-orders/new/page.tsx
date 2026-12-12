import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';

import { ArrowLeft, ReceiptText } from '@/components/icons';
import { ConsolePageHeader, ConsoleSection } from '@/components/console/console-page';
import { Button } from '@/components/ui/button';
import { getApplication } from '@/features/platform/onboarding/queries';
import { listPlanOptions } from '@/features/platform/subscriptions/queries';
import { requireModule } from '@/lib/platform/auth';

import { PurchaseOrderForm } from '../purchase-order-form';

export const metadata: Metadata = { title: 'New purchase order · Console' };
export const dynamic = 'force-dynamic';

/**
 * Raising an order.
 *
 * An order cannot exist on its own — it is always against one approved
 * application — so this route reads that application from the query string and
 * refuses rather than offering a school picker. The database refuses too (the
 * insert trigger checks the application is approved); this check exists so the
 * operator meets a sentence instead of a form that fails on submit.
 */
export default async function NewPurchaseOrderPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requireModule('subscriptions', 'create');

  const params = await searchParams;
  const applicationId = Array.isArray(params.application) ? params.application[0] : params.application;
  if (!applicationId) redirect('/master/onboarding');

  const [application, plans] = await Promise.all([getApplication(applicationId), listPlanOptions()]);
  if (!application) notFound();

  if (!['approved', 'provisioned'].includes(application.status)) {
    redirect(`/master/onboarding/${applicationId}`);
  }

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="subscriptions"
        icon={ReceiptText}
        title={`Purchase order · ${application.schoolName}`}
        description="Draft saved. Attach the signed order and send it for approval. Approval lets you create the school code and starts the billing period."
        meta={[
          { label: 'Application', value: application.reference ?? '—', href: `/master/onboarding/${application.id}` },
          { label: 'Proposed code', value: application.proposedCode ?? '—' },
          {
            label: 'Expected roll',
            value: application.expectedStudents === null ? '—' : String(application.expectedStudents),
          },
        ]}
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href={`/master/onboarding/${application.id}`}>
              <ArrowLeft className="size-4" aria-hidden />
              Back
            </Link>
          </Button>
        }
      />

      <ConsoleSection title="Commercials">
        <div className="surface-card p-4 sm:p-5">
          <PurchaseOrderForm
            applicationId={application.id}
            plans={plans.map((p) => ({ id: p.id, name: p.name }))}
            expectedStudents={application.expectedStudents}
          />
        </div>
      </ConsoleSection>
    </div>
  );
}
