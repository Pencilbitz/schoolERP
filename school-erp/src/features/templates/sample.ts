import { barRowsFrom } from '@/features/templates/report-card-blocks';
import type { RowGroups } from '@/features/templates/merge';
import { formatDate } from '@/lib/format';
import type { TemplateKind } from '@/types/database';

/**
 * How many component and assessment columns a sample line answers for.
 *
 * The same two numbers as `COMPONENT_SLOTS` and `ASSESSMENT_SLOTS` in
 * `report-card-print.ts`, restated rather than imported: that module is
 * `server-only` and this one is read by the designer in the browser. They are
 * the ceiling the ENGINE declares every slot up to, and the preview has to
 * answer for every slot the engine declares — a slot the engine fills with an
 * empty string and the sample leaves undefined is the difference between a
 * blank cell and `{{line_col_5}}` printed across the card being designed.
 */
const COMPONENT_SLOTS = 6;
const ASSESSMENT_SLOTS = 8;

/**
 * The two axes a subject line carries besides its own total (0360).
 *
 * `components` is the subject marked in pieces — Written and Internal — and
 * `year` is the same subject in each assessment the year has run. Kept beside
 * the rows rather than typed into them: the two axes are fifty cells a line,
 * and a sample table nobody can read is a sample table that stops being true
 * to the print path.
 *
 * The figures are the ones the row itself carries. English scores 88 because
 * it scored 70 of 80 written and 18 of 20 internal, and 88 is what it scored in
 * the Half Yearly — a designer laying a component column beside a total column
 * has to see them agree, or the preview cannot be used to check the layout.
 */
const SUBJECT_DETAIL: Record<
  string,
  {
    components: { name: string; max: string; mark: string; grade: string }[];
    /** One entry per assessment, in the order the card shows them. */
    year: { mark: string; grade: string }[];
  }
> = {
  English: {
    components: [
      { name: 'Written', max: '80', mark: '70', grade: 'A1' },
      { name: 'Internal Assessment', max: '20', mark: '18', grade: 'A1' },
    ],
    year: [
      { mark: '18', grade: 'A1' },
      { mark: '88', grade: 'A1' },
    ],
  },
  Mathematics: {
    components: [
      { name: 'Written', max: '80', mark: '58', grade: 'B1' },
      { name: 'Internal Assessment', max: '20', mark: '16', grade: 'A2' },
    ],
    year: [
      { mark: '15', grade: 'B1' },
      { mark: '74', grade: 'B1' },
    ],
  },
  'Environmental Awareness': {
    components: [
      { name: 'Written', max: '80', mark: '73', grade: 'A1' },
      { name: 'Internal Assessment', max: '20', mark: '18', grade: 'A1' },
    ],
    year: [
      { mark: '19', grade: 'A1' },
      { mark: '91', grade: 'A1' },
    ],
  },
  /* The absent paper, in both axes. `AB` in the component cells for the same
     reason `line_marks` carries it: the child did not sit the paper, which is
     not the same statement as a nought. */
  'Second Language — Hindi': {
    components: [
      { name: 'Written', max: '80', mark: 'AB', grade: '—' },
      { name: 'Internal Assessment', max: '20', mark: '14', grade: 'B2' },
    ],
    year: [
      { mark: '14', grade: 'B2' },
      { mark: 'AB', grade: '—' },
    ],
  },
  /* A co-scholastic subject has no components and no marks — only a grade, in
     each assessment. It is the row that shows a designer why every one of
     these columns must tolerate being empty. */
  'Art & Craft': {
    components: [],
    year: [
      { mark: '', grade: 'Excellent' },
      { mark: '', grade: 'Excellent' },
    ],
  },
};

/**
 * One sample line's component and assessment cells, in the engine's shapes.
 *
 * Mirrors `componentCells` and `assessmentCells` in `report-card-print.ts`,
 * including the `_marks` spelling of the bare cell and the empty string for a
 * slot the subject does not have.
 */
function detailCells(subject: string): Record<string, string> {
  const detail = SUBJECT_DETAIL[subject];
  const cells: Record<string, string> = {};

  for (let slot = 1; slot <= COMPONENT_SLOTS; slot += 1) {
    const at = detail?.components[slot - 1];
    cells[`line_col_${slot}_name`] = at?.name ?? '';
    cells[`line_col_${slot}_max`] = at?.max ?? '';
    cells[`line_col_${slot}`] = at?.mark ?? '';
    cells[`line_col_${slot}_grade`] = at?.grade ?? '';
    cells[`line_col_${slot}_marks`] = at?.mark ?? '';
  }

  for (let slot = 1; slot <= ASSESSMENT_SLOTS; slot += 1) {
    const at = detail?.year[slot - 1];
    cells[`line_exam_${slot}`] = at?.mark ?? '';
    cells[`line_exam_${slot}_grade`] = at?.grade ?? '';
    cells[`line_exam_${slot}_marks`] = at?.mark ?? '';
  }

  /* The sample term has two combined columns. Three and four are declared
     empty, exactly as the engine declares them, so a card designed with four
     previews as it will print for a term that has two. */
  cells.line_group_3 = '';
  cells.line_group_4 = '';

  return cells;
}

/**
 * `{{subject_N_*}}` for the designer's preview.
 *
 * Derived from `sampleRowsFor('report_card')` rather than typed out again: the
 * repeating table and the addressable slots must show the same child, or a
 * designer laying out both halves of one card sees two different sets of marks.
 */
function sampleSubjectSlots(): Record<string, string> {
  const rows = sampleRowsFor('report_card') ?? [];
  const out: Record<string, string> = { subject_count: String(rows.length) };

  for (let slot = 1; slot <= 20; slot += 1) {
    const cells = rows[slot - 1];
    const at = (token: string) => cells?.[token] ?? '';

    out[`subject_${slot}_name`] = at('line_subject');
    out[`subject_${slot}_max`] = at('line_max');
    out[`subject_${slot}_marks`] = at('line_marks');
    out[`subject_${slot}_percent`] = at('line_percent');
    /* Both spellings, because the engine publishes both — a preview that
       answered only the short one would report the other as unresolved. */
    out[`subject_${slot}_percentage`] = at('line_percent');
    out[`subject_${slot}_grade`] = at('line_grade');
    out[`subject_${slot}_result`] = at('line_result');
    out[`subject_${slot}_class_percent`] = at('line_class_percent');
    out[`subject_${slot}_bar`] = cells ? at('line_bar') : '0';
    out[`subject_${slot}_bar_rest`] = cells ? at('line_bar_rest') : '100';
    for (const seq of [1, 2, 3, 4]) {
      out[`subject_${slot}_group_${seq}`] = at(`line_group_${seq}`);
    }
    /* And the subject's own components, addressable one at a time —
       `{{subject_2_col_1}}` is Mathematics' written mark. */
    for (let col = 1; col <= COMPONENT_SLOTS; col += 1) {
      out[`subject_${slot}_col_${col}`] = at(`line_col_${col}`);
      out[`subject_${slot}_col_${col}_name`] = at(`line_col_${col}_name`);
      out[`subject_${slot}_col_${col}_max`] = at(`line_col_${col}_max`);
      out[`subject_${slot}_col_${col}_grade`] = at(`line_col_${col}_grade`);
      out[`subject_${slot}_col_${col}_marks`] = at(`line_col_${col}`);
    }
  }

  return out;
}

/**
 * The slots a card may address and this child does not fill.
 *
 * The engine declares every slot up to its ceiling and resolves the unused ones
 * to an empty string — that is what stops a design laid out for eight
 * assessments printing `{{exam_7_total}}` down a year that has run two. The
 * preview declares them for exactly the same reason, and writing them out one
 * by one would be forty lines of `''`.
 */
const emptySlots = (prefixes: string[], suffixes: string[]): Record<string, string> =>
  Object.fromEntries(prefixes.flatMap((prefix) => suffixes.map((suffix) => [`${prefix}${suffix}`, ''])));

/**
 * Placeholder values used by the designer's preview.
 *
 * Real records are not loaded here — a school designing a form should see the
 * layout, not another applicant's data.
 */
export function sampleMergeValues(schoolName: string): Record<string, string> {
  const today = formatDate(new Date().toISOString().slice(0, 10));

  return {
    student_name: 'Aarav Sharma',
    first_name: 'Aarav',
    middle_name: 'Kumar',
    last_name: 'Sharma',
    dob: '12 Apr 2015',
    age_as_on: '10',
    gender: 'Male',
    birth_place: 'Pune',
    nationality: 'Indian',
    religion: 'Hindu',
    caste: 'General',
    category: 'General',
    blood_group: 'O+',
    identification_marks: 'Mole on left cheek',
    mother_tongue: 'Marathi',

    class: 'Grade 5',
    /* The same class under the name the report card's vocabulary gives it.
       Two tokens for one fact is not this file's doing — `{{class}}` is the
       admission palette's and `{{class_name}}` the card's — but a preview that
       answers only one of them shows raw braces on whichever design guessed
       the other. */
    class_name: 'Grade 5',
    section: 'A',
    aadhaar_no: '4821 6690 1173',
    // A report card prints the roll number beside the name, and without a
    // sample the preview shows `{{roll_no}}` in the box whose width is being
    // judged. Every kind that offers a token should be able to preview it.
    roll_no: '17',
    /*
     * A transparent pixel, matching what the print path substitutes for a
     * child with no photo on file. The preview then shows the EMPTY frame,
     * which is the case a school is actually laying out for — most children
     * have no photo, and a designer that previewed a filled box would size the
     * frame for a picture that mostly is not there.
     */
    student_photo:
      'data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7',
    admission_no: 'ADM0042',
    admission_date: today,
    enquiry_no: 'ENQ0117',
    application_no: 'APP0064',
    academic_year: '2025-2026',
    letter_no: 'TRA/Grade 5/003',

    parent_name: 'Rohit Sharma',
    father_name: 'Rohit Sharma',
    mother_name: 'Priya Sharma',
    phone: '+91 98765 43210',
    /* `{{mobile}}` and `{{father_mobile}}` are the contact palette's spellings
       of the number `{{phone}}` already answers, and `{{guardian_name}}` of the
       parent — all three offered in the keyword panel, so all three previewed
       here (0364). */
    mobile: '+91 98765 43210',
    father_mobile: '+91 98765 43210',
    guardian_name: 'Rohit Sharma',
    email: 'rohit.sharma@example.com',
    address: '14 Ridgeview Apartments, Kothrud, Pune 411038',
    occupation: 'Civil Engineer',
    annual_income: '850000',

    previous_school: 'Sunrise Primary School',
    passout_class: 'Grade 4',
    board: 'CBSE',
    percentage: '86',

    /*
     * The examination palette (0108). Without these a report card preview
     * prints `{{exam_percentage}}` in the box whose width the school is trying
     * to decide, which is the one thing the preview is for.
     */
    exam_name: 'Half Yearly Examination',
    total_marks: '296',
    total_max: '350',
    exam_percentage: '84.57%',
    exam_grade: 'A2',
    rank: '4',
    rank_of: '38',
    subjects_counted: '4',
    absent_count: '1',
    result: 'Pass',
    grace_marks: '',
    grade_key: 'A1 91-100 · A2 81-90 · B1 71-80 · B2 61-70 · C1 51-60',

    /*
     * The register on the card (0362). Sampled with a real school year's
     * numbers rather than round ones, because the box a school is sizing has
     * to hold three digits and a percentage with a decimal in it.
     */
    attendance_working_days: '212',
    attendance_present_days: '198',
    attendance_absent_days: '10',
    attendance_leave_days: '4',
    attendance_percentage: '93.4%',

    /*
     * The component HEADINGS, written once above rows that repeat — the same
     * split every line's `{{line_col_N_name}}` carries.
     */
    col_1_name: 'Written',
    col_1_max: '80',
    col_2_name: 'Internal Assessment',
    col_2_max: '20',
    ...emptySlots(['col_3', 'col_4', 'col_5', 'col_6'], ['_name', '_max']),

    /*
     * The year's assessments, as a consolidated card heads and foots them.
     *
     * Two that have run and one that has not: a card is designed in October
     * and printed in March, so the state a designer most needs to see laid out
     * is the column whose examination has not happened yet — which prints
     * blank, not zero. The second is the Half Yearly the headline block above
     * describes, so the totals down the card and the totals across it agree.
     */
    exam_1_name: 'Unit Test 1',
    exam_1_total: '66',
    exam_1_out_of: '80',
    exam_1_percent: '82.50%',
    exam_1_percentage: '82.50%',
    exam_1_grade: 'A2',
    exam_1_result: 'Pass',
    exam_2_name: 'Half Yearly Examination',
    exam_2_total: '296',
    exam_2_out_of: '350',
    exam_2_percent: '84.57%',
    exam_2_percentage: '84.57%',
    exam_2_grade: 'A2',
    exam_2_result: 'Pass',
    exam_3_name: 'Annual Examination',
    ...emptySlots(
      ['exam_3'],
      ['_total', '_out_of', '_percent', '_percentage', '_grade', '_result'],
    ),
    ...emptySlots(
      ['exam_4', 'exam_5', 'exam_6', 'exam_7', 'exam_8'],
      ['_name', '_total', '_out_of', '_percent', '_percentage', '_grade', '_result'],
    ),

    /*
     * The addressable subject slots, so a design that places a PARTICULAR
     * subject previews with a figure in it rather than raw braces. Filled from
     * the same five sample lines the repeating table uses, so a designer
     * comparing the two ways of laying out a card sees one set of marks.
     *
     * Slots past the sample's own length resolve to an empty string, which is
     * exactly what the print path does for a class that teaches fewer subjects
     * than the design has room for.
     */
    ...sampleSubjectSlots(),
    remark_subject: 'Reads fluently and with expression.',
    remark_class: 'A cheerful worker who has settled well this term.',
    remark_principal: 'Keep it up.',
    passout_year: '2025',

    // Certificates. Present here as well as in the LABELS panel because the
    // designer treats "not a known field and not a sample value" as an
    // unresolved token, and warning about a token that resolves perfectly well
    // at print time trains people to ignore the warning.
    fee_category: 'General',
    challan_no: 'CHL0117',
    issue_date: today,
    valid_till: '10 Jan 2026',
    bank_name: 'State Bank of India',
    bank_account_no: '3814 2299 0071',
    bank_ifsc: 'SBIN0004512',
    bank_branch: 'Kothrud, Pune',
    total_amount: '55,500.00',
    total_words: 'Fifty Five Thousand Five Hundred Rupees Only',
    total_charged: '74,000.00',
    total_paid: '55,500.00',
    total_due: '18,500.00',
    line_count: '3',

    /*
     * The concession block (0535).
     *
     * Sampled with a discount that actually bites, because the layout problem a
     * designer has here is column width: "Before concession" and "Concession
     * given" are two money columns added to a table that already had one, and a
     * preview showing them empty would hide the wrap. The figures agree —
     * 86,000 less 12,000 is the 74,000 `total_charged` above states — since a
     * designer checking their own arithmetic against the preview should find it
     * adds up rather than learn to distrust it.
     *
     * `concession_names` carries two, joined the way the print path joins them:
     * one name would not show a design whether its line has room for a list.
     */
    total_gross: '86,000.00',
    total_concession: '12,000.00',
    total_net: '74,000.00',
    concession_percent: '13.95%',
    concession_names: 'Staff ward — 50% of tuition · Sibling concession',
    concession_count: '2',

    /*
     * The penalty and the balance (0536).
     *
     * `total_balance` is deliberately NOT `total_due` above it — the two carry
     * different arithmetic (a waiver counts in one and not the other) and a
     * preview that showed one figure for both would hide the distinction from
     * the person choosing between them.
     *
     * The fine is sampled non-zero on purpose. A design's "Late fee" line is the
     * one a school lays out and then never sees filled, because the previewed
     * child is always paid up — and a row that previews blank gets deleted.
     */
    total_balance: '18,500.00',
    total_fine: '450.00',
    total_overdue: '6,000.00',
    overdue_count: '2',

    /*
     * The two reversal documents (0276). Here for the reason the certificate
     * tokens directly above are: the designer treats "not a known field and not
     * a sample value" as unresolved, and warning about six tokens that resolve
     * perfectly well at print time is how a school learns to ignore the
     * warning that matters.
     *
     * `amount` is deliberately the plain word rather than `refund_amount` or
     * `cancelled_amount`: one design serves both papers, and a token whose name
     * asserted which one it was would be wrong on the other.
     */
    cancellation_no: 'CAN0042',
    refund_no: 'RF0018',
    document_no: 'CAN0042',
    receipt_date: '12 Apr 2026',
    amount: '18,500.00',
    reason: 'Cheque returned unpaid by the bank.',
    approved_by: 'Asha Menon',
    decided_on: today,

    receipt_no: 'RCP0231',
    /*
     * The wallet's own three (0284). A deposit receipt is the one paper that
     * carries a number that is not the fee receipt's, and a balance that is
     * money the school is holding rather than money it has earned — so both
     * are previewed, and `{{held_amount}}` agrees with the balance because on
     * a pure deposit they are the same figure.
     */
    wallet_no: 'WAL0009',
    wallet_balance: '12,000.00',
    held_amount: '12,000.00',
    fee_amount: '1500.00',
    amount_words: 'One Thousand Five Hundred Rupees Only',
    payment_mode: 'Cash',
    /*
     * A split payment in the preview (0317), because a design that carries the
     * breakdown has to be laid out against a realistic one — a single-mode
     * sample would show one short line and hide the wrap the real case causes.
     */
    payment_modes: 'Cash ₹2,000.00 · Online transfer ₹8,000.00 · HDFCN52026090112345',
    payment_summary: 'Cash ₹2,000.00 · Online transfer ₹8,000.00 · HDFCN52026090112345',
    payment_date: today,
    fee_for: 'Application Fee',
    reference_no: 'UTR8842190',
    remark: 'Paid at the school counter.',

    /*
     * The three a signed, numbered document cannot do without.
     *
     * They were missing for the same reason the block above says the others
     * were added, and the cost is higher here: the fee certificate starters and
     * every ready-made certificate in the library carry `{{certificate_no}}` at
     * the head and `{{signatory_name}}` over the signature line, so a school
     * comparing designs in "Start from a design" read raw braces exactly where
     * its own number and its principal's name will print. A preview that shows
     * the plumbing at the two most formal points on the page reads as a broken
     * design, and the school picks the other one.
     *
     * `student_address` belongs with them: it is answered by `documentValues`
     * from the school's own receipt setting, so it resolves at print time and
     * had no reason to look unresolved here.
     */
    certificate_no: 'FEE/2025-26/0031',
    signatory_name: 'Meera Iyer',
    signatory_role: 'Principal',
    student_address: '14 Ridgeview Apartments, Kothrud, Pune 411038',

    school_name: schoolName,
    school_address: '—',
    school_phone: '—',
    school_email: '—',
    school_board: '—',
    date: today,
  };
}

/**
 * Sample rows for the designer's preview, per kind.
 *
 * Three rather than one, because the point of the preview is to show that the
 * row REPEATS. A single sample line looks exactly like a template that does not
 * repeat at all, which is the misunderstanding this whole feature exists to
 * end.
 *
 * Returns undefined for kinds with no repeating row, which is what
 * `renderTemplate` expects when there is nothing to expand.
 */
/**
 * The year, for a card that charts it — 0349's term block.
 *
 * Three terms with the last one empty on purpose: a card is designed in
 * October and printed in March, so the state a designer most needs to see is
 * the term that has not happened yet.
 */
export const SAMPLE_TERM_ROWS: Record<string, string>[] = [
  { term_name: 'Term I', term_percent: '78.4%', term_class_percent: '74.1%', term_bar: '78', term_bar_rest: '22', term_grade: 'B1', term_result: 'Pass', term_rank: '6', term_rank_of: '32' },
  { term_name: 'Term II', term_percent: '84.6%', term_class_percent: '76.0%', term_bar: '85', term_bar_rest: '15', term_grade: 'A2', term_result: 'Pass', term_rank: '4', term_rank_of: '32' },
  { term_name: 'Term III', term_percent: '', term_class_percent: '', term_bar: '0', term_bar_rest: '100', term_grade: '—', term_result: '', term_rank: '', term_rank_of: '' },
];

/**
 * The repeating groups a sample card needs beyond its subject lines.
 *
 * ── Why this exists ───────────────────────────────────────────────────────
 * `expandRows` removes a row whose group is EMPTY and leaves `{{token}}` in
 * place when the group was never declared at all — deliberately, so a designer
 * can see which placeholder did not resolve. That is right in the designer and
 * wrong in a thumbnail: the gallery and the preview dialog passed `lines` only,
 * so a card carrying a subject chart or a term chart showed literal
 * `{{bar_subject}}` and `{{term_name}}` rows in the picture, while the canvas
 * beside it drew bars. `previewDocument`'s whole contract is that the small
 * picture and the big one are the same render.
 *
 * The bars are derived from the sample lines rather than listed again, so the
 * chart and the table in a preview can never disagree about a subject.
 */
export function sampleGroupsFor(kind: TemplateKind): RowGroups | undefined {
  if (kind !== 'report_card') return undefined;
  return { term: SAMPLE_TERM_ROWS, bar: barRowsFrom(sampleRowsFor('report_card') ?? []) };
}

export function sampleRowsFor(kind: TemplateKind): Record<string, string>[] | undefined {
  if (kind === 'receipt') {
    /*
     * The four rows a receipt designer has to be able to see (0542).
     *
     * `line_particular` is the head's LABEL where it has one, which is why rows
     * 2 and 3 read "Tuition" rather than "Tuition Fee" and "Composite Fee" — a
     * designer laying out the column is choosing its width against the words
     * that will actually print.
     *
     * Row 1 is an arrear, so `line_session` previews filled on one line and
     * empty on the rest, exactly as it prints (0275). Row 1 also carries the
     * penalty, because a "Late fee" column is the one a school lays out and then
     * never sees filled — the previewed child is always paid up, and a column
     * that previews blank gets deleted. And it carries no concession, because
     * what is brought forward is already net of the closed year's discount.
     *
     * Rows 2 and 4 are discounted and row 3 is not, which is the case a school
     * needs to see: a bus fare is never reduced. Every row's gross less its
     * concession is its amount, so a designer checking the arithmetic against
     * the preview finds it adds up rather than learning to distrust it.
     */
    return [
      { line_no: '1', line_particular: 'Tuition Fee', line_installment: 'Term 3', line_session: '2024-25', line_gross: '₹4,000.00', line_concession: '', line_fine: '₹300.00', line_amount: '₹4,000.00', line_total: '₹4,300.00' },
      { line_no: '2', line_particular: 'Tuition', line_installment: 'April', line_session: '', line_gross: '₹6,000.00', line_concession: '₹1,500.00', line_fine: '', line_amount: '₹4,500.00', line_total: '₹4,500.00' },
      { line_no: '3', line_particular: 'Transport Fee', line_installment: 'April', line_session: '', line_gross: '₹1,200.00', line_concession: '', line_fine: '', line_amount: '₹1,200.00', line_total: '₹1,200.00' },
      { line_no: '4', line_particular: 'Examination Fee', line_installment: 'Full year', line_session: '', line_gross: '₹1,000.00', line_concession: '₹200.00', line_fine: '', line_amount: '₹800.00', line_total: '₹800.00' },
    ];
  }

  /**
   * One line per named application fee (0235). Not the receipt's rows: an
   * application fee has no instalment, and it is collected at a pipeline step
   * rather than in a month.
   */
  if (kind === 'admission_receipt') {
    return [
      { line_no: '1', line_particular: 'Application form fee', line_stage: 'Enquiry', line_amount: '₹500.00' },
      { line_no: '2', line_particular: 'Prospectus', line_stage: 'Application', line_amount: '₹250.00' },
    ];
  }

  if (kind === 'fee_paid_certificate') {
    return [
      { line_no: '1', line_receipt_no: 'RCP0184', line_date: '12 Apr 2025', line_particular: 'Term 1 Fees', line_mode: 'Online', line_reference: 'UTR8842190', line_amount: '₹18,500.00' },
      { line_no: '2', line_receipt_no: 'RCP0402', line_date: '09 Aug 2025', line_particular: 'Term 2 Fees', line_mode: 'Cheque', line_reference: '778812', line_amount: '₹18,500.00' },
      { line_no: '3', line_receipt_no: 'RCP0761', line_date: '11 Dec 2025', line_particular: 'Term 3 Fees', line_mode: 'Cash', line_reference: '', line_amount: '₹18,500.00' },
    ];
  }

  if (kind === 'fee_challan') {
    return [
      /* The first row carries an arrear on purpose. A designer laying out
         `{{line_session}}` has to be able to see it filled on one line and
         empty on the rest, which is exactly how it prints (0275). */
      /* `line_concession` is filled on the discounted rows and empty on the
         rest, which is exactly how it prints — and the transport row shows the
         case a school needs to see, since a bus fare is never discounted. The
         arrear row carries a gross equal to its amount: what is brought forward
         is already net of last year's concession (0535). */
      { line_no: '1', line_particular: 'Tuition Fee', line_installment: 'Term 3', line_session: '2024-25', line_due_date: '10 Jan 2025', line_gross: '₹4,000.00', line_concession: '', line_fine: '', line_amount: '₹4,000.00' },
      /* The carried-forward penalty, which is a line of its own and the only
         row `{{line_fine}}` is ever filled on (0536). */
      { line_no: '2', line_particular: 'Late fee', line_installment: 'Frozen at the year\u2019s close', line_session: '2024-25', line_due_date: '31 Mar 2025', line_gross: '₹300.00', line_concession: '', line_fine: '₹300.00', line_amount: '₹300.00' },
      { line_no: '3', line_particular: 'Tuition Fee', line_installment: 'January', line_session: '', line_due_date: '10 Jan 2026', line_gross: '₹9,000.00', line_concession: '₹3,000.00', line_fine: '', line_amount: '₹6,000.00' },
      { line_no: '4', line_particular: 'Transport Fee', line_installment: 'January', line_session: '', line_due_date: '10 Jan 2026', line_gross: '₹1,200.00', line_concession: '', line_fine: '', line_amount: '₹1,200.00' },
      { line_no: '5', line_particular: 'Examination Fee', line_installment: 'Full year', line_session: '', line_due_date: '01 Feb 2026', line_gross: '₹1,000.00', line_concession: '₹200.00', line_fine: '', line_amount: '₹800.00' },
    ];
  }

  /**
   * One line per subject (0072). Deliberately not four clean rows: a report
   * card designer has to see the two states that break a layout — a subject
   * the child was absent for, which prints `AB` where a number goes, and a
   * long subject name that decides how wide the first column has to be.
   */
  if (kind === 'report_card') {
    /*
     * `detailCells` adds the component and across-the-year cells to every line
     * — `{{line_col_1}}`, `{{line_exam_2}}` and the rest of 0360's columns.
     *
     * They are added rather than typed in because they are derived from the
     * mark the row already shows, and because a cell the sample omits does NOT
     * preview blank: `expandRows` leaves a token it has no cell for exactly
     * where it stands, so a marks table carrying a component column printed
     * `{{line_col_1}}` down every row of the designer's canvas.
     */
    return [
      /*
       * `line_group_1` / `line_group_2` are 0346's combined columns. Sampled
       * because a term card is the case landscape and the group feature exist
       * for, and without them the designer canvas shows raw `{{line_group_1}}`
       * in the very column the school is laying out.
       *
       * The last row is co-scholastic: a grade and nothing else, which is what
       * the print path sends for one. It is the row that shows a designer why
       * the number columns must tolerate being empty.
       */
      { line_no: '1', line_subject: 'English', line_max: '100', line_marks: '88', line_percent: '88.0%', line_grade: 'A1', line_result: 'Pass', line_bar: '88', line_bar_rest: '12', line_class_percent: '82.4%', line_group_1: '16.3', line_group_2: '70.4' },
      { line_no: '2', line_subject: 'Mathematics', line_max: '100', line_marks: '74', line_percent: '74.0%', line_grade: 'B1', line_result: 'Pass', line_bar: '74', line_bar_rest: '26', line_class_percent: '71.9%', line_group_1: '14.8', line_group_2: '59.2' },
      { line_no: '3', line_subject: 'Environmental Awareness', line_max: '100', line_marks: '91', line_percent: '91.0%', line_grade: 'A1', line_result: 'Pass', line_bar: '91', line_bar_rest: '9', line_class_percent: '84.0%', line_group_1: '18.1', line_group_2: '72.8' },
      { line_no: '4', line_subject: 'Second Language — Hindi', line_max: '100', line_marks: 'AB', line_percent: '', line_grade: '—', line_result: 'Absent', line_bar: '0', line_bar_rest: '100', line_class_percent: '69.5%', line_group_1: '—', line_group_2: '—' },
      { line_no: '5', line_subject: 'Art & Craft', line_max: '', line_marks: '', line_percent: '', line_grade: 'Excellent', line_result: '', line_bar: '0', line_bar_rest: '100', line_class_percent: '', line_group_1: '', line_group_2: '' },
    ].map((line) => ({ ...line, ...detailCells(line.line_subject) }));
  }

  if (kind === 'fee_due_certificate') {
    return [
      /* `line_charged` is `line_gross` less `line_concession`, so the three read
         across as a sum a parent can check (0535). */
      /* The first row is past its due date and the others are not, so a design
         laying out `{{line_fine}}` sees the column filled once and blank twice —
         which is how a reminder actually prints (0536). */
      { line_no: '1', line_particular: 'Tuition Fee', line_installment: 'January', line_due_date: '10 Jan 2026', line_gross: '₹9,000.00', line_concession: '₹3,000.00', line_charged: '₹6,000.00', line_paid: '₹0.00', line_amount: '₹6,000.00', line_fine: '₹450.00' },
      { line_no: '2', line_particular: 'Transport Fee', line_installment: 'January', line_due_date: '10 Jan 2026', line_gross: '₹1,200.00', line_concession: '', line_charged: '₹1,200.00', line_paid: '₹500.00', line_amount: '₹700.00', line_fine: '' },
      { line_no: '3', line_particular: 'Examination Fee', line_installment: 'Full year', line_due_date: '01 Feb 2026', line_gross: '₹1,000.00', line_concession: '₹200.00', line_charged: '₹800.00', line_paid: '₹0.00', line_amount: '₹800.00', line_fine: '' },
    ];
  }

  return undefined;
}
