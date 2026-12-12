/** Broadcast shapes. Client-safe. Mirrors 0622 §3. */

import type { BroadcastAudience, BroadcastStatus } from '@/types/database';

export type { BroadcastAudience, BroadcastStatus };

export const BROADCAST_STATUS_LABELS: Record<BroadcastStatus, string> = {
  draft: 'Draft',
  scheduled: 'Scheduled',
  sending: 'Sending',
  sent: 'Sent',
  cancelled: 'Cancelled',
  failed: 'Failed',
};

export const AUDIENCE_LABELS: Record<BroadcastAudience, string> = {
  all: 'Every live school',
  active: 'Schools on an active subscription',
  trial: 'Schools on trial',
  overdue: 'Schools with an overdue invoice',
  plan: 'Schools on one plan',
  selected: 'A named list',
};

export interface BroadcastRecipient {
  id: string;
  schoolId: string | null;
  schoolName: string;
  address: string | null;
  status: 'queued' | 'sent' | 'failed' | 'skipped';
  error: string | null;
  sentAt: string | null;
}

export interface Broadcast {
  id: string;
  subject: string;
  body: string;
  channel: 'email' | 'sms' | 'in_app';
  audience: BroadcastAudience;
  audiencePlan: string | null;
  audienceSchools: string[];
  status: BroadcastStatus;
  scheduledFor: string | null;
  sentAt: string | null;
  createdAt: string;
  recipients: BroadcastRecipient[];
  counts: { total: number; sent: number; failed: number; skipped: number; queued: number };
}

/** A sent broadcast is frozen — the record must match what landed. */
export function isFrozen(b: Broadcast): boolean {
  return b.status === 'sending' || b.status === 'sent';
}

/**
 * What a send would cost, roughly.
 *
 * Shown as the audience is picked, because the spec asks for it and because
 * "16,000 SMS" is a number somebody should see BEFORE pressing send rather
 * than on the next invoice. Email and in-app are free to us; SMS is not.
 */
export function estimateCost(channel: string, recipients: number, smsRate = 0.2): number {
  return channel === 'sms' ? Math.round(recipients * smsRate * 100) / 100 : 0;
}
