import 'server-only';

import { cache } from 'react';

import { likeOperand } from '@/lib/db/filter-text';
import { createAdminClient } from '@/lib/supabase/server';
import type { AppErrorSource, Json } from '@/types/database';

/**
 * What broke, for whom, and whether it is one school or all of them — 0345.
 *
 * ── Why the service role ────────────────────────────────────────────────────
 * Same boundary as `features/platform/audit/queries.ts`: reading across every
 * tenant at once is the console's reason to exist, and `requireModule` has
 * already run on the route. `app_errors` also carries the strictest read policy
 * in the database (operators only) precisely because a stack trace quotes row
 * data — a missing student's name ends up in the message.
 *
 * ── Why grouping happens here and not in SQL ────────────────────────────────
 * The table stores one row per occurrence, so `signature` groups are folded in
 * TypeScript over a capped, already-filtered window. That keeps the affected
 * SCHOOL and USER counts exact — the numbers that answer "is this everybody or
 * is this one tenant", which is the first question worth asking and the one a
 * write-time counter would have destroyed.
 */

export const ERROR_DEFAULT_DAYS = 7;
export const ERROR_ROW_CAP = 2000;

export interface ErrorFilters {
  q?: string;
  schoolId?: string;
  source?: AppErrorSource;
  /** Days back from now. */
  days?: number;
}

export interface ErrorOccurrence {
  id: string;
  createdAt: string;
  lastSeenAt: string;
  repeatCount: number;
  schoolId: string | null;
  schoolName: string;
  schoolCode: string;
  actorId: string | null;
  actorName: string | null;
  actorRole: string | null;
  source: AppErrorSource;
  route: string;
  url: string | null;
  digest: string | null;
  message: string;
  stack: string | null;
  context: Record<string, Json | undefined>;
  userAgent: string | null;
  /** route + message with ids masked. The grouping key, computed in the database. */
  signature: string;
}

export interface ErrorGroup {
  signature: string;
  /** The most recent occurrence — its message and stack represent the group. */
  latest: ErrorOccurrence;
  route: string;
  source: AppErrorSource;
  /**
   * WHERE in the product it happened. See `boundaryOf` — stamped by the
   * reporter where there was one, derived for a server action, and null for a
   * row from before its boundary existed.
   *
   * Taken from `latest` like `route` and `source` are, and safe to: the group
   * key is route + message, and one route belongs to one surface.
   */
  boundary: string | null;
  /** Occurrences, counting the folded repeats. */
  occurrences: number;
  /** Distinct rows, i.e. separate reports rather than one loop. */
  reports: number;
  firstSeenAt: string;
  lastSeenAt: string;
  schools: { id: string | null; name: string; code: string; count: number }[];
  /** Distinct signed-in users who met it. Signed-out browsers are not counted. */
  affectedUsers: number;
  /** True when nobody signed in met it — a login or public-page failure. */
  anonymousOnly: boolean;
}

/**
 * Which surface a row came from.
 *
 * An error BOUNDARY stamps `context.boundary` itself. A server action does not:
 * `reportActionFailure` records `page`, `action`, `table` and the Postgres
 * code, and never a boundary — so the largest and newest bucket in this table
 * (65 of 116 rows when the Surface filter was built, the newest a day old) had
 * no surface at all, and the one control meant to make failures easy to find
 * could not reach them.
 *
 * Derived here instead of stored, for two reasons. It is derivABLE with
 * certainty — `source: 'server'` has exactly ONE writer in the codebase, which
 * is `reportActionFailure` — so there is nothing to guess. And deriving covers
 * the rows already in the table, where stamping it at the write site would
 * have left every historical failure surfaceless until it happened again.
 *
 * Note what is deliberately NOT derived: the historical `'root'` rows. They sit
 * on `/parent/documents`, `/academics/calendar`, `/chat` — dashboard and portal
 * routes that reported as `root` because their own boundary did not exist yet.
 * Re-labelling those from the route would be inventing a history this log did
 * not record, and they are left as they were written.
 */
function boundaryOf(row: { source: AppErrorSource; context: Record<string, Json | undefined> }): string | null {
  const stamped = row.context.boundary;
  if (typeof stamped === 'string' && stamped) return stamped;
  return row.source === 'server' ? 'action' : null;
}

function since(days: number): string {
  const from = new Date();
  from.setDate(from.getDate() - days);
  return from.toISOString();
}

export const listAppErrors = cache(
  async (filters: ErrorFilters = {}): Promise<ErrorOccurrence[]> => {
    const supabase = createAdminClient();
    const days = filters.days ?? ERROR_DEFAULT_DAYS;

    let query = supabase
      .from('app_errors')
      .select(
        'id, created_at, last_seen_at, repeat_count, school_id, actor_id, actor_name, actor_role, source, route, url, digest, message, stack, context, user_agent, signature',
      )
      .gte('created_at', since(days))
      .order('last_seen_at', { ascending: false })
      .limit(ERROR_ROW_CAP);

    if (filters.schoolId) query = query.eq('school_id', filters.schoolId);
    if (filters.source) query = query.eq('source', filters.source);

    if (filters.q) {
      const term = likeOperand(filters.q);
      query = query.or(`message.ilike.${term},route.ilike.${term},digest.ilike.${term}`);
    }

    const [{ data: rows }, { data: schools }] = await Promise.all([
      query,
      supabase.from('schools').select('id, name, code'),
    ]);

    const byId = new Map((schools ?? []).map((s) => [s.id, s]));

    return (rows ?? []).map((row): ErrorOccurrence => {
      const school = row.school_id ? byId.get(row.school_id) : undefined;
      return {
        id: row.id,
        createdAt: row.created_at,
        lastSeenAt: row.last_seen_at,
        repeatCount: row.repeat_count,
        schoolId: row.school_id,
        // A null school is not an unknown one. It means the browser had no
        // session — the login page, a public admission link, an expired token —
        // and that is a category, not a gap in the data.
        schoolName: row.school_id ? (school?.name ?? 'Unknown school') : 'Signed out',
        schoolCode: row.school_id ? (school?.code ?? '—') : '—',
        actorId: row.actor_id,
        actorName: row.actor_name,
        actorRole: row.actor_role,
        source: row.source,
        route: row.route,
        url: row.url,
        digest: row.digest,
        message: row.message,
        stack: row.stack,
        context: (row.context ?? {}) as Record<string, Json | undefined>,
        userAgent: row.user_agent,
        signature: row.signature,
      };
    });
  },
);

/**
 * Fold occurrences into one row per defect, most frequent first.
 *
 * Sorted by occurrence count rather than recency on purpose: this screen is
 * read to decide what to fix next, and the newest error is very often the least
 * important one.
 */
export function groupAppErrors(rows: ErrorOccurrence[]): ErrorGroup[] {
  const groups = new Map<string, ErrorGroup>();

  for (const row of rows) {
    const existing = groups.get(row.signature);

    if (!existing) {
      groups.set(row.signature, {
        signature: row.signature,
        latest: row,
        route: row.route,
        source: row.source,
        boundary: boundaryOf(row),
        occurrences: row.repeatCount,
        reports: 1,
        firstSeenAt: row.createdAt,
        lastSeenAt: row.lastSeenAt,
        schools: [
          { id: row.schoolId, name: row.schoolName, code: row.schoolCode, count: 1 },
        ],
        affectedUsers: row.actorId ? 1 : 0,
        anonymousOnly: !row.actorId,
      });
      continue;
    }

    existing.occurrences += row.repeatCount;
    existing.reports += 1;
    // Rows arrive newest-first, so the first one seen is already the latest.
    if (row.createdAt < existing.firstSeenAt) existing.firstSeenAt = row.createdAt;
    if (row.lastSeenAt > existing.lastSeenAt) existing.lastSeenAt = row.lastSeenAt;

    const school = existing.schools.find((s) => s.id === row.schoolId);
    if (school) school.count += 1;
    else existing.schools.push({ id: row.schoolId, name: row.schoolName, code: row.schoolCode, count: 1 });

    if (row.actorId) existing.anonymousOnly = false;
  }

  // Distinct users needs the whole set, so it is counted in a second pass
  // rather than incremented — the same person hitting a bug twice is one
  // affected user, and "how many people is this reaching" is the number the
  // support decision turns on.
  const usersBySignature = new Map<string, Set<string>>();
  for (const row of rows) {
    if (!row.actorId) continue;
    const set = usersBySignature.get(row.signature) ?? new Set<string>();
    set.add(row.actorId);
    usersBySignature.set(row.signature, set);
  }

  for (const group of groups.values()) {
    group.affectedUsers = usersBySignature.get(group.signature)?.size ?? 0;
    group.schools.sort((a, b) => b.count - a.count);
  }

  return [...groups.values()].sort(
    (a, b) => b.occurrences - a.occurrences || b.lastSeenAt.localeCompare(a.lastSeenAt),
  );
}

export interface ErrorSummary {
  /** Occurrences from a browser with no session — see the note below. */
  signedOut: number;
  total: number;
  groups: number;
  schoolsAffected: number;
  usersAffected: number;
  /** Groups seen in more than one school — a deployment problem, not a tenant one. */
  crossTenant: number;
  schools: { value: string; label: string; count: number }[];
}

export function summariseAppErrors(groups: ErrorGroup[]): ErrorSummary {
  const schools = new Map<string, { label: string; count: number }>();
  let total = 0;

  for (const group of groups) {
    total += group.occurrences;
    for (const school of group.schools) {
      if (!school.id) continue;
      const existing = schools.get(school.id);
      if (existing) existing.count += school.count;
      else schools.set(school.id, { label: school.name, count: school.count });
    }
  }

  return {
    total,
    groups: groups.length,
    schoolsAffected: schools.size,
    // Occurrences with no session behind them. Worth its own number: these are
    // the failures on the way IN — a login page, a public admission form, a
    // payment link — and before 0345 they were the ones nothing could record,
    // because there was no school to attribute them to.
    signedOut: groups.reduce(
      (sum, g) => sum + g.schools.filter((s) => s.id === null).reduce((n, s) => n + s.count, 0),
      0,
    ),
    // A SUM of per-group distinct users, not a platform-wide unique count: one
    // person meeting three different bugs counts three times. The tile says
    // "people hit" for that reason — it measures reach, not headcount.
    usersAffected: groups.reduce((sum, g) => sum + g.affectedUsers, 0),
    crossTenant: groups.filter(
      (g) => g.schools.filter((s) => s.id !== null).length > 1,
    ).length,
    schools: [...schools.entries()]
      .map(([value, meta]) => ({ value, label: meta.label, count: meta.count }))
      .sort((a, b) => b.count - a.count),
  };
}
