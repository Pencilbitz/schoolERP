import { FeeHelp } from '@/features/fees/ui/fee-help';
import type { Metadata } from 'next';

import { EmptyState } from '@/components/shared/states';
import { FeeSettingsCards } from '@/features/fees/settings-cards';
import { FEE_SETTINGS } from '@/features/fees/settings-catalogue';
import { FeePageHeader } from '@/features/fees/ui';
import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';

export const metadata: Metadata = { title: 'Fee settings' };

export default async function FeeSettingsPage() {
  const session = await requirePage('settings');
  const allowed = canView({ role: session.role, permissions: session.permissions }, 'fees');

  return (
    <>
      <FeePageHeader
        title="Fee Settings"
        description="Set up fees, payment rules and fee documents."
        help={
          <FeeHelp
            title="Help with fee settings"
            notes={[
              'Create fee groups and types, then set prices in Class Fee Structure.',
              'Use Counter Settings to choose payment modes and staff approvals.',
            ]}
          />
        }
        breadcrumbs={[{ label: 'Settings', href: '/settings' }, { label: 'Fees' }]}
      />

      {allowed ? (
        <>
          <nav aria-label="Fee settings sections" className="flex flex-wrap gap-1.5">
            {FEE_SETTINGS.map((section) => (
              <a key={section.slug} href={`#fees-${section.slug}`} className="settings-section-link">
                {section.title}
              </a>
            ))}
          </nav>
          <FeeSettingsCards />
        </>
      ) : (
        <EmptyState title="No fee settings available" description="Ask your school admin for access to fee settings." />
      )}
    </>
  );
}
