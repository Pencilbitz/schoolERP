import type { VariableEntry } from '@/features/templates/variables';

/**
 * What a report card can actually print — the mirror of `admission-palette.ts`.
 *
 * ── The defect this exists to end ──────────────────────────────────────────
 * `template_merge_fields` is ONE table for every document the product makes, so
 * the report card designer's side panel listed all 252 of a school's fields
 * under seventeen headings — including four fee groups, the previous school,
 * the parents' contact details and thirteen admission fields. Measured on DEMO:
 *
 *     FEE BALANCE · FEE CONCESSION · FEE FINE · FEE RECEIPT DETAILS
 *     PREVIOUS SCHOOL DETAILS · PARENT CONTACT DETAILS
 *     ADMISSION STUDENT DETAILS (5 of 18 usable)
 *
 * None of those is in the value map `buildCardValues` hands the renderer, so
 * every one of them is a chip that inserts a token the card cannot answer.
 * `{{total_balance}}` then prints itself, in braces, on a parent's report card;
 * `$!tb` prints nothing at all, which is worse, because a blank where a figure
 * should be looks like a child with no figure rather than a broken design.
 *
 * `admission-palette.ts` already states this argument for the other direction —
 * "169 of that table's 211 tokens are attendance, exam and fee fields an
 * admission record cannot answer". A report card had the same problem and no
 * equivalent.
 *
 * ── Why a token list and not a category list ───────────────────────────────
 * Because the categories do not divide cleanly. `Admission-Student-Details`
 * holds `admission_no`, `class`, `section`, `dob` and `student_name` — which a
 * card prints at the top of every copy — beside `enquiry_no`, `caste` and
 * `application_no`, which it cannot. Dropping the group loses five fields a
 * school needs; keeping it keeps thirteen it cannot use. The only honest unit
 * is the token.
 *
 * ── Where this list comes from, and what keeps it true ─────────────────────
 * `buildCardValues` in `features/exams/report-card-print.ts` — the scalars from
 * its `values` map, and the families from the `indexed` loops below it. This
 * module cannot import that one (it is `server-only`, and this runs in the
 * designer), so `ci:variables` asserts the two agree and fails when they drift.
 */

/**
 * The single-valued tokens the card renderer fills.
 *
 * `student_photo`, `school_logo` and `school_website` are deliberately present:
 * they resolve, and a design puts them in an `<img src>` rather than in prose.
 */
export const REPORT_CARD_SCALARS: readonly string[] = [
  // The letterhead, and the assessment this card is of.
  'school_name', 'school_address', 'school_phone', 'school_email', 'school_board',
  'school_logo', 'school_website', 'academic_year', 'exam_name', 'date',
  'signatory_name', 'signatory_role',

  // The child, as a card identifies them.
  'student_name', 'student_photo', 'admission_no', 'roll_no', 'dob', 'class', 'section',

  // The result.
  'total_marks', 'total_max', 'percentage', 'exam_percentage', 'grade', 'exam_grade',
  'rank', 'rank_of', 'result', 'grade_key', 'grace_marks', 'subjects_counted',
  'absent_count', 'subject_count',

  // The words underneath it.
  'remark_subject', 'remark_class', 'remark_principal',
];

/**
 * The indexed families, as patterns rather than 1,500 enumerated strings.
 *
 * Each one mirrors a loop in `buildCardValues`; the bounds are NOT repeated
 * here on purpose. A card designed for twelve subjects in a school that
 * examines nine prints blanks for the last three — that is the declared
 * behaviour of every slot on this card — so a palette that refused
 * `subject_12_marks` because this year's roll is shorter would be refusing a
 * design that works.
 */
const REPORT_CARD_FAMILIES: readonly RegExp[] = [
  /** `{{subject_3_marks}}`, and its components `{{subject_3_col_1}}` — 0344. */
  /^subject_\d+_(name|max|marks|percent|percentage|grade|result|class_percent|bar|bar_rest|group_\d+|col_\d+(_grade|_max|_name)?)$/,
  /** The component headings written once above the rows — `{{col_1_name}}`. */
  /^col_\d+_(name|max)$/,
  /** One column per assessment across the year — `{{exam_2_total}}` (0360). */
  /^exam_\d+_(name|total|out_of|percent|percentage|grade|result)$/,
  /** The register, when the card was built with it (0363). */
  /^attendance_(present_days|absent_days|leave_days|working_days|percentage)$/,
];

const SCALARS = new Set(REPORT_CARD_SCALARS);

/** Can a report card answer this token? */
export function cardAnswers(token: string): boolean {
  if (SCALARS.has(token)) return true;
  return REPORT_CARD_FAMILIES.some((family) => family.test(token));
}

/**
 * Tokens a card answers under a name that belongs to another document.
 *
 * `template_merge_fields` stores one row per token per school, so a token the
 * product uses on two kinds of document is filed under ONE of them — and the
 * other kind inherits a heading and a label that lie about what will print.
 *
 * `percentage` is the live case. It sits under `Previous-School-Details`
 * labelled "Percentage %", because that is the form it was first written for.
 * `buildCardValues` fills it with THIS child's result in THIS assessment. So a
 * designer who wanted the exam percentage skipped past it, and one who wanted
 * the previous school's got the current one — and the page would have looked
 * right to both of them.
 *
 * Renaming the row is not the fix: the admission form needs it under that name.
 * The card's reading of it is what is corrected, here, where the card is drawn.
 */
const CARD_RENAMES: Record<
  string,
  { label: string; category: string; note?: string }
> = {
  /*
    Named "(older spelling)" rather than "Percentage", which is what
    `exam_percentage` is already called: two chips reading the same word in the
    same group is a choice nobody can make. Both fill the same figure — 0108
    added the `exam_` spelling because the bare one was taken on other documents
    — so the note says so instead of hiding one of them, which would break the
    designs that already use it.
  */
  percentage: {
    label: 'Percentage (older spelling)',
    category: 'Examination',
    note: 'The same figure as Percentage. Kept because designs written before the exam_ spelling existed use this one.',
  },
  /* One group for who the child is, rather than two split across the table's
     own filing — `roll_no` is stored apart from the name it sits beside. */
  roll_no: { label: 'Roll No', category: 'Admission-Student-Details' },
};

/**
 * The palette, narrowed and corrected.
 *
 * `builtIn` entries pass untouched: those are the repeating-row tokens
 * `LINE_FIELDS_BY_KIND` already selects BY kind, so they are the one part of
 * the list that was never wrong.
 */
export function reportCardPalette(entries: VariableEntry[]): VariableEntry[] {
  return entries
    .filter((item) => item.builtIn || cardAnswers(item.token))
    .map((item) => {
      const rename = item.builtIn ? undefined : CARD_RENAMES[item.token];
      return rename ? { ...item, ...rename } : item;
    });
}
