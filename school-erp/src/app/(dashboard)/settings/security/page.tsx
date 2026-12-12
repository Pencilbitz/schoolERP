import type { Metadata } from 'next';

import { requireTenant } from '@/lib/auth/session';
import { listDevices, listLoginHistory } from '@/features/audit/queries';
import { SecurityWorkspace } from './security-workspace';

export const metadata: Metadata = { title: 'Security' };

/**
 * The window the sign-in list holds. Deeper than it used to be (25) because
 * the list is filtered and paged in the browser now: the row somebody opens
 * this page for is a refused attempt, and a window that stops at twenty-five
 * successes has usually already scrolled past it.
 */
const RECENT_WINDOW = 100;

/**
 * A user's own security page. No page permission is required — everyone may
 * review and revoke their own sessions. The tenant-wide view lives under
 * Settings → Audit and is gated on `audit_logs`.
 *
 * The screen wears its own title card rather than `PageHeader`, so it reads as
 * the personal twin of that audit screen; see `security-workspace.tsx`.
 */
export default async function SecurityPage() {
  const session = await requireTenant();

  const [devices, logins] = await Promise.all([
    listDevices(session.userId),
    listLoginHistory(session.userId, RECENT_WINDOW),
  ]);

  return <SecurityWorkspace devices={devices} logins={logins} email={session.email} />;
}
