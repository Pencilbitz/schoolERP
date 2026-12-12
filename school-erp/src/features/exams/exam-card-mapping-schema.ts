import type { MappableCard } from '@/features/templates/report-card-builder';
import type { CardReason } from '@/features/templates/report-card-resolve';

/**
 * What one assessment will print, read from the row it sits on.
 *
 * ── Why this is a shape of its own and not the mapping screen's ───────────
 * `/settings/report-card/mapping` answers the same question for the whole year
 * at once — every assessment × every class, as a board. The row menu asks it
 * about ONE assessment, which is the question somebody actually has in front
 * of them, and it is answered in a dialog over the list rather than by sending
 * them to a settings screen to find their own row again.
 *
 * Both readings run `resolveCard` on the same data (this is filtered out of
 * `loadReportCardMapping`), so the dialog and the board can never disagree
 * about what a school is about to print.
 */

/** One class of the assessment: the card that wins, and why it won. */
export interface ExamCardCell {
  classId: string;
  className: string;
  /** Null means nothing will print for this class — a gap, not a default. */
  cardId: string | null;
  cardName: string | null;
  reason: CardReason;
  /** How many other designed cards were in the running and lost. */
  runnersUp: number;
}

/**
 * A card the school already has, offered as a SOURCE to copy.
 *
 * Never as a card to re-point: `resolveCard` scores `exam_id = <this exam>` at
 * 4 and any other exam's id at -1, so pinning an existing card here would take
 * it away from every assessment it serves today. `attachReportCardToExam`
 * copies for exactly that reason, and its note carries the full story.
 */
export interface ExamCardChoice {
  id: string;
  name: string;
  /** Null when it serves every assessment; an id when it is pinned to one. */
  examId: string | null;
  /** The assessment it is pinned to, by name — null when it is general. */
  pinnedTo: string | null;
  termName: string | null;
  isActive: boolean;
  /** A card with no HTML prints nothing and is never a candidate. */
  hasDesign: boolean;
  /** Empty means EVERY class, which is what "mapped to none" has meant. */
  classIds: string[];
  classNames: string[];
  /** How many assessment-class pairs resolve to this card across the year. */
  inUse: number;
  /** The row `CardMappingDialog` seeds from, so the scope is editable here. */
  row: MappableCard;
}

export interface ExamCardMapping {
  examId: string;
  examName: string;
  termName: string;
  /** The card pinned to this assessment, if it has one of its own. */
  pinnedCardId: string | null;
  /** One per class the assessment examines. Empty means it examines none. */
  cells: ExamCardCell[];
  /** How many of its classes would print nothing today. */
  gaps: number;
  choices: ExamCardChoice[];
  /** Every class of the session, for the scope dialog. */
  classes: { id: string; name: string }[];
  /** The two levels a card may be drawn at, for the scope dialog. */
  terms: { value: string; label: string }[];
  exams: { value: string; label: string }[];
  /**
   * Whether this reader may change a card at all.
   *
   * A report card is a DESIGN — the `admission_forms` grant, the one the
   * gallery answers to — and the exams grant is not it. The dialog reads for
   * anybody who can see the list and says so plainly rather than offering
   * buttons that the action will refuse.
   */
  canDesign: boolean;
}
