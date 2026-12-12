import { z } from 'zod';

import type {
  ParentFormQuestionKind,
  ParentFormQuestionRow,
  ParentFormUpload,
} from '@/types/database';

/**
 * The vocabulary of a parent form, and the one rule that is genuinely hard:
 * which questions are on screen right now.
 *
 * A PLAIN module — no `'use server'`, no `'use client'` — because all three
 * sides need it. The builder validates against these schemas, the portal
 * renderer decides visibility with `visibleQuestionIds`, and the submit action
 * re-decides it server-side before checking that the required questions were
 * answered. If those three disagreed, a parent would meet a form that refuses
 * to submit and does not say which question is missing, because the question is
 * not on their screen.
 */

/* -------------------------------------------------------------------------- */
/* The blocks a form is built from                                            */
/* -------------------------------------------------------------------------- */

export const QUESTION_KINDS = [
  'short_text',
  'long_text',
  'number',
  'date',
  'single_choice',
  'multi_choice',
  'dropdown',
  'yes_no',
  'rating',
  'file',
  'section',
] as const;

export const QUESTION_KIND_LABELS: Record<ParentFormQuestionKind, string> = {
  short_text: 'Short answer',
  long_text: 'Paragraph',
  number: 'Number',
  date: 'Date',
  single_choice: 'Multiple choice',
  multi_choice: 'Checkboxes',
  dropdown: 'Dropdown',
  yes_no: 'Yes / No',
  rating: 'Rating',
  file: 'File upload',
  section: 'Section heading',
};

export const QUESTION_KIND_HINTS: Record<ParentFormQuestionKind, string> = {
  short_text: 'One line — a name, a number plate, a blood group',
  long_text: 'Several lines — a reason, a description, a note',
  number: 'Digits only, with an optional range',
  date: 'A single calendar date',
  single_choice: 'Radio buttons — exactly one answer',
  multi_choice: 'Tick boxes — any number of answers',
  dropdown: 'A list — exactly one answer, good for long lists',
  yes_no: 'A consent, an opt-in, a confirmation',
  rating: 'A scale, for feedback',
  file: 'A certificate, a photograph, a signed slip',
  section: 'A titled break. Not a question.',
};

/** The kinds that offer a fixed list of choices — and can drive a condition. */
export const CHOICE_KINDS: readonly ParentFormQuestionKind[] = [
  'single_choice',
  'multi_choice',
  'dropdown',
  'yes_no',
] as const;

export function isChoiceKind(kind: ParentFormQuestionKind): boolean {
  return CHOICE_KINDS.includes(kind);
}

/** `section` is a titled break, not a question. Almost every count excludes it. */
export function isAnswerable(kind: ParentFormQuestionKind): boolean {
  return kind !== 'section';
}

/** Yes/No stores the word, not a boolean — so the export reads as English. */
export const YES_NO_OPTIONS = ['Yes', 'No'] as const;

/** The choices a question can be conditioned on. */
export function choicesFor(question: Pick<ParentFormQuestionRow, 'kind' | 'options'>): string[] {
  if (question.kind === 'yes_no') return [...YES_NO_OPTIONS];
  return question.options ?? [];
}

/* -------------------------------------------------------------------------- */
/* An answer in flight                                                        */
/* -------------------------------------------------------------------------- */

/**
 * One answer, as the portal holds it before it is split across the five typed
 * columns of `parent_form_answers`.
 *
 * Every field optional and every field present in one shape, rather than a
 * discriminated union on `kind`. A union is the better model right up until the
 * renderer has to hold a map of them keyed by question id and narrow each one
 * against a question it looks up separately — at which point the compiler
 * cannot help anyway and the union has bought nothing but casts.
 */
export interface AnswerValue {
  text?: string | null;
  number?: number | null;
  date?: string | null;
  options?: string[];
  files?: ParentFormUpload[];
}

export type AnswerMap = Record<string, AnswerValue>;

/**
 * What this answer is worth when a CONDITION reads it.
 *
 * A condition is written against the words the parent saw — "Yes", "By bus" —
 * so every kind reduces to a list of strings. A number reduces to its digits
 * and a date to its ISO day, which makes `show_when_values: ['2026-01-01']`
 * legal; nobody will write that, but it costs nothing and it means the function
 * has no kind it silently returns nothing for.
 */
export function comparableValues(answer: AnswerValue | undefined): string[] {
  if (!answer) return [];
  if (answer.options && answer.options.length > 0) return answer.options;
  if (answer.text !== null && answer.text !== undefined && answer.text !== '') return [answer.text];
  if (answer.number !== null && answer.number !== undefined) return [String(answer.number)];
  if (answer.date) return [answer.date];
  return [];
}

/** Whether the parent has put anything at all in this question. */
export function isAnswered(
  question: Pick<ParentFormQuestionRow, 'kind'>,
  answer: AnswerValue | undefined,
): boolean {
  if (!answer) return false;
  if (question.kind === 'file') return (answer.files ?? []).length > 0;
  if (question.kind === 'multi_choice') return (answer.options ?? []).length > 0;
  return comparableValues(answer).length > 0;
}

/* -------------------------------------------------------------------------- */
/* The stored shape, and reading it back                                      */
/* -------------------------------------------------------------------------- */

/**
 * THE WRITE CONTRACT for `parent_form_answers`, said once where every client
 * that writes it can read it.
 *
 * One row per `(response_id, question_id)`, and the KIND of the question
 * decides which column carries the answer:
 *
 *   short_text, long_text, single_choice, dropdown, yes_no → `answer_text`
 *   number, rating                                         → `answer_number`
 *   date — a day, `YYYY-MM-DD`, never a timestamp          → `answer_date`
 *   multi_choice                                           → `answer_options`
 *   file                                                   → `files`
 *   section                                                → no row at all
 *
 * Every other column on the row stays null or empty, and a writer must name ALL
 * FOUR scalar columns on every upsert — which is why `persistAnswers` does.
 * An upsert that names only the column it has something to say about leaves
 * yesterday's answer standing in one of the others, and the office then reads
 * the stale one.
 *
 * ── Why the reader below exists even so ────────────────────────────────────
 * The phone app wrote EVERY answer into `answer_text` and named no other
 * column. A number, a rating, a date and a set of ticks therefore reached the
 * school as a dash on the responses screen, a blank cell in the spreadsheet and
 * an empty field when the same form was reopened in a browser — on a trip
 * consent built from a date and a head count, that is the whole answer gone.
 * Rows written that way are already in the database and nothing in them
 * distinguishes one from a genuine text answer, so every reading end goes
 * through `answerFromRow` rather than touching the columns itself.
 */
export interface StoredAnswer {
  answer_text: string | null;
  answer_number: number | null;
  answer_date: string | null;
  answer_options: string[] | null;
  files?: ParentFormUpload[] | null;
}

/** `answer_date` is a day. A timestamp from a loose client is cut back to one. */
const ISO_DAY = /^(\d{4}-\d{2}-\d{2})/;

/**
 * The choices a `multi_choice` answer found in `answer_text` stands for.
 *
 * Matched against the question's OWN list rather than split blindly: the
 * workbook joins several answers with "; " precisely because a choice may
 * contain a comma, and a choice may equally contain a semicolon — so splitting
 * first and asking afterwards turns one real answer into two invented ones. An
 * exact match wins; failing that, the pieces that are real choices win; failing
 * that the string is kept whole, because an answer nobody can parse is still an
 * answer the office has to be shown.
 */
function optionsFromText(
  question: Pick<ParentFormQuestionRow, 'kind' | 'options'>,
  text: string,
): string[] {
  const declared = choicesFor(question);
  if (declared.includes(text)) return [text];
  const pieces = text.split(';').map((piece) => piece.trim()).filter(Boolean);
  const real = pieces.filter((piece) => declared.includes(piece));
  return real.length > 0 ? real : [text];
}

/**
 * One stored row, read back as the answer it means — for every kind.
 *
 * ── Why a non-empty `answer_text` wins on a TYPED kind ─────────────────────
 * `persistAnswers` writes `answer_text: null` on every number, rating, date and
 * multi_choice row it saves. So text sitting on one of those rows can only have
 * been put there by a client that does not split the answer up — and because
 * any later save from this app would have nulled it again, it is the FRESHEST
 * thing on the row. That ordering is what makes the repair safe in the case
 * that otherwise reads as silent data loss: a parent amending a web-written set
 * of ticks from the phone, where a reader that trusted `answer_options` would
 * go on showing the office the answer the family had just changed.
 */
export function answerFromRow(
  question: Pick<ParentFormQuestionRow, 'kind' | 'options'>,
  row: StoredAnswer | null | undefined,
): AnswerValue {
  if (!row) return {};

  const files = row.files ?? [];
  const options = row.answer_options ?? [];
  const text = row.answer_text && row.answer_text.trim() !== '' ? row.answer_text : null;

  switch (question.kind) {
    case 'number':
    case 'rating': {
      if (text !== null) {
        const parsed = Number(text.trim());
        /* "about five" parses to NaN. Kept as text rather than dropped — the
           clerk can read it, and both reading ends keep an unparseable value
           visible in a number column rather than blanking the cell. */
        return Number.isFinite(parsed) ? { number: parsed, files } : { text, files };
      }
      return { number: row.answer_number, files };
    }

    case 'date': {
      if (text !== null) {
        const day = ISO_DAY.exec(text.trim());
        return day ? { date: day[1], files } : { text, files };
      }
      return { date: row.answer_date, files };
    }

    case 'multi_choice': {
      if (text !== null) return { options: optionsFromText(question, text.trim()), files };
      return { options, files };
    }

    default: {
      /* The text kinds, and `file`. The mirror of the repair above: a client
         that put a single choice in `answer_options`, or a figure in
         `answer_number`, is read back as the sentence it meant instead of as a
         dash. */
      if (text !== null) return { text, files };
      if (options.length > 0) return { text: options.join(', '), files };
      if (row.answer_number !== null) return { text: String(row.answer_number), files };
      if (row.answer_date) return { text: row.answer_date, files };
      return { text: null, files };
    }
  }
}

/* -------------------------------------------------------------------------- */
/* Which questions are on screen                                              */
/* -------------------------------------------------------------------------- */

type ConditionalQuestion = Pick<
  ParentFormQuestionRow,
  'id' | 'position' | 'show_when_question_id' | 'show_when_values'
>;

/**
 * The questions a parent can currently see, given what they have answered.
 *
 * ── Why this cascades ──────────────────────────────────────────────────────
 * "Does your child travel by school bus?" → "Which stop?" → "Who collects them
 * at the stop?". If the answer to the first is No, the second is hidden — and
 * the third must be hidden too, even though ITS condition ("stop is answered")
 * says nothing about the bus. Evaluating each condition independently against
 * the answer map gets that wrong in the one direction that matters: it leaves a
 * required question visible under a parent that is not.
 *
 * So visibility is resolved in POSITION ORDER, and a question whose controller
 * is itself invisible is invisible. The builder guarantees a controller sits
 * earlier in the list, which makes one forward pass sufficient.
 *
 * ── Why an unknown controller fails OPEN ───────────────────────────────────
 * A dangling reference — the controlling question was deleted, or somebody
 * hand-edited a row — hides the dependent question forever. If that question is
 * required, the form can never be submitted and the parent cannot see why. So a
 * reference that cannot be resolved means "always show": the failure mode is a
 * question that should not have been asked, which somebody can ignore, rather
 * than a form that cannot be sent.
 */
export function visibleQuestionIds(
  questions: readonly ConditionalQuestion[],
  answers: AnswerMap,
): Set<string> {
  const ordered = [...questions].sort((a, b) => a.position - b.position);
  const byId = new Map(ordered.map((q) => [q.id, q]));
  const visible = new Set<string>();
  /** Resolved so far. Iterating in position order makes this "everything above". */
  const settled = new Set<string>();

  for (const question of ordered) {
    settled.add(question.id);

    const controllerId = question.show_when_question_id;
    const wanted = question.show_when_values ?? [];

    // No condition, or a condition with no values chosen — which the builder
    // treats as "not configured yet" rather than "match nothing".
    if (!controllerId || wanted.length === 0) {
      visible.add(question.id);
      continue;
    }

    /*
     * Unresolvable, so it fails OPEN — the question is shown.
     *
     * Two ways to get here: the controller was deleted, or it sits BELOW this
     * question and the condition therefore reads a value that does not exist
     * yet. The builder prevents both, so reaching this means a row was edited
     * by hand or saved by an older version. Showing a question that should have
     * been conditional is something a parent can ignore; hiding one forever is
     * not, and it is the half of the pair that loses data silently.
     */
    if (!settled.has(controllerId) || !byId.has(controllerId)) {
      visible.add(question.id);
      continue;
    }

    // Resolvable, and the controller is itself hidden — so this is too. This is
    // the cascade the doc comment above is about.
    if (!visible.has(controllerId)) continue;

    const given = comparableValues(answers[controllerId]);
    if (given.some((value) => wanted.includes(value))) visible.add(question.id);
  }

  return visible;
}

/**
 * The questions a parent must still answer before this form can be sent.
 *
 * Hidden questions are never required — that is the whole point of the column.
 * Run on the client to disable the button, and again in `submitParentForm`
 * because the client's opinion is not a check.
 */
export function missingRequired(
  questions: readonly ParentFormQuestionRow[],
  answers: AnswerMap,
): ParentFormQuestionRow[] {
  const visible = visibleQuestionIds(questions, answers);
  return questions.filter(
    (q) =>
      isAnswerable(q.kind) &&
      q.is_required &&
      visible.has(q.id) &&
      !isAnswered(q, answers[q.id]),
  );
}

/* -------------------------------------------------------------------------- */
/* What the builder may save                                                  */
/* -------------------------------------------------------------------------- */

const optionalDate = z
  .union([z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Use a real date'), z.literal(''), z.null()])
  .optional()
  .transform((v) => v || null);

export const questionSchema = z
  .object({
    /** Absent for a block the builder has just added and never saved. */
    id: z.uuid().optional(),
    kind: z.enum(QUESTION_KINDS),
    label: z.string().trim().min(1, 'Give this question a label').max(300),
    help_text: z.union([z.string().trim().max(500), z.literal('')]).optional().transform((v) => v || null),
    is_required: z.boolean().default(false),
    options: z.array(z.string().trim().min(1).max(200)).max(50).default([]),
    settings: z
      .object({
        min: z.number().optional(),
        max: z.number().optional(),
        scale: z.number().int().min(3).max(10).optional(),
        maxFiles: z.number().int().min(1).max(10).optional(),
        accept: z.array(z.string()).optional(),
      })
      .default({}),
    show_when_question_id: z.union([z.uuid(), z.literal(''), z.null()]).optional().transform((v) => v || null),
    show_when_values: z.array(z.string()).default([]),
  })
  .superRefine((q, ctx) => {
    // A choice question with no choices renders as an empty fieldset the parent
    // cannot answer — and if it is required, cannot get past.
    if (isChoiceKind(q.kind) && q.kind !== 'yes_no' && q.options.length < 1) {
      ctx.addIssue({
        code: 'custom',
        message: 'Add at least one choice',
        path: ['options'],
      });
    }
    if (q.settings.min !== undefined && q.settings.max !== undefined && q.settings.min > q.settings.max) {
      ctx.addIssue({ code: 'custom', message: 'Minimum is above the maximum', path: ['settings', 'min'] });
    }
  });

export type QuestionInput = z.input<typeof questionSchema>;
export type QuestionOutput = z.output<typeof questionSchema>;

export const formSchema = z
  .object({
    title: z.string().trim().min(3, 'Give the form a title').max(160),
    description: z
      .union([z.string().trim().max(2000), z.literal('')])
      .optional()
      .transform((v) => v || null),
    opens_on: optionalDate,
    closes_on: optionalDate,
    allow_edit: z.boolean().default(true),
    questions: z.array(questionSchema).max(100),
  })
  .superRefine((form, ctx) => {
    if (form.opens_on && form.closes_on && form.opens_on > form.closes_on) {
      ctx.addIssue({
        code: 'custom',
        message: 'The closing date is before the opening date',
        path: ['closes_on'],
      });
    }
    if (!form.questions.some((q) => isAnswerable(q.kind))) {
      // Saved as a draft this is fine; it is `publish` that refuses. The message
      // is here so the builder can warn while there is still somebody to tell.
      return;
    }

    /*
     * A condition may only point BACKWARDS.
     *
     * Forward and circular references are the two ways a conditional form
     * becomes unanswerable, and both are easy to build by dragging a question
     * up the list after wiring it. Catching it here means the builder can say
     * so; `visibleQuestionIds` still fails open at render time, because a form
     * saved before this check existed must not trap anybody.
     */
    const indexById = new Map<string, number>();
    form.questions.forEach((q, i) => {
      if (q.id) indexById.set(q.id, i);
    });
    form.questions.forEach((q, i) => {
      if (!q.show_when_question_id) return;
      const target = indexById.get(q.show_when_question_id);
      if (target === undefined) return; // Deleted controller — fails open at render.
      if (target >= i) {
        ctx.addIssue({
          code: 'custom',
          message: 'A question can only depend on one ABOVE it',
          path: ['questions', i, 'show_when_question_id'],
        });
      }
    });
  });

export type FormInput = z.input<typeof formSchema>;

/** How the school chose who to issue to. Validated where publish is called. */
export const audienceSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('all') }),
  z.object({ kind: z.literal('classes'), classes: z.array(z.string().trim().min(1)).min(1, 'Pick at least one class') }),
  z.object({ kind: z.literal('students'), students: z.array(z.uuid()).min(1, 'Pick at least one student') }),
]);

export type AudienceInput = z.infer<typeof audienceSchema>;
