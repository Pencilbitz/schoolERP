import type { Metadata } from 'next';

import { SettingsGroupView } from '@/features/settings/group-view';

export const metadata: Metadata = { title: 'Users & access' };

export default function AccessSettingsPage() {
  return <SettingsGroupView slug="access" />;
}
