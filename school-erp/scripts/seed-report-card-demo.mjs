/**
 * The three report cards DEMO prints.
 *
 *   Report Card            A4          unpinned   every assessment, by default
 *   Term I Report Card     A4 Landsc.  → HY       the term, with its group columns
 *   Annual Report Card     A4 Landsc.  → ANN      the year, term by term
 *
 * ── Why one general card and two pinned ones ────────────────────────────────
 * `resolveCard` scores a card pinned to the assessment at 4, a term card at 2,
 * an unpinned one at 0, and a card pinned to ANOTHER assessment at -1 (dropped).
 * So a card pinned to Term I would win for Unit Test I as well as the
 * Half-Yearly — and a unit test printed with a column headed "Unit Tests (20)"
 * containing the term's own average is a card that argues with itself.
 *
 * Pinning to the assessment that CLOSES each term is the exact statement: the
 * Half-Yearly is where Term I is totted up, the Annual is where the year is.
 * Everything else falls through to the general card, which is what it is for.
 *
 * ── Why the term cards are landscape ────────────────────────────────────────
 * A term card carries the ordinary six columns AND a combined column per
 * assessment group. Nine columns across 210mm renders as two-character cells
 * with the subject names wrapped three deep. 0353 added the landscape sizes for
 * exactly this.
 *
 * ── Why the Annual card charts terms instead of listing Term I's papers ─────
 * `guard_exam_group_member` refuses an assessment joining a group outside its
 * own term, and rightly: a group converts marks onto a scale that only means
 * something within one term, and one spanning two would double-count the year.
 * So the way a card shows the WHOLE year is `term_graph` (0349), which repeats
 * over the terms with each one's percentage, grade, rank and verdict. The
 * Annual card carries it under its own marks table.
 *
 * ── Why a script rather than SQL ────────────────────────────────────────────
 * `document_templates` stores BOTH `design_blocks` and the `html` compiled from
 * them, and the card that prints is the html. Pasting a rendered copy into a
 * .sql file makes a fixture that silently drifts the first time a block
 * compiler is edited. Here the blocks are the source and `compileBlocks` —
 * exactly what `saveReportCardDesign` calls — produces the html.
 *
 * Re-runnable: each card is matched by name and updated in place, so template
 * ids survive and the result runs that store one keep pointing at a real card.
 *
 *   set -a; . ./.env.local; set +a
 *   node --experimental-strip-types --import ./scripts/fixtures/register.mjs \
 *        scripts/seed-report-card-demo.mjs
 */
import { compileBlocks } from '@/features/templates/report-card-blocks';
import { sanitizeTemplateHtml } from '@/lib/html/sanitize-template';
import { DEMO_SCHOOL_ID as SCHOOL, demoClient } from './fixtures/demo-session.mjs';

/**
 * The palette.
 *
 * Deep emerald because that is the product's own accent and a school reading
 * both should feel one thing — and because it is dark enough to carry white
 * heading text and still photocopy as a solid band rather than grey mud. The
 * saturated backgrounds a screen can afford drink ink on paper; nothing here
 * fills an area larger than a table heading.
 */
const theme = {
  accent: '#065f46',
  onAccent: '#ffffff',
  ink: '#0f172a',
  muted: '#64748b',
  rule: '#cbd5e1',
  page: '#ffffff',
  fontFamily: "'Segoe UI', Roboto, sans-serif",
  fontSize: 11,
};

/**
 * The same palette a point smaller, for the landscape cards.
 *
 * A4 landscape is 210mm tall against portrait's 297, and a term card carries
 * more than the general one does — nine columns, nine rows, plus the totals.
 * At 11px it ran two millimetres over and every child's report printed as a
 * full page and a second page holding the signature line. One point off the
 * base size takes roughly a tenth off everything, because every other size in
 * the compiler is a multiple of this one.
 */
const compactTheme = { ...theme, fontSize: 10 };

/**
 * The blocks every card opens with: crest, title, details beside a photo box.
 *
 * Ids are named rather than minted, for the reason `starterCard`'s are: the
 * designer renders them as `data-block-id`, and a counter shared across server
 * requests hands the browser different ids than the server used. `prefix` keeps
 * three designs from sharing an id, which would collide in the same canvas when
 * one is copied from another.
 */
const opening = (prefix, titleText) => [
  { id: `${prefix}-header`, type: 'header', showAddress: true, showPhone: true },
  { id: `${prefix}-title`, type: 'title', text: titleText, align: 'center' },
  {
    id: `${prefix}-student`,
    type: 'student',
    columnsPerRow: 2,
    span: 68,
    valign: 'top',
    fields: [
      { token: 'student_name', label: 'Name' },
      { token: 'admission_no', label: 'Admission No' },
      { token: 'class', label: 'Class' },
      { token: 'section', label: 'Section' },
      { token: 'roll_no', label: 'Roll No' },
      { token: 'date', label: 'Issued' },
    ],
  },
  { id: `${prefix}-photo`, type: 'photo', photoHeight: 96, align: 'center', span: 32, valign: 'top' },
];

/** And the blocks every card closes with. */
const closing = (prefix, { remarks = ['remark_class', 'remark_principal'] } = {}) => [
  { id: `${prefix}-grade-key`, type: 'grade_key', text: 'Grading scale' },
  { id: `${prefix}-remarks`, type: 'remarks', remarks, lines: 1 },
  {
    id: `${prefix}-signatures`,
    type: 'signatures',
    signatories: ['Class Teacher', 'Principal', "Parent's Signature"],
  },
];

const totalsBlock = (prefix) => ({
  id: `${prefix}-totals`,
  type: 'totals',
  totals: [
    { token: 'total_marks', label: 'Total' },
    { token: 'total_max', label: 'Out of' },
    { token: 'exam_percentage', label: 'Percentage' },
    { token: 'exam_grade', label: 'Grade' },
    { token: 'rank', label: 'Rank' },
    { token: 'result', label: 'Result' },
  ],
});

/* -------------------------------------------------------------------------- */
/* 1. The general card — one assessment, portrait                             */
/* -------------------------------------------------------------------------- */

const generalBlocks = [
  ...opening('rc', '{{exam_name}} · {{academic_year}}'),

  /**
   * `line_result` is in it on purpose: a per-subject verdict is what turns a
   * row of numbers into something a parent can act on, and the pass rule that
   * produces it is the school's own (`exam_passfail_configs`), not this card's.
   */
  {
    id: 'rc-marks',
    type: 'marks_table',
    zebra: true,
    columns: [
      'line_no',
      'line_subject',
      'line_max',
      'line_marks',
      'line_percent',
      'line_grade',
      'line_result',
    ],
    headings: { line_subject: 'Subject', line_max: 'Max', line_marks: 'Marks Obtained' },
  },

  totalsBlock('rc'),

  /* A bar per subject beside the class average. The table already carries the
     figures, so this is not a repeat: it is the one part of the card a child
     reads before an adult explains it. */
  {
    id: 'rc-graph',
    type: 'subject_graph',
    barShare: 55,
    showClassAverage: true,
    text: 'How this compares with the class',
  },

  ...closing('rc'),
];

/* -------------------------------------------------------------------------- */
/* 2 & 3. The term cards — combined columns, landscape                        */
/* -------------------------------------------------------------------------- */

/**
 * A term card's marks table.
 *
 * `line_group_1` and `line_group_2` are the term's assessment groups BY
 * POSITION — the first and second group of whichever term the card is printed
 * for. That is why the headings are passed in: the design cannot name a group,
 * and "Combined 1" is not what a parent should read.
 *
 * The ordinary columns stay beside them and describe THIS assessment — the
 * paper that closes the term. A parent gets both readings on one line: what the
 * child scored in the final paper, and what the term adds up to.
 */
const termMarksTable = (prefix, groupOne, groupTwo) => ({
  id: `${prefix}-marks`,
  type: 'marks_table',
  zebra: true,
  columns: [
    'line_no',
    'line_subject',
    'line_group_1',
    'line_group_2',
    'line_max',
    'line_marks',
    'line_percent',
    'line_grade',
    'line_result',
  ],
  headings: {
    line_subject: 'Subject',
    line_group_1: groupOne,
    line_group_2: groupTwo,
    line_max: 'Max',
    line_marks: 'Marks',
  },
});

/**
 * No subject graph on a term card, on purpose.
 *
 * A4 landscape is 210mm tall, and the term table is nine columns and nine rows
 * before the totals. Adding a bar per subject took every child's card onto a
 * second sheet with four lines on it — a class of forty printed as eighty
 * pages, half of them nearly blank. The combined columns ARE this card's
 * reading of how the term went; the bar chart lives on the general card, where
 * there is room for it.
 */
const termOneBlocks = [
  ...opening('t1', 'Term I Report Card · {{academic_year}}'),
  termMarksTable('t1', 'Unit Tests (20)', 'Half-Yearly (80)'),
  totalsBlock('t1'),
  ...closing('t1', { remarks: ['remark_class'] }),
];

const annualBlocks = [
  ...opening('an', 'Annual Report Card · {{academic_year}}'),
  termMarksTable('an', 'Unit Tests (20)', 'Annual (80)'),
  totalsBlock('an'),
  /**
   * The year, term by term — the block that answers "how did Term I go?" on a
   * card printed in March. It is not the same list as the marks table (terms,
   * not subjects), which is why it repeats over its own `term_` group.
   */
  {
    id: 'an-terms',
    type: 'term_graph',
    barShare: 50,
    showClassAverage: true,
    text: 'The year, term by term',
  },
  ...closing('an', { remarks: ['remark_class'] }),
];

/* -------------------------------------------------------------------------- */

const sb = await demoClient();

const { data: exams, error: examError } = await sb
  .from('exams')
  .select('id, code, name')
  .eq('school_id', SCHOOL)
  .in('code', ['HY', 'ANN']);
if (examError) throw new Error(examError.message);

const examBy = new Map((exams ?? []).map((row) => [row.code, row.id]));

const cards = [
  {
    name: 'Report Card',
    pageSize: 'A4',
    blocks: generalBlocks,
    examId: null,
    note: 'the default card, every assessment',
  },
  {
    name: 'Term I Report Card',
    pageSize: 'A4 Landscape',
    blocks: termOneBlocks,
    theme: compactTheme,
    examId: examBy.get('HY') ?? null,
    note: 'pinned to the Half-Yearly, which closes Term I',
  },
  {
    name: 'Annual Report Card',
    pageSize: 'A4 Landscape',
    blocks: annualBlocks,
    theme: compactTheme,
    examId: examBy.get('ANN') ?? null,
    note: 'pinned to the Annual, which closes the year',
  },
];

for (const card of cards) {
  const html = sanitizeTemplateHtml(compileBlocks(card.blocks, card.theme ?? theme));

  const row = {
    school_id: SCHOOL,
    kind: 'report_card',
    name: card.name,
    page_size: card.pageSize,
    html,
    design_blocks: card.blocks,
    // The theme the html above was compiled with, not the shared one — the
    // designer re-compiles from `design_blocks` + `design_theme`, and storing a
    // different palette than the stored html was built from means the first
    // person to open the card and press Save silently changes how it prints.
    design_theme: card.theme ?? theme,
    exam_id: card.examId,
    // Never a term pin: a term card would outscore the general card for the
    // term's unit tests too. The exam pin says exactly which paper it is for.
    term_id: null,
    is_active: true,
    show_marks: true,
    show_grade: true,
    show_rank: true,
    show_result: true,
  };

  const { data: existing, error: readError } = await sb
    .from('document_templates')
    .select('id')
    .eq('school_id', SCHOOL)
    .eq('kind', 'report_card')
    .eq('name', card.name)
    .maybeSingle();
  if (readError) throw new Error(readError.message);

  if (existing) {
    // Updated in place — a result run stores `template_id`, and replacing the
    // row would leave every run already built pointing at a card that is gone.
    const { error } = await sb.from('document_templates').update(row).eq('id', existing.id);
    if (error) throw new Error(error.message);
    console.log(
      `✓ ${card.name} (${card.pageSize}) — ${card.blocks.length} blocks, ${html.length}b · ${card.note}`,
    );
  } else {
    const { error } = await sb.from('document_templates').insert(row);
    if (error) throw new Error(error.message);
    console.log(
      `+ ${card.name} (${card.pageSize}) — ${card.blocks.length} blocks, ${html.length}b · ${card.note}`,
    );
  }
}

/*
  Any OTHER unpinned card is a rival general card, and `resolveCard` would have
  to break the tie by list order — which is to say, arbitrarily.
*/
const { data: rivals } = await sb
  .from('document_templates')
  .select('id, name')
  .eq('school_id', SCHOOL)
  .eq('kind', 'report_card')
  .eq('is_active', true)
  .is('exam_id', null)
  .is('term_id', null)
  .neq('name', 'Report Card');

for (const rival of rivals ?? []) {
  const { error } = await sb
    .from('document_templates')
    .update({ is_active: false })
    .eq('id', rival.id);
  if (error) throw new Error(error.message);
  console.log(`– deactivated rival general card "${rival.name}"`);
}
