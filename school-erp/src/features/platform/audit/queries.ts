import 'server-only';

import { cache } from 'react';

import { likeOperand } from '@/lib/db/filter-text';
import { createAdminClient } from '@/lib/supabase/server';
import type { AuditAction, AuditChanges } from '@/types/database';

/**
 * The platform's view of what happened, across every school at once.
 *
 * ── Why this is not the tenant's audit screen with a filter removed ─────────
 * A school's audit answers "who in this building changed that". The platform's
 * answers a different question, and it is the one that matters after 0146: the
 * console can now reach into any tenant and change its API credentials, its
 * subscription and its lifecycle. Those actions land in the tenant's own book,
 * correctly — but no tenant can see the SHAPE of them, because each school only
 * ever sees its own row. "One operator touched thirty schools' payment keys in
 * four minutes" is invisible from inside any single school.
 *
 * So this reads across schools and, by default, shows only what an operator did.
 *
 * ── Why the service role ────────────────────────────────────────────────────
 * Same boundary as every other console query module: cross-tenant reads are the
 * console's reason to exist, and `requireModule('audit', 'view')` has already
 * run on the route. Nothing here re-checks, because it cannot see who is asking.
 *
 * ── What this is NOT ────────────────────────────────────────────────────────
 * The hash-chained, append-only, rollback-capable audit in
 * docs/architecture/super-admin/10-audit-logs.md. This reads the audit trail the
 * product already keeps. Tamper-evidence and rollback need their own schema and
 * are not pretended at here — the screen says so rather than implying it.
 */

export type ActorScope = 'operators' | 'everyone';

export interface AuditFilters {
  q?: string;
  /**
   * Narrowed to the enum before it reaches the query.
   *
   * It arrives from a URL, where it is any string a user can type. Handing that
   * straight to `.eq('action', …)` typechecks only because the column is a
   * union — an unknown value would simply match nothing, and the screen would
   * show an empty table with a filter chip claiming otherwise.
   */
  action?: AuditAction;
  schoolId?: string;
  actorScope?: ActorScope;
  /** Days back from now. Defaults to 30; the table is append-only and grows. */
  days?: number;
}

export interface PlatformAuditEntry {
  id: string;
  createdAt: string;
  schoolId: string;
  schoolName: string;
  schoolCode: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  action: AuditAction;
  entityType: string;
  entityLabel: string | null;
  summary: string | null;
  changes: AuditChanges;
  ip: string | null;
  /** True when the actor is a platform operator reaching into this school. */
  byPlatform: boolean;
}

const DEFAULT_DAYS = 30;
const MAX_ROWS = 500;

function since(days: number): string {
  const from = new Date();
  from.setDate(from.getDate() - days);
  return from.toISOString();
}

export const listPlatformAudit = cache(
  async (filters: AuditFilters = {}): Promise<PlatformAuditEntry[]> => {
    const supabase = createAdminClient();
    const days = filters.days ?? DEFAULT_DAYS;

    let query = supabase
      .from('audit_logs')
      .select(
        'id, created_at, school_id, actor_id, actor_name, actor_role, action, entity_type, entity_label, summary, changes, ip_address',
      )
      .gte('created_at', since(days))
      .order('created_at', { ascending: false })
      .limit(MAX_ROWS);

    if (filters.schoolId) query = query.eq('school_id', filters.schoolId);
    if (filters.action) query = query.eq('action', filters.action);

    // The default. An operator opening this screen is asking what the PLATFORM
    // did, not scrolling ten thousand rows of ordinary school bookkeeping.
    if ((filters.actorScope ?? 'operators') === 'operators') {
      query = query.eq('actor_role', 'super_admin');
    }

    if (filters.q) {
      const term = likeOperand(filters.q);
      query = query.or(
        `summary.ilike.${term},entity_label.ilike.${term},actor_name.ilike.${term},entity_type.ilike.${term}`,
      );
    }

    const [{ data: rows }, { data: schools }] = await Promise.all([
      query,
      supabase.from('schools').select('id, name, code'),
    ]);

    const byId = new Map((schools ?? []).map((s) => [s.id, s]));

    return (rows ?? []).map((row): PlatformAuditEntry => {
      const school = byId.get(row.school_id);
      return {
        id: row.id,
        createdAt: row.created_at,
        schoolId: row.school_id,
        schoolName: school?.name ?? 'Unknown school',
        schoolCode: school?.code ?? '—',
        actorId: row.actor_id,
        actorName: row.actor_name,
        actorRole: row.actor_role,
        action: row.action,
        entityType: row.entity_type,
        entityLabel: row.entity_label,
        summary: row.summary,
        changes: (row.changes ?? {}) as AuditChanges,
        ip: row.ip_address,
        byPlatform: row.actor_role === 'super_admin',
      };
    });
  },
);

export interface AuditSummary {
  total: number;
  byPlatform: number;
  schoolsTouched: number;
  /** Credential and money changes — the entries worth looking at first. */
  sensitive: number;
  actions: { value: string; label: string; count: number }[];
  schools: { value: string; label: string; count: number }[];
}

/**
 * The entity types where a wrong change costs real money or leaks a secret.
 *
 * Named explicitly rather than inferred: `severity` lives in the application's
 * audit registry, not in the row, so the database cannot tell us which of these
 * matter. A short honest list beats a clever guess.
 */
const SENSITIVE_ENTITIES = new Set([
  'school_integration',
  'payment_gateway',
  'school_subscriptions',
  'schools',
  'profiles',
  'roles',
  'role_permissions',
]);

export function summariseAudit(entries: PlatformAuditEntry[]): AuditSummary {
  const actions = new Map<string, number>();
  const schools = new Map<string, { label: string; count: number }>();

  for (const entry of entries) {
    actions.set(entry.action, (actions.get(entry.action) ?? 0) + 1);
    const existing = schools.get(entry.schoolId);
    if (existing) existing.count += 1;
    else schools.set(entry.schoolId, { label: entry.schoolName, count: 1 });
  }

  return {
    total: entries.length,
    byPlatform: entries.filter((e) => e.byPlatform).length,
    schoolsTouched: schools.size,
    sensitive: entries.filter((e) => SENSITIVE_ENTITIES.has(e.entityType)).length,
    actions: [...actions.entries()]
      .map(([value, count]) => ({ value, label: value.replace(/_/g, ' '), count }))
      .sort((a, b) => b.count - a.count),
    schools: [...schools.entries()]
      .map(([value, meta]) => ({ value, label: meta.label, count: meta.count }))
      .sort((a, b) => b.count - a.count),
  };
}

/** Whether this deployment has hit the row cap, so the screen can say so. */
export const AUDIT_ROW_CAP = MAX_ROWS;
export const AUDIT_DEFAULT_DAYS = DEFAULT_DAYS;

/** The actions the audit trail can hold, for validating a filter off a URL. */
export const AUDIT_ACTIONS: readonly AuditAction[] = [
  'create',
  'update',
  'delete',
  'restore',
  'approve',
  'reject',
  'submit',
  'lock',
  'unlock',
  'publish',
  'unpublish',
] as const;

/** Null for anything that is not one of them, so a bad chip cannot lie. */
export function parseAuditAction(value: string | undefined): AuditAction | undefined {
  return value && (AUDIT_ACTIONS as readonly string[]).includes(value)
    ? (value as AuditAction)
    : undefined;
}
