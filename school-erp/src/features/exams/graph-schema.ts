import { z } from 'zod';

import type {
  ExamGraphChartType,
  ExamGraphLevel,
  ExamGraphMeasure,
  ExamGraphSeries,
  ExamGraphXBasis,
  SubjectType,
} from '@/types/database';

/**
 * What a saved graph definition accepts — 0349.
 *
 * The form this binds to is one long page of decisions, and half of them are
 * only answerable once an earlier one is made: which terms, once the level is
 * terms; which subject types, once the x-axis is subjects. Those dependencies
 * are stated here as refinements rather than left to the form, so a definition
 * that could not be drawn cannot be saved by any caller — the form is the
 * pleasant way to meet the rules, not the place they live.
 */

export const EXAM_GRAPH_CHART_TYPES = ['column', 'line', 'bar'] as const;

export const EXAM_GRAPH_CHART_LABELS: Record<ExamGraphChartType, string> = {
  column: 'Column graph',
  line: 'Line graph',
  bar: 'Bar graph',
};

export const EXAM_GRAPH_CHART_HINTS: Record<ExamGraphChartType, string> = {
  column: 'Upright bars side by side. The default, and the one to reach for when the x-axis is subjects.',
  line: 'A line per series. Says "this changed" — right when the x-axis is time and wrong when it is subjects.',
  bar: 'Bars lying on their side. Room for long subject names, and it reads top to bottom.',
};

export const EXAM_GRAPH_LEVELS = ['session', 'terms', 'assessments'] as const;

export const EXAM_GRAPH_LEVEL_LABELS: Record<ExamGraphLevel, string> = {
  session: 'Academic session',
  terms: 'Terms',
  assessments: 'Assessments',
};

export const EXAM_GRAPH_X_BASES = ['subjects', 'terms', 'assessments'] as const;

export const EXAM_GRAPH_X_BASIS_LABELS: Record<ExamGraphXBasis, string> = {
  subjects: 'Subjects',
  terms: 'Terms',
  assessments: 'Assessments',
};

export const EXAM_GRAPH_MEASURES = ['percent', 'marks', 'scaled'] as const;

export const EXAM_GRAPH_MEASURE_LABELS: Record<ExamGraphMeasure, string> = {
  percent: 'Percentage',
  marks: 'Marks',
  scaled: 'Scaled marks',
};

export const EXAM_GRAPH_MEASURE_HINTS: Record<ExamGraphMeasure, string> = {
  percent: 'Out of a hundred, however the papers were marked. Comparable across subjects and across years.',
  marks: 'The marks as scored. Only comparable when every paper on the x-axis is out of the same.',
  scaled:
    'Every subject brought to a common hundred and then averaged — the same arithmetic 0348 ranks by. Identical to the percentage when the x-axis is subjects.',
};

export const EXAM_GRAPH_SERIES = ['student', 'average', 'highest', 'lowest'] as const;

export const EXAM_GRAPH_SERIES_LABELS: Record<ExamGraphSeries, string> = {
  student: 'The child',
  average: 'Class average',
  highest: 'Highest in the class',
  lowest: 'Lowest in the class',
};

export const EXAM_GRAPH_SERIES_HINTS: Record<ExamGraphSeries, string> = {
  student: 'Needs a child to be chosen. This is what puts a graph on a report card.',
  average: 'The mean over the children who have a result — the absent are not counted as nought.',
  highest: 'The best result in the class-section at that position.',
  lowest: 'The weakest result in the class-section at that position.',
};

/** The subject list's own vocabulary (0015), grouped the way a school says it. */
export const EXAM_GRAPH_SUBJECT_GROUPS: {
  label: string;
  hint: string;
  types: { value: SubjectType; label: string }[];
}[] = [
  {
    label: 'Scholastic',
    hint: 'The subjects that move a percentage.',
    types: [
      { value: 'core', label: 'Core' },
      { value: 'elective', label: 'Elective' },
      { value: 'language', label: 'Language' },
    ],
  },
  {
    label: 'Co-scholastic',
    hint: 'Printed on the card without moving a percentage.',
    types: [
      { value: 'co_scholastic', label: 'Co-scholastic' },
      { value: 'non_scholastic', label: 'Non-scholastic' },
    ],
  },
];

const ALL_SUBJECT_TYPES = EXAM_GRAPH_SUBJECT_GROUPS.flatMap((group) =>
  group.types.map((type) => type.value),
) as [SubjectType, ...SubjectType[]];

const optionalId = z
  .union([z.uuid(), z.literal(''), z.null()])
  .optional()
  .transform((value) => value || null);

const idList = z.array(z.uuid()).default([]);

export const graphConfigSchema = z
  .object({
    name: z.string().trim().min(1, 'Give the graph a name').max(70),
    class_id: optionalId,
    chart_type: z.enum(EXAM_GRAPH_CHART_TYPES).default('column'),
    level: z.enum(EXAM_GRAPH_LEVELS).default('terms'),
    term_ids: idList,
    exam_ids: idList,
    include_total: z.boolean().default(false),
    x_label: z.string().trim().max(70).default(''),
    x_basis: z.enum(EXAM_GRAPH_X_BASES).default('subjects'),
    subject_types: z.array(z.enum(ALL_SUBJECT_TYPES)).default(['core', 'elective', 'language']),
    y_label: z.string().trim().max(70).default(''),
    y_measure: z.enum(EXAM_GRAPH_MEASURES).default('percent'),
    series: z.array(z.enum(EXAM_GRAPH_SERIES)).min(1, 'Draw at least one line'),
    is_active: z.boolean().default(true),
    sort_order: z.coerce.number<number>().int().min(0).max(999).default(0),
  })
  /*
    A level that names periods and names none of them draws an empty picture.
    `session` is exempt by definition — it IS the whole year — and so is a
    graph whose x-axis is subjects and whose level is the year.
  */
  .refine((values) => values.level !== 'terms' || values.term_ids.length > 0, {
    message: 'Choose at least one term',
    path: ['term_ids'],
  })
  .refine((values) => values.level !== 'assessments' || values.exam_ids.length > 0, {
    message: 'Choose at least one assessment',
    path: ['exam_ids'],
  })
  /*
    The x-axis cannot be finer than the span. Terms along the bottom of a graph
    that covers one assessment is a graph of one column, and an axis of
    assessments inside a level of terms would have to invent which assessments
    those are.
  */
  .refine((values) => !(values.x_basis === 'terms' && values.level === 'assessments'), {
    message: 'A graph of chosen assessments cannot put terms along the bottom',
    path: ['x_basis'],
  })
  .refine((values) => values.x_basis !== 'subjects' || values.subject_types.length > 0, {
    message: 'Choose at least one kind of subject',
    path: ['subject_types'],
  });

export type GraphConfigInput = z.input<typeof graphConfigSchema>;

/**
 * The default axis names, so a school that does not care about wording still
 * gets a labelled graph. Applied at save time rather than defaulted in the
 * column, because what the axis is called depends on what is on it.
 */
export function defaultAxisLabel(part: 'x' | 'y', values: GraphConfigInput): string {
  if (part === 'x') return EXAM_GRAPH_X_BASIS_LABELS[values.x_basis ?? 'subjects'];
  return EXAM_GRAPH_MEASURE_LABELS[values.y_measure ?? 'percent'];
}
