/**
 * Which tab of the staff leave workspace, and the guard that narrows a query
 * parameter onto it.
 *
 * In its own module, with no `'use client'` on it, because both halves of the
 * page need these as runtime values: the server page reads `?tab=` and decides
 * which panel to build, and the tab strip in the browser builds the links. Had
 * they lived in the strip's own file the page would have imported a client
 * reference and `isLeaveTab(...)` would have thrown "is not a function" on the
 * first request — the same trap `features/health/tabs.ts` documents.
 */

export const LEAVE_TABS = ['overview', 'apply', 'balances'] as const;
export type LeaveTab = (typeof LEAVE_TABS)[number];

export function isLeaveTab(value: string | null | undefined): value is LeaveTab {
  return Boolean(value) && (LEAVE_TABS as readonly string[]).includes(value as string);
}

/**
 * The tabs that are a person's own record rather than the module.
 *
 * Applying for leave and reading what is left of yours need no
 * `leave_management` grant — 0584 settled that in the database, where
 * `submit_leave_request` authorises on the GRANT and not on the page key. The
 * staffroom overview is the module: it counts other people's applications and
 * names them, so it is not on this list.
 */
export const OWN_LEAVE_TABS = ['apply', 'balances'] as const satisfies readonly LeaveTab[];

/** The sentence under the page title, which changes with the tab. */
export const LEAVE_TAB_DESCRIPTIONS: Record<LeaveTab, string> = {
  overview:
    'Applications from the staffroom, decided along each person’s approval chain.',
  apply:
    'Submit a request against your own policy. Holidays and weekly offs are never charged.',
  balances:
    'What was granted and carried forward, plus any correction, less what has been taken.',
};
