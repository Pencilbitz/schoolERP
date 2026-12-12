import type { FamilyRelation } from '@/types/database';

/**
 * One proposed-or-answered family match, whichever end of the school it came
 * from.
 *
 * ── Why an applicant and a student share one row type ─────────────────────
 * They are two joins against different tables, but the registrar's job with
 * both is identical: read who the system thinks this is, read why it thinks so,
 * answer yes or no. One row type means one table, one selection model and one
 * pair of bulk actions rather than two of each, drifting apart by the third
 * change.
 *
 * The board never branches on where a row came from. What differs — the noun
 * for the left-hand column, the link it points at — arrives as `SubjectWords`,
 * so the difference lives in two strings rather than in the code.
 */

export type FamilyKind = 'sibling' | 'staff_child';

export interface FamilyCandidate {
  /** `kind:subjectId:targetId` — stable across reloads, unique on the page. */
  key: string;
  kind: FamilyKind;
  /** The applicant, or the enrolled student, the row is about. */
  subjectId: string;
  subjectName: string;
  subjectDetail: string | null;
  subjectRef: string | null;

  /** The enrolled sibling, or the member of staff. */
  targetId: string;
  targetName: string;
  targetDetail: string | null;
  targetRef: string | null;

  /** Absent when a person linked somebody the matcher never proposed. */
  matchedOn: string[] | null;
  confidence: 'strong' | 'possible' | null;
  relation: FamilyRelation | null;

  /** Null while nobody has answered. */
  decision: 'confirmed' | 'rejected' | null;
  decidedAt: string | null;
  /**
   * Whether the matcher still proposes this pair. A confirmed link whose match
   * has gone is not wrong — it is a decision about a record that has since been
   * edited, and the board says so rather than hiding it.
   */
  stillMatched: boolean;
}

export interface FamilyBoardData {
  siblings: FamilyCandidate[];
  staffChildren: FamilyCandidate[];
  /** Both switches, so a screen can explain an empty board honestly. */
  siblingsEnabled: boolean;
  staffChildrenEnabled: boolean;
  /**
   * How many rows each list left behind at the cap, per kind.
   *
   * A school of two thousand children can produce twenty thousand guesses —
   * ten per child, and the matcher is capped there for its own reasons. Loading
   * all of them to draw twenty-five is a slow page and, worse, a page whose
   * "Confirm all strong matches" quietly means "the strong ones we happened to
   * fetch". So the read is bounded, strong matches are fetched first, and what
   * was dropped is COUNTED and said out loud. A silent truncation reads as
   * "that is all of them", which is the one thing it is not.
   */
  dropped: { sibling: number; staff_child: number };
}

export const EMPTY_BOARD: FamilyBoardData = {
  siblings: [],
  staffChildren: [],
  siblingsEnabled: false,
  staffChildrenEnabled: false,
  dropped: { sibling: 0, staff_child: 0 },
};

/**
 * How many guesses one board will load per kind.
 *
 * Chosen so the page stays a worklist rather than a data dump: nobody clears
 * five hundred rows in a sitting, and a school that has that many is telling
 * you its parent names are too common to match on — which is a thing to fix in
 * the records, not to scroll past.
 */
export const BOARD_ROW_CAP = 500;

/** What the left-hand column is called, and where its name links to. */
export interface SubjectWords {
  /** Column header — "Applicant", "Student". */
  column: string;
  href: (id: string) => string;
}

/** Undecided first, then strong before possible. */
export function byUrgency(a: FamilyCandidate, b: FamilyCandidate): number {
  const rank = (row: FamilyCandidate) =>
    (row.decision ? 2 : 0) + (row.confidence === 'strong' ? 0 : 1);
  return rank(a) - rank(b) || a.subjectName.localeCompare(b.subjectName);
}

export function personName(first: string | null, last: string | null): string {
  return [first, last].filter(Boolean).join(' ').trim();
}
