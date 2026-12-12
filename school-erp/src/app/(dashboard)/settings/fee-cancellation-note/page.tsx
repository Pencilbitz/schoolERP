import { redirect } from 'next/navigation';

import { feePrintableHref } from '@/features/fees/printables';

/**
 * A gallery route that has never listed anything.
 *
 * The two reversal documents arrived after the four fee galleries were already
 * one tabbed screen (0276), so this exists only so that every fee design kind
 * answers at `/settings/<kind>` the way the older four do — a support reply
 * that guesses the URL should land somewhere, and `TEMPLATE_GALLERY` builds
 * this path for the designer's own breadcrumb.
 */
export default function CancellationNoteGalleryPage() {
  redirect(feePrintableHref('cancellation-note'));
}
