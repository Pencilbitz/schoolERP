import 'server-only';

import type { ReportCard } from '@/features/exams/report-card-print';

/**
 * `$!` Card Codes — positional codes generated from the school's own
 * examination configuration.
 *
 * ── What these are, and why the meanings are DEFINED here ──────────────────
 * The brief called this format "the existing ERP style" and asked that its
 * meanings be preserved rather than invented. They could not be: the format
 * does not exist in this product. Searched 2026-09-10 across source and every
 * template store — `document_templates`, `document_template_versions` and
 * `template_library`, 102 rows — and found zero `$!`, zero `#if(`, zero
 * `gp1_es1`, zero `_om`. It is the convention of a different ERP, brought here
 * as the house style to adopt.
 *
 * So this file is the definition, written once, rather than a reconstruction of
 * something older. The mapping onto SchoolRadar's real entities:
 *
 *     gp<n>   TERM              `terms.sort_order`      Term I → gp1
 *     es<n>   ASSESSMENT        `exams.sort_order`      within that term
 *     s<n>    SUBJECT           the class's subject order, as the card lists it
 *     c<n>    COMPONENT         `exam_activities.serial_no` within the subject
 *
 * Nothing above is a stored string. Every number is a POSITION derived from
 * configuration at render time, so a school that renames "Unit Test 1" to
 * "Periodic Test 1", or reorders its subjects, keeps every template working —
 * which is the stability rule the brief asks for, achieved by never writing a
 * name into a code.
 *
 * ── Why they are emitted into the ordinary value map ───────────────────────
 * A Card Code is another SPELLING of a value the report card context already
 * holds, not a second source of truth. `reportCardValues` builds the context
 * once; this turns part of it into `gp1_es1_s1_om` keys; `renderTemplate`
 * resolves `$!gp1_es1_s1_om` from the same map it resolves `{{…}}` from.
 *
 * That is what keeps the brief's own rules true without any further work: the
 * calculation engine has already run (§8, §35), no Card Code touches the
 * database (§31), and a template can mix both spellings.
 *
 * ── The suffixes ──────────────────────────────────────────────────────────
 * Two are the brief's own — `om` obtained marks, `gd` grade. The rest follow
 * the same two-letter shape rather than inventing a second convention.
 */

/*
 * The field suffixes moved to `features/templates/variables` — the one module
 * both the generator and the editors can import. They were declared here, in a
 * `server-only` file, so the validator that has to recognise a well-formed code
 * could not see them and matched `_[a-z]+` instead. Re-exported so every
 * existing reference to `CARD_CODE_FIELDS` still resolves here.
 */
import type { CardCodeField } from '@/features/templates/variables';

export { CARD_CODE_FIELDS, type CardCodeField } from '@/features/templates/variables';

/** One generated code, with everything the picker and the preview need. */
export interface CardCode {
  /** Written into a template as `$!` + this. */
  code: string;
  /** "English — Unit Test 1 — Obtained marks". */
  label: string;
  category: string;
  field: CardCodeField | 'pd' | 'wd' | 'ad' | 'ld' | 'pcnt' | 'remarks';
  dataType: 'number' | 'text' | 'percentage';
  /** What it resolved to for the child this catalogue was built from. */
  example: string;
}

/**
 * Where a term and an assessment sit, so a code can be built for them.
 *
 * Passed in rather than read here: `loadReportCards` already knows the year's
 * assessments, and a second read of the same rows is the N+1 the brief spends
 * §31 warning about.
 */
export interface CardCodeScope {
  /**
   * Which of `assessments` this card is FOR.
   *
   * A consolidated card loads every assessment of the year so it can chart
   * them, but the marks, rubrics and remarks on it are one assessment's — the
   * one being printed. Without this the scoped rubric code could only be
   * emitted on a card that happened to carry exactly one assessment, so
   * `$!gp1_es1_s1_a1_b1_gd` printed blank on every consolidated card: the
   * value was there and nothing addressed it.
   */
  examId?: string;
  /** Assessments of the year, in the order the card shows them. */
  assessments: {
    id: string;
    name: string;
    /** What a mark here is worth on the card — see `ReportCard.assessments`. */
    scale: number | null;
    /** The term's own name, for the `$!gp<n>` heading cell. */
    termName: string;
    termOrder: number;
    examOrder: number;
  }[];
}

const clean = (value: string | null | undefined) => (value ?? '').trim();

/**
 * A mark, as a card prints it.
 *
 * The scholastic totals are SUMS of scaled marks, and floating point makes a
 * sum of 64.6 + 65.8 + … come out as `254.79999999999998`. Printed on a report
 * card that is not a rounding quirk, it is a number a parent cannot read and a
 * school cannot defend. Matches `number()` in `report-card-print` exactly — two
 * formatters is how one card comes to disagree with itself about whether 17 is
 * "17" or "17.00".
 */
const figure = (value: number | null) =>
  value === null ? '' : Number.isInteger(value) ? String(value) : value.toFixed(2);

/**
 * Every `$!` code for one child, as a flat map, plus the catalogue describing
 * them.
 *
 * One pass over the card. Nothing here computes a mark, a grade or a rank — all
 * of those arrived already decided by `exam_results` and the calculation engine,
 * which is the separation §35 requires.
 */
export function cardCodesFor(
  card: ReportCard,
  scope: CardCodeScope,
): { values: Record<string, string>; catalogue: CardCode[] } {
  const values: Record<string, string> = {};
  const catalogue: CardCode[] = [];

  const put = (
    code: string,
    value: string,
    label: string,
    category: string,
    field: CardCode['field'],
    dataType: CardCode['dataType'],
  ) => {
    values[code] = value;
    catalogue.push({ code, label, category, field, dataType, example: value });
  };

  /* ---- The child, the school, the year ---------------------------------- */

  put('studentname', clean(card.studentName), 'Student name', 'Student Details', 'remarks', 'text');
  put('admissionno', clean(card.admissionNo), 'Admission number', 'Student Details', 'remarks', 'text');
  put('rollno', card.rollNo === null ? '' : String(card.rollNo), 'Roll number', 'Student Details', 'remarks', 'text');
  put('classname', clean(card.className), 'Class', 'Student Details', 'remarks', 'text');
  put('sectionname', clean(card.section), 'Section', 'Student Details', 'remarks', 'text');

  /* ---- Assessments, by position ----------------------------------------- */

  /*
    `gp` is the term and `es` is the assessment INSIDE it, so a school that adds
    a fourth unit test to Term I does not renumber Term II's codes — which is
    what a single running sequence would have done, silently changing what every
    existing template prints.
  */
  /*
    The NAME cells the mark table's header row uses — `$!gp1`, `$!es1`, `$!s2`.
    Bare, with no field suffix, because a heading is the thing itself rather
    than a fact about it. Written once per position, so `$!es1` is "whatever the
    first assessment of a term is called" wherever it appears.
  */
  for (const assessment of scope.assessments) {
    const term = `gp${assessment.termOrder}`;
    if (values[term] === undefined) {
      put(term, clean(assessment.termName), `Term ${assessment.termOrder} — Name`, 'Academic', 'remarks', 'text');
    }
    /*
      The assessment's name, scoped to its term: `$!gp2_es1` is Term II's first
      assessment, which is a DIFFERENT paper from Term I's.

      The bare `$!es<n>` is kept as a convenience and answers for the first term
      only — which is what a single-term card wants and what a two-term card
      must not use for its second heading. Rendering the year's first table
      showed exactly that: Term II's columns headed "Unit Test I, Unit Test II,
      Half-Yearly" because one global code cannot mean two things.
    */
    put(
      `gp${assessment.termOrder}_es${assessment.examOrder}`,
      clean(assessment.name),
      `${assessment.termName} — ${assessment.name} — Name`,
      'Assessment',
      'remarks',
      'text',
    );

    const exam = `es${assessment.examOrder}`;
    if (values[exam] === undefined) {
      put(exam, clean(assessment.name), `Assessment ${assessment.examOrder} — Name`, 'Assessment', 'remarks', 'text');
    }
  }

  for (const [index, assessment] of scope.assessments.entries()) {
    const at = card.assessments?.[index];
    const prefix = `gp${assessment.termOrder}_es${assessment.examOrder}`;

    put(
      `${prefix}_om`,
      at?.total == null ? '' : String(at.total),
      `${assessment.name} — Obtained marks`,
      'Overall',
      'om',
      'number',
    );
    put(
      `${prefix}_mm`,
      at?.outOf == null ? '' : String(at.outOf),
      `${assessment.name} — Maximum marks`,
      'Overall',
      'mm',
      'number',
    );
    put(
      `${prefix}_gd`,
      clean(at?.grade),
      `${assessment.name} — Grade`,
      'Overall',
      'gd',
      'text',
    );
    put(
      `${prefix}_pc`,
      at?.percent == null ? '' : `${at.percent.toFixed(2)}%`,
      `${assessment.name} — Percentage`,
      'Overall',
      'pc',
      'percentage',
    );
    put(
      `${prefix}_smm`,
      assessment.scale == null ? '' : String(assessment.scale),
      `${assessment.name} — Scaled maximum marks`,
      'Overall',
      'smm',
      'number',
    );
    /*
      `wmm` — the same figure, spelt the way a school says it.

      "Scaled" is this product's word; WEIGHTAGE is the school's, and it is what
      a CBSE column heading means by `Half Yearly (80)`. One value, two
      spellings, exactly as `a`/`c` and `$!studentname`/`{{student_name}}` are —
      not a second figure that could ever disagree with the first.
    */
    put(
      `${prefix}_wmm`,
      assessment.scale == null ? '' : String(assessment.scale),
      `${assessment.name} — Weightage maximum marks`,
      'Overall',
      'smm',
      'number',
    );
    put(
      `${prefix}_rs`,
      clean(at?.resultStatus),
      `${assessment.name} — Result`,
      'Overall',
      'rs',
      'text',
    );

    /* ---- …and every subject within it ----------------------------------- */

    for (const [position, line] of card.lines.entries()) {
      const scored = at?.bySubject[line.subject];
      const subject = `${prefix}_s${position + 1}`;

      put(
        `${subject}_om`,
        clean(scored?.obtained),
        `${line.subject} — ${assessment.name} — Obtained marks`,
        'Subject',
        'om',
        'number',
      );
      put(
        `${subject}_gd`,
        clean(scored?.grade),
        `${line.subject} — ${assessment.name} — Grade`,
        'Subject',
        'gd',
        'text',
      );
      put(
        `${subject}_sm`,
        clean(scored?.scaled),
        `${line.subject} — ${assessment.name} — Scaled marks`,
        'Subject',
        'sm',
        'number',
      );
      /* The weightage mark — the same value as `_sm`. This is the figure a
         column headed `Half Yearly (80)` wants: what the paper came to ON THE
         CARD'S SCALE, rather than out of its own 100. */
      put(
        `${subject}_wm`,
        clean(scored?.scaled),
        `${line.subject} — ${assessment.name} — Weightage marks`,
        'Subject',
        'sm',
        'number',
      );
    }
  }

  /* ---- This assessment's own subjects, components and totals ------------- */

  /*
    Codes with no `gp`/`es` are THIS card's assessment — the one being printed.
    A card that reports a single paper is the common case and should not have to
    name a position to say "the exam this card is for".
  */
  for (const [position, line] of card.lines.entries()) {
    const subject = `s${position + 1}`;

    /* Bare, as the header cell in the mark table's preview writes it. */
    put(subject, line.subject, `${line.subject} — Name`, 'Subject', 'remarks', 'text');
    put(
      `${subject}_om`,
      line.absent ? 'AB' : line.obtained === null ? '' : String(line.obtained),
      `${line.subject} — Obtained marks`,
      'Subject',
      'om',
      'number',
    );
    put(`${subject}_mm`, line.max > 0 ? String(line.max) : '', `${line.subject} — Maximum marks`, 'Subject', 'mm', 'number');
    put(`${subject}_gd`, clean(line.grade), `${line.subject} — Grade`, 'Subject', 'gd', 'text');
    put(
      `${subject}_pc`,
      line.max > 0 && line.obtained !== null && !line.absent
        ? `${((line.obtained / line.max) * 100).toFixed(2)}%`
        : '',
      `${line.subject} — Percentage`,
      'Subject',
      'pc',
      'percentage',
    );
    put(`${subject}_pm`, line.pass === null ? '' : String(line.pass), `${line.subject} — Pass marks`, 'Subject', 'pm', 'number');
    put(
      `${subject}_gpt`,
      line.gradePoint == null ? '' : String(line.gradePoint),
      `${line.subject} — Grade point`,
      'Subject',
      'gpt',
      'number',
    );
    put(
      `${subject}_hm`,
      line.highestMark == null ? '' : String(line.highestMark),
      `${line.subject} — Highest in class`,
      'Subject',
      'hm',
      'number',
    );

    for (const [at, component] of (line.components ?? []).entries()) {
      const code = `${subject}_c${at + 1}`;
      put(
        `${code}_om`,
        component.absent ? 'AB' : component.obtained === null ? '' : String(component.obtained),
        `${line.subject} — ${component.name} — Obtained marks`,
        'Component',
        'om',
        'number',
      );
      put(`${code}_mm`, String(component.max), `${line.subject} — ${component.name} — Maximum marks`, 'Component', 'mm', 'number');
      put(`${code}_nm`, component.name, `${line.subject} — ${component.name} — Name`, 'Component', 'remarks', 'text');

      /*
        ── The activity and its rubrics, as a holistic card writes them ──────
        This product calls the level under a subject a COMPONENT and numbers it
        `c<n>`; the ERP whose vocabulary was adopted calls it an ACTIVITY and
        numbers it `a<n>`. They are the same row. Both spellings are emitted so
        a card brought across prints, and one written here keeps working.

        Under it, the statements being judged — "Follows two-step instructions"
        — each with this child's grade. That is what a holistic card's subject
        page is almost entirely made of, and none of it could be addressed
        before (0368).
      */
      put(`${subject}_a${at + 1}`, component.name, `${line.subject} — ${component.name} — Name`, 'Component', 'remarks', 'text');

      for (const [where, rubric] of (component.rubrics ?? []).entries()) {
        const path = `${subject}_a${at + 1}_b${where + 1}`;

        /* The STATEMENT is what the school asks, and asks in every term, so it
           carries no assessment in its code — which is how a real card writes
           it: `$!s1_a1_b1`. */
        put(path, rubric.name, `${line.subject} — ${component.name} — ${rubric.name}`, 'Rubric', 'remarks', 'text');

        /* The GRADE belongs to one assessment. Emitted bare for the card being
           printed, and — only where the card covers exactly ONE assessment, so
           there is no question which — under that assessment's own position
           too, which is the `$!gp1_es1_s1_a1_b1_gd` a migrated card writes.
           With several in scope the bare form is the only honest one: the
           loader holds this assessment's grades and no other's. */
        put(`${path}_gd`, clean(rubric.grade), `${line.subject} — ${component.name} — ${rubric.name} — Grade`, 'Rubric', 'gd', 'text');

        /*
          And under the position of the assessment this card is FOR, which is
          how a migrated card writes it: `$!gp1_es1_s1_a1_b1_gd`. Identified by
          id where the caller said which one, and by being the only one where it
          did not — never guessed from a list of several, because naming the
          wrong assessment would print one paper's judgement under another's
          heading.
        */
        const own =
          scope.assessments.find((one) => one.id === scope.examId) ??
          (scope.assessments.length === 1 ? scope.assessments[0] : null);

        if (own) {
          put(
            `gp${own.termOrder}_es${own.examOrder}_${path}_gd`,
            clean(rubric.grade),
            `${line.subject} — ${component.name} — ${rubric.name} — Grade`,
            'Rubric',
            'gd',
            'text',
          );
        }
      }
    }
  }

  /* ---- The scholastic total: a subject across a whole term ---------------- */

  /*
    `$!gp1_s1_scho_om` — what a subject came to over Term I, and `_gd` the grade
    beside it. This is the "Marks Obtained (100)" column of a CBSE card: the
    term's Periodic Test, Note Book, Subject Enrichment and Half-Yearly added
    up, with the school's band against the total.

    Note the shape — `gp<t>_s<n>_…` with NO `es`. That is the point: it belongs
    to the term, not to any one assessment in it, and there is no assessment
    position that could honestly name it.

    Nothing here is configured or registered. The terms, the assessments and
    what each is worth all come from the school's own setup, so a school that
    adds a fifth assessment to Term I gets it in the total without touching a
    template or a variables page.
  */
  for (const total of card.termTotals ?? []) {
    const position = card.lines.findIndex((line) => line.subject === total.subject);
    if (position < 0) continue;

    const code = `gp${total.termOrder}_s${position + 1}_scho`;
    const label = `${total.subject} — Term ${total.termOrder} total`;

    put(`${code}_om`, figure(total.obtained), `${label} — Marks obtained`, 'Scholastic', 'om', 'number');
    put(`${code}_mm`, figure(total.outOf), `${label} — Out of`, 'Scholastic', 'mm', 'number');
    put(`${code}_pc`, total.percent === null ? '' : `${total.percent.toFixed(2)}%`, `${label} — Percentage`, 'Scholastic', 'pc', 'percentage');
    put(`${code}_gd`, clean(total.grade), `${label} — Grade`, 'Scholastic', 'gd', 'text');
  }

  /*
    The Grand Total row — `$!gp1_scho_om`.

    Same `scho` word, no subject in the code, because there is no subject it
    belongs to: this is the term added across every subject on the card. The
    bottom line of a CBSE scholastic block, and the figure a parent checks the
    column above it against.
  */
  for (const grand of card.termGrandTotals ?? []) {
    const code = `gp${grand.termOrder}_scho`;
    const label = `Term ${grand.termOrder} — Grand total`;

    put(`${code}_om`, figure(grand.obtained), `${label} — Marks obtained`, 'Scholastic', 'om', 'number');
    put(`${code}_mm`, figure(grand.outOf), `${label} — Out of`, 'Scholastic', 'mm', 'number');
    put(`${code}_pc`, grand.percent === null ? '' : `${grand.percent.toFixed(2)}%`, `${label} — Percentage`, 'Scholastic', 'pc', 'percentage');
    put(`${code}_gd`, clean(grand.grade), `${label} — Grade`, 'Scholastic', 'gd', 'text');
  }

  /* ---- Attendance, remarks, rank ----------------------------------------- */

  const register = card.attendance;
  put('atd_pd', register ? String(register.presentDays) : '', 'Days present', 'Attendance', 'pd', 'number');
  put('atd_wd', register ? String(register.workingDays) : '', 'Working days', 'Attendance', 'wd', 'number');
  put('atd_ad', register ? String(register.absentDays) : '', 'Days absent', 'Attendance', 'ad', 'number');
  put('atd_ld', register ? String(register.leaveDays) : '', 'Days on leave', 'Attendance', 'ld', 'number');
  put(
    'atd_pcnt',
    register?.percent == null ? '' : `${register.percent.toFixed(1)}%`,
    'Attendance percentage',
    'Attendance',
    'pcnt',
    'percentage',
  );

  put('ds_remarks', clean(card.remarkClass), "Class teacher's remark", 'Remarks', 'remarks', 'text');
  put('ds_principal_remarks', clean(card.remarkPrincipal), "Principal's remark", 'Remarks', 'remarks', 'text');
  put('ds_subject_remarks', clean(card.remarkSubject), "Subject teacher's remark", 'Remarks', 'remarks', 'text');

  /*
    Rank is EMPTY, not nought, when the school has ranking switched off —
    `exam_results` returns null and §15 is explicit that a disabled rank must
    not print `0`.
  */
  put('rnk_cls', card.rank === null ? '' : String(card.rank), 'Class rank', 'Rank', 'remarks', 'number');
  put('rnk_of', card.rankOf > 0 ? String(card.rankOf) : '', 'Ranked out of', 'Rank', 'remarks', 'number');

  put('om', String(card.total), 'Total obtained', 'Overall', 'om', 'number');
  put('mm', String(card.outOf), 'Total maximum', 'Overall', 'mm', 'number');
  put('pc', card.percent === null ? '' : `${card.percent.toFixed(2)}%`, 'Percentage', 'Overall', 'pc', 'percentage');
  put('gd', clean(card.grade), 'Overall grade', 'Overall', 'gd', 'text');
  put('rs', clean(card.resultStatus), 'Result', 'Overall', 'rs', 'text');

  return { values, catalogue };
}

/** Every `$!code` a template mentions. */
export function cardCodesIn(html: string): string[] {
  const found = new Set<string>();
  const pattern = /\$!\{?([a-z][a-z0-9_]*)\}?/gi;
  let match = pattern.exec(html);

  while (match) {
    found.add(match[1].toLowerCase());
    match = pattern.exec(html);
  }

  return [...found];
}

/**
 * Which of a template's Card Codes the engine cannot answer — §24.
 *
 * Worth having precisely BECAUSE `$!` is quiet: Velocity's `$!x` renders empty
 * for an unknown reference, which is the right behaviour on a printed card and
 * means a typo is invisible on the page. A misspelt `$!gp1_es1_s1_omm` prints
 * nothing at all and looks like a child who was not marked. This is the
 * compensating check, run before a template is published.
 */
export function unknownCardCodes(html: string, known: Record<string, string>): string[] {
  return cardCodesIn(html).filter((code) => known[code] === undefined);
}
