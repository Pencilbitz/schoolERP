/**
 * The boards a school can be affiliated to.
 *
 * A list rather than a free-text box, for the same reason `class-levels.ts` is
 * a list: "CBSE", "C.B.S.E.", "Cbse" and "Central Board of Secondary Education"
 * are one affiliation, and a school that typed all four over three years has
 * four of them — in the letterhead, in the platform console's board filter, and
 * in the tabs the Classes screen builds from the set.
 *
 * The catalogue is not a closed world. A school affiliated to something not on
 * it types the name once and it joins the school's own set; what the list buys
 * is that the common ninety-five percent are spelled the same way everywhere.
 *
 * Client-safe: no `server-only`, no Supabase. The picker is a client component.
 */

export interface BoardOption {
  /** The value stored in `schools.boards` and `classes.board`. */
  value: string;
  /** Expanded, for the line under the name in the picker. */
  description: string;
}

export const BOARD_OPTIONS: readonly BoardOption[] = [
  { value: 'CBSE', description: 'Central Board of Secondary Education' },
  { value: 'ICSE', description: 'Indian Certificate of Secondary Education (Class X)' },
  { value: 'ISC', description: 'Indian School Certificate (Class XII)' },
  { value: 'State Board', description: 'The board of the state the school is in' },
  { value: 'IB', description: 'International Baccalaureate' },
  { value: 'IGCSE', description: 'Cambridge International' },
  { value: 'NIOS', description: 'National Institute of Open Schooling' },
  { value: 'CISCE', description: 'Council for the Indian School Certificate Examinations' },
  { value: 'Madrasa Board', description: 'State madrasa education board' },
] as const;

/**
 * Board names the school has, in the order it gave them.
 *
 * `boards` is authoritative; the legacy scalar `board` is only read when a row
 * predates the trigger in 0226 that keeps the two in step — a school profile
 * should never render blank because a backfill has not run yet.
 */
export function schoolBoards(school: {
  boards?: string[] | null;
  board?: string | null;
}): string[] {
  const list = (school.boards ?? []).map((name) => name.trim()).filter(Boolean);
  if (list.length > 0) return list;
  const legacy = school.board?.trim();
  return legacy ? [legacy] : [];
}

/** The expansion shown under a board name, when the catalogue knows one. */
export function describeBoard(value: string): string | null {
  const match = BOARD_OPTIONS.find(
    (option) => option.value.toLowerCase() === value.trim().toLowerCase(),
  );
  return match?.description ?? null;
}

/**
 * A colour per board, assigned by position in the school's own list rather
 * than by name.
 *
 * The tabs on the Classes screen and the group headings in the Terms picker
 * have to agree about which wing is which, and a school's second board should
 * not change colour because it was renamed. Position is stable; a hash of the
 * name is not, and a fixed map would have nothing to say about the board a
 * school typed itself.
 */
const BOARD_TONES = [
  { rail: 'bg-primary', chip: 'bg-primary-subtle text-primary-subtle-foreground ring-primary/20' },
  { rail: 'bg-info', chip: 'bg-info-subtle text-info-strong ring-info/20' },
  { rail: 'bg-success', chip: 'bg-success-subtle text-success-strong ring-success/20' },
  { rail: 'bg-warning', chip: 'bg-warning-subtle text-warning-strong ring-warning/25' },
] as const;

export function boardTone(boards: string[], value: string | null) {
  if (!value) {
    return { rail: 'bg-muted-foreground/30', chip: 'bg-muted text-muted-foreground ring-border' };
  }
  const index = boards.findIndex((name) => name.toLowerCase() === value.toLowerCase());
  return BOARD_TONES[(index < 0 ? boards.length : index) % BOARD_TONES.length];
}

/**
 * The board a class belongs to, normalised against the school's set.
 *
 * A class tagged with a board the school has since removed would otherwise
 * open a tab that is not in the tab list, and its classes would be unreachable.
 * Folding it to null puts them under "Not assigned", where they can be seen and
 * re-tagged rather than silently lost.
 */
export function normaliseClassBoard(boards: string[], value: string | null): string | null {
  if (!value) return null;
  return boards.find((name) => name.toLowerCase() === value.toLowerCase()) ?? null;
}
