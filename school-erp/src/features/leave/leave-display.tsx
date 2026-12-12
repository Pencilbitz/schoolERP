import { CircleCheck, CircleX, Hourglass, Undo2 } from '@/components/icons';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { LeaveStatus } from '@/types/database';

/**
 * The words, the dates and the chip every staff leave screen has in common.
 *
 * No `'use client'` on purpose. Nothing here holds state or handles an event —
 * the chip is a styled span — so leaving the directive off lets the register,
 * the approvals list and the server-rendered overview page all import the same
 * one. A `'use client'` module would hand the server page a client reference
 * instead of the component, which is the trap the student side split a file to
 * avoid (see `features/student-leave/leave-display.ts`).
 */

/** Plain words for each status: the database says `rejected`, a person reads "Not approved". */
export const LEAVE_STATUS_LABEL: Record<LeaveStatus, string> = {
  pending: 'Waiting',
  approved: 'Approved',
  rejected: 'Not approved',
  cancelled: 'Withdrawn',
};

/** The icon and colours behind each label. */
const LEAVE_STATUS: Record<LeaveStatus, { icon: typeof Hourglass; chip: string }> = {
  pending: { icon: Hourglass, chip: 'bg-warning-subtle text-warning-foreground' },
  approved: { icon: CircleCheck, chip: 'bg-success-subtle text-success-strong' },
  rejected: { icon: CircleX, chip: 'bg-destructive-subtle text-destructive' },
  cancelled: { icon: Undo2, chip: 'bg-muted text-muted-foreground' },
};

export function LeaveStatusChip({ status }: { status: LeaveStatus }) {
  const { icon: Icon, chip } = LEAVE_STATUS[status];
  return (
    <span
      className={cn(
        'inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium',
        chip,
      )}
    >
      <Icon className="size-3.5" aria-hidden />
      {LEAVE_STATUS_LABEL[status]}
    </span>
  );
}

/** "03 Feb 2026" for one day, "03 Feb – 05 Feb 2026" for a range. */
export function leaveDateRange(start: string, end: string): string {
  if (start === end) return formatDate(start);
  return `${formatDate(start, 'dd MMM')} – ${formatDate(end)}`;
}

/**
 * "1 day", "2.5 days".
 *
 * Half days are real here — the staff policy engine charges `total_days`, which
 * carries a `.5` — so this cannot be the students' whole-number version.
 */
export function dayCount(days: number): string {
  const rounded = Math.round(days * 2) / 2;
  return `${rounded} day${rounded === 1 ? '' : 's'}`;
}

/**
 * The swatch colour for a leave type.
 *
 * `leave_types.color` is a free-text token, not CSS: it defaults to `'slate'`,
 * the schema accepts any 2–24 characters, and nothing has ever rendered it — so
 * handing the stored value to `background-color` would paint nothing for every
 * row in the database as it stands, and would put a user-typed string into a
 * style attribute for the rest.
 *
 * Named tokens resolve through the palette below; a literal hex is passed
 * through for the schools that stored one; anything else falls back to slate
 * rather than to `transparent`, because an invisible dot reads as a rendering
 * bug and a grey one reads as "no colour chosen".
 */
const SWATCHES: Record<string, string> = {
  slate: '#64748b',
  gray: '#6b7280',
  grey: '#6b7280',
  zinc: '#71717a',
  stone: '#78716c',
  red: '#ef4444',
  orange: '#f97316',
  amber: '#f59e0b',
  yellow: '#eab308',
  lime: '#84cc16',
  green: '#22c55e',
  emerald: '#10b981',
  teal: '#14b8a6',
  cyan: '#06b6d4',
  sky: '#0ea5e9',
  blue: '#3b82f6',
  indigo: '#6366f1',
  violet: '#8b5cf6',
  purple: '#a855f7',
  fuchsia: '#d946ef',
  pink: '#ec4899',
  rose: '#f43f5e',
};

const HEX = /^#(?:[0-9a-f]{3}|[0-9a-f]{6})$/i;

export function leaveTypeColor(token: string | null | undefined): string {
  const value = (token ?? '').trim().toLowerCase();
  if (HEX.test(value)) return value;
  return SWATCHES[value] ?? SWATCHES.slate;
}

/**
 * "Asha Menon · Reporting head", or just "HR".
 *
 * The HR level names no person, so `withNames` labels it by its role — at which
 * point the name and the role label are the same string and joining them reads
 * "Waiting on HR · HR". Anywhere both are shown, they go through here.
 */
export function awaitingLabel(name: string | null, roleLabel: string | null): string | null {
  if (!name) return null;
  return roleLabel && roleLabel !== name ? `${name} · ${roleLabel}` : name;
}
