import type { Metadata } from 'next';

import { SettingsGroupView } from '@/features/settings/group-view';

export const metadata: Metadata = { title: 'Academics settings' };

export default function AcademicsSettingsPage() {
  return <SettingsGroupView slug="academics" />;
}
