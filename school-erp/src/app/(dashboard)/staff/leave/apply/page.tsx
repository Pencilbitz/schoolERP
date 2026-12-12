import { redirect } from 'next/navigation';

/**
 * Apply for leave is a tab of `/staff/leave` now, not a page of its own.
 *
 * The route stays as a redirect rather than being deleted: it was in the
 * sidebar for a year, it is in people's bookmarks and in at least one email
 * from HR, and a 404 is a worse answer than the screen they were asking for.
 */
export default function ApplyLeaveRedirect() {
  redirect('/staff/leave?tab=apply');
}
