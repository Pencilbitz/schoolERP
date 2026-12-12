import { redirect } from 'next/navigation';

/**
 * Message approval moved onto the approvals hub.
 *
 * The rules did not change and neither did the editor — `MessageApprovalForm`
 * is now rendered as the hub's Messages tab. This route stays because it is
 * printed in the communication settings catalogue, linked from the approvals
 * workspace, and, more to the point, bookmarked: a settings page a school has
 * been visiting for months should not start returning a 404 because the screen
 * it belongs to got bigger.
 *
 * A redirect and not a copy. Two live editors of one row is exactly what the
 * hub was built to end.
 */
export default function MessageApprovalPage() {
  redirect('/settings/approvals?tab=messages');
}
