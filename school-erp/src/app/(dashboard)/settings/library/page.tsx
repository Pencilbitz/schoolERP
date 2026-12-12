import type { Metadata } from 'next';

import { SettingsGroupView } from '@/features/settings/group-view';

export const metadata: Metadata = { title: 'Library settings' };

export default function LibrarySettingsPage() {
  return <SettingsGroupView slug="library" />;
}
