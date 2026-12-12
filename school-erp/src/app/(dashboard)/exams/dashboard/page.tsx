import {
  CalendarClock,
  ClipboardList,
  GraduationCap,
  Lock,
  Percent,
  ScrollText,
  Sigma,
  UserRoundX,
} from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrangeableDashboard, type ArrangeableWidget } from '@/components/dashboard/arrangeable';
import { BarList } from '@/components/dashboard/bar-list';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { DashHero } from '@/components/dashboard/hero';
import { Meter } from '@/components/dashboard/meter';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { TrendArea } from '@/components/dashboard/trend-area';
import { PageHeader } from '@/components/shared/page-header';
import { TaskCards } from '@/components/shared/task-cards';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { getDashboardLayout } from '@/features/dashboard/layout';
import {
  ENTRY_WINDOW_DAYS,
  loadExamsDashboardAnalytics,
} from '@/features/exams/dashboard-analytics';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { formatNumber, titleCase } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { ExamsDashboard, ExamStatus } from '@/types/database';

export const metadata: Metadata = { title: 'Examinations dashboard' };

/**
 * How far mark entry has got, and how the school scored.
 *
 * ── Percentages, not marks ──────────────────────────────────────────────────
 * Every average on this page is a percentage. `exam_marks.max_marks` is copied
 * onto each row at entry precisely because it varies — between subjects now, and
 * between years as a school re-weights a paper — so the mean of the marks column
 * would be the mean of unlike things. A 92 out of 80 and a 92 out of 100 are not
 * the same result and must not average together.
 *
 * ── Absent is not zero ─────────────────────────────────────────────────────
 * Rows flagged absent are excluded from every average rather than counted as
 * nought. A child who was ill did not score nothing; including them would drag a
 * class average down by an amount that depends on how many were ill.
 *
 * ── An average is not a result ─────────────────────────────────────────────
 * Two cohorts both averaging 62% — one bunched between 58 and 66, one split
 * between 90s and 30s — are the same number and different schools. The
 * distribution and the median sit beside the mean for that reason, and the
 * per-subject list is ordered weakest first because that is the end of it
 * somebody has to do something about.
 */
export default async function ExamsDashboardPage() {
  await requirePage('exams');
  const supabase = await createClient();

  const year = await getAcademicYear();

  if (!year.selected) {
    return (
      <DashField>
        <PageHeader title="Examinations dashboard" />
        <EmptyState
          icon={CalendarClock}
          title="Create an academic session first"
          description="An exam belongs to an academic year, so there is nothing to summarise yet."
          action={
            <Button asChild>
              <Link href="/settings/academic-sessions">Go to academic sessions</Link>
            </Button>
          }
        />
      </DashField>
    );
  }

  const [{ data }, analytics, layout] = await Promise.all([
    supabase.rpc('exams_dashboard', { p_session_id: year.selected.id }),
    loadExamsDashboardAnalytics(year.selected.id),
    getDashboardLayout('exams'),
  ]);

  const stats = data as ExamsDashboard | null;

  const byStatus = stats?.by_status ?? {};
  const published = byStatus.published ?? 0;
  const locked = byStatus.locked ?? 0;
  const open = byStatus.open ?? 0;
  const draft = byStatus.draft ?? 0;

  const progress = stats?.entry_progress ?? [];
  const marks = stats?.marks ?? 0;
  const average = stats?.average_percent;
  const exams = stats?.exams ?? 0;

  const percent = (value: number) => `${value.toFixed(1)}%`;

  const nothing = (title: string, description: string, icon = ScrollText) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  /*
   * ── Why the spans are what they are ─────────────────────────────────────
   *
   * The grid is twelve columns and a row that does not add up to twelve leaves
   * the remainder as bare page, which reads as a panel that failed to load
   * rather than as a design. One row did not.
   *
   * These are the DEFAULT arrangement — the one every school sees until
   * somebody resizes a panel — so they are the ones that have to tile. The
   * `defaultHidden` panels are excluded from the sum on purpose: they are off
   * until a reader turns one on, and a reader who does has the resize control
   * right there on its header.
   *
   * If you add a widget, add its span to the row it lands in and check the
   * total. The rows, in order: 3·3·3·3 / 3·3·3·3 / 8·4 / 8·4 / 8·4 / 6·6 / 12.
   */
  const widgets: ArrangeableWidget[] = [
    /* ---- The figures ---------------------------------------------------- */

    {
      id: 'open',
      title: 'Open for entry',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="Open for entry"
          value={formatNumber(open)}
          icon={ScrollText}
          tone={open > 0 ? 'info' : 'neutral'}
          href="/exams"
          hint={draft > 0 ? `${formatNumber(draft)} still in draft` : 'Nothing waiting in draft'}
        />
      ),
    },
    {
      id: 'locked',
      title: 'Locked, not published',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={1}
          label="Locked, not published"
          value={formatNumber(locked)}
          icon={Lock}
          tone={locked > 0 ? 'warning' : 'neutral'}
          href="/exams"
          hint={locked > 0 ? 'Marks final, report cards not out' : 'Nothing held back'}
        />
      ),
    },
    {
      id: 'published',
      title: 'Published',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="Published"
          value={formatNumber(published)}
          icon={GraduationCap}
          tone="success"
          href="/exams"
          hint="Results families can see"
        />
      ),
    },
    {
      id: 'entered',
      title: 'Marks entered',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={3}
          label="Marks entered"
          value={formatNumber(marks)}
          icon={ClipboardList}
          tone="primary"
          href="/exams"
          trend={analytics.entryFlow.slice(-14).map((day) => day.value)}
          hint={`Across ${formatNumber(stats?.subjects ?? 0)} subject-classes`}
        />
      ),
    },
    {
      id: 'median',
      title: 'Median mark',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={4}
          label="Median mark"
          value={analytics.median === null ? '—' : percent(analytics.median)}
          icon={Sigma}
          tone="info"
          hint={
            analytics.median === null || average === null || average === undefined
              ? 'The middle mark, once any have been entered'
              : analytics.median > average
                ? 'Above the mean — a tail of low marks is pulling the average down'
                : analytics.median < average
                  ? 'Below the mean — a few high marks are pulling the average up'
                  : 'Level with the mean — an even spread'
          }
        />
      ),
    },
    {
      id: 'pass',
      title: 'Pass rate',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Pass rate"
          value={
            stats?.pass_rate === null || stats?.pass_rate === undefined
              ? '—'
              : percent(stats.pass_rate)
          }
          icon={Percent}
          tone={
            stats?.pass_rate === null || stats?.pass_rate === undefined
              ? 'neutral'
              : stats.pass_rate >= 90
                ? 'success'
                : stats.pass_rate >= 70
                  ? 'warning'
                  : 'destructive'
          }
          hint="Only rows whose subject has a pass mark set are counted"
        />
      ),
    },
    {
      id: 'absent',
      title: 'Absences recorded',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="Absences recorded"
          value={formatNumber(stats?.absent ?? 0)}
          icon={UserRoundX}
          tone={(stats?.absent ?? 0) > 0 ? 'destructive' : 'neutral'}
          hint="Excluded from every average, not counted as zero"
        />
      ),
    },
    {
      id: 'grades',
      title: 'Grade ranges set up',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={7}
          label="Grade ranges set up"
          value={formatNumber(stats?.grade_bands ?? 0)}
          icon={GraduationCap}
          tone={(stats?.grade_bands ?? 0) === 0 ? 'warning' : 'success'}
          href="/exams/masters"
          hint={
            (stats?.grade_bands ?? 0) === 0
              ? 'A report card cannot show a grade without them'
              : 'Report cards can print a grade'
          }
        />
      ),
    },

    /* ---- The charts ----------------------------------------------------- */

    {
      id: 'distribution',
      title: 'How the marks are spread',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="How the marks are spread"
          description="Every mark, other than absences, shown as a percentage of that paper's maximum. The average alone cannot show whether the class is grouped closely together or widely spread."
          tone="primary"
          more={{ href: '/exams/reports', label: 'Result reports' }}
        >
          {marks > 0 ? (
            <BarList
              data={analytics.distribution}
              format={formatNumber}
              measure="Marks by band"
            />
          ) : (
            nothing(
              'No marks entered yet',
              'The distribution fills in as subject teachers submit.',
              ClipboardList,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'readiness',
      title: 'Readiness',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Readiness"
          description="How much of the session's assessment is finished."
          tone="warning"
          more={{ href: '/exams', label: 'Exams and marks' }}
        >
          <div className="space-y-4">
            <Meter
              label="Exams published"
              ratio={exams > 0 ? published / exams : 0}
              caption={`${formatNumber(published)} of ${formatNumber(exams)} exams`}
            />
            {stats?.pass_rate !== null && stats?.pass_rate !== undefined && (
              <Meter
                label="Marks at or above the pass mark"
                ratio={stats.pass_rate / 100}
                caption="Only rows whose subject has a pass mark set are counted"
              />
            )}
            <div className="space-y-0.5 border-t border-border/50 pt-3">
              <StatRow
                label="Students covered"
                value={formatNumber(stats?.students ?? 0)}
                href="/students"
              />
              <StatRow
                label="Subject-classes with marks"
                value={formatNumber(stats?.subjects ?? 0)}
              />
              <StatRow
                label="Grade ranges set up"
                value={formatNumber(stats?.grade_bands ?? 0)}
                href="/exams/masters"
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'entry-flow',
      title: 'Mark entry over time',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Mark entry over time"
          description={`Marks saved per day across the last ${ENTRY_WINDOW_DAYS} days — the shape of a marking season.`}
          tone="info"
          more={{ href: '/exams', label: 'Open exams and marks' }}
        >
          {analytics.entryFlow.some((day) => day.value > 0) ? (
            <ChartWell>
              <TrendArea data={analytics.entryFlow} format="number" measure="Marks entered" />
            </ChartWell>
          ) : (
            nothing(
              'Nothing entered recently',
              `No mark has been saved in the last ${ENTRY_WINDOW_DAYS} days.`,
              ClipboardList,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'status',
      title: 'Where the exams stand',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Where the exams stand"
          description="Every assessment in the session, by its stage."
          tone="warning"
          more={{ href: '/exams', label: 'Exam register' }}
        >
          {Object.keys(byStatus).length > 0 ? (
            <ShareBar
              data={(Object.entries(byStatus) as [ExamStatus, number][]).map(([status, n]) => ({
                name: titleCase(status),
                value: n,
              }))}
              format="number"
              measure="exams"
            />
          ) : (
            nothing('No exams to summarise', 'Create an exam for this session to begin.')
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'progress',
      title: 'Mark entry, exam by exam',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Mark entry, exam by exam"
          description="How many subject-classes have at least one mark. This is the figure to check before locking."
          tone="info"
          more={{ href: '/exams', label: 'Open exams and marks' }}
        >
          {progress.length === 0 ? (
            nothing(
              'No exams set up for this session',
              'Create an exam and its entry progress appears here.',
            )
          ) : (
            <ul className="divide-y divide-border/60">
              {progress.map((exam) => (
                <li key={exam.name} className="flex items-center justify-between gap-4 py-2.5">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium">{exam.name}</p>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      {exam.subjects === 0
                        ? 'Nothing entered yet'
                        : `${formatNumber(exam.subjects)} subject-classes · ${formatNumber(exam.marks)} marks`}
                    </p>
                  </div>
                  <Badge
                    variant={exam.status === 'published' ? 'default' : 'secondary'}
                    className="shrink-0"
                  >
                    {titleCase(exam.status)}
                  </Badge>
                </li>
              ))}
            </ul>
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'stalled',
      title: 'Finished with nothing entered',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Finished with nothing entered"
          description="The last paper is behind us and no mark has been saved."
          tone="destructive"
          more={{ href: '/exams', label: 'Open exams and marks' }}
        >
          {analytics.stalled.length > 0 ? (
            <RecordList
              items={analytics.stalled.map((exam) => ({
                id: exam.id,
                title: exam.name,
                meta: exam.endedOn ? `Ended ${exam.endedOn}` : undefined,
                href: `/exams/${exam.id}`,
                trailing: <Badge variant="destructive">{titleCase(exam.status)}</Badge>,
              }))}
            />
          ) : (
            nothing(
              'Nothing is stalled',
              'Every exam whose papers are over has marks against it.',
              CalendarClock,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'by-subject',
      title: 'Weakest subjects',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Weakest subjects"
          description="Average percentage for each subject, lowest first, so the subjects that need attention appear at the top."
          tone="destructive"
          more={{ href: '/exams/reports', label: 'Result reports' }}
        >
          {analytics.bySubject.length > 0 ? (
            <BarList
              data={analytics.bySubject.map((row) => ({
                label: row.name,
                value: row.value,
                hint: `${formatNumber(row.entries)} marks entered`,
              }))}
              format={percent}
              measure="Average percent by subject"
            />
          ) : (
            nothing(
              'No subject averages yet',
              'A mark carries the subject it belongs to once entry is under way.',
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'by-exam',
      title: 'Average by exam',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Average by exam"
          description="Percentage of each paper's own maximum, in the order the exams run."
          tone="success"
          more={{ href: '/exams/reports', label: 'Result reports' }}
        >
          {stats?.average_by_exam.length ? (
            <BarList
              data={stats.average_by_exam.map((row) => ({ label: row.name, value: row.value }))}
              format={percent}
              measure="Average percent by exam"
            />
          ) : (
            nothing('Nothing to average', 'No marks have been entered for this session.')
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'by-class',
      title: 'Average by class',
      span: 12,
      node: (
        <GlassPanel
          className="h-full"
          title="Average by class"
          description="Listed in class order rather than by rank, because a ranking of a school's own classes is rarely useful to display."
          tone="info"
          more={{ href: '/exams/reports', label: 'Result reports' }}
        >
          {stats?.average_by_class.length ? (
            <BarList
              data={stats.average_by_class.map((row) => ({ label: row.name, value: row.value }))}
              format={percent}
              measure="Average percent by class"
            />
          ) : (
            nothing(
              'No class averages yet',
              'Class averages appear once marks carry the class they belong to.',
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'absences',
      title: 'Absence rate by exam',
      span: 6,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Absence rate by exam"
          description="The share of each exam's entered rows that were marked absent."
          tone="warning"
          more={{ href: '/attendance/reports/absentees', label: 'Absentee report' }}
        >
          {analytics.absences.length > 0 ? (
            <BarList
              data={analytics.absences.map((row) => ({ label: row.name, value: row.value }))}
              format={percent}
              measure="Absence rate by exam"
            />
          ) : (
            nothing(
              'No absences recorded',
              'Every child with a mark against them sat the paper.',
              UserRoundX,
            )
          )}
        </GlassPanel>
      ),
    },
  ];

  return (
    <DashField>
      <PageHeader
        title="Examinations dashboard"
        description={`Assessments for ${year.selected.name}, how much has been entered against them, and how the school scored.`}
        breadcrumbs={[{ label: 'Examinations', href: '/exams' }, { label: 'Dashboard' }]}
      />
      <TaskCards
        label="Exams tasks"
        tasks={[
          { href: "/exams", title: "Exams and marks", description: "Find exams and enter marks.", icon: ClipboardList, primary: true },
          { href: "/exams/masters", title: "Grade scales", description: "See which marks count for each grade.", icon: GraduationCap },
        ]}
      />

      <DashHero
        label="Average across every mark entered"
        value={average === null || average === undefined ? '—' : percent(average)}
        icon={GraduationCap}
        tone={
          average === null || average === undefined
            ? 'neutral'
            : average >= 75
              ? 'success'
              : average >= 50
                ? 'warning'
                : 'destructive'
        }
        caption={
          marks === 0
            ? 'No marks have been entered for this session yet. Every figure below fills in as subject teachers submit.'
            : `Out of each paper's own maximum, across ${formatNumber(marks)} marks in ${formatNumber(stats?.subjects ?? 0)} subject-classes. ${formatNumber(stats?.absent ?? 0)} absences are excluded rather than counted as zero.`
        }
        facts={[
          { label: 'Exams', value: formatNumber(exams) },
          { label: 'Marks entered', value: formatNumber(marks) },
          {
            label: 'Median mark',
            value: analytics.median === null ? '—' : percent(analytics.median),
          },
          {
            label: 'Pass rate',
            value:
              stats?.pass_rate === null || stats?.pass_rate === undefined
                ? '—'
                : percent(stats.pass_rate),
          },
        ]}
      />

      {locked > 0 && (
        <GlassPanel tone="warning">
          <div className="flex flex-col gap-3 pt-4 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">
                {formatNumber(locked)} {locked === 1 ? 'exam is' : 'exams are'} locked but not
                published
              </p>
              <p className="text-sm text-muted-foreground">
                The marks are final. Nobody outside the office can see them until they are
                published.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/exams/publish">Review and publish</Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      {analytics.capped && (
        <GlassPanel tone="warning">
          <p className="pt-4 text-sm text-muted-foreground">
            This session holds more than 8,000 marks. The distribution and the per-subject averages
            are built from the most recent of them, so they describe a sample rather than the whole
            session.
          </p>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="exams" widgets={widgets} saved={layout} />
    </DashField>
  );
}
