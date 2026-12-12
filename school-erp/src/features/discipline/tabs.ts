/**
 * Which tab, and which report — the union, and the guard that narrows a query
 * parameter onto it.
 *
 * In its own module, with no `'use client'` on it, because both halves of the
 * page need these as runtime values: the server page reads `?tab=` and decides
 * which panel to render, and the tab strip in the browser builds the links. Had
 * they stayed in the strip's own file, the page would have imported a
 * client-reference proxy and `isDisciplineTab(...)` would have thrown "is not a
 * function" on the first request — which is precisely what G2.2 catches, and
 * did.
 */

export const DISCIPLINE_TABS = ['overview', 'incidents', 'review', 'offenders', 'reports'] as const;
export type DisciplineTab = (typeof DISCIPLINE_TABS)[number];

export function isDisciplineTab(value: string | null | undefined): value is DisciplineTab {
  return Boolean(value) && (DISCIPLINE_TABS as readonly string[]).includes(value as string);
}

export const DISCIPLINE_REPORTS = ['trend', 'actions'] as const;
export type DisciplineReport = (typeof DISCIPLINE_REPORTS)[number];

export function isDisciplineReport(value: string | null | undefined): value is DisciplineReport {
  return Boolean(value) && (DISCIPLINE_REPORTS as readonly string[]).includes(value as string);
}

/**
 * Which query parameters survive a tab change.
 *
 * The period and the class are the reader's *scope* — "9-A, this term" is still
 * true after they move from the register to the trend, and dropping it would
 * make every tab switch a re-filter. Everything else is the tab's own control
 * (`status` and `severity` belong to a list, `min` to the offender threshold,
 * `action` to the action log) and carrying it across would silently filter a
 * screen by something its own filter bar does not show.
 */
export const SCOPE_PARAMS = ['from', 'to', 'class', 'section'] as const;
