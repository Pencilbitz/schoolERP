import type { Metadata } from 'next';

import { SettingsGroupView } from '@/features/settings/group-view';

export const metadata: Metadata = { title: 'Staff settings' };

/**
 * The Staff settings hub is nothing but its group.
 *
 * It used to carry a second block under the grid, titled "Mapping & Groups",
 * holding two tiles written out by hand. Those two are `SETTINGS_GROUPS`
 * entries now, which is what makes them permission-filtered like every other
 * tile and what stops the page disagreeing with the menu about what is in the
 * group.
 *
 * The readiness list and the eight steps are not here either, for the reason
 * the Students group page gives: they are their own address
 * (`/settings/staff-setup`), the first tile below, exactly as Admission setup
 * is its own address under the Admission group.
 */
export default function StaffSettingsPage() {
  return <SettingsGroupView slug="staff" />;
}
