/**
 * Which report card actually prints — the rule, on its own, as a pure function.
 *
 * ── Why this is not left inside `loadReportTemplate` ──────────────────────
 * The scoring below decides what a family receives, and until now it existed in
 * exactly one place: the print path, at print time. That is the worst possible
 * moment to learn the answer. A school maps four cards across three terms, and
 * the first sign that an assessment resolves to nothing — or to the wrong one —
 * is a publish that produces a blank card.
 *
 * So the rule is a function of plain data now, and the mapping screen runs it
 * over every assessment and class in one pass to SHOW the answer before anybody
 * publishes. `loadReportTemplate` calls the same function on the same shape, so
 * the screen and the printer cannot drift apart: there is only one rule.
 *
 * No `server-only` and no imports — the mapping screen renders its explanation
 * on the client from the same reasons this returns.
 */

export interface CardCandidate {
  id: string;
  name: string;
  html: string;
  /**
   * The LEGACY single claim, kept as a mirror of the first member of the set
   * below (0575).
   *
   * Read only when the set is absent — which is how a caller that has not been
   * given the new rows still resolves the way it did yesterday, rather than
   * widening every card to "every term" and printing the wrong one. Seven call
   * sites feed this shape; the scalar is the net under them.
   */
  term_id: string | null;
  exam_id: string | null;
  /**
   * Every term / assessment this design serves (0575). EMPTY means every one —
   * the same convention `classesOfTemplate` uses, and what `term_id: null`
   * meant before there could be more than one.
   */
  termIds?: string[];
  examIds?: string[];
}

/**
 * What a card claims on one axis, whichever shape the caller had.
 *
 * The set when it was given, the scalar folded into a set when it was not, and
 * an empty array either way for "every" — so the scoring below is written once
 * and never has to ask which caller it is serving.
 */
const claimed = (set: string[] | undefined, scalar: string | null): string[] =>
  set ?? (scalar ? [scalar] : []);

/** Why the winner won, in the words the mapping screen shows. */
export type CardReason =
  | 'pinned-to-exam'
  | 'term-card'
  | 'class-card'
  | 'general'
  | 'only-one'
  | 'none';

export interface Resolution<T extends CardCandidate> {
  card: T | null;
  score: number;
  reason: CardReason;
  /** How many other designed cards were in the running and lost. */
  runnersUp: number;
}

export const CARD_REASON_LABELS: Record<CardReason, string> = {
  'pinned-to-exam': 'Pinned to this assessment',
  'term-card': "This term's card",
  'class-card': 'Mapped to this class',
  general: "The school's general card",
  'only-one': 'The only designed card',
  none: 'Nothing will print',
};

/**
 * The scoring, unchanged from the print path it came from.
 *
 * A card pinned to ANOTHER assessment scores -1 and is dropped — which is the
 * trap `attachReportCardToExam` exists to avoid, and the thing the mapping
 * screen has to be able to explain.
 */
export function resolveCard<T extends CardCandidate>(
  candidates: T[],
  options: {
    examId?: string;
    /** The term the assessment sits in — `exams.term_id`. */
    examTermId?: string | null;
    classId?: string;
    /** Template id → the classes it is mapped to. Absent means mapped to none. */
    classesOfTemplate: Map<string, Set<string>>;
  },
): Resolution<T> {
  const designed = candidates.filter((row) => row.html.trim().length > 0);
  if (designed.length === 0) return { card: null, score: 0, reason: 'none', runnersUp: 0 };

  const { examId, examTermId, classId, classesOfTemplate } = options;
  if (!examId) {
    return { card: designed[0], score: 0, reason: 'only-one', runnersUp: designed.length - 1 };
  }

  // A template mapped to no class at all applies to every class — that is what
  // "Mapped 0 classes" has always meant on the designer.
  const eligible = designed.filter((row) => {
    const mapped = classesOfTemplate.get(row.id);
    if (!mapped || mapped.size === 0) return true;
    return classId ? mapped.has(classId) : true;
  });

  /*
    Unchanged arithmetic, generalised from "equals" to "is in the set".

    A card claiming nothing on an axis scores 0 there (it serves every one); a
    card claiming this exact thing scores the bonus; a card claiming something
    ELSE scores -1 and is dropped below. With a single-member set that is
    exactly what the scalar comparison did, which is what makes this safe to
    roll out across seven callers one at a time.
  */
  const scoreOf = (row: T) => {
    const exams = claimed(row.examIds, row.exam_id);
    const terms = claimed(row.termIds, row.term_id);
    return (
      (exams.includes(examId) ? 4 : exams.length === 0 ? 0 : -1) +
      (examTermId && terms.includes(examTermId) ? 2 : terms.length === 0 ? 0 : -1) +
      (classId && (classesOfTemplate.get(row.id)?.has(classId) ?? false) ? 1 : 0)
    );
  };

  const ranked = eligible
    .map((row) => ({ row, score: scoreOf(row) }))
    .filter((entry) => entry.score >= 0)
    .sort((a, b) => b.score - a.score);

  const winner = ranked[0];
  if (!winner) return { card: null, score: 0, reason: 'none', runnersUp: 0 };

  const reason: CardReason =
    claimed(winner.row.examIds, winner.row.exam_id).includes(examId)
      ? 'pinned-to-exam'
      : examTermId && claimed(winner.row.termIds, winner.row.term_id).includes(examTermId)
        ? 'term-card'
        : classId && (classesOfTemplate.get(winner.row.id)?.has(classId) ?? false)
          ? 'class-card'
          : 'general';

  return { card: winner.row, score: winner.score, reason, runnersUp: ranked.length - 1 };
}
