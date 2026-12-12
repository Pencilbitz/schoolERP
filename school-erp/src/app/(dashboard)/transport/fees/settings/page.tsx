import type { Metadata } from 'next';
import { PageHeader } from '@/components/shared/page-header';
import { requirePage } from '@/lib/auth/session';
import { getTransportFeeSettings } from '@/features/transport/actions';
import { FeeSettingsView } from '@/features/transport/fee-settings-view';

import { DEFAULT_TRANSPORT_FEE_SETTINGS } from '@/features/transport/fee-settings-types';

export const metadata: Metadata = { title: 'Transport Fee Settings' };

export default async function TransportFeeSettingsPage() {
  const session = await requirePage('transport');
  const res = await getTransportFeeSettings();
  const settings = res.ok && res.data ? res.data : DEFAULT_TRANSPORT_FEE_SETTINGS;

  return (
    <>
      <PageHeader
        title="Transport Fee Settings"
        description="Give the fee a name. Pick the payment dates for each class. Set how the bus stop charge goes on the bill."
        breadcrumbs={[
          { label: 'Transport Yard', href: '/transport' },
          { label: 'Transport Fee', href: '/transport/fees' },
          { label: 'Settings' },
        ]}
      />

      <FeeSettingsView
        initialSettings={settings}
        canEdit={session.role !== 'staff'}
      />
    </>
  );
}
