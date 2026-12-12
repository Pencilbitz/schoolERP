import { redirect } from 'next/navigation';

/**
 * The settings moved onto the register.
 *
 * Kept as a route rather than deleted: it is the href a school has bookmarked,
 * the one the settings hub named for a year, and the one every "open Fine
 * settings" pointer in the product still resolves through. A redirect costs a
 * file; a 404 costs a bursar the setting they came for.
 */
export default function FineSettingsPage() {
  redirect('/fees/fines');
}
