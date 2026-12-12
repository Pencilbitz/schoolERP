import { redirect } from 'next/navigation';

/** Balances is a tab of `/staff/leave` now. See the note on the apply route. */
export default function LeaveBalancesRedirect() {
  redirect('/staff/leave?tab=balances');
}
