import type { Metadata } from 'next';

import { SettingsGroupView } from '@/features/settings/group-view';

export const metadata: Metadata = { title: 'Organisation settings' };

export default function OrganisationSettingsPage() {
  return <SettingsGroupView slug="organisation" />;
}
