import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrowLeft, FileText } from '@/components/icons';
import { ConsolePageHeader, ConsoleSection } from '@/components/console/console-page';
import { Button } from '@/components/ui/button';
import { listPlanOptions } from '@/features/platform/subscriptions/queries';
import { requireModule } from '@/lib/platform/auth';

import { ApplicationForm } from '../application-form';

export const metadata: Metadata = { title: 'New school · Console' };
export const dynamic = 'force-dynamic';

export default async function NewApplicationPage() {
  await requireModule('tenants', 'create');
  const plans = await listPlanOptions();

  return (
    <div className="space-y-6">
      <ConsolePageHeader
        module="tenants"
        icon={FileText}
        title="New school"
        description="Enter the details you have and save a draft. Send it for approval when ready. The school account is created after the purchase order is approved."
        actions={
          <Button asChild variant="outline" size="sm">
            <Link href="/master/onboarding">
              <ArrowLeft className="size-4" aria-hidden />
              Back
            </Link>
          </Button>
        }
      />

      <ConsoleSection title="School details">
        <ApplicationForm plans={plans.map((p) => ({ id: p.id, name: p.name }))} />
      </ConsoleSection>
    </div>
  );
}
