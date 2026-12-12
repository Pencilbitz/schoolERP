import { cookies } from 'next/headers';

import {
  DASHBOARD_LAYOUT_COOKIE_PREFIX,
  parseLayout,
  type SavedLayout,
} from '@/lib/dashboard-layout';

/**
 * Reads one dashboard's saved arrangement. `key` names the dashboard.
 *
 * Server-only, and kept apart from `lib/dashboard-layout` because the client
 * grid imports the span widths and labels from there. A module that touches
 * `next/headers` cannot be reached from a client component at all — not even
 * for a type — so the split is what makes the shared half shareable.
 */
export async function getDashboardLayout(key: string): Promise<SavedLayout> {
  const store = await cookies();
  return parseLayout(store.get(`${DASHBOARD_LAYOUT_COOKIE_PREFIX}${key}`)?.value);
}
