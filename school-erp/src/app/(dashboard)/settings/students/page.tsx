import type { Metadata } from 'next';

import { SettingsGroupView } from '@/features/settings/group-view';

export const metadata: Metadata = { title: 'Student settings' };

/**
 * The Students settings hub is nothing but its group.
 *
 * ── Why the setup workspace is not here ────────────────────────────────────
 * It was, briefly: the readiness list and the seven steps rendered above these
 * tiles on one page. That made this screen mean two things at once — "every
 * student setting there is" and "the seven decisions in the order you make
 * them" — and it broke the shape Admission already had, where the group page
 * and the setup workspace are two addresses with two jobs.
 *
 * They are two here as well now. This page answers "show me the list"; Student
 * setup (`/settings/student-setup`) answers "walk me through what is missing",
 * and is the first tile in the list below. Guided setup is neither: it is the
 * first row of the Students menu, where somebody who does not yet know these
 * words will be.
 */
export default function StudentsSettingsPage() {
  return <SettingsGroupView slug="students" />;
}
