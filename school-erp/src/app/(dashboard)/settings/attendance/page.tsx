import type { Metadata } from 'next';

import { SettingsGroupView } from '@/features/settings/group-view';

export const metadata: Metadata = { title: 'Attendance settings' };

export default function AttendanceSettingsPage() {
  return <SettingsGroupView slug="attendance" />;
}
