/**
 * Plan-catalogue shapes shared by the console's server queries and its client
 * screens.
 *
 * Client-safe: no server-only imports, so the catalogue grid and the plan editor
 * can type themselves without pulling the admin Supabase client into the browser
 * bundle.
 */

import { ALL_PAGE_KEYS, PAGE_LABELS, type PageKey } from '@/lib/auth/permissions';

/** `modules: ["*"]` means every page the product has, present and future. */
export const PLAN_MODULE_WILDCARD = '*';

export interface PlanRow {
  id: string;
  name: string;
  code: string;
  description: string | null;

  priceMonthly: number;
  priceHalfYearly: number;
  priceYearly: number;
  /**
   * How much cheaper a year is than twelve months, as a percentage. Null when
   * either price is zero — a discount against nothing is not a discount.
   */
  yearlyDiscountPercent: number | null;

  /** Null on a quota means unlimited, matching the database's nullable columns. */
  maxStudents: number | null;
  maxStaff: number | null;
  storageQuotaMb: number;
  smsQuota: number;
  emailQuota: number;

  /** Page keys this plan unlocks, or `["*"]` for everything. */
  modules: string[];
  isActive: boolean;
  sortOrder: number;
  createdAt: string;
  updatedAt: string;

  /* Derived from the subscriptions pointing at this plan. */
  subscriberCount: number;
  /** Subscribers that are actually paying — the ones whose money is at risk. */
  payingCount: number;
  trialCount: number;
  /** Monthly recurring revenue attributable to this plan. */
  mrr: number;
  studentsCovered: number;
}

export interface PlanSummary {
  total: number;
  active: number;
  archived: number;
  subscribers: number;
  unassignedTenants: number;
  mrr: number;
}

export interface PlanFilters {
  q?: string;
  status?: string;
  sort?: string;
}

/** True when the plan unlocks `page`, honouring the wildcard. */
export function planUnlocks(modules: string[], page: PageKey): boolean {
  return modules.includes(PLAN_MODULE_WILDCARD) || modules.includes(page);
}

/** How many pages the plan grants, resolving the wildcard to the real count. */
export function moduleCount(modules: string[]): number {
  return modules.includes(PLAN_MODULE_WILDCARD) ? ALL_PAGE_KEYS.length : modules.length;
}

/**
 * Human names for a plan's entitlements.
 *
 * A page key that is no longer in the catalogue still renders — as its raw key —
 * rather than vanishing, because a silently dropped entitlement is how a school
 * loses a module nobody meant to take away.
 */
export function moduleLabels(modules: string[]): string[] {
  if (modules.includes(PLAN_MODULE_WILDCARD)) return ['Every module'];
  return modules.map((key) => PAGE_LABELS[key as PageKey] ?? key);
}
