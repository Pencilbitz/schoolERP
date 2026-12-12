import 'server-only';

import { allocationResolver } from '@/features/exams/mark-subject';
import { createClient } from '@/lib/supabase/server';
import type {
  ExamGraphConfigRow,
  ExamGraphMeasure,
  ExamGraphSeries,
  SubjectType,
} from '@/types/database';

/**
 * Turning a saved definition (0349) into a picture.
 *
 * ── Why this reads the marks rather than the results engine ────────────────
 * `exam_results()` answers "what is this child's result" — one number per
 * child per assessment, judged, graced, rounded and graded. Three quarters of
 * the graphs a school asks for are not about that number: they are about one
 * subject against another, which the engine deliberately does not expose,
 * because a result is the thing the subjects were added into.
 *
 * So the marks are read once and the three shapes are computed here. That has
 * a consequence worth stating plainly rather than discovering: a column headed
 * 78% on a graph and a report card printing 78.4% are not disagreeing — the
 * card is the result of record, with the school's grace and its rounding
 * applied, and the graph is the arithmetic of the marks. The graph is a
 * picture for a conversation; the card is the document.
 *
 * ── The three shapes, and the one loop ─────────────────────────────────────
 * Everything below is one table of (child, assessment, subject, obtained, out
 * of) rows, grouped one of two ways — by subject, or by period — and then
 * reduced to four series. There is deliberately no branch that reads different
 * rows for different chart types: a column, a line and a bar are the same
 * numbers drawn differently, and a school that switches between them and sees
 * the figures move would be right to distrust all three.
 */

/** PostgREST's `max_rows`. A class's marks for a year exceed it comfortably. */
const PAGE = 1000;

async function readPaged<Row>(
  read: (from: number, to: number) => PromiseLike<{ data: Row[] | null }>,
  maxPages = 12,
): Promise<Row[]> {
  const rows: Row[] = [];
  for (let page = 0; page < maxPages; page += 1) {
    const { data } = await read(page * PAGE, page * PAGE + PAGE - 1);
    const batch = data ?? [];
    rows.push(...batch);
    if (batch.length < PAGE) break;
  }
  return rows;
}

export interface GraphPoint {
  /** The x-axis position — a subject, a term, an assessment. */
  label: string;
  values: Partial<Record<ExamGraphSeries, number | null>>;
}

export interface DrawnGraph {
  points: GraphPoint[];
  /** The series actually drawable — `student` drops out with no child chosen. */
  series: ExamGraphSeries[];
  /** What the y-axis figures are, for the axis and the accessible summary. */
  unit: 'percent' | 'marks';
  /** Said on the page when the picture is empty, so blank never means broken. */
  emptyReason: string | null;
  /** How many children the class figures were computed over. */
  cohort: number;
}

const EMPTY = (reason: string): DrawnGraph => ({
  points: [],
  series: [],
  unit: 'percent',
  emptyReason: reason,
  cohort: 0,
});

interface Cell {
  obtained: number;
  outOf: number;
  /** Each subject's own percentage, kept so `scaled` can average them. */
  subjectPercents: number[];
}

const emptyCell = (): Cell => ({ obtained: 0, outOf: 0, subjectPercents: [] });

/**
 * The one figure a cell is worth, under the chosen measure.
 *
 * `scaled` is 0348's common hundred: every subject brought to 100 and then
 * averaged, so a 50-mark second language moves the picture as far as a
 * 100-mark first. With one subject in the cell it equals the percentage, which
 * is why a graph whose x-axis is subjects draws the same under both.
 */
function value(cell: Cell, measure: ExamGraphMeasure): number | null {
  if (measure === 'marks') return cell.subjectPercents.length > 0 ? cell.obtained : null;
  if (measure === 'scaled') {
    if (cell.subjectPercents.length === 0) return null;
    const sum = cell.subjectPercents.reduce((total, percent) => total + percent, 0);
    return sum / cell.subjectPercents.length;
  }
  return cell.outOf > 0 ? (cell.obtained * 100) / cell.outOf : null;
}

export interface GraphScope {
  classId: string;
  sectionId: string | null;
  /** Whose line the `student` series is. Null drops that series. */
  studentId: string | null;
  /**
   * The year being looked at, for a definition that names no year of its own.
   *
   * A definition is stamped with the year it was MADE in and keeps it, so a
   * whole-year graph normally draws that year wherever it is opened. But the
   * stamp is nullable — `createGraphConfig` writes `year.selected?.id ?? null`,
   * so one made before a year was chosen has none — and without it the exam
   * query carried no year filter at all: every assessment the school has ever
   * held, from every session, in one picture.
   */
  sessionId: string | null;
}

export async function drawExamGraph(
  config: ExamGraphConfigRow,
  scope: GraphScope,
): Promise<DrawnGraph> {
  const supabase = await createClient();

  /* ---- Which assessments are in scope ------------------------------------ */

  let examQuery = supabase
    .from('exams')
    .select('id, name, term_id, weightage, sort_order, starts_on')
    .order('sort_order')
    .order('starts_on');

  if (config.level === 'assessments') {
    if (config.exam_ids.length === 0) return EMPTY('This graph names no assessments.');
    examQuery = examQuery.in('id', config.exam_ids);
  } else if (config.level === 'terms') {
    if (config.term_ids.length === 0) return EMPTY('This graph names no terms.');
    examQuery = examQuery.in('term_id', config.term_ids);
  } else {
    const session = config.academic_session_id ?? scope.sessionId;
    if (!session) return EMPTY('This graph covers a whole year, and no year is selected.');
    examQuery = examQuery.eq('academic_session_id', session);
  }

  const { data: examRows } = await examQuery;
  const exams = examRows ?? [];
  if (exams.length === 0) {
    return EMPTY('No assessments have been created for what this graph covers.');
  }

  const examIds = exams.map((exam) => exam.id);

  /* ---- The roll, the marks, and what subject each mark belongs to --------- */

  const rosterQuery = supabase
    .from('students')
    .select('id')
    .eq('class_id', scope.classId)
    .eq('status', 'active');

  const [{ data: roster }, marks] = await Promise.all([
    scope.sectionId ? rosterQuery.eq('section_id', scope.sectionId) : rosterQuery,
    readPaged<{
      exam_id: string;
      student_id: string;
      class_subject_id: string | null;
      subject_map_id: string | null;
      max_marks: number;
      marks_obtained: number | null;
      is_absent: boolean;
    }>((from, to) => {
      let query = supabase
        .from('exam_marks')
        .select(
          'exam_id, student_id, class_subject_id, subject_map_id, max_marks, marks_obtained, is_absent',
        )
        .in('exam_id', examIds)
        .eq('class_id', scope.classId);
      if (scope.sectionId) query = query.eq('section_id', scope.sectionId);
      return query.range(from, to);
    }),
  ]);

  const onRoll = new Set((roster ?? []).map((row) => row.id));
  if (onRoll.size === 0) return EMPTY('This class-section has nobody on its roll.');

  // An absent row and a paper marked out of nothing are both excluded: the
  // first did not score, and the second cannot be turned into a percentage.
  const scored = marks.filter(
    (row) =>
      onRoll.has(row.student_id) &&
      !row.is_absent &&
      row.marks_obtained !== null &&
      row.max_marks > 0,
  );
  if (scored.length === 0) return EMPTY('No marks have been entered yet for what this graph covers.');

  /*
    The subject behind a mark, resolved the way the results engine resolves it
    (0338): through the assessment's mapping when there is one, and through the
    timetable allocation on the row when the mark was keyed as a whole paper.
    Two flat reads and a map, because `class_subjects` declares no relationship
    to `subjects` in the generated contract.
  */
  /* One statement of the rule, shared with `dashboard-analytics` — this file
     used to spell it with the operands the other way round. */
  const { allocationOf, allocationIds } = await allocationResolver(scored);

  const { data: allocations } = allocationIds.length
    ? await supabase
        .from('class_subjects')
        .select('id, subject_id')
        .in('id', allocationIds.slice(0, PAGE))
    : { data: [] as { id: string; subject_id: string }[] };

  const wantedSubjects = [...new Set((allocations ?? []).map((row) => row.subject_id))];
  const { data: subjects } = wantedSubjects.length
    ? await supabase
        .from('subjects')
        .select('id, name, subject_type, sort_order')
        .in('id', wantedSubjects)
        .order('sort_order')
        .order('name')
    : { data: [] as { id: string; name: string; subject_type: SubjectType; sort_order: number }[] };

  const subjectById = new Map((subjects ?? []).map((row) => [row.id, row]));
  const subjectOfAllocation = new Map(
    (allocations ?? []).map((row) => [row.id, subjectById.get(row.subject_id)]),
  );

  const wantedTypes = new Set<SubjectType>(config.subject_types);
  const inScope = scored.filter((row) => {
    const allocation = allocationOf(row);
    const subject = allocation ? subjectOfAllocation.get(allocation) : undefined;
    return subject ? wantedTypes.has(subject.subject_type) : false;
  });

  if (inScope.length === 0) {
    return EMPTY('No marks were found in the kinds of subject this graph draws.');
  }

  const unit: DrawnGraph['unit'] = config.y_measure === 'marks' ? 'marks' : 'percent';
  const series = config.series.filter((name) => name !== 'student' || scope.studentId !== null);
  if (series.length === 0) {
    return EMPTY('This graph draws only the child’s own line, and no child has been chosen.');
  }

  /* ---- Grouped by subject ------------------------------------------------- */

  if (config.x_basis === 'subjects') {
    // Ordered by the subject list's own order, so two graphs of one class put
    // the subjects along the bottom in the same sequence.
    const order: string[] = [];
    const bySubject = new Map<string, Map<string, Cell>>();

    for (const row of inScope) {
      const allocation = allocationOf(row);
      const subject = allocation ? subjectOfAllocation.get(allocation) : undefined;
      if (!subject) continue;

      if (!bySubject.has(subject.name)) {
        bySubject.set(subject.name, new Map());
        order.push(subject.name);
      }
      const perStudent = bySubject.get(subject.name)!;
      const cell = perStudent.get(row.student_id) ?? emptyCell();
      cell.obtained += row.marks_obtained!;
      cell.outOf += row.max_marks;
      cell.subjectPercents.push((row.marks_obtained! / row.max_marks) * 100);
      perStudent.set(row.student_id, cell);
    }

    const points = order.map((label) =>
      reduceToPoint(label, figuresOf(bySubject.get(label)!, config.y_measure), series, scope.studentId),
    );

    return { points, series, unit, emptyReason: null, cohort: countCohort(bySubject) };
  }

  /* ---- Grouped by period -------------------------------------------------- */

  // One cell per child per assessment first: a term's figure is built from the
  // assessments in it, and the year's from the terms, so the assessment is the
  // grain everything above it is folded from.
  const perExam = new Map<string, Map<string, Cell>>();
  for (const row of inScope) {
    if (!perExam.has(row.exam_id)) perExam.set(row.exam_id, new Map());
    const perStudent = perExam.get(row.exam_id)!;
    const cell = perStudent.get(row.student_id) ?? emptyCell();
    cell.obtained += row.marks_obtained!;
    cell.outOf += row.max_marks;
    cell.subjectPercents.push((row.marks_obtained! / row.max_marks) * 100);
    perStudent.set(row.student_id, cell);
  }

  if (config.x_basis === 'assessments') {
    const points = exams
      .filter((exam) => perExam.has(exam.id))
      .map((exam) =>
        reduceToPoint(
          exam.name,
          figuresOf(perExam.get(exam.id)!, config.y_measure),
          series,
          scope.studentId,
        ),
      );
    return { points, series, unit, emptyReason: null, cohort: countCohort(perExam) };
  }

  /* ---- Terms: the assessments in each, weighted as the term result is ----- */

  const { data: termRows } = await supabase
    .from('terms')
    .select('id, name, sort_order')
    .in('id', config.level === 'terms' ? config.term_ids : [...new Set(exams.map((e) => e.term_id))])
    .order('sort_order');

  const terms = termRows ?? [];
  const points: GraphPoint[] = [];

  for (const term of terms) {
    const examsInTerm = exams.filter((exam) => exam.term_id === term.id && perExam.has(exam.id));
    if (examsInTerm.length === 0) continue;
    points.push(
      reduceToPoint(
        term.name,
        foldPeriod(examsInTerm, perExam, config.y_measure),
        series,
        scope.studentId,
      ),
    );
  }

  /*
    The "total" box beside the terms. It is the same fold over EVERY assessment
    in scope rather than a mean of the columns beside it — averaging the terms
    would weight a term of one unit test the same as a term of three papers,
    which is the arithmetic every school corrects you on.
  */
  if (config.include_total && points.length > 0) {
    const all = exams.filter((exam) => perExam.has(exam.id));
    points.push(
      reduceToPoint('Total', foldPeriod(all, perExam, config.y_measure), series, scope.studentId),
    );
  }

  if (points.length === 0) return EMPTY('No marks have been entered in these terms yet.');
  return { points, series, unit, emptyReason: null, cohort: countCohort(perExam) };
}

/** Each child's own figure at one position, under the chosen measure. */
function figuresOf(
  perStudent: Map<string, Cell>,
  measure: ExamGraphMeasure,
): Map<string, number | null> {
  const figures = new Map<string, number | null>();
  for (const [studentId, cell] of perStudent) figures.set(studentId, value(cell, measure));
  return figures;
}

/**
 * Several assessments folded into one figure per child.
 *
 * Marks add. A percentage — plain or scaled — is the mean of the assessments'
 * own figures WEIGHTED by what each is worth, which is how
 * `exam_term_results()` builds a term and therefore the only fold that cannot
 * contradict the card. An assessment worth nothing is informational and takes
 * no part, the same rule and the same words as 0134; where no assessment in
 * the period carries a weight at all, they are counted equally rather than the
 * period being dropped.
 */
function foldPeriod(
  exams: { id: string; weightage: number }[],
  perExam: Map<string, Map<string, Cell>>,
  measure: ExamGraphMeasure,
): Map<string, number | null> {
  const weighted = exams.some((exam) => exam.weightage > 0);
  const totals = new Map<string, { sum: number; weight: number }>();

  for (const exam of exams) {
    if (weighted && exam.weightage <= 0) continue;
    const weight = weighted ? exam.weightage : 1;
    const perStudent = perExam.get(exam.id);
    if (!perStudent) continue;

    for (const [studentId, cell] of perStudent) {
      const own = value(cell, measure);
      if (own === null) continue;
      const into = totals.get(studentId) ?? { sum: 0, weight: 0 };
      // Marks add outright; everything else is a mean, so it carries the
      // denominator its weights make.
      into.sum += measure === 'marks' ? own : own * weight;
      into.weight += weight;
      totals.set(studentId, into);
    }
  }

  const figures = new Map<string, number | null>();
  for (const [studentId, total] of totals) {
    figures.set(
      studentId,
      measure === 'marks' ? total.sum : total.weight > 0 ? total.sum / total.weight : null,
    );
  }
  return figures;
}

/** How many children have a figure anywhere in the picture. */
function countCohort(groups: Map<string, Map<string, Cell>>): number {
  const seen = new Set<string>();
  for (const perStudent of groups.values()) {
    for (const studentId of perStudent.keys()) seen.add(studentId);
  }
  return seen.size;
}

/**
 * One x-axis position, reduced from every child's figure at it.
 *
 * The average is over the children who HAVE a figure — a child with no mark in
 * this subject is absent from the mean rather than a nought in it, the same
 * rule the whole module applies to an absent paper.
 */
function reduceToPoint(
  label: string,
  perStudent: Map<string, number | null>,
  series: ExamGraphSeries[],
  studentId: string | null,
): GraphPoint {
  const figures: number[] = [];
  let mine: number | null = null;

  for (const [id, figure] of perStudent) {
    if (figure === null) continue;
    figures.push(figure);
    if (id === studentId) mine = figure;
  }

  const round = (figure: number | null) =>
    figure === null ? null : Math.round(figure * 100) / 100;

  const values: GraphPoint['values'] = {};
  for (const name of series) {
    if (name === 'student') values.student = round(mine);
    if (name === 'average') {
      values.average = round(
        figures.length ? figures.reduce((sum, figure) => sum + figure, 0) / figures.length : null,
      );
    }
    if (name === 'highest') values.highest = round(figures.length ? Math.max(...figures) : null);
    if (name === 'lowest') values.lowest = round(figures.length ? Math.min(...figures) : null);
  }

  return { label, values };
}
