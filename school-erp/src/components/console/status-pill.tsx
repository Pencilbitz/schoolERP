'use client';

import {
  Archive,
  Ban,
  CircleCheck,
  CircleDashed,
  CircleDot,
  Clock,
  FlaskConical,
  ShieldCheck,
  Hourglass,
  Trash2,
  TriangleAlert,
  type LucideIcon,
} from '@/components/icons';

import { cn } from '@/lib/utils';

export type StatusTone = 'success' | 'warning' | 'destructive' | 'info' | 'neutral' | 'accent';

const TONE_CLASS: Record<StatusTone, string> = {
  success: 'bg-success-subtle text-success-strong ring-success/25',
  warning: 'bg-warning-subtle text-warning-foreground ring-warning/40',
  destructive: 'bg-destructive-subtle text-destructive ring-destructive/25',
  info: 'bg-info-subtle text-info-strong ring-info/25',
  accent: 'bg-primary-subtle text-primary-subtle-foreground ring-primary/25',
  neutral: 'bg-muted text-muted-foreground ring-border',
};

interface StatusDef {
  label: string;
  tone: StatusTone;
  icon: LucideIcon;
  /** Shown in a tooltip-free hint line where the UI has room for it. */
  hint?: string;
}

/**
 * One status vocabulary for the whole console.
 *
 * Colour is never the only signal — every entry carries a label and an icon, so
 * the pill still reads correctly in monochrome and for colour-blind operators.
 * Adding a status here is the only supported way to introduce one; a call site
 * that invents its own string falls back to neutral rather than crashing.
 */
export const STATUS_REGISTRY: Record<string, StatusDef> = {
  /* Tenant lifecycle */
  trial: { label: 'Trial', tone: 'info', icon: FlaskConical, hint: 'Evaluating, not yet paying' },
  active: { label: 'Active', tone: 'success', icon: CircleCheck },
  past_due: { label: 'Past due', tone: 'warning', icon: Clock, hint: 'Invoice overdue' },
  suspended: { label: 'Suspended', tone: 'destructive', icon: Ban, hint: 'Read-only for the school' },
  expired: { label: 'Expired', tone: 'warning', icon: Clock, hint: 'Trial ended without converting' },
  pending_delete: { label: 'Pending delete', tone: 'destructive', icon: Trash2 },
  archived: { label: 'Archived', tone: 'neutral', icon: Archive },
  purged: { label: 'Purged', tone: 'neutral', icon: Trash2 },
  cancelled: { label: 'Cancelled', tone: 'neutral', icon: Ban },

  /* Platform billing invoices (0582) */
  open: { label: 'Open', tone: 'info', icon: CircleDot, hint: 'Issued, awaiting payment' },
  partially_paid: { label: 'Partially paid', tone: 'info', icon: CircleDashed, hint: 'Some payment received' },
  paid: { label: 'Paid', tone: 'success', icon: CircleCheck },
  overdue: { label: 'Overdue', tone: 'destructive', icon: TriangleAlert, hint: 'Past its due date' },
  void: { label: 'Void', tone: 'neutral', icon: Ban, hint: 'Cancelled before payment' },
  written_off: { label: 'Written off', tone: 'neutral', icon: Archive },

  /* The approval sequence (0588) */
  pending_approval: {
    label: 'Awaiting approval',
    tone: 'warning',
    icon: Hourglass,
    hint: 'Generated, not issued — the school cannot see it',
  },
  rejected: {
    label: 'Withdrawn',
    tone: 'neutral',
    icon: Ban,
    hint: 'Refused before it was issued, so the period can be billed again',
  },
  submitted: { label: 'Awaiting approval', tone: 'warning', icon: Hourglass },
  approved: { label: 'Approved', tone: 'success', icon: ShieldCheck },
  provisioned: { label: 'Live', tone: 'success', icon: CircleCheck },
  withdrawn: { label: 'Withdrawn', tone: 'neutral', icon: Ban },
  closed: { label: 'Closed', tone: 'neutral', icon: Archive, hint: 'Billing stopped; the code is switched off' },

  /* Generic */
  draft: { label: 'Draft', tone: 'neutral', icon: CircleDashed },
  scheduled: { label: 'Scheduled', tone: 'info', icon: Clock },
  pending: { label: 'Pending', tone: 'warning', icon: CircleDashed },
  healthy: { label: 'Healthy', tone: 'success', icon: CircleCheck },
  degraded: { label: 'Needs a look', tone: 'warning', icon: TriangleAlert },
  down: { label: 'Down', tone: 'destructive', icon: TriangleAlert },
  unknown: { label: 'Unknown', tone: 'neutral', icon: CircleDashed, hint: 'We cannot measure this yet' },
};

export function statusDef(status: string): StatusDef {
  const known = STATUS_REGISTRY[status];
  if (known) return known;

  /*
    An unregistered status still has to read like a word.

    The pill used to carry a `capitalize` class for exactly this fallback —
    which also Title-Cased every REGISTERED label on its way past, so the
    registry's careful "Awaiting approval" and "Partially paid" rendered as
    "Awaiting Approval" and "Partially Paid". Capitalising the unknown one
    here, once, leaves the written labels alone.
  */
  const words = status.replace(/_/g, ' ');
  return {
    label: words.charAt(0).toUpperCase() + words.slice(1),
    tone: 'neutral',
    icon: CircleDot,
  };
}

interface StatusPillProps {
  status: string;
  /** Overrides the registry label (e.g. "Suspended · 12 days"). */
  label?: string;
  size?: 'sm' | 'default';
  showIcon?: boolean;
  className?: string;
}

export function StatusPill({
  status,
  label,
  size = 'default',
  showIcon = true,
  className,
}: StatusPillProps) {
  const def = statusDef(status);
  const Icon = def.icon;

  return (
    <span
      className={cn(
        'inline-flex w-fit shrink-0 items-center gap-1.5 rounded-md font-medium whitespace-nowrap ring-1 ring-inset',
        size === 'sm' ? 'px-2 py-0.5 text-[0.6875rem]' : 'px-2.5 py-1 text-xs',
        TONE_CLASS[def.tone],
        className,
      )}
      title={def.hint}
    >
      {showIcon && <Icon className={cn('shrink-0', size === 'sm' ? 'size-3' : 'size-3.5')} aria-hidden />}
      {label ?? def.label}
    </span>
  );
}
