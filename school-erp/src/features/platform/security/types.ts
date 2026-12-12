/** Security shapes. Client-safe. Mirrors 0622 §4. */

export const API_SCOPES = [
  'students.read',
  'students.write',
  'staff.read',
  'attendance.read',
  'attendance.write',
  'fees.read',
  'fees.write',
  'exams.read',
  'reports.read',
] as const;
export type ApiScope = (typeof API_SCOPES)[number];

export const SCOPE_LABELS: Record<ApiScope, string> = {
  'students.read': 'Read students',
  'students.write': 'Write students',
  'staff.read': 'Read staff',
  'attendance.read': 'Read attendance',
  'attendance.write': 'Write attendance',
  'fees.read': 'Read fees',
  'fees.write': 'Write fees',
  'exams.read': 'Read exams',
  'reports.read': 'Read reports',
};

export interface ApiKey {
  id: string;
  name: string;
  keyPrefix: string;
  /** Null means platform-wide — it can reach every school. */
  schoolId: string | null;
  schoolName: string | null;
  scopes: string[];
  status: 'active' | 'revoked' | 'expired';
  expiresOn: string | null;
  lastUsedAt: string | null;
  rateLimit: number | null;
  revokedReason: string | null;
  createdAt: string;
  /** True once `expiresOn` has passed, whatever the stored status says. */
  lapsed: boolean;
  /** Never used, and old enough that it probably never will be. */
  unused: boolean;
}

export interface IpRule {
  id: string;
  kind: 'allow' | 'deny';
  cidr: string;
  note: string;
  isActive: boolean;
  createdAt: string;
}

export interface SecretRotation {
  id: string;
  secretKey: string;
  label: string;
  rotatedOn: string | null;
  intervalDays: number | null;
  note: string | null;
  /** Days since it was last changed; null when it never has been. */
  ageDays: number | null;
  /** Past its interval — or never rotated at all. */
  overdue: boolean;
}

/**
 * A key that has never been used in 30 days is almost certainly a key somebody
 * created, failed to wire up, and forgot — which is a live credential nobody
 * is watching. Surfaced rather than left to be noticed.
 */
export const UNUSED_AFTER_DAYS = 30;

/**
 * The security posture, as a short list of sentences.
 *
 * Deliberately NOT a score out of ten. A number invites somebody to optimise
 * it; a list of specific things names what to actually do, and goes empty when
 * there is nothing.
 */
export function securityConcerns(
  keys: ApiKey[],
  rules: IpRule[],
  secrets: SecretRotation[],
): string[] {
  const out: string[] = [];

  const platformWide = keys.filter((k) => k.status === 'active' && !k.schoolId);
  if (platformWide.length > 0) {
    out.push(
      `${platformWide.length} active key${platformWide.length === 1 ? '' : 's'} can reach every school. Scope a key to one school unless it genuinely needs the estate.`,
    );
  }

  const neverExpire = keys.filter((k) => k.status === 'active' && !k.expiresOn);
  if (neverExpire.length > 0) {
    out.push(
      `${neverExpire.length} active key${neverExpire.length === 1 ? ' has' : 's have'} no expiry, so ${neverExpire.length === 1 ? 'it' : 'they'} will outlive whoever made ${neverExpire.length === 1 ? 'it' : 'them'}.`,
    );
  }

  const unused = keys.filter((k) => k.status === 'active' && k.unused);
  if (unused.length > 0) {
    out.push(
      `${unused.length} key${unused.length === 1 ? '' : 's'} issued over ${UNUSED_AFTER_DAYS} days ago ${unused.length === 1 ? 'has' : 'have'} never been used — a live credential nobody is watching.`,
    );
  }

  const lapsed = keys.filter((k) => k.status === 'active' && k.lapsed);
  if (lapsed.length > 0) {
    out.push(
      `${lapsed.length} key${lapsed.length === 1 ? ' is' : 's are'} past ${lapsed.length === 1 ? 'its' : 'their'} expiry date but still marked active.`,
    );
  }

  const overdue = secrets.filter((s) => s.overdue);
  if (overdue.length > 0) {
    out.push(
      `${overdue.length} secret${overdue.length === 1 ? ' is' : 's are'} past the rotation interval: ${overdue.map((s) => s.label).join(', ')}.`,
    );
  }

  if (rules.some((r) => r.kind === 'allow' && r.isActive)) {
    out.push(
      'An allow list is active, so any address not on it is refused. Check your own before relying on it.',
    );
  }

  return out;
}
