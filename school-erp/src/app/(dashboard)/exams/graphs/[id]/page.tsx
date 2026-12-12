import type { Metadata } from 'next';
import { notFound } from 'next/navigation';

import { BarChart3, ChevronDown, Settings2 } from '@/components/icons';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { ExamGraphChart } from '@/features/exams/graph-chart';
import { drawExamGraph } from '@/features/exams/graph-data';
import { GraphDrawBar } from '@/features/exams/graph-draw-bar';
import { GraphForm } from '@/features/exams/graph-form';
import { loadGraphFormOptions } from '@/features/exams/graph-options';
import {
  EXAM_GRAPH_CHART_LABELS,
  EXAM_GRAPH_CHART_TYPES,
  EXAM_GRAPH_SERIES_LABELS,
} from '@/features/exams/graph-schema';
import {
  GRAPH_CHART_ICON,
  GRAPH_CHART_TONE,
  GRAPH_SIZE_HEIGHT,
  GRAPH_SIZES,
  GraphFacts,
  graphSentence,
  type GraphSize,
} from '@/features/exams/graph-shape';
import { Crown, GRADING_TONES, PanelHead } from '@/features/exams/grading-ui';
import { getAcademicYear } from '@/lib/academic-year';
import { canEditNow, requirePage } from '@/lib/auth/session';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';
import type { ExamGraphChartType, ExamGraphSeries } from '@/types/database';

export const metadata: Metadata = { title: 'Result graph' };

/**
 * One saved graph — drawn, then edited.
 *
 * ── Why the picture is above the form and not beside it ────────────────────
 * The definition is long and the picture is the point of it. A preview in a
 * column next to sixteen fields is a thumbnail nobody can read; above them it
 * is the size a graph needs to be, and the fields are where they always were.
 *
 * ── Why the definition is folded away ─────────────────────────────────────
 * Four panels of radio tiles under the chart made the page read as a form with
 * a picture at the top rather than a picture with its definition attached, and
 * the scroll to reach "which class" — the one control anybody uses twice —
 * went past all of it. It opens on its own when there is nothing to draw:
 * that is the one visit where the definition IS the thing to look at.
 *
 * ── Why the class is picked here and not saved on the definition ───────────
 * A definition that named its own class would need one row per class to say
 * the same thing thirteen times. `class_id` narrows which classes a graph is
 * OFFERED for; which one it is drawn for is a question about this visit, so it
 * lives in the address bar — where it can be linked to, and where changing it
 * does not edit anything. The shape and the size ride along for the same
 * reason: trying a line graph is a way of reading, not an edit.
 */

function asChart(value: string | undefined): ExamGraphChartType | null {
  return value && (EXAM_GRAPH_CHART_TYPES as readonly string[]).includes(value)
    ? (value as ExamGraphChartType)
    : null;
}

function asSize(value: string | undefined): GraphSize {
  return GRAPH_SIZES.some((option) => option.value === value) ? (value as GraphSize) : 'standard';
}

export default async function ExamGraphPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    class?: string;
    section?: string;
    student?: string;
    chart?: string;
    size?: string;
  }>;
}) {
  const { id } = await params;
  const {
    class: classParam,
    section: sectionParam,
    student: studentParam,
    chart: chartParam,
    size: sizeParam,
  } = await searchParams;

  const session = await requirePage('exams');
  const year = await getAcademicYear();
  const supabase = await createClient();

  const { data: config } = await supabase
    .from('exam_graph_configs')
    .select('*')
    .eq('id', id)
    .maybeSingle();

  if (!config) notFound();

  const options = year.selected
    ? await loadGraphFormOptions(year.selected.id)
    : { classes: [], terms: [], exams: [] };

  // A graph pinned to one class is drawn for that class and no other; an
  // unpinned one is drawn for whichever is chosen, defaulting to the first.
  const offered = config.class_id
    ? options.classes.filter((row) => row.id === config.class_id)
    : options.classes;
  const chosenClass =
    offered.find((row) => row.id === classParam) ?? offered[0] ?? null;

  const { data: sections } = chosenClass
    ? await supabase
        .from('sections')
        .select('id, name')
        .eq('class_id', chosenClass.id)
        .order('name')
    : { data: [] as { id: string; name: string }[] };

  const sectionList = sections ?? [];
  const chosenSection = sectionList.find((row) => row.id === sectionParam) ?? null;

  /*
    The child's own line needs a child. The roll is only read when the
    definition draws that series — a school whose graphs are all class figures
    should not pay for a roll query to show a picker it has no use for.
  */
  const wantsStudent = config.series.includes('student');

  const rollQuery =
    wantsStudent && chosenClass
      ? supabase
          .from('students')
          .select('id, first_name, last_name, roll_no')
          .eq('class_id', chosenClass.id)
          .eq('status', 'active')
          .order('roll_no', { nullsFirst: false })
          .limit(400)
      : null;

  const { data: students } = rollQuery
    ? await (chosenSection ? rollQuery.eq('section_id', chosenSection.id) : rollQuery)
    : { data: [] as { id: string; first_name: string; last_name: string | null; roll_no: number | null }[] };

  const studentList = (students ?? []).map((row) => ({
    id: row.id,
    name: `${row.roll_no ? `${row.roll_no} · ` : ''}${row.first_name} ${row.last_name ?? ''}`.trim(),
  }));
  const chosenStudent = studentList.find((row) => row.id === studentParam) ?? null;

  const drawn = chosenClass
    ? await drawExamGraph(config, {
        classId: chosenClass.id,
        sectionId: chosenSection?.id ?? null,
        studentId: chosenStudent?.id ?? null,
        sessionId: year.selected?.id ?? null,
      })
    : null;

  const canEdit = await canEditNow(session, 'exams');

  const chart = asChart(chartParam) ?? config.chart_type;
  const size = asSize(sizeParam);
  const tone = GRAPH_CHART_TONE[chart];
  const ChartIcon = GRAPH_CHART_ICON[chart];
  const empty = !drawn || Boolean(drawn.emptyReason) || drawn.points.length === 0;

  /*
    One reading of the picture in words, under it. The series it reads is the
    child's when there is one and the first class figure otherwise — the same
    line the eye goes to — and it is named, because "highest 92%" without
    saying whose is the kind of figure that gets quoted at a parent wrongly.
  */
  const lead: ExamGraphSeries | null = drawn
    ? drawn.series.includes('student')
      ? 'student'
      : (drawn.series[0] ?? null)
    : null;

  const readable =
    drawn && lead
      ? drawn.points
          .filter((point) => point.values[lead] != null)
          .map((point) => ({ label: point.label, value: point.values[lead]! }))
      : [];

  const best = readable.reduce<(typeof readable)[number] | null>(
    (top, entry) => (top === null || entry.value > top.value ? entry : top),
    null,
  );
  const weakest = readable.reduce<(typeof readable)[number] | null>(
    (low, entry) => (low === null || entry.value < low.value ? entry : low),
    null,
  );
  const mean =
    readable.length > 0
      ? readable.reduce((total, entry) => total + entry.value, 0) / readable.length
      : null;

  const format = (value: number) =>
    drawn?.unit === 'percent'
      ? `${Number.isInteger(value) ? value : value.toFixed(1)}%`
      : value.toLocaleString('en-IN', { maximumFractionDigits: 1 });

  const leadName =
    lead === 'student'
      ? (chosenStudent?.name ?? EXAM_GRAPH_SERIES_LABELS.student)
      : lead
        ? EXAM_GRAPH_SERIES_LABELS[lead]
        : '';

  return (
    <>
      <PageHeader
        title={config.name}
        description={graphSentence(config)}
        breadcrumbs={[
          { label: 'Examinations', href: '/exams' },
          { label: 'Result graphs', href: '/exams/graphs' },
          { label: config.name },
        ]}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {!config.is_active && <Badge variant="outline">Not in use</Badge>}
            <Badge variant="outline">
              {config.class_id
                ? (offered[0]?.name ?? 'One class')
                : 'Every class'}
            </Badge>
          </div>
        }
      />

      <GraphDrawBar
        basePath={`/exams/graphs/${config.id}`}
        classes={offered.map((row) => ({ value: row.id, label: row.name }))}
        classId={chosenClass?.id ?? ''}
        pinned={Boolean(config.class_id)}
        sections={sectionList.map((row) => ({ value: row.id, label: row.name }))}
        sectionId={chosenSection?.id ?? ''}
        students={studentList.map((row) => ({ value: row.id, label: row.name }))}
        studentId={chosenStudent?.id ?? ''}
        wantsStudent={wantsStudent}
        chart={chart}
        savedChart={config.chart_type}
        size={size}
        cohort={drawn?.cohort ?? 0}
      />

      <section className="panel">
        <Crown tone={tone} />
        <PanelHead
          tone={tone}
          icon={ChartIcon}
          title={
            chosenClass
              ? `${chosenClass.name}${chosenSection ? ` · ${chosenSection.name}` : ''}${
                  chosenStudent ? ` · ${chosenStudent.name}` : ''
                }`
              : 'Nothing chosen yet'
          }
          hint={`${EXAM_GRAPH_CHART_LABELS[chart]}${
            chart === config.chart_type ? '' : ' — this view only'
          }. Drawn from the marks as entered, not from the result of record.`}
        >
          <GraphFacts config={config} />
        </PanelHead>

        <div className="p-4">
          {empty ? (
            <EmptyState
              icon={BarChart3}
              title="Nothing to draw yet"
              description={
                drawn?.emptyReason ?? 'Pick a class, and this graph is drawn from its marks.'
              }
            />
          ) : (
            <ExamGraphChart
              chart={chart}
              data={drawn!}
              xLabel={config.x_label}
              yLabel={config.y_label}
              studentName={chosenStudent?.name ?? null}
              height={GRAPH_SIZE_HEIGHT[size]}
            />
          )}
        </div>

        {!empty && readable.length > 1 && best && weakest && mean !== null && (
          <div className="grid gap-px border-t border-border bg-border sm:grid-cols-3 2xl:grid-fill-3">
            <Reading
              label={`Strongest · ${leadName}`}
              value={format(best.value)}
              hint={best.label}
              tone={tone}
            />
            <Reading
              label={`Weakest · ${leadName}`}
              value={format(weakest.value)}
              hint={weakest.label}
            />
            <Reading
              label="Mean of the positions drawn"
              value={format(mean)}
              hint={`Over ${readable.length} ${readable.length === 1 ? 'position' : 'positions'} — not the year's result`}
            />
          </div>
        )}
      </section>

      {/*
        A native disclosure: no state, no hydration, and it survives a
        navigation from the draw bar with whatever the reader left it at.
      */}
      <details open={empty} className="group space-y-4">
        <summary className="panel flex cursor-pointer list-none items-center gap-3 px-4 py-3 transition-colors hover:bg-muted/30 [&::-webkit-details-marker]:hidden">
          <span
            className={cn(
              'flex size-8 shrink-0 items-center justify-center rounded-lg',
              GRADING_TONES.violet.chip,
            )}
            aria-hidden
          >
            <Settings2 className="size-4" />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block text-sm leading-tight font-semibold">The definition</span>
            <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
              {canEdit
                ? 'What this graph draws, wherever it is drawn. Changing it changes every class’s copy.'
                : 'What this graph draws. Yours is a read-only view.'}
            </span>
          </span>
          <ChevronDown
            className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
            aria-hidden
          />
        </summary>

        <GraphForm
          config={config}
          classes={options.classes}
          terms={options.terms}
          exams={options.exams}
          canEdit={canEdit}
        />
      </details>
    </>
  );
}

/** One figure read off the drawn picture. */
function Reading({
  label,
  value,
  hint,
  tone,
}: {
  label: string;
  value: string;
  hint: string;
  tone?: keyof typeof GRADING_TONES;
}) {
  return (
    <div className="min-w-0 bg-card px-4 py-3">
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      <p
        className={cn(
          'mt-0.5 text-lg leading-none font-semibold tabular-nums',
          tone && GRADING_TONES[tone].ink,
        )}
      >
        {value}
      </p>
      <p className="mt-1 truncate text-xs text-muted-foreground">{hint}</p>
    </div>
  );
}
