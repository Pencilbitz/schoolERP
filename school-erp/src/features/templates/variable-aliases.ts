/**
 * One value, two spellings.
 *
 * ── The bug this closes ─────────────────────────────────────────────────────
 * This product spells its merge tokens with underscores — `student_name`,
 * `admission_no`, `father_name` — and that is what all 205 rows of
 * `template_merge_fields`, all 698 tokens in the seeded starter designs, and
 * every stored template use. The ERP convention adopted as the house style for
 * Card Codes spells the same facts compactly: `$!studentname`, `$!admissionno`,
 * `$!fathername`.
 *
 * `cardCodesFor` emits the compact spelling directly, so `$!studentname` prints
 * on a report card. Nothing emits it anywhere else. On a bonafide, a transfer
 * certificate, a fee receipt or an admission form, `$!studentname` resolved to
 * undefined — and because `$!` is Velocity's QUIET reference it printed
 * NOTHING. Not a raw token a designer would notice: a blank where the child's
 * name goes, on a signed certificate.
 *
 * A school migrating designs in from the other ERP hits this on its first
 * letter, and the page gives it no way to find out why.
 *
 * ── Why a rule and not a list ───────────────────────────────────────────────
 * A hand-written table of 205 pairs is a table that goes stale the first time
 * anybody adds a token, and stale here means silently blank again. The compact
 * spelling IS the canonical one with the underscores taken out, so that is the
 * rule — derived per render from whatever keys the context actually holds,
 * which means a token a school invents under Settings → Template variables gets
 * its alias for free and nobody has to remember to add it.
 *
 * ── The exceptions ──────────────────────────────────────────────────────────
 * Three tokens the ERP spells with a `name` suffix this product does not use.
 * `class` → `classname` cannot be derived by removing underscores from `class`,
 * so it is stated. Kept deliberately short: every entry here is a spelling
 * somebody has to know about, and the rule above covers everything else.
 *
 * ── The precedence rule that keeps this safe ────────────────────────────────
 * An alias NEVER overwrites a key the context already holds. `cardCodesFor`
 * puts a real `studentname` in the map before this runs, so on a report card
 * the Card Code wins and this changes nothing. Aliasing only ever fills a hole.
 */

/** ERP spellings that are not just the canonical token minus its underscores. */
const SUFFIXED: Record<string, string> = {
  class: 'classname',
  section: 'sectionname',
  subject: 'subjectname',
};

/**
 * Where the ERP uses a different WORD, not a different spelling.
 *
 * ── Why these cannot be derived ─────────────────────────────────────────────
 * The rule above removes underscores, which covers `student_name` →
 * `studentname` and most of the vocabulary. It cannot cover a rename: the ERP
 * calls a school a BRANCH, and calls the academic year a SESSION, so
 * `$!branchname` and `$!academicsession` share no letters with the tokens this
 * product holds them under. A school bringing its own card across writes those
 * words, and every one of them printed blank — silently, because `$!` is the
 * quiet reference.
 *
 * Read as: this ERP word means that SchoolRadar token. Only words a real card
 * was found to use are listed; guessing at more would be inventing a
 * vocabulary nobody writes.
 */
const ERP_WORD: Record<string, string> = {
  // The school, which the ERP calls a branch.
  school_name: 'branchname',
  school_address: 'branchaddress',
  school_phone: 'phone1',
  school_email: 'branchemail',
  school_board: 'branchboard',
  school_logo: 'branchlogo',
  school_website: 'branchwebsite',
  // The year, which the ERP calls a session.
  academic_year: 'academicsession',
  // The child.
  dob: 'dateofbirth',
};

/**
 * The context, plus the compact spelling of every token in it.
 *
 * Returns the SAME object when there is nothing to add, so the common path — a
 * context whose keys are all single words — allocates nothing.
 */
export function withCompactAliases(values: Record<string, string>): Record<string, string> {
  let aliased: Record<string, string> | null = null;

  const add = (alias: string, value: string) => {
    // A real key always wins. See the precedence rule above.
    if (values[alias] !== undefined) return;
    aliased ??= { ...values };
    // First alias to claim a spelling keeps it, so the result does not depend
    // on the order the context happened to be built in.
    if (aliased[alias] === undefined) aliased[alias] = value;
  };

  for (const [token, value] of Object.entries(values)) {
    const suffixed = SUFFIXED[token];
    if (suffixed) add(suffixed, value);

    const erp = ERP_WORD[token];
    if (erp) add(erp, value);

    if (!token.includes('_')) continue;
    add(token.replace(/_/g, ''), value);
  }

  return aliased ?? values;
}

/**
 * How a token is written in the compact spelling — for the picker's tooltip.
 *
 * Mirrors the rule above so the palette can show a designer both spellings of
 * the same field, and returns null when the two are identical rather than
 * offering the same string twice.
 */
export function compactSpelling(token: string): string | null {
  const suffixed = SUFFIXED[token];
  if (suffixed) return suffixed;
  if (!token.includes('_')) return null;
  return token.replace(/_/g, '');
}

/**
 * The ERP's own word for a token, when it has a different one.
 *
 * Shown beside the compact spelling in the registry, so a school migrating a
 * card can search for the word it already writes — `branchname` — and be told
 * what this product calls the same thing.
 */
export function erpSpelling(token: string): string | null {
  return ERP_WORD[token] ?? null;
}
