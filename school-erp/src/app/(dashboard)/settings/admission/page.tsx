import type { Metadata } from 'next';

import { SettingsGroupView } from '@/features/settings/group-view';

export const metadata: Metadata = { title: 'Admission settings' };

export default function AdmissionSettingsPage() {
  return <SettingsGroupView slug="admission" />;
}
