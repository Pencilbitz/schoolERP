import type { Metadata } from 'next';

import { requirePage } from '@/lib/auth/session';
import {
  auditActors,
  auditDigest,
  AUDIT_EXPORT_LIMIT,
  auditEntityTypes,
  listActivityLogs,
  listAuditLogs,
  listLoginHistory,
} from '@/features/audit/queries';
import { AuditWorkspace } from './audit-workspace';
import { ALL, auditFiltersFrom, parseAuditQuery } from './query';

export const metadata: Metadata = { title: 'Audit & activity' };

/** The window the two client-filtered tabs hold. Deep enough to be worth
    searching, small enough to ship in one payload. */
const RECENT_WINDOW = 250;

export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  await requirePage('audit_logs');
  const params = await searchParams;

  const flat: Record<string, string | undefined> = {};
  for (const [key, value] of Object.entries(params)) {
    flat[key] = Array.isArray(value) ? value[0] : value;
  }

  const query = parseAuditQuery(flat);
  const initialTab = flat.tab === 'activity' || flat.tab === 'signins' ? flat.tab : 'changes';

  /**
   * Four of the six queries do not depend on anything, so they leave now.
   *
   * The audit pair does depend on one of them — a MODULE filter is expanded
   * into the entity types actually present in this trail, which only
   * `auditEntityTypes()` knows. That costs a second wave, and only when a
   * module is chosen: with no module filter (the normal case) `entityTypes`
   * is never awaited before the filters are built, so all six go out together.
   */
  const typesPromise = auditEntityTypes();
  const actorsPromise = auditActors();
  const activityPromise = listActivityLogs(1, RECENT_WINDOW);
  const loginsPromise = listLoginHistory(undefined, RECENT_WINDOW);

  // `auditFiltersFrom` only reads the type list to expand a MODULE, so it is
  // awaited only when there is a module to expand — which keeps the normal case
  // to a single wave of six.
  const filters = auditFiltersFrom(query, query.module === ALL ? [] : await typesPromise);

  const [audit, digest, entityTypes, actors, activity, logins] = await Promise.all([
    listAuditLogs(filters),
    auditDigest(filters),
    typesPromise,
    actorsPromise,
    activityPromise,
    loginsPromise,
  ]);

  return (
    <AuditWorkspace
      audit={audit}
      digest={digest}
      digestCapped={digest.length >= AUDIT_EXPORT_LIMIT}
      activity={activity.rows}
      logins={logins}
      entityTypes={entityTypes}
      actors={actors}
      query={query}
      filters={filters}
      initialTab={initialTab}
    />
  );
}
