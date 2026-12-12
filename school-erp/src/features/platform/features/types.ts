/**
 * Feature-flag shapes. Client-safe. Mirrors 0622 §1.
 */

import type { FeatureFlagStatus } from '@/types/database';

export type { FeatureFlagStatus };

export const FLAG_STATUS_LABELS: Record<FeatureFlagStatus, string> = {
  off: 'Off for everyone',
  on: 'On for everyone',
  partial: 'Rolling out',
};

/** What each status actually does, in the words an operator needs. */
export const FLAG_STATUS_HINTS: Record<FeatureFlagStatus, string> = {
  off: 'Nobody sees it, whatever the rollout or the plans say. Overrides are ignored too — this is the kill switch.',
  on: 'Everybody sees it, except a school with an override turning it off.',
  partial: 'Overrides first, then the targeted plans, then the rollout percentage.',
};

export interface FeatureOverride {
  id: string;
  schoolId: string;
  schoolName: string;
  schoolCode: string | null;
  enabled: boolean;
  reason: string;
  expiresOn: string | null;
  /** True once `expiresOn` has passed — the override no longer applies. */
  lapsed: boolean;
  createdAt: string;
}

export interface FeatureFlag {
  id: string;
  key: string;
  name: string;
  description: string | null;
  status: FeatureFlagStatus;
  rolloutPercent: number;
  targetPlans: string[];
  lastReadAt: string | null;
  isArchived: boolean;
  overrides: FeatureOverride[];
  /** Roughly how many live schools this reaches, as the resolver would decide. */
  reach: number;
  createdAt: string;
  updatedAt: string;
}

/**
 * How many schools a flag reaches, computed the same way `feature_enabled`
 * decides — override, then plan, then the salted percentage bucket.
 *
 * Duplicated from the SQL deliberately: the console needs the figure for every
 * flag at once, and asking the database per flag per school is N×M round trips
 * to answer a question that is arithmetic. The salt and the modulus have to
 * match the function exactly or the preview lies, which is why both are named
 * here and in the migration.
 */
export function flagReach(
  flag: { status: FeatureFlagStatus; rolloutPercent: number; targetPlans: string[] },
  overrides: { schoolId: string; enabled: boolean; lapsed: boolean }[],
  schools: { id: string; planCode: string | null }[],
  bucketOf: (schoolId: string) => number,
): number {
  if (flag.status === 'off') return 0;

  const override = new Map(
    overrides.filter((o) => !o.lapsed).map((o) => [o.schoolId, o.enabled]),
  );

  return schools.filter((s) => {
    const forced = override.get(s.id);
    if (forced !== undefined) return forced;
    if (flag.status === 'on') return true;
    if (flag.targetPlans.length && s.planCode && flag.targetPlans.includes(s.planCode)) {
      return true;
    }
    return bucketOf(s.id) < flag.rolloutPercent;
  }).length;
}

/** Flags nothing has asked about in 90 days — candidates for deletion. */
export const STALE_AFTER_DAYS = 90;

export function isStale(flag: FeatureFlag): boolean {
  if (flag.isArchived) return false;
  if (!flag.lastReadAt) {
    // Never read at all. Only interesting once it has had time to be read.
    return Date.now() - new Date(flag.createdAt).getTime() > STALE_AFTER_DAYS * 86_400_000;
  }
  return Date.now() - new Date(flag.lastReadAt).getTime() > STALE_AFTER_DAYS * 86_400_000;
}
