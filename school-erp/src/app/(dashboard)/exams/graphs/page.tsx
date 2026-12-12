import type { Metadata } from 'next';
import Link from 'next/link';

import { BarChart3, Eye, Layers, Plus, UserRound } from '@/components/icons';
import { Figure } from '@/components/shared/board-atoms';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Crown, GRADING_TONES, PanelHead } from '@/features/exams/grading-ui';
import { GraphScopeBar } from '@/features/exams/graph-scope-bar';
import {
  EXAM_GRAPH_CHART_LABELS,
  EXAM_GRAPH_CHART_TYPES,
} from '@/features/exams/graph-schema';
import {
  GRAPH_CHART_ICON,
  GRAPH_CHART_TONE,
  GraphFacts,
  GraphShape,
  SeriesKey,
  graphSentence,
} from '@/features/exams/graph-shape';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import type { ExamGraphConfigRow } from '@/types/database';

export const metadata: Metadata = { title: 'Result graphs' };

/**
 * The school's saved graph definitions — 0349.
 *
 * A list rather than a gallery of live charts: a definition is drawn FOR a
 * class-section, and this page does not know which one is meant. Rendering
 * twelve charts of whichever class sorted first would be twelve pictures
 * nobody asked for and one wrong impression of what the definition says. So
 * each card states the definition — in a sentence, in four pills, and in a
 * SCHEMATIC thumbnail that carries the shape and the series colours and no
 * figures at all — and the picture is one click away on the graph's own page,
 * where the class can be chosen.
 *
 * ── Why the cards are grouped by the class they belong to ─────────────────
 * `class_id` is the one thing about a definition that decides whether it is
 * OFFERED at all, and as a small badge in the corner of a card it was the
 * fact that got read last. A school with a primary set and a senior set sees
 * two headings; a school with one set sees one, and has lost nothing.
 */
export default async function ExamGraphsPage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string; exam?: string; type?: string }>;
}) {
  const session = await requirePage('exams');
  const year = await getAcademicYear();

  /*
    The same first-step guard every sibling exams screen has. Without it the
    three reads below run with an empty-string session id, Postgres refuses the
    non-uuid quietly, and a from-zero school is told "no graphs defined yet"
    over a Define button that dead-ends at the same missing session.
  */
  if (!year.selected) {
    return (
      <>
        <PageHeader title="Result graphs" />
        <EmptyState
          icon={BarChart3}
          title="Create an academic session first"
          description="A graph draws one session's marks, so there is nothing to draw yet."
        />
      </>
    );
  }

  const supabase = await createClient();
  const params = await searchParams;

  const [{ data: graphs }, { data: classes }, { data: examRows }, { data: termRows }] =
    await Promise.all([
      supabase
        .from('exam_graph_configs')
        .select('*')
        .order('sort_order')
        .order('name'),
      supabase
        .from('classes')
        .select('id, name')
        .eq('academic_session_id', year.selected.id)
        .order('sort_order'),
      supabase
        .from('exams')
        .select('id, name, term_id')
        .eq('academic_session_id', year.selected.id)
        .order('sort_order')
        .order('name'),
      supabase
        .from('terms')
        .select('id, name')
        .eq('academic_session_id', year.selected.id),
    ]);

  const classList = classes ?? [];
  const className = new Map(classList.map((row) => [row.id, row.name]));
  const examList = examRows ?? [];
  const termName = new Map((termRows ?? []).map((row) => [row.id, row.name]));
  const all = graphs ?? [];
  const canEdit = await canEditNow(session, 'exams');

  /*
    The scope, from the URL — the same contract as the rank and pass pages, so
    "the graphs Grade 3 gets" is a link. A stale id falls back to everything
    rather than rendering an empty register under the wrong heading.
  */
  const scopedClass = classList.find((row) => row.id === params.class) ?? null;
  const scopedExam = examList.find((row) => row.id === params.exam) ?? null;
  const chartType = EXAM_GRAPH_CHART_TYPES.find((type) => type === params.type) ?? null;

  /**
   * Whether a definition can DRAW one assessment — membership, not equality:
   * named outright, reached through its term, or drawn at session level.
   */
  const draws = (row: ExamGraphConfigRow, exam: { id: string; term_id: string | null }) =>
    row.level === 'session' ||
    (row.level === 'assessments' && row.exam_ids.includes(exam.id)) ||
    (row.level === 'terms' && exam.term_id !== null && row.term_ids.includes(exam.term_id));

  const scoped = scopedExam
    ? all.filter((row) => draws(row, scopedExam))
    : scopedClass
      ? all.filter((row) => !row.class_id || row.class_id === scopedClass.id)
      : all;

  const counts = {
    all: scoped.length,
    column: scoped.filter((row) => row.chart_type === 'column').length,
    line: scoped.filter((row) => row.chart_type === 'line').length,
    bar: scoped.filter((row) => row.chart_type === 'bar').length,
  };

  const rows = chartType ? scoped.filter((row) => row.chart_type === chartType) : scoped;

  const everyClass = rows.filter((row) => !row.class_id);
  const withChild = rows.filter((row) => row.series.includes('student'));

  const groups: { key: string; title: string; hint: string; rows: ExamGraphConfigRow[] }[] = [];

  if (scopedExam) {
    /* One flat heading: the question was "what can draw PT1", and splitting the
       answer by class would be re-asking a question nobody asked. */
    groups.push({
      key: 'exam',
      title: `Can draw ${scopedExam.name}`,
      hint: 'Named directly, reached through its term, or set for the whole academic year. Each card says which classes it is offered to.',
      rows,
    });
  } else if (scopedClass) {
    const pinned = rows.filter((row) => row.class_id === scopedClass.id);
    if (pinned.length > 0) {
      groups.push({
        key: 'pinned',
        title: `Pinned to ${scopedClass.name}`,
        hint: 'Offered nowhere else.',
        rows: pinned,
      });
    }
    if (everyClass.length > 0) {
      groups.push({
        key: 'every',
        title: 'Offered for every class',
        hint: `${scopedClass.name} gets these too — they are drawn for whichever class is being looked at.`,
        rows: everyClass,
      });
    }
  } else {
    /* Every class first, then one heading per class in the register's own
       order, then anything pinned to a class this year no longer has. */
    if (everyClass.length > 0) {
      groups.push({
        key: 'every',
        title: 'Offered for every class',
        hint: 'Drawn for whichever class is being looked at.',
        rows: everyClass,
      });
    }

    for (const row of classList) {
      const mine = rows.filter((graph) => graph.class_id === row.id);
      if (mine.length > 0) {
        groups.push({
          key: row.id,
          title: row.name,
          hint: `Pinned to ${row.name} — this graph is offered nowhere else.`,
          rows: mine,
        });
      }
    }

    const orphaned = rows.filter((row) => row.class_id && !className.has(row.class_id));
    if (orphaned.length > 0) {
      groups.push({
        key: 'orphaned',
        title: 'Pinned to a class not in this year',
        hint: 'The class was renamed or belongs to another session. Re-pin the graph or set it to every class.',
        rows: orphaned,
      });
    }
  }

  return (
    <>
      <PageHeader
        title="Result graphs"
        description="Choose which subjects and lines the chart shows. Choose what goes along the bottom and side. Save the chart settings once. You can use them for any class."
        breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: 'Result graphs' }]}
        actions={
          canEdit ? (
            <Button asChild>
              <Link href="/exams/graphs/new">
                <Plus className="size-4" aria-hidden />
                New graph
              </Link>
            </Button>
          ) : null
        }
      />

      <GraphScopeBar
        classes={classList}
        exams={examList.map((row) => ({
          id: row.id,
          name: row.name,
          termName: row.term_id ? (termName.get(row.term_id) ?? null) : null,
        }))}
        classId={scopedClass?.id ?? null}
        examId={scopedExam?.id ?? null}
        chartType={chartType}
        counts={counts}
      />

      {rows.length === 0 ? (
        <EmptyState
          icon={BarChart3}
          title={
            all.length === 0
              ? 'No graphs have been defined yet'
              : 'Nothing matches what you selected'
          }
          description={
            all.length === 0
              ? 'A graph says what to draw — subjects along the bottom, the class average against the child. It is defined once and drawn for whichever class is being looked at.'
              : scopedExam
                ? `No ${chartType ? `${EXAM_GRAPH_CHART_LABELS[chartType].toLowerCase()}s` : 'graph'} can draw ${scopedExam.name}. A graph reaches an assessment by naming it, by its term, or by covering the whole session.`
                : `No ${chartType ? `${EXAM_GRAPH_CHART_LABELS[chartType].toLowerCase()}s` : 'graphs'} are offered ${scopedClass ? `to ${scopedClass.name}` : 'here'} yet.`
          }
          action={
            canEdit ? (
              <Button asChild>
                <Link href="/exams/graphs/new">
                  {all.length === 0 ? 'Define the first graph' : 'Define a graph'}
                </Link>
              </Button>
            ) : undefined
          }
        />
      ) : (
        <div className="space-y-5">
          <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4">
            <Figure
              icon={BarChart3}
              tone="primary"
              value={rows.length}
              label={scopedExam || scopedClass || chartType ? 'Graphs in this view' : 'Saved graphs'}
              hint={
                scopedExam || scopedClass || chartType
                  ? `of ${all.length} saved`
                  : 'Definitions, not pictures'
              }
            />
            <Figure
              icon={Eye}
              tone={rows.some((row) => !row.is_active) ? 'warning' : 'success'}
              value={rows.filter((row) => row.is_active).length}
              label="In use"
              hint={
                rows.length - rows.filter((row) => row.is_active).length > 0
                  ? `${rows.length - rows.filter((row) => row.is_active).length} kept but not drawn`
                  : 'Every definition is drawn'
              }
            />
            <Figure
              icon={Layers}
              tone="info"
              value={everyClass.length}
              label="For every class"
              hint={`${rows.length - everyClass.length} pinned to one class`}
            />
            <Figure
              icon={UserRound}
              tone="neutral"
              value={withChild.length}
              label="Draw a child’s line"
              hint="The ones that can go on a report card"
            />
          </div>

          {groups.map((group) => (
            <section key={group.key} className="panel">
              <Crown tone="slate" />
              <PanelHead tone="slate" icon={Layers} title={group.title} hint={group.hint}>
                <Badge variant="outline">
                  {group.rows.length} {group.rows.length === 1 ? 'graph' : 'graphs'}
                </Badge>
              </PanelHead>

              <div className="grid gap-3 p-4 md:grid-cols-2 xl:grid-cols-3">
                {group.rows.map((graph) => (
                  <GraphCard key={graph.id} graph={graph} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
    </>
  );
}

/** One definition, said three ways: its shape, its sentence, and its pills. */
function GraphCard({ graph }: { graph: ExamGraphConfigRow }) {
  const tone = GRAPH_CHART_TONE[graph.chart_type];
  const Icon = GRAPH_CHART_ICON[graph.chart_type];

  return (
    <Link
      href={`/exams/graphs/${graph.id}`}
      className={cn(
        'surface-card surface-lift flex min-w-0 flex-col overflow-hidden',
        !graph.is_active && 'opacity-70',
      )}
    >
      <Crown tone={tone} />

      <div className="flex items-start gap-3 px-4 py-3">
        <span
          className={cn(
            'flex size-8 shrink-0 items-center justify-center rounded-lg',
            GRADING_TONES[tone].chip,
          )}
          aria-hidden
        >
          <Icon className="size-4" />
        </span>

        <span className="min-w-0 flex-1">
          <span className="block truncate font-medium">{graph.name}</span>
          <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
            {graphSentence(graph)}
          </span>
        </span>

        {!graph.is_active && (
          <Badge variant="outline" className="shrink-0">
            Not in use
          </Badge>
        )}
      </div>

      <div className="flex items-center gap-3 px-4 pb-3">
        <GraphShape chart={graph.chart_type} series={graph.series} className="h-14 min-w-0 flex-1" />
        <span className={cn('shrink-0 text-[11px] font-medium', GRADING_TONES[tone].ink)}>
          {EXAM_GRAPH_CHART_LABELS[graph.chart_type]}
        </span>
      </div>

      <div className="mt-auto space-y-2 border-t border-border bg-surface/40 px-4 py-2.5">
        <GraphFacts config={graph} />
        <SeriesKey series={graph.series} chart={graph.chart_type} />
      </div>
    </Link>
  );
}
