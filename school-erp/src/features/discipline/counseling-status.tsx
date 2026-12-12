'use client';

import type { VariantProps } from 'class-variance-authority';

import { Badge, badgeVariants } from '@/components/ui/badge';
import {
  CASE_STATUS_LABELS,
  FOLLOWUP_STATUS_LABELS,
  REFERRAL_TYPE_LABELS,
} from '@/features/discipline/counseling';
import type {
  DisciplineCaseStatus,
  DisciplineCounselingFollowupStatus,
  DisciplineReferralType,
} from '@/types/database';

/**
 * Counselling's badges, in the same colour language `status.tsx` sets for the
 * incident side: green = resolved, yellow = waiting on a person, red = overdue,
 * blue = informational, grey = closed.
 *
 * One deliberate difference. A CLOSED case is `secondary` grey and an OPEN one
 * is `info` blue — neither is green, because "resolved" is not what a
 * counselling case means when it closes, and a green badge on a child's case
 * reads as a verdict on the child. The incident side can say "Closed, good";
 * this side only says "no longer being seen".
 */

type BadgeVariant = VariantProps<typeof badgeVariants>['variant'];

const CASE_STATUS: Record<DisciplineCaseStatus, BadgeVariant> = {
  open: 'info',
  follow_up: 'warning',
  closed: 'secondary',
};

export function CaseStatusBadge({ status }: { status: DisciplineCaseStatus }) {
  return <Badge variant={CASE_STATUS[status]}>{CASE_STATUS_LABELS[status]}</Badge>;
}

/**
 * Referral type, in the quietest variant there is.
 *
 * `secondary` for all four on purpose: how a child arrived at counselling is
 * not a severity, and colouring "Asked for it themselves" differently from
 * "Referred from an incident" would rank the reasons down a column of cases.
 */
export function ReferralTypeBadge({ referralType }: { referralType: DisciplineReferralType }) {
  return <Badge variant="secondary">{REFERRAL_TYPE_LABELS[referralType]}</Badge>;
}

const FOLLOWUP_STATUS: Record<DisciplineCounselingFollowupStatus, BadgeVariant> = {
  upcoming: 'info',
  due_today: 'warning',
  overdue: 'destructive',
  completed: 'success',
};

export function FollowUpStatusBadge({
  status,
}: {
  status: DisciplineCounselingFollowupStatus;
}) {
  return <Badge variant={FOLLOWUP_STATUS[status]}>{FOLLOWUP_STATUS_LABELS[status]}</Badge>;
}
