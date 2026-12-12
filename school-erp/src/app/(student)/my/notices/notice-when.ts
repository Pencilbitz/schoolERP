import { differenceInCalendarDays, parseISO } from 'date-fns';

import { formatDate } from '@/lib/format';

import type { NoticeItem } from './notice-list';

/*
 * Plain functions, deliberately outside the `'use client'` board, so the
 * server-rendered detail pages can call them too.
 */

/** How many whole days ago the school sent it. Null when it has no date. */
export function ageOf(notice: NoticeItem, today: string): number | null {
  return notice.sentOn
    ? differenceInCalendarDays(parseISO(today), parseISO(notice.sentOn))
    : null;
}

/**
 * "Sent 7 weeks ago · 5 Sep 2026 · Sent to parents"
 *
 * The age leads because it is the thing the board could not say before: a
 * notice headed "Half day on Friday 18 September" read as news six weeks after
 * the event. Weeks rather than `formatRelative`, which reads the clock during
 * render — which the repo refuses as impure — and which rounds 46 days to
 * "2 months", a bigger claim than the data supports.
 */
export function describeWhen(notice: NoticeItem, age: number | null): string {
  const parts: string[] = [];

  if (age === null) {
    parts.push('Sent');
  } else if (age <= 0) {
    parts.push('Sent today');
  } else if (age === 1) {
    parts.push('Sent yesterday');
  } else if (age < 14) {
    parts.push(`Sent ${age} days ago`);
  } else {
    const weeks = Math.floor(age / 7);
    parts.push(`Sent ${weeks} week${weeks === 1 ? '' : 's'} ago`);
  }

  if (notice.sentOn) parts.push(formatDate(notice.sentOn));
  parts.push(notice.audienceLabel);
  return parts.join(' · ');
}
