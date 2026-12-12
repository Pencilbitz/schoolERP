import type { TemplateKind } from '@/types/database';

/**
 * When two designs of one kind are in each other's way.
 *
 * ── Why the rule lives in a module of its own ──────────────────────────────
 * It is applied twice: the mapping dialog greys out a tick that would collide
 * and says which design already holds it, and the server refuses the save
 * whatever the dialog allowed. Two copies of a rule this fiddly would drift —
 * and the way they would drift is a dialog that lets a school tick something
 * the save then refuses, with no way to tell which of the two is wrong.
 *
 * No server imports here, deliberately: this is reached from a `'use client'`
 * gallery as well as from `'use server'` actions.
 */

/**
 * The kinds whose design is chosen BY NAME at the moment it is issued.
 *
 * A school issues a bonafide, a character certificate and a conduct letter to
 * the same child in the same class, and the clerk picks which one from a list —
 * so two letter designs serving Grade 5 is the ordinary case, not a mistake.
 * Every other kind is RESOLVED: the printer is handed a class (and sometimes a
 * fee) and has to arrive at one design on its own.
 */
export const CHOSEN_BY_HAND: TemplateKind[] = ['letter', 'staff_letter'];

/**
 * Whether a duplicate claim on this kind is worth refusing.
 *
 * `admission` is excluded because it has an older and narrower rule of its own:
 * its second axis is the STAGE, so a class may hold one enquiry form and one
 * application form at once. See `findAdmissionFormClash`.
 */
export function claimsMustBeUnique(kind: TemplateKind): boolean {
  return !CHOSEN_BY_HAND.includes(kind) && kind !== 'admission';
}

/** One design's claim, as the rule reads it. */
export interface MappingClaim {
  /** Empty means EVERY class, which is a claim of its own and not an absence. */
  classIds: string[];
  /** The second axis — a receipt's fee heads, or the counter's application fees. */
  headIds: string[];
  /** §5.1's other two axes, for a report card. Undefined for every other kind. */
  termId?: string | null;
  examId?: string | null;
  /**
   * The SETS those scalars mirror (0575). When given, they are the truth and
   * the scalars are ignored — a design may serve several terms or several
   * assessments, and judging the mirror alone would miss every member but the
   * first. Empty means every, exactly as null does on the scalar.
   */
  termIds?: string[];
  examIds?: string[];
}

/** A rival claim, with enough to name it in a sentence. */
export interface RivalClaim extends MappingClaim {
  id: string;
  name: string;
}

/**
 * Whether two designs make the SAME claim on one axis.
 *
 * ── Why "both empty" counts and "one empty" does not ───────────────────────
 * An unmapped list means "any", and the resolvers rank a design that names the
 * class above one that does not (`receipt_template_for`, 0132). So a
 * school-wide design plus a Grade 5 design is not an ambiguity — it is the
 * override that ranking exists for, and refusing it would take the feature
 * away.
 *
 * Two designs are only in each other's way when neither is more specific than
 * the other: both name the same class, or neither names any. That is the
 * distinction the office itself makes — a receipt for Grade 5 TRANSPORT beside
 * one for Grade 5 TUITION is two receipt books, and a second Grade 5 transport
 * receipt is a coin toss at the counter.
 */
export function claimsTie(
  mine: string[],
  theirs: string[],
): { tied: boolean; shared: string | null } {
  if (mine.length === 0 && theirs.length === 0) return { tied: true, shared: null };
  if (mine.length === 0 || theirs.length === 0) return { tied: false, shared: null };

  const shared = mine.find((id) => theirs.includes(id)) ?? null;
  return { tied: shared !== null, shared };
}

/**
 * A claim's occasions, as two sets. Empty means EVERY — null folded in (0575).
 */
const occasionsOf = (claim: MappingClaim) => ({
  terms: claim.termIds ?? (claim.termId ? [claim.termId] : []),
  exams: claim.examIds ?? (claim.examId ? [claim.examId] : []),
});

/**
 * Whether two report cards could both be reached for one assessment.
 *
 * Each card's claim is a set of occasions: the assessments it names, or — where
 * it names none — every assessment in the terms it names, or everything. The
 * question is whether those two sets intersect, case by case:
 *
 *   both name assessments     the sets share one.
 *   assessments vs terms      one of my assessments sits in one of their terms
 *                             — read through `termOfExam`, and an assessment
 *                             the map does not know stays a clash, so the rule
 *                             fails towards refusing rather than towards two
 *                             cards for one child.
 *   terms vs terms            the term sets share one.
 *   anything vs everything    a clash — an unclaimed card reaches everywhere.
 */
function occasionsOverlap(
  mine: MappingClaim,
  theirs: MappingClaim,
  termOfExam?: Map<string, string | null>,
): boolean {
  const a = occasionsOf(mine);
  const b = occasionsOf(theirs);

  const inTerms = (examIds: string[], termIds: string[]) =>
    examIds.some((examId) => {
      const term = termOfExam?.get(examId);
      // Unknown term — stay conservative, exactly as `termFor` always did.
      if (term === undefined || term === null) return true;
      return termIds.includes(term);
    });

  if (a.exams.length > 0 && b.exams.length > 0)
    return a.exams.some((id) => b.exams.includes(id));
  if (a.exams.length > 0 && b.terms.length > 0) return inTerms(a.exams, b.terms);
  if (b.exams.length > 0 && a.terms.length > 0) return inTerms(b.exams, a.terms);
  if (a.terms.length > 0 && b.terms.length > 0)
    return a.terms.some((id) => b.terms.includes(id));

  // At least one of them claims nothing on either axis — it reaches every
  // occasion the other one does.
  return true;
}

/** The same question for the class list, where empty means every class. */
function classesOverlap(mine: string[], theirs: string[]): boolean {
  if (mine.length === 0 || theirs.length === 0) return true;
  return mine.some((id) => theirs.includes(id));
}

/** A class both name, for the message. Null where one of them names none. */
function sharedClass(mine: string[], theirs: string[]): string | null {
  if (mine.length === 0 || theirs.length === 0) return null;
  return mine.find((id) => theirs.includes(id)) ?? null;
}

export interface ClaimConflict {
  rival: RivalClaim;
  /** The class both designs name, or null when both serve every class. */
  sharedClassId: string | null;
  /** The head both designs name, or null when both serve every head. */
  sharedHeadId: string | null;
}

/**
 * Every rival that answers the same question as this claim.
 *
 * Rivals are expected to be the ACTIVE designs of the same kind, minus the one
 * being saved — a design that is switched off resolves for nobody, which is
 * what lets a school park a replacement beside the design it will replace.
 */
export function findClaimConflicts(
  kind: TemplateKind,
  mine: MappingClaim,
  rivals: RivalClaim[],
  /**
   * Which term each assessment sits in — `exams.id → exams.term_id`.
   *
   * Needed only for a report card, and only to stop a FALSE refusal: a Term I
   * card and a card pinned to the Annual Examination can never both serve, and
   * without this the rule cannot tell, because a design pinned to an exam
   * carries no term of its own. Absent, the rule stays conservative and refuses
   * the pair — which is safe, and is the thing a school notices.
   */
  termOfExam?: Map<string, string | null>,
): ClaimConflict[] {
  if (!claimsMustBeUnique(kind)) return [];

  const conflicts: ClaimConflict[] = [];

  for (const rival of rivals) {
    /*
      ── A report card: one class, one assessment, one design ────────────────
      Every other kind is allowed a general design with a narrower one
      overriding it, and the resolver ranks between them. A report card is not,
      by the school's own rule: if two designs could BOTH serve the same class
      on the same assessment, the school cannot tell from the mapping screen
      which one a family will receive, and the answer changes the moment
      somebody pins a third.

      So the test here is OVERLAP, not equality. Two cards clash unless there is
      no class-and-assessment they could both be reached for — which means
      narrowing one of them until they are genuinely about different occasions,
      or switching one off.
    */
    if (kind === 'report_card') {
      /*
        Occasions first, classes second. A Term I card and a card pinned to the
        Annual Examination are about different occasions and must not be
        refused — and since 0575 either side may name SEVERAL, so the test is
        set intersection rather than scalar equality.
      */
      if (!occasionsOverlap(mine, rival, termOfExam)) continue;
      if (!classesOverlap(mine.classIds, rival.classIds)) continue;

      conflicts.push({
        rival,
        sharedClassId: sharedClass(mine.classIds, rival.classIds),
        sharedHeadId: null,
      });
      continue;
    }

    const onClasses = claimsTie(mine.classIds, rival.classIds);
    if (!onClasses.tied) continue;

    const onHeads = claimsTie(mine.headIds, rival.headIds);
    if (!onHeads.tied) continue;

    conflicts.push({
      rival,
      sharedClassId: onClasses.shared,
      sharedHeadId: onHeads.shared,
    });
  }

  return conflicts;
}

/**
 * The design a printer should reach for, out of several that could serve.
 *
 * ── Why the read-side rule lives beside the write-side one ─────────────────
 * Everything above decides when two designs are in each other's WAY. This
 * decides which of several designs actually PRINTS, and the two are the same
 * rule read from opposite ends: `claimsTie` refuses two designs that are
 * equally specific precisely because this function would then have to guess
 * between them. Written in two files they would drift, and the drift is
 * invisible — a school maps a design the gallery accepts and a different one
 * comes out of the printer.
 *
 * ── The order ──────────────────────────────────────────────────────────────
 *   1. names this class AND this head   — the Grade 5 Transport design
 *   2. names this head, any class       — the school's Transport design
 *   3. names this class, any head       — the Grade 5 design
 *   4. names neither                    — the school-wide design
 *
 * An unmapped list means "any", never "none". That is what makes 3 and 4
 * fallbacks rather than rivals of 1 and 2, and it is why a school can put a
 * school-wide design behind a class-specific one and have both work.
 *
 * `headId` is null where the document has no single head — a certificate
 * spanning a whole session, a receipt settling four heads at once. Such a
 * document can never reach 1 or 2, which is deliberate: there is no honest way
 * to choose between two head-mapped designs for a document about both heads.
 *
 * Ties inside a step are broken by the order `candidates` arrives in. Callers
 * pass them sorted by name, which is what `receipt_template_for` does and what
 * the gallery's "whichever sorts first by name is the one that prints" warning
 * promises the reader.
 */
export function pickMostSpecific<T extends { id: string }>(
  candidates: T[],
  /** design id → the classes it names. Empty means any. */
  classesOf: (id: string) => string[],
  /** design id → the heads it names. Empty means any. */
  headsOf: (id: string) => string[],
  classId: string | null,
  headId: string | null,
): T | null {
  const servesClass = (id: string) => classId !== null && classesOf(id).includes(classId);
  const anyClass = (id: string) => classesOf(id).length === 0;
  const servesHead = (id: string) => headId !== null && headsOf(id).includes(headId);
  const anyHead = (id: string) => headsOf(id).length === 0;

  return (
    candidates.find((row) => servesClass(row.id) && servesHead(row.id)) ??
    candidates.find((row) => anyClass(row.id) && servesHead(row.id)) ??
    candidates.find((row) => servesClass(row.id) && anyHead(row.id)) ??
    candidates.find((row) => anyClass(row.id) && anyHead(row.id)) ??
    null
  );
}
