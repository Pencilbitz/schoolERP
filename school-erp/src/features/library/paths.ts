/**
 * Every route a Library mutation can invalidate.
 *
 * A plain array, not part of `actions.ts` — that file is `'use server'`, and a
 * non-async export from it is stripped from the client bundle (enforced by
 * `scripts/ci/module-boundaries.mjs`). Every mutation imports this and calls
 * `revalidatePath` on each entry in a `finally` block.
 */
export const LIBRARY_PATHS = [
  '/library/dashboard',
  '/library/books',
  '/library/members',
  '/library/circulation',
  '/library/circulation/issue',
  '/library/circulation/return',
  '/library/reservations',
  '/library/overdue',
  '/library/fines',
  '/library/transactions',
  '/library/reports',
  '/library/barcodes',
  '/library/digital',
  '/library/purchase-requests',
  '/library/purchase-orders',
  '/parent/library',
  '/my/library',
  '/settings/library/libraries',
  '/settings/library/membership-types',
  '/settings/library/categories',
  '/settings/library/book-types',
  '/settings/library/authors',
  '/settings/library/publishers',
  '/settings/library/languages',
  '/settings/library/locations',
  '/settings/library/fine-settings',
  '/settings/library/issue-rules',
  '/settings/library/barcode-settings',
  '/settings/library/notifications',
  '/library/stock',
  '/library/analytics',
];
