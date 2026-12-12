/**
 * Sentences a fee card says about itself, when a screen has to recognise one.
 *
 * A PLAIN module, for the same reason `collect-views.ts` and `dues-standing.ts`
 * are ones: these strings are written on the server by `student-fee-data.ts` and
 * read in the browser by the counter, and `student-fee-data.ts` cannot be the
 * home for them — it imports `next/headers` by way of `requirePage` and the
 * server Supabase client, so a `'use client'` component importing so much as a
 * constant from it drags all of that into the browser bundle.
 */

/**
 * "This child has no fee category."
 *
 * Named rather than written inline because the counter has to recognise it. The
 * counter's mapping panel states the same fact IN PLACE, with the picker that
 * fixes it attached — so printing it again as a warning band directly
 * underneath is the same sentence twice, forty pixels apart, on the screen with
 * the least room to spare in the product. The counter filters this one out by
 * identity; every other surface (the fee card, the dues register) still shows
 * it, because they carry no such panel and it is the only way they would say it.
 *
 * Compare by identity, never by substring: the wording is going to change.
 */
export const NO_CATEGORY_PROBLEM =
  'No fee category is allocated, so there is nothing to price them against.';
