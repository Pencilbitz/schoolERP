/**
 * Which fee heads reach which child — migration 0188.
 *
 * ── The gap this closes ────────────────────────────────────────────────────
 * Until 0188 a head was mapped to CLASSES and nothing else, so every narrowing
 * a school actually uses had to be done by leaving the head off a price list —
 * which works only while the exception is the whole class. Half a class, and
 * the office bills everybody and refunds whoever complains. The ones who do not
 * complain have paid a fee they never owed.
 *
 * ── No database client, on purpose ─────────────────────────────────────────
 * Same reason as `money.ts` and `fine-policy.ts`: G7 calls this directly, with
 * no server, no fixtures and no build step. Everything it needs is passed in.
 *
 * ── Two questions, not one ─────────────────────────────────────────────────
 * `headReaches` asks about the CHILD — is this head charged to this student at
 * all. `headChargesOn` asks about the LINE — does the head's date window cover
 * this instalment.
 *
 * They are separate because collapsing them is how a bill loses history. A head
 * effective only to December, tested against *today*, disappears from the card
 * in January — taking with it the October instalment the family still owes and
 * has already been told about. Tested against the line's own due date, the
 * October instalment stays chargeable forever and January's was never raised.
 * The window narrows what is charged; it is not how a head is retired, which is
 * `archived_at` (0126).
 */
import type { FeeNature } from '@/types/database';

/** The part of a head that decides who it reaches. */
export interface HeadRule {
  id: string;
  name: string;
  nature: FeeNature;
  applies_to_gender: string | null;
  effective_from: string | null;
  effective_to: string | null;
  is_active: boolean;
  archived_at: string | null;
}

/** The part of a student that a narrowing is matched against. */
export interface BilledStudent {
  /** Free text as the office typed it — "Male", "female", null for not set. */
  gender: string | null;
  categoryId: string | null;
  /** `students.date_of_admission`. Null means nobody recorded when they joined. */
  joinedOn: string | null;
  /**
   * Did this child arrive through the Admission module?
   *
   * True when an `admission_enquiries` row was converted into this student —
   * whether a parent submitted it through the portal or a clerk typed it at the
   * counter. False for a student added straight into the student list, which is
   * how a school records a transfer, a re-enrolment or a back-filled record.
   *
   * It is a fact about the RECORD and not about the child, which is exactly why
   * `new_admission` now asks it: an admission fee is charged for going through
   * an admission, and a row typed into the roll went through none.
   */
  fromAdmission: boolean;
}

/** The year being billed. Null ends mean the school never dated its session. */
export interface BilledSession {
  startsOn: string | null;
  endsOn: string | null;
}

export interface HeadReach {
  reaches: boolean;
  /**
   * Why not, in a sentence a bursar can act on. Null when it reaches.
   *
   * Written for the person looking at a fee card that is missing a line they
   * expected — which is the only moment anybody asks this question.
   */
  because: string | null;
  /**
   * The head was excluded because a RECORD is missing, not because a rule
   * correctly ruled the child out.
   *
   * A girls-only head skipping a boy is the system working and nobody needs
   * telling. The same head skipping a child whose gender was never entered is a
   * bill that is wrong because of a blank field, and the screens surface only
   * these — otherwise every fee card in the school grows a paragraph of
   * explanation for heads that were never meant to reach it.
   */
  gap: boolean;
  /**
   * A narrowing that could not be decided, and was therefore let through.
   *
   * Only one thing produces this: `new_admission` against a session with no
   * dates on it. Refusing to charge would silently drop a real fee over a
   * missing setting, so the head is charged and the card says why it could not
   * tell — an unanswerable question stated is better than answered wrongly.
   */
  undecided: string | null;
}

const REACHES: HeadReach = { reaches: true, because: null, gap: false, undecided: null };

function no(because: string, gap = false): HeadReach {
  return { reaches: false, because, gap, undecided: null };
}

/** Dates are ISO `YYYY-MM-DD` throughout this module, so `<=` is date order. */
function within(day: string, from: string | null, to: string | null): boolean {
  if (from && day < from) return false;
  if (to && day > to) return false;
  return true;
}

function overlaps(
  from: string | null,
  to: string | null,
  session: BilledSession,
): boolean {
  if (to && session.startsOn && to < session.startsOn) return false;
  if (from && session.endsOn && from > session.endsOn) return false;
  return true;
}

/**
 * The categories each head names, from the flat `fee_type_categories` rows.
 *
 * A head absent from this map named none, and naming none means every category
 * — the convention `fee_fine_heads` set in 0180. It matters that "no rows" and
 * "no entry" are the same answer here: every head that existed before 0188 has
 * no rows, and they must all keep reaching everybody.
 */
export function headCategoryMap(
  rows: { fee_type_id: string; category_id: string }[],
): Map<string, Set<string>> {
  const map = new Map<string, Set<string>>();
  for (const row of rows) {
    const set = map.get(row.fee_type_id) ?? new Set<string>();
    set.add(row.category_id);
    map.set(row.fee_type_id, set);
  }
  return map;
}

/**
 * Does this head reach this child at all?
 *
 * `categories` is the set the head names, or undefined when it names none.
 * Checks run cheapest-and-broadest first so the reason returned is the one a
 * reader would have given: a retired head is retired, whatever else is true of
 * it.
 */
export function headReaches(
  head: HeadRule,
  student: BilledStudent,
  session: BilledSession,
  categories?: Set<string>,
): HeadReach {
  if (head.archived_at) return no(`“${head.name}” is retired.`);

  // The meaning 0126 gave the two columns: is_active pauses a head, archiving
  // retires it. A paused head stays on every screen and every past bill; it
  // simply stops being charged on new ones.
  if (!head.is_active) return no(`“${head.name}” is switched off.`);

  if (!overlaps(head.effective_from, head.effective_to, session)) {
    return no(
      `“${head.name}” is only charged between ${head.effective_from ?? 'any date'} and ${
        head.effective_to ?? 'any date'
      }, which falls outside this session.`,
    );
  }

  if (head.applies_to_gender) {
    const wanted = head.applies_to_gender.trim().toLowerCase();
    const has = student.gender?.trim().toLowerCase() ?? '';
    if (has !== wanted) {
      // Two different fixes, and the message has to say which. A blank gender
      // is a student record to complete; a different one is a head correctly
      // not charged.
      return no(
        has
          ? `“${head.name}” is charged to ${wanted} students only.`
          : `“${head.name}” is charged to ${wanted} students only, and this student's gender is not recorded.`,
        !has,
      );
    }
  }

  if (categories && categories.size > 0) {
    if (!student.categoryId) {
      return no(
        `“${head.name}” is charged to certain fee categories only, and this student is not allocated to one.`,
        true,
      );
    }
    if (!categories.has(student.categoryId)) {
      return no(`“${head.name}” is not charged to this student's fee category.`);
    }
  }

  /**
   * A new-admission head asks TWO questions, since the admission narrowing.
   *
   * ── Admitted in this session ───────────────────────────────────────────
   * The original rule, and still the first one asked: a fee for joining is not
   * charged again in the child's second year.
   *
   * ── And admitted THROUGH an admission ──────────────────────────────────
   * A student typed straight into the roll went through no admission — no
   * enquiry, no application, no form, nothing the fee is charged for. Before
   * this, such a record was billed an admission fee purely for carrying a date
   * of admission inside the session, which is a date every back-filled record
   * has.
   *
   * Asked SECOND, deliberately. A returning child fails the date test and that
   * is the reason to give; telling them they "did not come through Admissions"
   * would be true and useless, since neither did anybody else in their year.
   *
   * Note it is not marked as a `gap`. A student with no enquiry behind them is
   * not a record somebody forgot to fill in — it is a complete record of a
   * child who was enrolled another way, and flagging it would put a warning on
   * every fee card in a school that admits at the counter.
   */
  if (head.nature === 'new_admission') {
    if (!session.startsOn || !session.endsOn) {
      return {
        reaches: true,
        because: null,
        gap: false,
        undecided: `“${head.name}” is charged to new admissions only, but this session has no start and end date, so it was charged to everyone. Set the session dates.`,
      };
    }
    if (!student.joinedOn) {
      return no(
        `“${head.name}” is charged to new admissions only, and this student has no date of admission recorded.`,
        true,
      );
    }
    if (!within(student.joinedOn, session.startsOn, session.endsOn)) {
      return no(`“${head.name}” is charged to students admitted in this session only.`);
    }
    if (!student.fromAdmission) {
      return no(
        `“${head.name}” is charged to students enrolled through Admissions, and this student was added straight to the roll — no admission record stands behind them.`,
      );
    }
  }

  return REACHES;
}

/**
 * Does the head's window cover this line?
 *
 * `dueOn` null is a line with no date — an annual charge that was never given
 * one. It cannot be excluded on a date it does not have, and `headReaches` has
 * already established the window overlaps the session, so it is charged.
 */
export function headChargesOn(
  head: Pick<HeadRule, 'effective_from' | 'effective_to'>,
  dueOn: string | null,
): boolean {
  if (!head.effective_from && !head.effective_to) return true;
  if (!dueOn) return true;
  return within(dueOn, head.effective_from, head.effective_to);
}

/**
 * The narrowings a head carries, as short phrases for a card or a list.
 *
 * Empty means it reaches everybody in its mapped classes, which is what most
 * heads do and what the screen should therefore say nothing about.
 */
export function describeHeadReach(
  head: Pick<HeadRule, 'nature' | 'applies_to_gender' | 'effective_from' | 'effective_to'>,
  categoryNames: string[] = [],
): string[] {
  const notes: string[] = [];

  if (head.applies_to_gender) {
    const g = head.applies_to_gender.trim().toLowerCase();
    notes.push(g === 'male' ? 'Boys only' : g === 'female' ? 'Girls only' : 'One gender only');
  }

  if (categoryNames.length > 0) notes.push(categoryNames.join(', ') + ' only');

  // Still the short form. "New admissions only" is not made inaccurate by the
  // admission narrowing — a record typed straight into the roll is not a new
  // admission — and a chip is a label, not the rule. The rule is stated where
  // somebody can act on it: the editor's hint, and `headReaches`'s reason on
  // the fee card that is missing the line.
  if (head.nature === 'new_admission') notes.push('New admissions only');

  if (head.effective_from && head.effective_to) {
    notes.push(`${head.effective_from} to ${head.effective_to}`);
  } else if (head.effective_from) {
    notes.push(`From ${head.effective_from}`);
  } else if (head.effective_to) {
    notes.push(`Until ${head.effective_to}`);
  }

  return notes;
}
