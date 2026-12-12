/**
 * Subscription shapes shared by the console's server queries and its client
 * screens. Client-safe — no server-only imports.
 */

export type SubscriptionStatus =
  | 'trial'
  | 'active'
  | 'past_due'
  | 'suspended'
  | 'cancelled';

/** Mirrors the `school_subscriptions_status_check` constraint in migration 0010. */
export const SUBSCRIPTION_STATUSES: readonly SubscriptionStatus[] = [
  'trial',
  'active',
  'past_due',
  'suspended',
  'cancelled',
] as const;

export type BillingCycle = 'monthly' | 'half_yearly' | 'yearly';

export const SUBSCRIPTION_CYCLE_LABELS: Record<BillingCycle, string> = {
  monthly: 'Monthly',
  half_yearly: 'Half-yearly',
  yearly: 'Yearly',
};

export interface SubscriptionRow {
  schoolId: string;
  schoolName: string;
  schoolCode: string;
  subdomain: string | null;
  /** The school's own active flag, which suspension keeps in step with. */
  schoolIsActive: boolean;

  planId: string | null;
  planName: string | null;
  planCode: string | null;
  planIsActive: boolean | null;

  /** True when the tenant has never had a subscription row written at all. */
  hasSubscription: boolean;
  status: SubscriptionStatus;
  billingCycle: BillingCycle;
  startedOn: string | null;
  trialEndsOn: string | null;
  renewsOn: string | null;
  cancelledOn: string | null;
  notes: string | null;

  /** What is billed each cycle, and the same figure normalised to a month. */
  amount: number;
  mrr: number;

  studentCount: number;
  /** Negative when the date has passed. Null when there is no such date. */
  daysToRenewal: number | null;
  daysToTrialEnd: number | null;
}

export interface SubscriptionSummary {
  total: number;
  active: number;
  trial: number;
  pastDue: number;
  suspended: number;
  cancelled: number;
  unassigned: number;
  mrr: number;
  arr: number;
  renewingSoon: number;
  trialsExpiringSoon: number;
}

export interface SubscriptionFilters {
  q?: string;
  status?: string;
  plan?: string;
  cycle?: string;
  /** A time window rather than an attribute: renewals due, trials ending. */
  window?: string;
  sort?: string;
}

/** The catalogue entries a change-plan dialog can offer. */
export interface PlanOption {
  id: string;
  name: string;
  code: string;
  priceMonthly: number;
  priceHalfYearly: number;
  priceYearly: number;
  isActive: boolean;
}

export const RENEWAL_WINDOW_DAYS = 30;
export const TRIAL_WINDOW_DAYS = 14;

/** Whole days from today to `date`; negative once it is in the past. */
export function daysUntil(date: string | null | undefined, now = new Date()): number | null {
  if (!date) return null;
  const target = new Date(`${date.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(target.getTime())) return null;
  const today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  return Math.round((target.getTime() - today) / 86_400_000);
}

/** Normalises any cycle to a monthly figure so subscriptions compare. */
export function monthlyValue(amount: number, cycle: BillingCycle): number {
  if (amount <= 0) return 0;
  if (cycle === 'yearly') return amount / 12;
  if (cycle === 'half_yearly') return amount / 6;
  return amount;
}

/** The list price of a plan on a given cycle, before any negotiated override. */
export function listPrice(plan: PlanOption | null, cycle: BillingCycle): number {
  if (!plan) return 0;
  if (cycle === 'yearly') return plan.priceYearly;
  if (cycle === 'half_yearly') return plan.priceHalfYearly;
  return plan.priceMonthly;
}

/** "in 12 days" · "today" · "9 days ago" — the same phrasing everywhere. */
export function describeDays(days: number | null): string {
  if (days === null) return '—';
  if (days === 0) return 'today';
  if (days > 0) return `in ${days} day${days === 1 ? '' : 's'}`;
  const overdue = Math.abs(days);
  return `${overdue} day${overdue === 1 ? '' : 's'} ago`;
}
