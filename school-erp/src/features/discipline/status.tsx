'use client';

import type { VariantProps } from 'class-variance-authority';

import { Badge, badgeVariants } from '@/components/ui/badge';
import type {
  DisciplineActionApprovalStatus,
  DisciplineIncidentStatus,
  DisciplineSeverity,
} from '@/types/database';

/**
 * Status colour, kept in one place so the dashboard, the lists and the
 * detail pages never disagree about what "pending" looks like. Green =
 * resolved/approved, yellow = pending/in progress, red = severe/rejected,
 * blue = informational, gray = closed — front office's convention, carried
 * over verbatim.
 */

type BadgeVariant = VariantProps<typeof badgeVariants>['variant'];

const SEVERITY: Record<DisciplineSeverity, { label: string; variant: BadgeVariant }> = {
  minor: { label: 'Minor', variant: 'secondary' },
  moderate: { label: 'Moderate', variant: 'warning' },
  major: { label: 'Major / Severe', variant: 'destructive' },
};

export function SeverityBadge({ severity }: { severity: DisciplineSeverity }) {
  const { label, variant } = SEVERITY[severity];
  return <Badge variant={variant}>{label}</Badge>;
}

const INCIDENT_STATUS: Record<DisciplineIncidentStatus, { label: string; variant: BadgeVariant }> = {
  submitted: { label: 'Submitted', variant: 'info' },
  under_review: { label: 'Under Review', variant: 'warning' },
  pending_approval: { label: 'Pending Approval', variant: 'warning' },
  action_recorded: { label: 'Action Recorded', variant: 'success' },
  closed: { label: 'Closed', variant: 'secondary' },
};

export function IncidentStatusBadge({ status }: { status: DisciplineIncidentStatus }) {
  const { label, variant } = INCIDENT_STATUS[status];
  return <Badge variant={variant}>{label}</Badge>;
}

const ACTION_APPROVAL: Record<DisciplineActionApprovalStatus, { label: string; variant: BadgeVariant }> = {
  not_required: { label: 'Effective', variant: 'success' },
  pending: { label: 'Awaiting Principal', variant: 'warning' },
  approved: { label: 'Approved', variant: 'success' },
  rejected: { label: 'Rejected', variant: 'destructive' },
};

export function ActionApprovalBadge({ status }: { status: DisciplineActionApprovalStatus }) {
  const { label, variant } = ACTION_APPROVAL[status];
  return <Badge variant={variant}>{label}</Badge>;
}
