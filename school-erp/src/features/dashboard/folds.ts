import { cookies } from 'next/headers';

import { DASHBOARD_FOLD_COOKIE, parseFolds } from '@/lib/dashboard-folds';

/**
 * The bands this reader has folded shut.
 *
 * Server-only, and kept apart from `lib/dashboard-folds` because the toggle is
 * a client component and imports the encoding from there. A module that touches
 * `next/headers` cannot be reached from a client component at all — not even
 * for a type — so the split is what makes the shared half shareable.
 *
 * One read per page, passed down to each band: `DashBand` stays a plain server
 * component with no data access of its own, which is what lets it keep being
 * imported by anything.
 */
export async function getFoldedSections(): Promise<Set<string>> {
  const store = await cookies();
  return parseFolds(store.get(DASHBOARD_FOLD_COOKIE)?.value);
}
