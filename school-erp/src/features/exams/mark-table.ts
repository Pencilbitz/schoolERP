import { HIDE_IF_EMPTY } from '@/features/templates/merge';

/**
 * The Dynamic Mark Table — the generator behind the designer's dialog.
 *
 * ── What it is ────────────────────────────────────────────────────────────
 * A school describes the table it wants — which terms, which assessments,
 * which subjects, in which direction, carrying which metrics — and this emits
 * the HTML, with `$!` Card Codes in every cell. Nobody types a code.
 *
 * ── Why it is a pure function and not part of the dialog ───────────────────
 * The dialog's Live Preview and the table it finally inserts MUST be the same
 * markup. Two code paths for "what this table looks like" is how a preview
 * comes to lie, and it is the one thing a preview exists not to do. So the
 * dialog renders this and inserts this.
 *
 * It is also why this file knows nothing about React, the database or the
 * session: it turns options into a string, which makes it trivially testable
 * against a real school's configuration.
 *
 * ── Static and Dynamic sequences ──────────────────────────────────────────
 * STATIC means the school typed the positions — `2,3,4,5,6,7,1` — and wants
 * exactly those, in that order, because its card has always read that way.
 *
 * DYNAMIC means "whatever this class actually teaches". The table is emitted
 * to its full width and every subject row carries `data-hide-if-empty`, so a
 * class with six subjects drops the rest at render time. That is the same
 * mechanism a repeating row already uses, and it is why one design serves a
 * five-subject class and a ten-subject one.
 */

export type MarkTableLayout = 'subject_x_assessment' | 'assessment_x_subject';

/** A metric that can be shown per subject, per assessment. */
export type SubjectMetric =
  | 'marks'
  | 'grade'
  | 'percentage'
  | 'scaled_marks'
  | 'max_marks'
  | 'scaled_max_marks'
  | 'pass_marks'
  | 'grade_points'
  | 'highest_mark';

/** A metric summarising a whole assessment. */
export type AssessmentMetric = 'total' | 'grade' | 'percentage';

/** A figure summarising the whole card. */
export type TotalMetric =
  | 'grand_total'
  | 'grand_total_grade'
  | 'grand_total_percentage'
  | 'grand_total_max_marks'
  | 'overall_rank';

export interface MarkTableTerm {
  /** `gp<n>` — where the term sits in the year. */
  termOrder: number;
  /** `es<n>` positions to show, in order. */
  assessmentSeq: number[];
  /** `s<n>` positions to show, in order. */
  subjectSeq: number[];
}

export interface MarkTableOptions {
  layout: MarkTableLayout;
  /** Group the assessment columns under a term heading row. */
  includeTerm: boolean;
  /** Whether assessments run across the table or down it. */
  assessmentDirection: 'columns' | 'rows';
  /** `static` honours the typed sequences; `dynamic` hides what a class lacks. */
  sequence: 'static' | 'dynamic';
  terms: MarkTableTerm[];
  subjectMetrics: SubjectMetric[];
  assessmentMetrics: AssessmentMetric[];
  totals: TotalMetric[];
  /**
   * A "Marks Obtained" and "Grade" column at the end of each TERM, and a Grand
   * Total row under the table.
   *
   * The two columns a CBSE scholastic block ends every term with — the term's
   * assessments added up per subject, and the band against that total. They are
   * `$!gp<t>_s<n>_scho_om` and `_gd`, which carry no `es` because the total
   * belongs to the term rather than to any assessment in it.
   *
   * Off by default: a card that reports a single assessment has nothing to
   * total, and a column headed "Marks Obtained" beside one paper is a column
   * repeating the paper beside it.
   */
  termTotals?: boolean;

  /** Leading column heading. */
  rowHeading?: string;
  /** The class the table's cells are drawn from. */
  tableClass?: string;
}

/** Metric → the Card Code suffix that answers it. */
const SUBJECT_SUFFIX: Record<SubjectMetric, string> = {
  marks: 'om',
  scaled_marks: 'sm',
  grade: 'gd',
  percentage: 'pc',
  max_marks: 'mm',
  /* Per ASSESSMENT, not per subject — the scale a subject converts onto is a
     property of the assessment, so the code has no `s<n>` in it. Handled as a
     special case where the cells are written. */
  scaled_max_marks: 'smm',
  pass_marks: 'pm',
  grade_points: 'gpt',
  highest_mark: 'hm',
};

const SUBJECT_LABEL: Record<SubjectMetric, string> = {
  marks: 'Marks',
  scaled_marks: 'Scaled',
  grade: 'Grade',
  percentage: '%',
  max_marks: 'Max',
  scaled_max_marks: 'Scaled max',
  pass_marks: 'Pass',
  grade_points: 'GP',
  highest_mark: 'Highest',
};

const ASSESSMENT_SUFFIX: Record<AssessmentMetric, string> = {
  total: 'om',
  grade: 'gd',
  percentage: 'pc',
};

const ASSESSMENT_LABEL: Record<AssessmentMetric, string> = {
  total: 'Total',
  grade: 'Grade',
  percentage: '%',
};

const TOTAL_CODE: Record<TotalMetric, string> = {
  grand_total: 'om',
  grand_total_grade: 'gd',
  grand_total_percentage: 'pc',
  grand_total_max_marks: 'mm',
  overall_rank: 'rnk_cls',
};

const TOTAL_LABEL: Record<TotalMetric, string> = {
  grand_total: 'Grand Total',
  grand_total_grade: 'Grade',
  grand_total_percentage: 'Percentage',
  grand_total_max_marks: 'Out of',
  overall_rank: 'Rank',
};

const escape = (value: string) =>
  value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/**
 * A cell whose body is markup or a Card Code — NOT escaped.
 *
 * A Card Code must reach the output as `$!gp1`, so anything that escapes it
 * breaks the table. Typed labels go through `escape()` at the call site
 * instead, which keeps the two cases visibly different rather than relying on
 * one helper to guess.
 */
const cell = (klass: string, body: string, span = 1) =>
  `<td class="${klass}"${span > 1 ? ` colspan="${span}"` : ''}>${body}</td>`;

/**
 * The table, as HTML with `$!` codes in it.
 *
 * `subject_x_assessment` puts a subject on each ROW and an assessment across
 * the top — the shape every consolidated card uses, and the one the dialog
 * previews. `assessment_x_subject` transposes it, for a school whose card
 * reads down rather than across.
 */
export function buildMarkTable(options: MarkTableOptions): string {
  const metrics = options.subjectMetrics.length > 0 ? options.subjectMetrics : ['marks' as const];
  const tableClass = options.tableClass ?? 'rc-tbl';
  const rowHeading = options.rowHeading ?? 'Scholastic Areas';

  /** Every (term, assessment) pair the table shows, left to right. */
  const columns = options.terms.flatMap((term) =>
    term.assessmentSeq.map((assessmentOrder) => ({
      termOrder: term.termOrder,
      assessmentOrder,
      prefix: `gp${term.termOrder}_es${assessmentOrder}`,
    })),
  );

  /*
    The subject rows. In `static` the school's own order is honoured verbatim;
    the sequences of every term are merged because a subject is a row, not a
    column, and Term II listing them differently cannot mean the row moves
    halfway down the table.
  */
  const subjects: number[] = [];
  for (const term of options.terms) {
    for (const position of term.subjectSeq) {
      if (!subjects.includes(position)) subjects.push(position);
    }
  }

  const rows: string[] = [];

  /* ---- Heading ----------------------------------------------------------- */

  /* Two more cells per term when the totals are on — see `termTotals`. */
  const extra = options.termTotals ? 2 : 0;

  if (options.includeTerm) {
    const spanned = options.terms
      .map((term) =>
        cell(
          'rc-c rc-b',
          `$!gp${term.termOrder}`,
          term.assessmentSeq.length * metrics.length + extra,
        ),
      )
      .join('');
    rows.push(`<tr>${cell('rc-l rc-b', escape(rowHeading))}${spanned}</tr>`);
  }

  /*
    Headings, term by term, so the two total columns land at the END of the
    term they belong to rather than after the whole table. Walking the terms
    here rather than the flat `columns` list is what puts them there.
  */
  const columnHeads = options.terms
    .flatMap((term) => {
      const heads = term.assessmentSeq.flatMap((assessmentOrder) => {
        const prefix = `gp${term.termOrder}_es${assessmentOrder}`;
        return metrics.map((metric) =>
          cell(
            'rc-c rc-b',
            /* Term-scoped, not the bare `$!es<n>`: Term II's first assessment
               is a different paper from Term I's, and the bare code answers for
               the first term only. */
            metrics.length === 1
              ? `$!${prefix}`
              : `$!${prefix} ${escape(SUBJECT_LABEL[metric])}`,
          ),
        );
      });

      return options.termTotals
        ? [...heads, cell('rc-c rc-b', 'Marks Obtained'), cell('rc-c rc-b', 'Grade')]
        : heads;
    })
    .join('');

  rows.push(`<tr>${cell('rc-l rc-b', 'Subject/Assessment')}${columnHeads}</tr>`);

  /* ---- One row per subject ----------------------------------------------- */

  for (const position of subjects) {
    const cells = options.terms
      .flatMap((term) => {
        const marks = term.assessmentSeq.flatMap((assessmentOrder) => {
          const prefix = `gp${term.termOrder}_es${assessmentOrder}`;
          return metrics.map((metric) =>
            cell(
              'rc-c',
              metric === 'scaled_max_marks'
                ? `$!${prefix}_smm`
                : `$!${prefix}_s${position}_${SUBJECT_SUFFIX[metric]}`,
            ),
          );
        });

        /* The term's own total for this subject, and its band. */
        return options.termTotals
          ? [
              ...marks,
              cell('rc-c rc-b', `$!gp${term.termOrder}_s${position}_scho_om`),
              cell('rc-c rc-b', `$!gp${term.termOrder}_s${position}_scho_gd`),
            ]
          : marks;
      })
      .join('');

    /*
      In `dynamic`, a row whose subject the class does not teach removes itself.
      Keyed on the NAME code rather than a mark: a subject that exists but has
      not been marked yet must keep its row, or a card printed mid-term loses
      the subjects nobody has got to.
    */
    const hide =
      options.sequence === 'dynamic' ? ` ${HIDE_IF_EMPTY}="s${position}"` : '';

    rows.push(`<tr class="rc-h"${hide}>${cell('rc-l', `$!s${position}`)}${cells}</tr>`);
  }

  /* ---- Per-assessment summary rows --------------------------------------- */

  for (const metric of options.assessmentMetrics) {
    const cells = options.terms
      .flatMap((term) => {
        const per = term.assessmentSeq.flatMap((assessmentOrder) =>
          metrics.map((_metric, index) =>
            /* One figure per assessment, not per metric column — written under
               the first and the rest of the span left empty. */
            index === 0
              ? cell(
                  'rc-c rc-b',
                  `$!gp${term.termOrder}_es${assessmentOrder}_${ASSESSMENT_SUFFIX[metric]}`,
                )
              : cell('rc-c', ''),
          ),
        );
        /* The total columns have no per-assessment figure to carry — left
           empty rather than short, or the row would end before the table does
           and every browser would draw the border in the wrong place. */
        return options.termTotals ? [...per, cell('rc-c', ''), cell('rc-c', '')] : per;
      })
      .join('');

    rows.push(
      `<tr class="rc-h">${cell('rc-l rc-b', escape(ASSESSMENT_LABEL[metric]))}${cells}</tr>`,
    );
  }

  /* ---- Card-wide totals --------------------------------------------------- */

  for (const metric of options.totals) {
    const span = Math.max(1, columns.length * metrics.length + extra * options.terms.length);
    rows.push(
      `<tr class="rc-h">${cell('rc-l rc-b', escape(TOTAL_LABEL[metric]))}` +
        `<td class="rc-c rc-b" colspan="${span}">$!${TOTAL_CODE[metric]}</td></tr>`,
    );
  }

  /* ---- The Grand Total row ------------------------------------------------ */

  /*
    The bottom line of a scholastic block: each term added across every subject,
    landing under that term's own "Marks Obtained" column so the two line up
    down the page. `$!gp<t>_scho_om` carries no `s`, because there is no subject
    it belongs to.

    Only drawn where the total columns are, since it is the sum OF them — a
    grand total with no column above it is a figure a parent cannot check.
  */
  if (options.termTotals) {
    const cells = options.terms
      .flatMap((term) => [
        ...term.assessmentSeq.flatMap(() => metrics.map(() => cell('rc-c', ''))),
        cell('rc-c rc-b', `$!gp${term.termOrder}_scho_om`),
        cell('rc-c rc-b', `$!gp${term.termOrder}_scho_gd`),
      ])
      .join('');

    rows.push(`<tr class="rc-h">${cell('rc-l rc-b', 'Grand Total')}${cells}</tr>`);
  }

  return `<table class="${tableClass}"><tbody>${rows.join('')}</tbody></table>`;
}
