/**
 * Counselling, as words — the three vocabularies the screens read back.
 *
 * In its own module with no `'use client'` on it, for the reason
 * `features/discipline/tabs.ts` records: both halves need these as runtime
 * values. The server pages narrow `?status=` onto `CASE_STATUSES` before they
 * query, and the filter bar and the badges in the browser read the same labels
 * — so a `'use client'` home would hand the server a client-reference proxy and
 * `isCaseStatus(...)` would throw "is not a function" on the first request.
 * That is G2.2, and it has happened in this module before.
 *
 * The labels are not `titleCase(key)`. `follow_up` is "On follow-up" and not
 * "Follow Up"; `proactive_checkin` is "Proactive check-in", which no mechanical
 * de-underscoring produces. A referral type is also the most sensitive column on
 * the list — "self_referral" means the child walked in on their own — so it is
 * spelled by hand rather than derived.
 */
import type {
  DisciplineCaseStatus,
  DisciplineCounselingFollowupStatus,
  DisciplineReferralType,
} from '@/types/database';

export const CASE_STATUSES = ['open', 'follow_up', 'closed'] as const;

export const CASE_STATUS_LABELS: Record<DisciplineCaseStatus, string> = {
  open: 'Open',
  follow_up: 'On Follow-up',
  closed: 'Closed',
};

export function isCaseStatus(value: string | null | undefined): value is DisciplineCaseStatus {
  return Boolean(value) && (CASE_STATUSES as readonly string[]).includes(value as string);
}

export const REFERRAL_TYPES = [
  'incident_referral',
  'self_referral',
  'parent_requested',
  'proactive_checkin',
] as const;

export const REFERRAL_TYPE_LABELS: Record<DisciplineReferralType, string> = {
  incident_referral: 'Referred from an incident',
  self_referral: 'Asked for it themselves',
  parent_requested: 'Requested by a parent',
  proactive_checkin: 'Proactive check-in',
};

export function isReferralType(value: string | null | undefined): value is DisciplineReferralType {
  return Boolean(value) && (REFERRAL_TYPES as readonly string[]).includes(value as string);
}

export const FOLLOWUP_STATUSES = ['upcoming', 'due_today', 'overdue', 'completed'] as const;

export const FOLLOWUP_STATUS_LABELS: Record<DisciplineCounselingFollowupStatus, string> = {
  upcoming: 'Upcoming',
  due_today: 'Due today',
  overdue: 'Overdue',
  completed: 'Completed',
};
