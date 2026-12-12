/** Licence shapes. Client-safe. Mirrors 0622 §2. */

import type { LicenseStatus, LicenseEventKind } from '@/types/database';

export type { LicenseStatus, LicenseEventKind };

export const LICENSE_STATUS_LABELS: Record<LicenseStatus, string> = {
  active: 'Active',
  suspended: 'Suspended',
  revoked: 'Revoked',
  expired: 'Expired',
};

/**
 * Where a licence stands today — the staged lapse the spec asks for.
 *
 * Computed, never stored, because both halves of it move on their own: the
 * roll changes when a child enrols and the clock changes overnight. A stored
 * phase is wrong by morning.
 */
export type LicensePhase =
  | 'perpetual'
  | 'current'
  | 'expiring'
  | 'grace'
  | 'lapsed'
  | LicenseStatus;

export const PHASE_LABELS: Record<string, string> = {
  perpetual: 'No expiry',
  current: 'Current',
  expiring: 'Expiring soon',
  grace: 'In grace',
  lapsed: 'Lapsed',
  suspended: 'Suspended',
  revoked: 'Revoked',
  expired: 'Expired',
};

export const PHASE_HINTS: Record<string, string> = {
  perpetual: 'Never expires.',
  current: 'More than 30 days left.',
  expiring: 'Inside 30 days. Warn the school.',
  grace: 'Past expiry but inside the grace period — still working, but on borrowed time.',
  lapsed: 'Past expiry and past grace.',
  suspended: 'Switched off by an operator; can be resumed.',
  revoked: 'Withdrawn for good.',
  expired: 'Marked expired.',
};

export const LICENSE_EVENT_LABELS: Record<LicenseEventKind, string> = {
  issued: 'Issued',
  renewed: 'Renewed',
  suspended: 'Suspended',
  resumed: 'Resumed',
  revoked: 'Revoked',
  seats_changed: 'Seats changed',
  expired: 'Expired',
  note: 'Note',
};

export interface LicenseEvent {
  id: string;
  kind: LicenseEventKind;
  detail: string | null;
  actorName: string | null;
  createdAt: string;
}

export interface License {
  id: string;
  schoolId: string;
  schoolName: string;
  schoolCode: string | null;
  licenseKey: string;
  status: LicenseStatus;
  seats: number;
  overSeatPolicy: 'warn' | 'block';
  issuedOn: string;
  expiresOn: string | null;
  graceDays: number;
  notes: string | null;
  /* --- computed, from `license_standing` --- */
  seatsUsed: number;
  overBy: number;
  daysToExpiry: number | null;
  phase: LicensePhase;
  events: LicenseEvent[];
}

/** A licence that needs somebody's attention, and why. */
export function needsAttention(license: License): string | null {
  if (license.status === 'revoked') return null;
  if (license.phase === 'lapsed') return 'Past expiry and past grace';
  if (license.phase === 'grace') return `In grace — ${Math.abs(license.daysToExpiry ?? 0)} days past expiry`;
  if (license.phase === 'expiring') return `Expires in ${license.daysToExpiry} days`;
  if (license.overBy > 0) {
    return license.overSeatPolicy === 'block'
      ? `${license.overBy} over its seats, and set to block`
      : `${license.overBy} over its seats`;
  }
  return null;
}
