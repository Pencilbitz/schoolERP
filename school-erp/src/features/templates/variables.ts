import { checkDirectives } from '@/features/templates/directives';
import { reportCardPalette } from '@/features/templates/report-card-palette';
import { compactSpelling, erpSpelling } from '@/features/templates/variable-aliases';
import { isAskToken, LINE_FIELDS_BY_KIND, tokensIn } from '@/features/templates/merge';
import type { TemplateKind, TemplateMergeFieldRow } from '@/types/database';

/**
 * The one palette, and the one check, behind every template editor.
 *
 * ── Why this is a module and not a component ────────────────────────────────
 * The brief asks for the same variable picker in every builder (§10–§12). The
 * builders are NOT the same screen: the letter designer inserts at a CKEditor
 * caret and lists chips under category headings; the report card designer
 * appends into whichever block was last focused and lists a flat scrolling
 * column. One shared JSX component would have to win that argument, and would
 * restyle a screen somebody designed on purpose.
 *
 * What must actually be shared is what the picker KNOWS — which fields exist,
 * what they are called, how a search matches, what the two spellings are, and
 * which of a template's tokens the engine cannot answer. That is all here, and
 * each editor keeps its own markup.
 *
 * ── Why the check is here too ───────────────────────────────────────────────
 * There were two, and they disagreed. The letter designer flagged unresolved
 * `{{tokens}}` and said nothing about `$!codes`; `unknownCardCodes` flagged
 * `$!codes` and said nothing about braces, and is `server-only` so no editor
 * could call it. A designer therefore got half an answer, and which half
 * depended on which screen they were on. A template mixes both spellings by
 * design — the check has to as well.
 */

/** A field a designer can put on a page, in both of its spellings. */
export interface VariableEntry {
  /** The canonical, underscore spelling — what `{{…}}` and the registry use. */
  token: string;
  /** The compact ERP spelling, when it differs. `$!studentname`. */
  alias: string | null;
  /**
   * The ERP's own WORD for the same thing, where it is a different word rather
   * than a different spelling — `branchname` for `school_name`. Null for the
   * great majority of the vocabulary, which the two products agree about.
   */
  erp: string | null;
  label: string;
  category: string;
  /**
   * True for tokens the engine provides rather than the school — the repeating
   * row's `{{line_…}}`. They cannot be renamed under Settings → Template
   * variables, and only the document kinds that HAVE rows see them.
   */
  builtIn: boolean;
  /**
   * A caveat about WHEN this field has a value, shown on the chip's tooltip.
   *
   * Absent for almost everything. It exists for the admission palette, where a
   * design serving both steps offers fields the enquiry form does not ask —
   * those print on an application and blank on an enquiry, and a designer
   * cannot tell the two apart by looking at the page.
   */
  note?: string;
}

const entry = (field: TemplateMergeFieldRow, builtIn: boolean): VariableEntry => ({
  token: field.token,
  alias: compactSpelling(field.token),
  /** The ERP's own word, where it uses a different one — `branchname`. */
  erp: erpSpelling(field.token),
  label: field.label,
  category: field.category,
  builtIn,
});

/**
 * Everything this kind of document can print.
 *
 * The row tokens come first because they are the ones a designer is looking for
 * when they are laying out a particulars table and cannot find them among two
 * hundred alphabetised school fields.
 */
export function paletteFor(
  kind: TemplateKind,
  mergeFields: TemplateMergeFieldRow[],
): VariableEntry[] {
  const lineFields = LINE_FIELDS_BY_KIND[kind] ?? [];
  const all = [
    ...lineFields.map((field) => entry(field, true)),
    ...mergeFields.map((field) => entry(field, false)),
  ];

  /*
    `template_merge_fields` is one table for every document the product makes,
    so without this a report card designer was offered the four fee groups, the
    previous school and thirteen admission fields — 252 chips of which ~170 can
    print. A chip that inserts a token the renderer cannot answer puts
    `{{total_balance}}` on a parent's card, or, in the compact spelling, prints
    nothing at all. See `report-card-palette.ts`; `admission-palette.ts` makes
    the same argument in the other direction.
  */
  return kind === 'report_card' ? reportCardPalette(all) : all;
}

/**
 * What a category is CALLED on screen.
 *
 * The stored names are slugs — `Examination-Across-The-Year` — and the panel
 * used to print them with the hyphens swapped for spaces and the lot
 * upper-cased, which gave headings like "EXAMINATION SUBJECT SLOTS". That reads
 * as a database table, and worse, it does not say what the group is FOR: a
 * designer looking for "the Maths row" has to already know that subject slots
 * are how a card addresses one subject.
 *
 * Only the groups whose slug is actually unhelpful are listed. Everything else
 * falls through to the old spelling, which was fine.
 */
const CATEGORY_LABELS: Record<string, string> = {
  'School-Setup': 'The school',
  Examination: 'This assessment',
  'Examination-Subject-Slots': 'One subject at a time',
  'Examination-Components': 'Component columns',
  'Examination-Across-The-Year': 'Across the year',
  'Examination-Attendance': 'Attendance',
  'Admission-Student-Details': 'The child',
  'Student-Personal-Details': 'The child — more',
  'Parent-Contact-Details': 'Parents',
  'Previous-School-Details': 'Previous school',
  'Fee-Receipt-Details': 'Receipt',
  'Fee-Balance': 'Fee balance',
  'Fee-Concession': 'Concession',
  'Fee-Fine': 'Fine',
};

export function categoryLabel(category: string): string {
  return CATEGORY_LABELS[category] ?? category.replace(/-/g, ' ');
}

/**
 * What a group can do that it does not list.
 *
 * 0359 capped the subject slots at twelve positions of five tokens, against the
 * twenty of thirteen the engine publishes, on the entirely sound grounds that
 * "a searchable palette with 260 near-identical rows in it is not a palette".
 * What it promised in exchange was that the rest would be "documented on the
 * panel's own heading rather than listed twenty times" — and that documentation
 * was never written.
 *
 * So `{{subject_3_percent}}`, `{{subject_3_class_percent}}`,
 * `{{subject_3_bar}}`, `{{subject_3_group_2}}` and `{{subject_3_col_1}}` all
 * resolve on every card and appear nowhere a designer can find them. This is
 * the missing half, kept beside `CATEGORY_LABELS` so the two cannot drift
 * apart.
 */
const CATEGORY_NOTES: Record<string, string> = {
  'Examination-Subject-Slots':
    'Positions 1–20 all work, and each carries more than the five listed: ' +
    '…_percent, …_class_percent, …_bar, …_bar_rest, …_group_1 to _group_4 (the ' +
    'term columns), and …_col_1 to …_col_6 for its components — so ' +
    '{{subject_3_col_2}} is the third subject\u2019s second component. Type one in; ' +
    'it resolves even though it is not a chip here.',
  'Examination-Components':
    'The headings written once above the rows. The per-subject figures beneath ' +
    'them are the “This subject — component N” entries.',
  'Examination-Across-The-Year':
    'Eight assessment columns, whether or not the year runs that many — the ' +
    'unused ones print empty rather than breaking the row.',
};

export function categoryNote(category: string): string | null {
  return CATEGORY_NOTES[category] ?? null;
}

/**
 * Search, over everything a person might reasonably type.
 *
 * Including the alias, which is the whole point for a school arriving from the
 * other ERP: somebody who knows the field as `studentname` types that, and
 * `student_name` has to come back. Matching the category as well is what makes
 * "fee" return the fee group rather than only the two fields with "fee" in
 * their name.
 */
export function filterVariables(entries: VariableEntry[], search: string): VariableEntry[] {
  const needle = search.trim().toLowerCase();
  if (!needle) return entries;

  return entries.filter(
    (item) =>
      item.label.toLowerCase().includes(needle) ||
      item.token.includes(needle) ||
      (item.note?.toLowerCase().includes(needle) ?? false) ||
      (item.alias?.includes(needle) ?? false) ||
      (item.erp?.includes(needle) ?? false) ||
      item.category.toLowerCase().includes(needle),
  );
}

/**
 * The school's own details sit at the top of the palette.
 *
 * Every other group belongs to one kind of record — a student's details, a fee
 * receipt's, a previous school's. `School-Setup` is the group EVERY design
 * uses: the name on the letterhead, the address under it, the board, the
 * signatory, the date. Rows arrive ordered by category, which is alphabetical,
 * which put the one universal group last and below the fold.
 */
export const COMMON_GROUP = 'School-Setup';

export function groupVariables(entries: VariableEntry[]): [string, VariableEntry[]][] {
  const grouped = entries.reduce<Record<string, VariableEntry[]>>((acc, item) => {
    (acc[item.category] ??= []).push(item);
    return acc;
  }, {});

  return Object.entries(grouped).sort(([a], [b]) => {
    if (a === COMMON_GROUP) return -1;
    if (b === COMMON_GROUP) return 1;
    return 0;
  });
}

/** Every `$!code` a template mentions. Mirrors `cardCodesIn`, which is server-only. */
export function codesIn(html: string): string[] {
  const found = new Set<string>();
  for (const match of html.matchAll(/\$!\{?([a-z][a-z0-9_]*)\}?/gi)) found.add(match[1].toLowerCase());
  return [...found];
}

/** What a template asks for that nothing in this document can answer. */
export interface TemplateProblems {
  /** `{{token}}` with no field behind it. Prints the raw token on the page. */
  unresolved: string[];
  /**
   * `$!code` with no field behind it — reported SEPARATELY because it fails
   * differently. Velocity's `$!` is the quiet reference: an unknown one prints
   * nothing at all, so a misspelt `$!gp1_es1_s1_omm` looks exactly like a child
   * who was not marked. A designer cannot find this by looking at the page,
   * which is the entire reason the check exists.
   */
  unknownCodes: string[];
  /**
   * `#if` / `#foreach` markers that do not balance, and conditions that cannot
   * be read. Reported rather than thrown: a design whose directives are broken
   * still PRINTS — `renderDirectives` returns it untouched, so the markers show
   * on the page instead of half the document going missing. This is what names
   * the marker that is missing, which the page cannot.
   */
  directives: string[];
}

/**
 * The field suffixes a subject-level or assessment-level Card Code can carry.
 *
 * ── Why the vocabulary lives HERE ───────────────────────────────────────────
 * It was declared in `card-codes.ts`, which is `server-only` — so the generator
 * could see it and no editor could. The validator therefore had to re-describe
 * the shape of a code with a loose regex, and a loose regex is exactly how
 * `$!gp1_es1_s1_omm` came to be accepted as well-formed: `_omm` matched
 * `_[a-z]+`. A misspelt suffix prints blank and passes the check that exists to
 * catch it printing blank.
 *
 * One definition, in a module both sides can import. `card-codes.ts` re-exports
 * it so nothing that already referred to it has to change.
 */
export const CARD_CODE_FIELDS = {
  om: 'Obtained marks',
  sm: 'Scaled marks',
  /* The school's own word for `sm`/`smm` — one value, two spellings. A CBSE
     column headed `Half Yearly (80)` means the WEIGHTAGE mark: what the paper
     came to on the card's scale rather than out of its own 100. */
  wm: 'Weightage marks',
  smm: 'Scaled maximum marks',
  wmm: 'Weightage maximum marks',
  mm: 'Maximum marks',
  gd: 'Grade',
  pc: 'Percentage',
  pm: 'Pass marks',
  gpt: 'Grade point',
  hm: 'Highest mark in the class',
  rs: 'Result',
} as const;

export type CardCodeField = keyof typeof CARD_CODE_FIELDS;

/**
 * Card Codes that name ONE thing and are not positional.
 *
 * Attendance, remarks and rank are recorded once per card, not per assessment,
 * so there is no `gp<n>_es<n>` to put in the middle of them. Listed exactly,
 * because "starts with `atd_`" would accept `atd_anything` — which is the same
 * silent blank the suffix list above exists to prevent.
 */
const FLAT_CODES = new Set([
  'atd_pd', 'atd_wd', 'atd_ad', 'atd_ld', 'atd_pcnt',
  'ds_remarks', 'ds_principal_remarks', 'ds_subject_remarks',
  'rnk_cls', 'rnk_of',
  // The card's own totals, and the child's identity in the compact spelling.
  'om', 'mm', 'pc', 'gd', 'rs',
  'studentname', 'admissionno', 'rollno', 'classname', 'sectionname',
]);

const SUFFIX = Object.keys(CARD_CODE_FIELDS).join('|');

/**
 * A positional code, matched on its exact grammar.
 *
 *     gp<n>                              a term's name
 *     es<n>                              an assessment's name
 *     s<n>                               a subject's name
 *     gp<n>_es<n>                        that assessment, in that term
 *     gp<n>_es<n>_<field>                a fact about the whole assessment
 *     gp<n>_es<n>_s<n>_<field>           a fact about one subject in it
 *     gp<n>_es<n>_s<n>_c<n>_<field>      …about one component of that subject
 *
 * `<field>` is one of the ten above and nothing else.
 */
const POSITIONAL = new RegExp(
  '^(?:' +
    // A name on its own: the term, the assessment, the subject.
    'gp\\d+|es\\d+|s\\d+' +
    // A fact about a subject in THIS card's assessment — `$!s1_om`.
    `|s\\d+_(?:${SUFFIX})` +
    // Its components/activities, and the rubrics under them. `c` and `a` are
    // the same row under two names; `_b<n>` is the statement being judged.
    `|s\\d+_(?:c|a)\\d+(?:_b\\d+)?(?:_(?:${SUFFIX}|nm))?` +
    // The assessment, named by term — and anything inside it.
    `|gp\\d+_es\\d+(?:_(?:${SUFFIX}))?` +
    `|gp\\d+_es\\d+_s\\d+(?:_(?:c|a)\\d+(?:_b\\d+)?)?(?:_(?:${SUFFIX}|nm))?` +
    // The scholastic total: a subject across a whole TERM, so no `es` in it —
    // and the Grand Total, which is the term across every subject, so no `s`.
    `|gp\\d+_s\\d+_scho(?:_(?:${SUFFIX}))?` +
    `|gp\\d+_scho(?:_(?:${SUFFIX}))?` +
  ')$',
);

/**
 * Readable spellings of a positional code.
 *
 * ── Why both exist ──────────────────────────────────────────────────────────
 * The two-letter suffixes — `om`, `mm`, `gd` — are compact and they are what
 * `mark-table.ts` generates and what every design built so far carries. They
 * are also opaque: `$!gp1_es1_s1_mm` cannot be read by the person maintaining
 * the card next year, and a school that spells the assessment `a1` and the
 * maximum `max` is not wrong, it is just writing the same thing legibly.
 *
 * So both resolve, and neither is "the" spelling. `$!gp1_a1_s1_max` and
 * `$!gp1_es1_s1_mm` are one value written two ways — the same rule
 * `variable-aliases.ts` applies to `$!studentname` and `{{student_name}}`.
 *
 * Nothing is renamed and nothing is emitted differently: this is a lookup
 * fallback, so every design already in the database is untouched.
 */
const ASSESSMENT_ALIAS = /(^|_)a(\d+)(?=_|$)/g;

const FIELD_ALIAS: Record<string, string> = {
  max: 'mm',
  maximum: 'mm',
  marks: 'om',
  obtained: 'om',
  grade: 'gd',
  percent: 'pc',
  percentage: 'pc',
  result: 'rs',
  scaled: 'sm',
  scaledmax: 'smm',
  pass: 'pm',
  passmarks: 'pm',
  gradepoint: 'gpt',
  highest: 'hm',
};

/**
 * The canonical spelling of a code written the readable way, or null when it
 * was already canonical.
 *
 * Deliberately narrow. `a` must be followed by digits, so `atd_pd` is not
 * touched; the field alias must be the WHOLE last segment, so `ds_remarks`
 * keeps its `remarks`. A rewrite that reached either of those would silently
 * redirect attendance and remarks to nothing.
 */
export function canonicalCardCode(code: string): string | null {
  let out = code.replace(ASSESSMENT_ALIAS, (_match, lead: string, digits: string) =>
    `${lead}es${digits}`,
  );

  const tail = /^(.*)_([a-z]+)$/.exec(out);
  if (tail && FIELD_ALIAS[tail[2]]) out = `${tail[1]}_${FIELD_ALIAS[tail[2]]}`;

  return out === code ? null : out;
}

/** Whether a `$!code` is one the report card engine could ever answer. */
export function isCardCode(code: string): boolean {
  if (FLAT_CODES.has(code) || POSITIONAL.test(code)) return true;
  const canonical = canonicalCardCode(code);
  return canonical !== null && (FLAT_CODES.has(canonical) || POSITIONAL.test(canonical));
}

/**
 * Check a design before it is saved.
 *
 * `extra` carries the tokens a kind resolves at print time without their being
 * rows in the registry — a preview's sample values, a document's own numbering.
 * Passed in rather than looked up, because only the caller knows which document
 * is being checked.
 *
 * Positional Card Codes are accepted on their grammar rather than against a
 * catalogue: a report card design is written for a class's configuration, and
 * the editor is not holding one child's marks to check `gp2_es1_s4_om`
 * against. Accepting a well-formed code beats crying wolf on every card in the
 * product — and a code that is well-formed but points past the end of the
 * school's own configuration is caught at publish, where the catalogue exists.
 */

export function checkTemplate(
  html: string,
  entries: VariableEntry[],
  extra: Iterable<string> = [],
): TemplateProblems {
  const known = new Set<string>();
  for (const item of entries) {
    known.add(item.token);
    if (item.alias) known.add(item.alias);
    if (item.erp) known.add(item.erp);
  }
  for (const token of extra) known.add(token.toLowerCase());

  /*
    An `ask_` token is known by construction — it is the design saying "no field
    answers this line, put a box on it". Reporting one as unresolved would
    flag, as a fault, the one thing on the page that is working exactly as the
    person who put it there intended.
  */
  return {
    unresolved: tokensIn(html).filter((token) => !known.has(token) && !isAskToken(token)),
    unknownCodes: codesIn(html).filter(
      (code) => !known.has(code) && !isCardCode(code) && !isAskToken(code),
    ),
    directives: checkDirectives(html),
  };
}
