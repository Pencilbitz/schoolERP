import { redirect } from 'next/navigation';

/**
 * Staff groups moved to Settings → Staff.
 *
 * The screen used to exist at two addresses off one set of components, which is
 * how it ended up with a back arrow that pointed somewhere different depending
 * on which copy you had opened. This stub keeps every bookmark and every link
 * already sent working, and costs one hop.
 */
export default function StaffGroupsRedirect() {
  redirect('/settings/staff-group');
}
