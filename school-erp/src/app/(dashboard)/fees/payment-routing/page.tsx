import { redirect } from 'next/navigation';

/**
 * Routing moved onto the banking screen.
 *
 * Kept as a redirect rather than deleted: the settings hub, the fee workspace
 * index and the sidebar all pointed here for several releases, and so do the
 * bookmarks of every bursar who used the screen. `revalidatePath` still names
 * this path too, which costs nothing and means a stale copy can never be served
 * from a cache after a rule is cut.
 */
export default function PaymentRoutingPage() {
  redirect('/fees/banking');
}
