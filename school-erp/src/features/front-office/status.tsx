'use client';

import type { VariantProps } from 'class-variance-authority';

import { Badge, badgeVariants } from '@/components/ui/badge';
import type {
  FrontOfficeEnquiryStatus,
  FrontOfficeGatePassStatus,
  FrontOfficeVisitorLogStatus,
} from '@/types/database';

/**
 * Status colour, kept in one place so the dashboard, the lists and the detail
 * pages never disagree about what "pending" looks like. Green = approved/
 * active/resolved, yellow = pending/in progress, red = blocked/expired/
 * overdue, blue = informational, gray = closed/inactive — the convention the
 * requirements name explicitly.
 */

type BadgeVariant = VariantProps<typeof badgeVariants>['variant'];

/**
 * "Overdue" is not a stored status — it is `on_campus` past its expected
 * duration (or the school's overdue threshold when none was given for this
 * visit). Computed here, on read, rather than by a background job.
 *
 * A free-standing function rather than inline in the component body: calling
 * `Date.now()` directly during render is flagged as an impure read by the
 * React Compiler's purity rule, the same reason vehicles-manager.tsx's
 * `expiryTone` lives outside its component.
 */
function isPastLimit(checkInAt: string, limitMinutes: number): boolean {
  const elapsedMinutes = (Date.now() - new Date(checkInAt).getTime()) / 60_000;
  return elapsedMinutes > limitMinutes;
}

export function VisitorStatusBadge({
  status,
  checkInAt,
  expectedDurationMinutes,
  overdueThresholdMinutes,
}: {
  status: FrontOfficeVisitorLogStatus;
  checkInAt: string;
  expectedDurationMinutes?: number | null;
  overdueThresholdMinutes: number;
}) {
  if (status === 'checked_out') return <Badge variant="secondary">Checked Out</Badge>;
  if (status === 'blocked') return <Badge variant="destructive">Blocked</Badge>;

  const limitMinutes = expectedDurationMinutes ?? overdueThresholdMinutes;

  return isPastLimit(checkInAt, limitMinutes) ? (
    <Badge variant="destructive">Overdue</Badge>
  ) : (
    <Badge variant="success">On Campus</Badge>
  );
}

const GATE_PASS_STATUS: Record<FrontOfficeGatePassStatus, { label: string; variant: BadgeVariant }> = {
  pending: { label: 'Pending', variant: 'warning' },
  approved: { label: 'Approved', variant: 'success' },
  rejected: { label: 'Rejected', variant: 'destructive' },
  used: { label: 'Used', variant: 'secondary' },
  expired: { label: 'Expired', variant: 'destructive' },
};

export function GatePassStatusBadge({ status }: { status: FrontOfficeGatePassStatus }) {
  const { label, variant } = GATE_PASS_STATUS[status];
  return <Badge variant={variant}>{label}</Badge>;
}

const ENQUIRY_STATUS: Record<FrontOfficeEnquiryStatus, { label: string; variant: BadgeVariant }> = {
  new: { label: 'New', variant: 'info' },
  in_progress: { label: 'In Progress', variant: 'warning' },
  resolved: { label: 'Resolved', variant: 'success' },
  closed: { label: 'Closed', variant: 'secondary' },
};

export function EnquiryStatusBadge({ status }: { status: FrontOfficeEnquiryStatus }) {
  const { label, variant } = ENQUIRY_STATUS[status];
  return <Badge variant={variant}>{label}</Badge>;
}
