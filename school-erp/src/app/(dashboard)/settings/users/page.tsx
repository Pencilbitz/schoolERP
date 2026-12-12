import { redirect } from 'next/navigation';

/**
 * The old user-list address. It listed every login with its role; who holds
 * which role is now Settings → Role assignment (2026-12-04), so bookmarks and
 * older links land there.
 */
export default function UsersPage() {
  redirect('/settings/role-assignment');
}
