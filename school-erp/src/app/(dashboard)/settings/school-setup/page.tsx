import type { Metadata } from 'next';

import { SettingsGroupView } from '@/features/settings/group-view';

export const metadata: Metadata = { title: 'School setup' };

export default function SchoolSetupSettingsPage() {
  return <SettingsGroupView slug="school-setup" />;
}
