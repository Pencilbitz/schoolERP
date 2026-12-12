/**
 * Which tab, and which report — the union, and the guards that narrow a query
 * parameter onto it.
 *
 * In its own module, with no `'use client'` on it, because both halves of the
 * page need these as runtime values: the server page reads `?tab=` and decides
 * which panel to render, and the tab strip in the browser builds the links.
 * Had they stayed in the strip's own file, the page would have imported a
 * client-reference proxy and `isHealthTab(...)` would have thrown "is not a
 * function" on the first request.
 */

export const HEALTH_TABS = [
  'overview',
  'visits',
  'immunizations',
  'incidents',
  'medicines',
  'reports',
] as const;
export type HealthTab = (typeof HEALTH_TABS)[number];

export function isHealthTab(value: string | null | undefined): value is HealthTab {
  return Boolean(value) && (HEALTH_TABS as readonly string[]).includes(value as string);
}

/** The seven reports of §5, each its own address rather than seven client tabs. */
export const HEALTH_REPORTS = [
  'health-card',
  'immunization',
  'growth',
  'frequent',
  'incidents',
  'notifications',
  'medicine',
] as const;
export type HealthReport = (typeof HEALTH_REPORTS)[number];

export function isHealthReport(value: string | null | undefined): value is HealthReport {
  return Boolean(value) && (HEALTH_REPORTS as readonly string[]).includes(value as string);
}

export const HEALTH_REPORT_LABELS: Record<HealthReport, string> = {
  'health-card': 'Health Card Summary',
  immunization: 'Immunisation Due',
  growth: 'Growth Trend',
  frequent: 'Frequent Visits',
  incidents: 'Incident Report',
  notifications: 'Parent Notification Log',
  medicine: 'Medicine Stock Usage',
};

/**
 * Which query parameters survive a tab change.
 *
 * The class is the reader's *scope* — "9-A" is still true after they move from
 * the nurse's log to the immunization list. Everything else is the tab's own
 * control (`severity` and `status` belong to the incident list, `report` to the
 * reports tab) and carrying it across would silently filter a screen by
 * something its own filter bar does not show.
 */
export const SCOPE_PARAMS = ['class', 'section'] as const;
