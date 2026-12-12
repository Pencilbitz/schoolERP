import 'server-only';

import type { createClient } from '@/lib/supabase/server';

/**
 * The class scope every Health tab shares.
 *
 * A nurse asking "who in 9-A is overdue for a booster" is asking the same
 * question on four of the six tabs, so the class rides in the URL and survives
 * a tab change (see `SCOPE_PARAMS`). Everything in this module is keyed to a
 * student, so the filter is one predicate applied to the resolved student
 * rather than six different `.eq()` calls against six different tables.
 */
export interface HealthScope {
  className: string | null;
  section: string | null;
}

export const EMPTY_SCOPE: HealthScope = { className: null, section: null };

export function isScoped(scope: HealthScope): boolean {
  return Boolean(scope.className || scope.section);
}

/** Does this student fall inside the reader's chosen class and section? */
export function inScope(
  student: { class_name?: string | null; section?: string | null } | undefined,
  scope: HealthScope,
): boolean {
  if (!isScoped(scope)) return true;
  if (!student) return false;
  if (scope.className && student.class_name !== scope.className) return false;
  if (scope.section && student.section !== scope.section) return false;
  return true;
}

/**
 * The same predicate for rows that carry a class name but no section.
 *
 * The report helpers in `queries.ts` resolve a student's class and stop there,
 * because a section has never been part of what they answer. Narrowing those to
 * a section would drop every row rather than filter them, so the section is
 * deliberately ignored here and the caption says so.
 */
export function inClassScope(className: string | null | undefined, scope: HealthScope): boolean {
  if (!scope.className) return true;
  return className === scope.className;
}

/**
 * A human phrase for the scope, meant to be dropped into a sentence: "…for the
 * whole school." or "…for Grade 3 — B." Not a heading, so it is not
 * title-cased, and the class name keeps whatever case the school gave it.
 */
export function describeScope(scope: HealthScope): string {
  if (!isScoped(scope)) return 'the whole school';
  return [scope.className, scope.section].filter(Boolean).join(' — ');
}

/**
 * The classes and sections that actually have students on the roll.
 *
 * Read off `students` rather than the `classes` master, because a filter
 * offering a class nobody is enrolled in is a filter that returns an empty
 * screen and tells the reader nothing about why.
 */
export async function getHealthScopeOptions(
  supabase: Awaited<ReturnType<typeof createClient>>,
  schoolId: string,
): Promise<{ classes: string[]; sectionsByClass: Record<string, string[]> }> {
  const { data } = await supabase
    .from('students')
    .select('class_name, section')
    .eq('school_id', schoolId)
    .eq('status', 'active');

  const sectionsByClass: Record<string, Set<string>> = {};
  for (const row of data ?? []) {
    if (!row.class_name) continue;
    const set = (sectionsByClass[row.class_name] ??= new Set());
    if (row.section) set.add(row.section);
  }

  const classes = Object.keys(sectionsByClass).sort((a, b) =>
    a.localeCompare(b, undefined, { numeric: true }),
  );

  return {
    classes,
    sectionsByClass: Object.fromEntries(
      classes.map((name) => [name, [...sectionsByClass[name]].sort((a, b) => a.localeCompare(b))]),
    ),
  };
}
