/**
 * Paths revalidated after any inventory mutation.
 *
 * Lives outside `actions.ts` on purpose: that file is `'use server'`, and such
 * a module may export only async functions — anything else, including a plain
 * constant array, is replaced by `undefined` once the client bundle is built
 * (see `scripts/ci/module-boundaries.mjs`, Rule 1). Both `actions.ts` and
 * `item-transfer-actions.ts` import this one list rather than each keeping
 * their own copy.
 */
export const INVENTORY_PATHS = [
  '/inventory',
  '/inventory/categories',
  '/inventory/sub-categories',
  '/inventory/items',
  '/inventory/stores',
  '/inventory/item-store-mapping',
  '/inventory/opening-stock',
  '/inventory/kit-master',
  '/inventory/recipe-master',
  '/inventory/transactions',
  '/inventory/item-transfer',
  '/inventory/adjustments',
  '/inventory/my-transactions',
  '/inventory/purchase-request',
  '/inventory/reports',
  '/purchases/suppliers',
  '/purchases/orders',
  '/inventory/grn',
];
