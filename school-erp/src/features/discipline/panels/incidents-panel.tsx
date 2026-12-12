import { IncidentFilters } from '@/features/discipline/incident-filters';
import { IncidentManager } from '@/features/discipline/incident-manager';
import { queryFilterOptions, queryIncidentListRows } from '@/features/discipline/queries';
import type { IncidentFilterParams } from '@/features/discipline/queries';
import { createClient } from '@/lib/supabase/server';

/** The statuses an incident passes through before anybody has finished with it. */
export const REVIEW_STATUSES = ['submitted', 'under_review', 'pending_approval'] as const;

/**
 * The register, and the review queue, which are the same table twice.
 *
 * They were two near-identical 130-line pages whose only real difference was a
 * one-line status filter. `mode` is that line: `register` shows everything the
 * filters allow, `queue` narrows to the three statuses that mean somebody still
 * has to do something — unless the reader has picked a status themselves, in
 * which case their choice wins over the queue's default.
 */
export async function IncidentsPanel({
  schoolId,
  filters,
  mode,
  canEdit,
  canExport,
  schoolName,
}: {
  schoolId: string;
  filters: IncidentFilterParams;
  mode: 'register' | 'queue';
  canEdit: boolean;
  canExport: boolean;
  schoolName: string;
}) {
  const supabase = await createClient();

  const [rows, options] = await Promise.all([
    queryIncidentListRows(supabase, schoolId, filters),
    queryFilterOptions(supabase, schoolId),
  ]);

  const incidents =
    mode === 'queue' && !filters.status
      ? rows.filter((row) => (REVIEW_STATUSES as readonly string[]).includes(row.status))
      : rows;

  const queue = mode === 'queue';

  return (
    <div className="space-y-4">
      <IncidentFilters
        classes={options.classes}
        incidentTypes={options.incidentTypes}
        status={filters.status ?? null}
        severity={filters.severity ?? null}
        typeId={filters.typeId ?? null}
        className={filters.className ?? null}
        section={filters.section ?? null}
        from={filters.from ?? null}
        to={filters.to ?? null}
      />

      <IncidentManager
        incidents={incidents}
        canEdit={canEdit}
        canExport={canExport}
        schoolName={schoolName}
        title={queue ? 'Discipline — Review & Action Queue' : 'Discipline — Incident Register'}
        subtitle={describe(filters, incidents.length, queue)}
        filenameBase={queue ? 'discipline-review-queue' : 'discipline-incidents'}
        caveats={
          queue && !filters.status
            ? [
                'Only incidents that are submitted, under review, or awaiting approval. Closed incidents and those with an action already recorded are in the Incidents tab.',
                'The export is the rows on screen, including the 500-incident page cap.',
              ]
            : ['The export is the rows on screen, including the 500-incident page cap.']
        }
      />
    </div>
  );
}

/** The filter set as a sentence, so the exported file says what it is. */
function describe(filters: IncidentFilterParams, count: number, queue: boolean): string {
  const parts: string[] = [`${count} incident(s)`];
  if (queue && !filters.status) parts.push('awaiting review or approval');
  if (filters.className) parts.push(`class ${filters.className}${filters.section ? `-${filters.section}` : ''}`);
  else if (filters.section) parts.push(`section ${filters.section}`);
  if (filters.severity) parts.push(`${filters.severity} severity`);
  if (filters.from && filters.to) parts.push(`${filters.from} to ${filters.to}`);
  else if (filters.from) parts.push(`from ${filters.from}`);
  else if (filters.to) parts.push(`up to ${filters.to}`);
  return parts.join('  ·  ');
}
