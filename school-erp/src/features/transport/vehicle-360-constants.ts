/**
 * Values the bus 360 page shares between its server loader and its client
 * tabs. Kept apart from `vehicle-360.ts`, which is server-only.
 */

/** How far back the trip history reaches, in days, today included. */
export const TRIP_WINDOW_DAYS = 30;

/** The page's tabs, in order; `?tab=` takes one of these. */
export const VEHICLE_360_TABS = [
  'overview',
  'seats',
  'trips',
  'fuel',
  'service',
  'documents',
  'details',
] as const;
export type Vehicle360Tab = (typeof VEHICLE_360_TABS)[number];

export function isVehicle360Tab(value: unknown): value is Vehicle360Tab {
  return typeof value === 'string' && (VEHICLE_360_TABS as readonly string[]).includes(value);
}
