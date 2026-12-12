import type { Metadata } from 'next';

import { canView } from '@/lib/auth/permissions';
import { requirePage } from '@/lib/auth/session';
import { SETTINGS_GROUPS } from '@/lib/navigation';
import { SettingsHub } from './settings-hub';

export const metadata: Metadata = { title: 'Settings' };

/**
 * The settings hub: one section per module, each holding the settings the
 * caller is actually allowed to open.
 *
 * The heading is a link to that module's own settings page — the same page the
 * sidebar opens. This screen answers "show me everything"; that one answers
 * "show me what Admission needs", which is the question somebody sent here to
 * change one thing is actually asking.
 *
 * Data fetching and the permission filter stay server-side; the search box
 * needs to filter instantly, so rendering hands off to a client component
 * once the caller's own slice of the catalogue is known.
 */
export default async function SettingsPage() {
  const session = await requirePage('settings');
  const ctx = { role: session.role, permissions: session.permissions };

  const groups = SETTINGS_GROUPS.map((group) => ({
    ...group,
    entries: group.entries.filter((entry) => canView(ctx, entry.page)),
  })).filter((group) => group.entries.length > 0);

  return <SettingsHub groups={groups} />;
}
