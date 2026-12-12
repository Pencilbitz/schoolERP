import { formatDate } from '@/lib/format';

/**
 * The shape and the wording every screen that shows leave has in common.
 *
 * Deliberately not in `leave-request-list.tsx`: that file is `'use client'`, and
 * a server page importing a plain function out of a client module gets a client
 * reference back rather than the function (G2.2). The list component lives
 * there; the helpers a server page also needs live here.
 */
export type LeaveRequestStatus = 'pending' | 'approved' | 'rejected' | 'cancelled';

/**
 * The six facts every leave screen shows.
 *
 * The parent portal, the student portal and the office's student record each
 * fetch this row from a different place and with a different type attached, but
 * they all display the same things — so they share one list component, and this
 * is the shape it takes.
 */
export interface LeaveRequestView {
  id: string;
  leave_type: string;
  start_date: string;
  end_date: string;
  days: number;
  reason: string | null;
  status: LeaveRequestStatus;
  decision_note: string | null;
  decided_by_name?: string | null;
  created_at?: string;
}

/** Plain words for each status: the database says `rejected`, a parent reads "Not approved". */
export const LEAVE_STATUS_LABEL: Record<LeaveRequestStatus, string> = {
  pending: 'Waiting',
  approved: 'Approved',
  rejected: 'Not approved',
  cancelled: 'Withdrawn',
};

/** "03 Feb 2026" for one day, "03 Feb – 05 Feb 2026" for a range. */
export function leaveDateRange(start: string, end: string): string {
  if (start === end) return formatDate(start);
  return `${formatDate(start, 'dd MMM')} – ${formatDate(end)}`;
}

export function dayCount(days: number): string {
  return `${days} day${days === 1 ? '' : 's'}`;
}
