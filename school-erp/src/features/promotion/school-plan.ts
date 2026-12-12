/**
 * Whole-school promotion: which class each class moves into, and which section
 * each child sits in when they get there.
 *
 * Pure, and shared on purpose. The server tallies who is waiting with it and
 * the popup proposes the plan with it, so the two cannot disagree about what
 * "the same section" means. Names are compared the way the database compares
 * them (0022's scope trigger, 0625's `promote_school`): trimmed, case-folded.
 */

/** How a class or section name is compared. "" stands for "no section". */
export function nameKey(value: string | null | undefined): string {
  return (value ?? '').trim().toLowerCase();
}

/** One section of a class this year, and how many of its children are waiting. */
export interface WaitingSection {
  /** `nameKey` of the section — what the plan is keyed on. "" = no section. */
  key: string;
  /** As the school spelled it, or null for children with no section. */
  label: string | null;
  count: number;
}

/** One class this year, with everyone still waiting to move up. */
export interface WaitingClass {
  key: string;
  name: string;
  total: number;
  sections: WaitingSection[];
}

/** A class in the year being promoted into, and the sections it has. */
export interface TargetClass {
  name: string;
  sections: string[];
}

/**
 * Who is waiting, by class and section.
 *
 * Grouped on the compared form, so "A" and "a " are one section, and labelled
 * with the first spelling seen. Sections come back in name order with "no
 * section" last, because that is how a class register reads.
 */
export function tallyWaiting(
  rows: { class_name: string | null; section: string | null }[],
): WaitingClass[] {
  const classes = new Map<string, { name: string; sections: Map<string, WaitingSection> }>();

  for (const row of rows) {
    const classKey = nameKey(row.class_name);
    if (!classKey) continue;

    let entry = classes.get(classKey);
    if (!entry) {
      entry = { name: row.class_name!.trim(), sections: new Map() };
      classes.set(classKey, entry);
    }

    const sectionKey = nameKey(row.section);
    const section = entry.sections.get(sectionKey);
    if (section) section.count += 1;
    else
      entry.sections.set(sectionKey, {
        key: sectionKey,
        label: sectionKey ? row.section!.trim() : null,
        count: 1,
      });
  }

  return [...classes.entries()].map(([key, { name, sections }]) => {
    const list = [...sections.values()].sort((a, b) => {
      if (!a.key) return 1;
      if (!b.key) return -1;
      return a.key.localeCompare(b.key, undefined, { numeric: true });
    });
    return { key, name, total: list.reduce((sum, s) => sum + s.count, 0), sections: list };
  });
}

/**
 * Why a class was given the target it was.
 *
 *   next          the class above it this year, which exists next year too
 *   new-top       this year's top class, and next year has added one above it
 *   missing-next  the class above it is not set up next year
 *   top           this year's top class — nowhere to go (they leave or repeat)
 *   unlisted      children whose class name matches no class in this year's list
 */
export type TargetReason = 'next' | 'new-top' | 'missing-next' | 'top' | 'unlisted';

export interface TargetSuggestion {
  target: string | null;
  reason: TargetReason;
  /** For `missing-next`: the class that was looked for and not found. */
  expected?: string;
}

/**
 * The class a class moves into, by NAME rather than by position.
 *
 * Position alone breaks the year a school adds a class: put Pre-Nursery in
 * front of next year's list and every class would be promoted into the one it
 * is already in. So the class above this one THIS year is looked up by name in
 * next year's list, and a gap is reported rather than guessed across — two
 * classes quietly merged into one is not a plan anyone made.
 *
 * Position is only used when no name at all is shared between the two years,
 * which is a school that renamed every class and has nothing better to go on.
 */
export function suggestTarget(
  className: string,
  sourceNames: string[],
  targetNames: string[],
): TargetSuggestion {
  const key = nameKey(className);
  const findTarget = (name: string) => targetNames.find((t) => nameKey(t) === nameKey(name));

  const index = sourceNames.findIndex((name) => nameKey(name) === key);
  if (index < 0) return { target: null, reason: 'unlisted' };

  const namesShared = sourceNames.some((name) => findTarget(name) !== undefined);
  if (!namesShared) {
    const byPosition = targetNames[index + 1];
    return byPosition ? { target: byPosition, reason: 'next' } : { target: null, reason: 'top' };
  }

  const next = sourceNames[index + 1];
  if (next !== undefined) {
    const target = findTarget(next);
    return target
      ? { target, reason: 'next' }
      : { target: null, reason: 'missing-next', expected: next };
  }

  const self = targetNames.findIndex((name) => nameKey(name) === key);
  const above = self >= 0 ? targetNames[self + 1] : undefined;
  return above ? { target: above, reason: 'new-top' } : { target: null, reason: 'top' };
}

/**
 * How a section's children land in the target class.
 *
 *   same      the target class has the same section — they keep it
 *   moved     it does not; they go to the section the school picks (A by default)
 *   unseated  the target class has no sections at all — placed without one
 *   none      they had no section this year, and are left without one unless picked
 */
export type SectionMatch = 'same' | 'moved' | 'unseated' | 'none';

export function defaultSection(
  sectionKey: string,
  targetSections: string[],
): { target: string | null; match: SectionMatch } {
  if (!sectionKey) return { target: null, match: 'none' };
  if (targetSections.length === 0) return { target: null, match: 'unseated' };

  const same = targetSections.find((s) => nameKey(s) === sectionKey);
  if (same) return { target: same, match: 'same' };

  // The first section, in the school's own order — "A" for nearly everyone.
  return { target: targetSections[0]!, match: 'moved' };
}

/* -------------------------------------------------------------------------- */
/* Going back (0626)                                                          */
/* -------------------------------------------------------------------------- */

/** One row of the undo preview, as `preview_school_revert` returns it. */
export interface RevertGroupRow {
  class_name: string;
  section: string | null;
  from_session_id: string;
  from_class: string;
  from_section: string | null;
  ready: number;
  held: number;
}

/** Children in one section now, and the class and section they go back to. */
export interface RevertLine {
  section: string | null;
  fromClass: string;
  fromSection: string | null;
  fromSessionId: string;
  ready: number;
  held: number;
  /**
   * They go back to a different section letter than the one they sit in now —
   * the children 0625 folded from C into A, on their way back to C.
   */
  changesSection: boolean;
}

/** One class of the year being undone: everyone promoted into it. */
export interface RevertClass {
  key: string;
  name: string;
  ready: number;
  held: number;
  lines: RevertLine[];
  /** The classes they go back to — nearly always one. */
  backTo: string[];
}

/**
 * The undo preview, one entry per class the children are in NOW, in the
 * school's class order. A class whose name is not in that list goes last.
 */
export function groupRevert(rows: RevertGroupRow[], classOrder: string[]): RevertClass[] {
  const classes = new Map<string, RevertClass>();

  for (const row of rows) {
    const key = nameKey(row.class_name);
    if (!key) continue;

    let entry = classes.get(key);
    if (!entry) {
      entry = { key, name: row.class_name.trim(), ready: 0, held: 0, lines: [], backTo: [] };
      classes.set(key, entry);
    }

    entry.ready += row.ready;
    entry.held += row.held;
    if (!entry.backTo.some((name) => nameKey(name) === nameKey(row.from_class))) {
      entry.backTo.push(row.from_class);
    }
    entry.lines.push({
      section: row.section,
      fromClass: row.from_class,
      fromSection: row.from_section,
      fromSessionId: row.from_session_id,
      ready: row.ready,
      held: row.held,
      changesSection: nameKey(row.section) !== nameKey(row.from_section),
    });
  }

  const position = (name: string) => {
    const index = classOrder.findIndex((n) => nameKey(n) === nameKey(name));
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  const bySection = (a: string | null, b: string | null) => {
    if (!nameKey(a)) return nameKey(b) ? 1 : 0;
    if (!nameKey(b)) return -1;
    return nameKey(a).localeCompare(nameKey(b), undefined, { numeric: true });
  };

  return [...classes.values()]
    .map((entry) => ({
      ...entry,
      lines: entry.lines.sort(
        (a, b) =>
          bySection(a.section, b.section) ||
          a.fromClass.localeCompare(b.fromClass, undefined, { numeric: true }) ||
          bySection(a.fromSection, b.fromSection),
      ),
    }))
    .sort(
      (a, b) =>
        position(a.name) - position(b.name) ||
        a.name.localeCompare(b.name, undefined, { numeric: true }),
    );
}
