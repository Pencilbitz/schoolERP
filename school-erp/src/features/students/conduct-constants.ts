import type { IncidentCategory, IncidentSeverity } from '@/types/database';

/**
 * The conduct register's labels, in a module with NO 'use client'.
 *
 * ── Why they are not in `conduct-panel.tsx` any more ────────────────────────
 * They were, and it silently broke the server-rendered conduct register. A
 * server component importing a value from a 'use client' module does not get
 * the value: Next replaces that module with a client-reference proxy, so
 * non-component exports read as `undefined`. Two symptoms, one cause:
 *
 *   - `INCIDENT_CATEGORIES[row.category]` rendered the literal text
 *     "undefined" beside every incident.
 *   - `params.severity in SEVERITIES` was false for every value, so the
 *     severity filter silently matched nothing and the register returned
 *     unfiltered rows while showing "Serious" selected in the dropdown.
 *
 * The second is the dangerous one. A filter that quietly does nothing on a
 * conduct register is worse than a filter that errors: somebody narrows to
 * "serious", reads a list that is not narrowed, and concludes the school has
 * more serious incidents than it does — or, filtering the other way, misses
 * the one they were looking for.
 *
 * Neither is visible to `tsc` — the types are perfectly correct — and G2.3
 * does not catch it either, because it looks for icons passed as PROPS to
 * client components, not for plain objects read across the boundary. It is the
 * same family as the trap documented in `src/components/icons.ts`.
 *
 * The rule: anything a server component reads lives in a module without the
 * directive. Client components import from here too, which costs nothing.
 */
export const INCIDENT_CATEGORIES: Record<IncidentCategory, string> = {
  discipline: 'Discipline',
  bullying: 'Bullying',
  property: 'Property or damage',
  attendance: 'Attendance',
  uniform: 'Uniform',
  academic: 'Academic',
  safety: 'Safety',
  commendation: 'Commendation',
  injury: 'Injury',
  illness: 'Illness',
  other: 'Other',
};

export const SEVERITIES: Record<IncidentSeverity, string> = {
  minor: 'Minor',
  major: 'Major',
  serious: 'Serious',
};
