/**
 * Which tab of the leave setup screen, and the guard that narrows a query
 * parameter onto it.
 *
 * A runtime value with no `'use client'` on it, for the reason
 * `features/leave/tabs.ts` documents at length: the server page reads `?tab=`
 * and decides which panel to build, the strip in the browser builds the links,
 * and a guard imported across a client boundary is a reference, not a function.
 *
 * ── Why three and not five ───────────────────────────────────────────────────
 * Setting leave up used to take five tabs, and two of them were answers to
 * questions nobody asks on their own. "Policies & Approvals" and "Assign Leave"
 * are one job — assigning leave IS saying how many days of which type somebody
 * gets, and splitting it meant describing a quota on one screen and discovering
 * on another that it reached nobody. "Year & Rules" was a settings page for a
 * leave year that, since 0510, is a row you create on the calendar tab.
 *
 * So: what leave IS (types), who gets how much of it (assign), who signs it off
 * (approvals), and when the year runs (calendar).
 */

export const LEAVE_CONFIG_TABS = ['types', 'assign', 'approvals', 'compoff', 'calendar'] as const;
export type LeaveConfigTab = (typeof LEAVE_CONFIG_TABS)[number];

export function isLeaveConfigTab(value: string | null | undefined): value is LeaveConfigTab {
  return Boolean(value) && (LEAVE_CONFIG_TABS as readonly string[]).includes(value as string);
}

/**
 * Where the two retired tabs went.
 *
 * Their links are in people's bookmarks, in the nav preferences somebody saved,
 * and in this repo's own cross-references. Falling back to the default tab
 * would answer "your link is wrong"; this answers "it moved, and here it is".
 */
const MOVED: Record<string, LeaveConfigTab> = {
  policies: 'assign',
  rules: 'calendar',
};

/** The tab a `?tab=` value means today — retired names included. */
export function resolveLeaveConfigTab(value: string | null | undefined): LeaveConfigTab {
  if (isLeaveConfigTab(value)) return value;
  return (value && MOVED[value]) || 'types';
}

/** The sentence under the page title, which changes with the tab. */
export const LEAVE_CONFIG_DESCRIPTIONS: Record<LeaveConfigTab, string> = {
  types:
    'What this school grants, and the rules each kind of leave carries. How many days of it is set on a policy.',
  assign:
    'Which leave types each person gets, and how many days of them. Nobody can apply for a type until a plan grants it to them.',
  approvals:
    'Who signs a leave request, and in what order. Set it for the school, for a department, or for one person.',
  compoff:
    'A day worked while the school was shut earns a day off. Set which departments may earn it, and how much they may hold.',
  calendar:
    'The leave years. Each one is created once, with the day it opens and the day it closes. The current one is shown in days.',
};
