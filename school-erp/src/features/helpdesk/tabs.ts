/**
 * The desk's buckets, in the URL.
 *
 * A PLAIN module — no `'use client'`, no `server-only` — because the page reads it
 * to decide what to query and the tab strip reads it to decide what to draw.
 *
 * ── Why these five and not a status filter ─────────────────────────────────
 * Because four of them are questions a status filter cannot ask. "Overdue" is a
 * date against a target, "unassigned" is a null column, and "mine" is about the
 * reader — none of them is a value in `ticket_statuses`, and a school that renames
 * its statuses must not lose its work queues. The status filter exists separately
 * in the filter bar, and the two compose: Overdue + Waiting on Requester is a
 * legitimate and useful pair.
 */

export const DESK_TABS = [
  {
    key: 'open',
    label: 'Open',
    description: 'Everything still waiting for someone to act.',
  },
  {
    key: 'mine',
    label: 'Mine',
    description: 'Assigned to you.',
  },
  {
    key: 'unassigned',
    label: 'Unassigned',
    description: 'Open, and no one has picked it up yet.',
  },
  {
    key: 'overdue',
    label: 'Overdue',
    description: 'Open, and already past the date the school promised.',
  },
  {
    key: 'all',
    label: 'Everything',
    description: 'Every ticket you can see, finished ones included.',
  },
  {
    key: 'dashboard',
    label: 'Dashboard',
    description: 'How the desk is doing, and where the work is piling up.',
  },
] as const;

export type DeskTab = (typeof DESK_TABS)[number]['key'];

export function isDeskTab(value: string | null | undefined): value is DeskTab {
  return Boolean(value) && DESK_TABS.some((tab) => tab.key === value);
}

export function deskTabDescription(tab: DeskTab): string {
  return DESK_TABS.find((entry) => entry.key === tab)?.description ?? '';
}
