/**
 * The three tabs of the Transport Fee page, as plain data.
 *
 * Split from the strip that draws them because the page — a server component —
 * has to validate `?tab=` before it decides which query to run, and a `'use
 * client'` module cannot be called from the server. Importing the guard out of
 * the component file threw "Attempted to call isTransportFeeTab() from the
 * server", which is the whole reason this file exists.
 */

export type TransportFeeTab = 'stops' | 'bulk' | 'history';

export const TRANSPORT_FEE_TABS: TransportFeeTab[] = ['stops', 'bulk', 'history'];

/** `?tab=` as it arrives: unknown until proven one of ours. */
export function isTransportFeeTab(value: unknown): value is TransportFeeTab {
  return typeof value === 'string' && (TRANSPORT_FEE_TABS as string[]).includes(value);
}
