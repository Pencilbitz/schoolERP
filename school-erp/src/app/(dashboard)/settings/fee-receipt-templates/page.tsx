import { redirect } from 'next/navigation';

import { feePrintableHref } from '@/features/fees/printables';

/**
 * The fee receipt gallery used to be listed here.
 *
 * It is now a tab on the one screen that lists all four fee documents. This
 * route is kept — and kept redirecting rather than deleted — because it is a
 * bookmark, a link in a support reply and the breadcrumb in every screenshot
 * taken before the tabs existed. Neither the designer at `[id]` nor the
 * wizard at `new` has moved.
 */
export default function FeeReceiptTemplatesPage() {
  redirect(feePrintableHref('receipt'));
}
