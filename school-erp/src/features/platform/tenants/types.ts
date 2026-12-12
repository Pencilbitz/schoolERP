/**
 * Tenant shapes shared by the console's server queries and its client tables.
 *
 * Client-safe: no server-only imports, so a table component can type its rows
 * without dragging the admin Supabase client into the browser bundle.
 */

export type TenantStatus =
  | 'trial'
  | 'active'
  | 'past_due'
  | 'suspended'
  | 'expired'
  | 'cancelled'
  | 'pending_delete'
  | 'archived';

export const TENANT_STATUSES: readonly TenantStatus[] = [
  'trial',
  'active',
  'past_due',
  'suspended',
  'expired',
  'cancelled',
] as const;

export interface TenantUsage {
  storageMb: number;
  smsCount: number;
  emailCount: number;
  pushCount: number;
}

export interface TenantQuota {
  maxStudents: number | null;
  maxStaff: number | null;
  storageQuotaMb: number;
  smsQuota: number;
  emailQuota: number;
}

export interface TenantRow {
  id: string;
  name: string;
  code: string;
  board: string | null;
  subdomain: string | null;
  logoUrl: string | null;
  isActive: boolean;
  status: TenantStatus;
  createdAt: string;

  /** Plan and commercial state. Null when the tenant has no subscription row. */
  planName: string | null;
  planCode: string | null;
  billingCycle: 'monthly' | 'yearly' | null;
  /** Normalised to a monthly figure, so tenants on different cycles compare. */
  mrr: number;
  subscriptionAmount: number;
  trialEndsOn: string | null;
  renewsOn: string | null;

  studentCount: number;
  staffCount: number;
  userCount: number;
  usage: TenantUsage;
  quota: TenantQuota | null;
}

export interface TenantSummary {
  total: number;
  active: number;
  trial: number;
  pastDue: number;
  suspended: number;
  mrr: number;
  students: number;
  staff: number;
  users: number;
  storageMb: number;
}

export interface TenantFilters {
  q?: string;
  status?: string;
  plan?: string;
  board?: string;
  sort?: string;
}

/** Headroom against a quota, as a percentage. Null means unlimited. */
export function quotaPercent(used: number, limit: number | null | undefined): number | null {
  if (limit === null || limit === undefined || limit <= 0) return null;
  return Math.min(999, Math.round((used / limit) * 100));
}
