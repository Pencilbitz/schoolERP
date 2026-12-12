/** Support-desk shapes. Client-safe. Mirrors 0622 §5. */

import type {
  PlatformTicketCategory,
  PlatformTicketPriority,
  PlatformTicketStatus,
} from '@/types/database';

export type { PlatformTicketCategory, PlatformTicketPriority, PlatformTicketStatus };

export const TICKET_STATUS_LABELS: Record<PlatformTicketStatus, string> = {
  open: 'Open',
  pending: 'Waiting on them',
  resolved: 'Resolved',
  closed: 'Closed',
};

export const TICKET_PRIORITY_LABELS: Record<PlatformTicketPriority, string> = {
  low: 'Low',
  normal: 'Normal',
  high: 'High',
  urgent: 'Urgent',
};

export const TICKET_CATEGORY_LABELS: Record<PlatformTicketCategory, string> = {
  billing: 'Billing',
  technical: 'Technical',
  onboarding: 'Onboarding',
  feature_request: 'Feature request',
  bug: 'Bug',
  other: 'Other',
};

/**
 * How long we have to reply, by priority, in hours.
 *
 * Business hours are NOT modelled — the spec asks for a clock that runs in
 * business hours and pauses while we wait on the school, and only the second
 * half is built (`pending_since`). So these are wall-clock hours and the
 * screen says so rather than implying a working-hours calculation it is not
 * doing. A target that quietly means something other than what it says is
 * worse than no target.
 */
export const SLA_HOURS: Record<PlatformTicketPriority, number> = {
  urgent: 2,
  high: 8,
  normal: 24,
  low: 72,
};

export type TicketSource = 'console' | 'whatsapp' | 'web' | 'app';

export const TICKET_SOURCE_LABELS: Record<TicketSource, string> = {
  console: 'Raised by the team',
  whatsapp: 'WhatsApp',
  web: 'Web chat',
  app: 'App chat',
};

/** Where somebody was when they wrote (0702). Every key is optional. */
export interface TicketContext {
  path?: string;
  url?: string;
  title?: string;
  screen?: string;
  userAgent?: string;
  platform?: string;
  appVersion?: string;
  device?: string;
  viewport?: string;
  language?: string;
  children?: { name: string; class: string; admissionNo: string | null }[];
}

export interface TicketMessage {
  id: string;
  body: string;
  isInternal: boolean;
  fromSchool: boolean;
  authorName: string | null;
  createdAt: string;
  /** 0666 — for a reply on a WhatsApp ticket: whether it reached them. */
  whatsappStatus: 'sent' | 'failed' | 'skipped' | null;
  whatsappError: string | null;
  /** 0702 — the page a chat message was written on. */
  page: string | null;
}

export interface Ticket {
  id: string;
  reference: string | null;
  schoolId: string | null;
  schoolName: string | null;
  schoolCode: string | null;
  subject: string;
  category: PlatformTicketCategory;
  priority: PlatformTicketPriority;
  status: PlatformTicketStatus;
  requesterName: string | null;
  requesterEmail: string | null;
  /** 0666 — 'whatsapp' when a parent asked for help on WhatsApp; 0702 — 'web' / 'app' chat. */
  source: TicketSource;
  requesterPhone: string | null;
  /** 0702 — who is asking (web / app chat) and their role at the school. */
  requesterProfileId: string | null;
  requesterRole: string | null;
  /** 0702 — where they are, as their browser or app said. */
  context: TicketContext;
  /** 0702 — given after the chat closed. */
  rating: number | null;
  feedback: string | null;
  ratedAt: string | null;
  assignedToName: string | null;
  firstResponseAt: string | null;
  pendingSince: string | null;
  resolvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  messages: TicketMessage[];
}

export interface SlaState {
  /** Hours of OUR time elapsed — the clock pauses while we wait on them. */
  elapsedHours: number;
  targetHours: number;
  breached: boolean;
  answered: boolean;
  label: string;
}

/**
 * Where a ticket stands against its reply target.
 *
 * The clock stops at `first_response_at` — the SLA is time-to-FIRST-REPLY, and
 * a ticket answered in ten minutes and then discussed for a week has met it.
 * Measuring to resolution instead would make every long conversation a breach
 * and give everyone a reason to close tickets early.
 */
export function slaState(ticket: Ticket, now = Date.now()): SlaState {
  const target = SLA_HOURS[ticket.priority];
  const opened = new Date(ticket.createdAt).getTime();

  if (ticket.firstResponseAt) {
    const hours = (new Date(ticket.firstResponseAt).getTime() - opened) / 3_600_000;
    return {
      elapsedHours: hours,
      targetHours: target,
      breached: hours > target,
      answered: true,
      label: `Answered in ${formatHours(hours)}`,
    };
  }

  if (ticket.status === 'closed' || ticket.status === 'resolved') {
    return {
      elapsedHours: 0,
      targetHours: target,
      breached: false,
      answered: false,
      label: 'Closed without a reply',
    };
  }

  const hours = (now - opened) / 3_600_000;
  return {
    elapsedHours: hours,
    targetHours: target,
    breached: hours > target,
    answered: false,
    label:
      hours > target
        ? `${formatHours(hours - target)} over target`
        : `${formatHours(target - hours)} left`,
  };
}

function formatHours(hours: number): string {
  const h = Math.max(0, hours);
  if (h < 1) return `${Math.round(h * 60)}m`;
  if (h < 48) return `${Math.round(h)}h`;
  return `${Math.round(h / 24)}d`;
}

/** Open first, then by priority, then oldest — the order a queue is worked. */
export const PRIORITY_RANK: Record<PlatformTicketPriority, number> = {
  urgent: 0,
  high: 1,
  normal: 2,
  low: 3,
};

export function queueOrder(a: Ticket, b: Ticket): number {
  const liveA = a.status === 'open' || a.status === 'pending' ? 0 : 1;
  const liveB = b.status === 'open' || b.status === 'pending' ? 0 : 1;
  if (liveA !== liveB) return liveA - liveB;
  const rank = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
  if (rank !== 0) return rank;
  return a.createdAt.localeCompare(b.createdAt);
}
