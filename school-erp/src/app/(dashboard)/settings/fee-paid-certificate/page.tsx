import { redirect } from 'next/navigation';

import { feePrintableHref } from '@/features/fees/printables';

/**
 * The paid fee certificate gallery used to be listed here.
 *
 * It is now a tab on the one screen that lists all four fee documents. The
 * route is kept redirecting rather than deleted: it is a bookmark, a link in a
 * support reply, and the breadcrumb in every screenshot taken before the tabs
 * existed. The designer at `[id]` has not moved.
 */
export default function PaidFeeCertificatePage() {
  redirect(feePrintableHref('paid-certificate'));
}
