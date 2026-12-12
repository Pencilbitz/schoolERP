'use client';

import type { ComponentType } from 'react';

import {
  BookOpen,
  Bus,
  CalendarDays,
  CircleCheck,
  CircleX,
  ClipboardCheck,
  EyeOff,
  FileText,
  GraduationCap,
  HeartPulse,
  Layers,
  Lock,
  LockOpen,
  Megaphone,
  Pencil,
  Plus,
  Gavel,
  Receipt,
  RotateCcw,
  School,
  Send,
  ShieldCheck,
  Trash2,
  Upload,
  UserPlus,
  Users,
  UsersRound,
} from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import {
  AUDIT_ACTION_LABELS,
  auditSeverity,
  SEVERITY_LABELS,
  type AuditModuleKey,
} from '@/features/audit/catalogue';
import type { AuditSeverity } from '@/lib/audit/registry';
import { formatDateTime, formatRelative, initials, titleCase } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { AuditAction } from '@/types/database';

export {
  ChipStrip,
  Figure,
  IconButton,
  ROWS_PER_PAGE,
  TablePager,
} from '@/components/shared/board-atoms';

/**
 * The pieces the three audit tabs draw a row with.
 *
 * All three lists answer the same four questions — when, what, who, from
 * where — and before this file they answered them in three different shapes:
 * the changes table put the time in grey small text, the activity table put it
 * in the same grey, and the sign-in table repeated the pattern a third time
 * with its own badge rules. Reading down a column should not require learning
 * which tab you are on.
 */

/* ── Modules ──────────────────────────────────────────────────────────────
   The icon is the module's, not the record's: a trail filtered to Fees should
   read as one band down the column, and a different glyph per table turns that
   band into confetti. */
export const MODULE_ICONS: Record<AuditModuleKey, ComponentType<{ className?: string }>> = {
  students: Users,
  admissions: UserPlus,
  staff: UsersRound,
  academics: Layers,
  attendance: ClipboardCheck,
  exams: GraduationCap,
  fees: Receipt,
  library: BookOpen,
  health: HeartPulse,
  discipline: Gavel,
  front_office: School,
  transport: Bus,
  communication: Megaphone,
  documents: FileText,
  access: ShieldCheck,
  settings: CalendarDays,
  other: Layers,
};

/* ── Actions ──────────────────────────────────────────────────────────────
   One tone per verb, and the tone says what the verb DID, not how alarming it
   was — severity is a separate axis and gets its own badge, shown only when
   there is something to be alarmed about. Colouring a row twice for the same
   fact is how "every line is red" happens. */
type Tone = 'success' | 'info' | 'destructive' | 'warning' | 'neutral';

const ACTION_TONE: Record<AuditAction, Tone> = {
  create: 'success',
  update: 'info',
  delete: 'destructive',
  restore: 'warning',
  approve: 'success',
  reject: 'destructive',
  submit: 'info',
  lock: 'warning',
  unlock: 'warning',
  publish: 'success',
  unpublish: 'destructive',
};

const ACTION_ICONS: Record<AuditAction, ComponentType<{ className?: string }>> = {
  create: Plus,
  update: Pencil,
  delete: Trash2,
  restore: RotateCcw,
  approve: CircleCheck,
  reject: CircleX,
  submit: Send,
  lock: Lock,
  unlock: LockOpen,
  publish: Upload,
  unpublish: EyeOff,
};

const TONE_CHIP: Record<Tone, string> = {
  success: 'bg-success-subtle text-success-strong ring-success/25',
  info: 'bg-info-subtle text-info-strong ring-info/25',
  destructive: 'bg-destructive-subtle text-destructive ring-destructive/25',
  warning: 'bg-warning-subtle text-warning-foreground ring-warning/40',
  neutral: 'bg-muted text-muted-foreground ring-border',
};

/** The verb, as a tinted pill. */
export function ActionChip({ action, className }: { action: AuditAction; className?: string }) {
  const Icon = ACTION_ICONS[action] ?? Pencil;
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-md px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap',
        TONE_CHIP[ACTION_TONE[action] ?? 'neutral'],
        className,
      )}
    >
      <Icon className="size-3.5 shrink-0" aria-hidden />
      {AUDIT_ACTION_LABELS[action] ?? titleCase(action)}
    </span>
  );
}

/**
 * How serious the change was — and only when it IS serious.
 *
 * `info` and `notice` render nothing. A badge on every row is a badge on no
 * row: the column stops being scannable the moment "Routine" appears eight
 * hundred times, and the two entries an auditor opened the screen for stop
 * standing out. What is drawn here is what somebody should stop at.
 */
export function SeverityBadge({
  entityType,
  action,
  className,
}: {
  entityType: string;
  action: AuditAction;
  className?: string;
}) {
  const severity = auditSeverity(entityType, action);
  if (severity === 'info' || severity === 'notice') return null;

  return (
    <Badge
      variant={severity === 'critical' ? 'destructive' : 'warning'}
      className={cn('font-normal', className)}
    >
      {SEVERITY_LABELS[severity]}
    </Badge>
  );
}

export function severityOf(entityType: string, action: AuditAction): AuditSeverity {
  return auditSeverity(entityType, action);
}

/**
 * When it happened — twice.
 *
 * "2 hours ago" is what somebody reading down the list actually uses, and the
 * timestamp is what they quote in an email. Printing only the timestamp makes
 * the reader do arithmetic on every row; printing only the relative time makes
 * the trail useless as evidence.
 */
export function WhenCell({ at, className }: { at: string; className?: string }) {
  return (
    <div className={cn('min-w-0', className)}>
      <p className="text-sm whitespace-nowrap">{formatDateTime(at)}</p>
      {/* `suppressHydrationWarning` because the two renders are seconds apart
          and this line is a clock: the server said "58 seconds ago" and the
          browser, hydrating a moment later, says "1 minute ago". React treats
          that as a corrupted tree and REGENERATES the whole page rather than
          patching one string — a real thrown error, on any trail whose newest
          row is fresh. The timestamp above it is the exact fact; this line is
          the approximate one, and an approximation that is one render stale is
          what it already was. */}
      <p className="text-xs whitespace-nowrap text-muted-foreground" suppressHydrationWarning>
        {formatRelative(at)}
      </p>
    </div>
  );
}

/** Who did it — the initials disc the rest of the app uses for a person. */
export function PersonCell({
  name,
  role,
  sub,
  className,
}: {
  name: string | null;
  role?: string | null;
  /** Replaces the role line outright — the activity and sign-in tabs put
      where the person was, not what they are, under the name. */
  sub?: string | null;
  className?: string;
}) {
  const who = name?.trim() || 'System';
  const automated = !name?.trim();

  return (
    <div className={cn('flex min-w-0 items-center gap-2.5', className)}>
      <span
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold',
          automated ? 'bg-muted text-muted-foreground' : 'bg-primary-subtle text-primary-subtle-foreground',
        )}
        aria-hidden
      >
        {automated ? '⚙' : initials(who)}
      </span>
      <div className="min-w-0">
        <p className="truncate text-sm font-medium">{who}</p>
        <p className="truncate text-xs text-muted-foreground">
          {sub ?? (automated ? 'Automatic' : role ? titleCase(role.replace(/_/g, ' ')) : 'Signed in user')}
        </p>
      </div>
    </div>
  );
}

/** A label above a value, for the fact grids in the detail sheet. */
export function Fact({
  label,
  value,
  mono,
}: {
  label: string;
  value: string;
  mono?: boolean;
}) {
  return (
    <div className="min-w-0 space-y-0.5">
      <p className="text-[11px] font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </p>
      <p className={cn('text-sm break-words', mono && 'font-mono text-xs')}>{value}</p>
    </div>
  );
}
