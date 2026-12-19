/** A class as the assign screens' filters offer it. */
export interface ClassOption {
  id: string;
  name: string;
  sections: { id: string; name: string }[];
}

/**
 * The class and section filters, one option per NAME.
 *
 * Keyed by name, not id: `students.class_name` and `students.section` are the
 * columns the roll is filtered on, so the filter has to carry the same thing
 * the query does.
 *
 * And deduplicated by that name, which is the half that is not obvious. A class
 * is unique within an academic year, not within a school, so a school with two
 * years holds two `classes` rows both called UKG. Listing both repeats a React
 * key and shows two options that filter identically. Their sections are merged,
 * since "UKG · A" means the same thing whichever row it came from.
 */
export function classOptionsByName(
  classRows: { id: string; name: string }[] | null,
  sectionRows: { name: string; class_id: string }[] | null,
): ClassOption[] {
  const byName = new Map<string, Set<string>>();
  for (const row of classRows ?? []) {
    const sections = byName.get(row.name) ?? new Set<string>();
    for (const section of sectionRows ?? []) {
      if (section.class_id === row.id) sections.add(section.name);
    }
    byName.set(row.name, sections);
  }

  return [...byName].map(([name, sections]) => ({
    id: name,
    name,
    sections: [...sections].map((section) => ({ id: section, name: section })),
  }));
}
