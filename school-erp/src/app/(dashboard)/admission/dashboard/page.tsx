import {
  BookOpenCheck,
  CalendarClock,
  ClipboardList,
  ListChecks,
  FileCheck,
  Globe,
  GraduationCap,
  Hourglass,
  IndianRupee,
  Layers,
  Percent,
  Plus,
  School,
  Tags,
  Timer,
  Trophy,
  UserCheck,
  Users,
} from '@/components/icons';
import type { Metadata } from 'next';
import Link from 'next/link';

import { ArrangeableDashboard, type ArrangeableWidget } from '@/components/dashboard/arrangeable';
import { BarList } from '@/components/dashboard/bar-list';
import { Donut } from '@/components/dashboard/donut';
import { ChartWell, DashField, GlassPanel, StatRow } from '@/components/dashboard/glass';
import { DashHero } from '@/components/dashboard/hero';
import { Funnel } from '@/components/dashboard/funnel';
import { Meter } from '@/components/dashboard/meter';
import { MetricTile } from '@/components/dashboard/metric-tile';
import { DE_EMPHASIS, STATUS, ordinalRamp } from '@/components/dashboard/palette';
import { RecordList } from '@/components/dashboard/record-list';
import { ShareBar } from '@/components/dashboard/share-bar';
import { StackedBars } from '@/components/dashboard/stacked-bars';
import { TrendArea } from '@/components/dashboard/trend-area';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_STAGES,
  ADMISSION_STAGE_LABELS,
} from '@/features/admission/constants';
import { getAdmissionAnalytics, type SeasonEnquiry } from '@/features/admission/dashboard-analytics';
import { getAcademicYear } from '@/lib/academic-year';
import { requirePage } from '@/lib/auth/session';
import { getDashboardLayout } from '@/features/dashboard/layout';
import { getEnquiryFeeStatus } from '@/features/admission/queries';
import { formatCurrency, formatDate, formatNumber } from '@/lib/format';
import { createClient } from '@/lib/supabase/server';
import type { AdmissionDashboard } from '@/types/database';

export const metadata: Metadata = { title: 'Admission dashboard' };

/** A share as a whole percent, with nothing to divide by handled once. */
function percent(part: number, whole: number): number {
  return whole > 0 ? Math.round((part / whole) * 100) : 0;
}

/**
 * The admission season, read as a funnel — and then read properly.
 *
 * The pipeline is drawn from the single-hue ordinal ramp rather than the
 * categorical palette, because the stages are ORDERED and that order is the
 * most important thing about them. Unrelated hues would make Application and
 * Evaluation look like two unrelated categories rather than one following the
 * other.
 *
 * Each stage's percentage is against the FIRST stage, not the one before it:
 * "38% of enquiries reached evaluation" is a sentence a head of admissions can
 * compare with last year, whereas "82% of applications reached evaluation" is
 * one they have to do arithmetic on first.
 *
 * Every panel below is declared as a widget rather than placed in the markup,
 * because the arrangement belongs to the reader — see `arrangeable.tsx`. The
 * consequence for this file is that a panel may not decide it has nothing to
 * say and vanish: a widget that disappears when a school has published no seat
 * capacity cannot be switched back on, and its absence reads as a missing
 * feature rather than a missing setting. So every one of them renders, and the
 * empty ones say what is missing and where to go and set it.
 */
export default async function AdmissionDashboardPage() {
  await requirePage('admissions');
  const supabase = await createClient();

  const year = await getAcademicYear();
  const sessionId = year.selected?.id ?? null;

  const recentQuery = supabase
    .from('admission_enquiries')
    .select('id, enquiry_no, student_name, class_applied, status, outcome, submitted_online, created_at')
    .order('created_at', { ascending: false })
    .limit(6);

  /**
   * Every enquiry of the season, with the columns the analysis reads.
   *
   * Not folded into `admission_dashboard()` because that function is `security
   * invoker` SQL doing its own scoping, and application fees are a different
   * grant (`admission_fees`) from the one that opened this page. Reading them
   * here keeps the RPC's answer about admissions and lets RLS decide the money
   * question separately — a reader without the fee grant simply sees nothing
   * rather than a number they are not entitled to. The same rows now carry the
   * source, class, gender and dates every derived panel is computed from, so
   * the wider select costs one column list rather than one more round trip.
   */
  const seasonQuery = supabase
    .from('admission_enquiries')
    .select(
      // Spelled out rather than pulled from a constant: postgrest-js parses this
      // string at the type level, and a `string` it cannot read literally types
      // the whole result as an error. `SeasonEnquiry` is the contract that keeps
      // this list and the analysis honest with each other.
      'id, student_name, enquiry_no, class_applied, gender, source, status, outcome, submitted_online, previous_school, follow_up_date, date_of_admission, student_id, created_at, updated_at',
    );

  const [statsResult, recentResult, seasonResult, layout] = await Promise.all([
    supabase.rpc('admission_dashboard', { p_session_id: sessionId }),
    sessionId ? recentQuery.eq('academic_session_id', sessionId) : recentQuery,
    sessionId ? seasonQuery.eq('academic_session_id', sessionId) : seasonQuery,
    getDashboardLayout('admission'),
  ]);

  const season = (seasonResult.data ?? []) as SeasonEnquiry[];

  const [feeStatus, analytics] = await Promise.all([
    getEnquiryFeeStatus(season, sessionId),
    getAdmissionAnalytics(season, sessionId),
  ]);

  const chargeable = Object.values(feeStatus).filter((row) => row.due > 0);
  const collected = Object.values(feeStatus).reduce((sum, row) => sum + row.paid, 0);
  const settled = chargeable.filter((row) => row.paid >= row.due).length;
  const owed = chargeable.reduce((sum, row) => sum + Math.max(row.due - row.paid, 0), 0);

  const stats = statsResult.data as AdmissionDashboard | null;
  const recent = recentResult.data ?? [];

  const byStage = stats?.by_stage ?? {};
  const byOutcome = stats?.by_outcome ?? {};
  const seats = stats?.seats ?? { capacity: 0, enrolled: 0, in_pipeline: 0, available: 0 };
  const total = stats?.total ?? 0;
  const converted = stats?.converted ?? 0;
  const overdue = stats?.followups_overdue ?? 0;

  const byMonth = stats?.by_month ?? [];
  const closed = byMonth.slice(0, -1);

  /**
   * The year these figures actually cover, taken from the function rather than
   * from this page's own reading of the year picker (0502).
   *
   * The two can differ: the page sends `sessionId`, which is null when the
   * school has no year selected, and the function then counts the ACTIVE
   * session. A header that named the picker's answer over the function's
   * figures would be captioning one year's numbers with another year's name.
   * `year.selected` is the fallback for the same reason it always was — an
   * older cached RPC response has no `season` on it.
   */
  const counted = stats?.season ?? null;
  const seasonName = counted?.name ?? year.selected?.name ?? null;
  const scopeLine = seasonName
    ? `${seasonName}${
        counted?.starts_on && counted?.ends_on
          ? ` · ${formatDate(counted.starts_on)} to ${formatDate(counted.ends_on)}`
          : ''
      }`
    : 'Every year on record';

  const { documents, evaluation, followups, siblings } = analytics;
  /** Everything with no outcome recorded — the rest of the decision split. */
  const undecided = Math.max(0, total - Object.values(byOutcome).reduce((sum, n) => sum + n, 0));
  const docsTotal = documents.collected + documents.softCopy + documents.pending;

  /**
   * What a panel shows when its answer is "none yet".
   *
   * A bare grey sentence in an otherwise full-height card reads as a panel that
   * failed rather than one with nothing to say, and half this page is empty for
   * a school on the first day of a season. Every one of them gets the same
   * framed state, naming what would fill it.
   */
  const nothing = (title: string, description: string, icon = BookOpenCheck) => (
    <EmptyState icon={icon} title={title} description={description} className="py-8" />
  );

  /* ---------------------------------------------------------------------- */
  /* The widgets                                                             */
  /* ---------------------------------------------------------------------- */

  /*
   * ── Why the spans are what they are ─────────────────────────────────────
   *
   * The grid is twelve columns and a row that does not add up to twelve leaves
   * the remainder as bare page. Three rows did not, and the last was the worst
   * of them: "Latest enquiries" sat at six on its own, so the page ended on a
   * blank half-screen that read as a panel that had failed to load.
   *
   * These are the DEFAULT arrangement — the one every school sees until
   * somebody resizes a panel — so they are the ones that have to tile. The
   * three `defaultHidden` panels at the end are excluded from that sum on
   * purpose: they are off until a reader turns them on, and a reader who turns
   * one on has the resize control right there on its header.
   *
   * If you add a widget, add its span to the row it lands in and check the
   * total. The rows, in order: 3·3·3·3 / 3·3·3·3 / 8·4 / 8·4 / 6·6 / 6·6 /
   * 6·6 / 12 / 6·6 / 6·6 / 6·6 / 4·4·4 / 6·6 / 12.
   */
  const widgets: ArrangeableWidget[] = [
    {
      id: 'intake',
      title: 'Enquiries this month',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={0}
          label="Enquiries this month"
          value={formatNumber(byMonth.at(-1)?.value ?? 0)}
          icon={BookOpenCheck}
          tone="info"
          href="/admission"
          trend={closed.map((point) => point.value)}
          hint={byMonth.at(-1)?.label ? `Month of ${byMonth.at(-1)!.label}, still filling` : undefined}
        />
      ),
    },
    {
      id: 'conversion',
      title: 'Conversion rate',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={1}
          label="Conversion rate"
          value={total > 0 ? `${percent(converted, total)}%` : '—'}
          icon={Percent}
          tone={total === 0 ? 'neutral' : percent(converted, total) >= 30 ? 'success' : 'warning'}
          href="/admission"
          hint={
            total > 0
              ? `${formatNumber(converted)} of ${formatNumber(total)} became students`
              : 'Nothing has come in yet'
          }
        />
      ),
    },
    {
      id: 'overdue',
      title: 'Follow-ups overdue',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={2}
          label="Follow-ups overdue"
          value={formatNumber(overdue)}
          icon={CalendarClock}
          tone={overdue > 0 ? 'destructive' : 'success'}
          href="/admission"
          hint={
            overdue > 0
              ? 'A call that was promised and not made'
              : `${formatNumber(stats?.followups_due ?? 0)} due today`
          }
        />
      ),
    },
    {
      id: 'decision',
      title: 'Days to a decision',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={3}
          label="Days to a decision"
          value={analytics.decisionDays ? formatNumber(analytics.decisionDays.median) : '—'}
          icon={Timer}
          tone={
            !analytics.decisionDays
              ? 'neutral'
              : analytics.decisionDays.median <= 14
                ? 'success'
                : 'warning'
          }
          hint={
            analytics.decisionDays
              ? `Median across ${formatNumber(analytics.decisionDays.sample)} decided, ${analytics.decisionDays.fastest}–${analytics.decisionDays.slowest} days`
              : 'Nothing has been decided yet'
          }
        />
      ),
    },
    {
      id: 'portal',
      title: 'Arrived through the portal',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={4}
          label="Arrived through the portal"
          value={formatNumber(stats?.online ?? 0)}
          icon={Globe}
          tone="primary"
          href="/settings/admission-setup"
          hint={
            total > 0
              ? `${percent(stats?.online ?? 0, total)}% of the season`
              : 'The public form has taken nothing yet'
          }
        />
      ),
    },
    {
      id: 'fees',
      title: 'Application fees',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={5}
          label="Application fees"
          value={chargeable.length > 0 ? formatCurrency(collected) : '—'}
          icon={IndianRupee}
          tone={
            chargeable.length === 0 ? 'neutral' : settled === chargeable.length ? 'success' : 'warning'
          }
          href="/settings/application-fees"
          hint={
            chargeable.length === 0
              ? 'No application fee set up'
              : `${formatNumber(settled)} of ${formatNumber(chargeable.length)} applicants paid`
          }
        />
      ),
    },
    {
      id: 'seats',
      title: 'Places left',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={6}
          label="Places left"
          value={seats.capacity > 0 ? formatNumber(seats.available) : '—'}
          icon={Tags}
          tone={seats.capacity === 0 ? 'neutral' : seats.available > 0 ? 'success' : 'destructive'}
          hint={
            seats.capacity > 0
              ? `${formatNumber(seats.enrolled)} of ${formatNumber(seats.capacity)} filled`
              : 'No capacity published yet'
          }
        />
      ),
    },
    {
      id: 'docs',
      title: 'Documents collected',
      span: 3,
      node: (
        <MetricTile
          className="h-full"
          index={7}
          label="Documents collected"
          value={docsTotal > 0 ? `${percent(documents.collected, docsTotal)}%` : '—'}
          icon={FileCheck}
          tone={
            docsTotal === 0 ? 'neutral' : documents.pending === 0 ? 'success' : 'warning'
          }
          href="/settings/admission-setup?tab=documents"
          hint={
            docsTotal > 0
              ? `${formatNumber(documents.pending)} still to come in, across ${formatNumber(documents.tracked)} applicants`
              : 'No document checklist in use'
          }
        />
      ),
    },

    {
      id: 'funnel',
      title: 'The pipeline',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="The pipeline"
          description="See the share of applications at each step. Applications can only move forward."
          tone="info"
          more={{ href: '/admission', label: 'Work the pipeline' }}
        >
          {total > 0 ? (
            <Funnel
              stages={ADMISSION_STAGES.map((stage) => ({
                label: ADMISSION_STAGE_LABELS[stage],
                value: byStage[stage] ?? 0,
                href: '/admission',
              }))}
              format={formatNumber}
              baseline={total}
            />
          ) : (
            <EmptyState
              icon={BookOpenCheck}
              title="No enquiries yet"
              description="The funnel fills in as enquiries are taken and moved through the stages."
              className="py-10"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'outcomes',
      title: 'Decisions taken',
      span: 4,
      node: (
        <GlassPanel className="h-full" title="Decisions taken" tone="success">
          {Object.keys(byOutcome).length > 0 ? (
            <div className="space-y-3">
              {/*
                An outcome is a STATE, so it wears the status palette and not the
                categorical one — and "no decision yet" is the de-emphasis grey,
                because it is the absence of a state rather than a fifth kind of
                one. The rows stay underneath: three of the light palette's hues
                sit under 3:1 on a near-white ground, so every figure here has to
                be readable without matching a colour.
              */}
              <ShareBar
                data={[
                  { name: 'Confirmed', value: byOutcome.confirmed ?? 0, slot: STATUS.good },
                  { name: 'Shortlisted', value: byOutcome.shortlist ?? 0, slot: STATUS.warning },
                  { name: 'Waitlisted', value: byOutcome.waitlist ?? 0, slot: STATUS.serious },
                  { name: 'Rejected', value: byOutcome.rejected ?? 0, slot: STATUS.critical },
                  { name: 'No decision yet', value: undecided, slot: DE_EMPHASIS },
                ].filter((slice) => slice.value > 0)}
                format="number"
                measure="applicants"
                preserveOrder
              />
            <div className="space-y-0.5">
              {(Object.entries(byOutcome) as [keyof typeof byOutcome, number][]).map(([outcome, n]) => (
                <StatRow
                  key={outcome}
                  label={ADMISSION_OUTCOME_LABELS[outcome] ?? outcome}
                  value={formatNumber(n)}
                  href="/admission"
                />
              ))}
              <div className="border-t border-border/50 pt-2">
                <StatRow label="No decision yet" value={formatNumber(undecided)} />
              </div>
            </div>
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">
              Nothing has been shortlisted, waitlisted, confirmed or rejected yet.
            </p>
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'trend',
      title: 'Enquiries through the year',
      span: 8,
      node: (
        <GlassPanel
          className="h-full"
          title="Enquiries through the year"
          /*
           * The window, spelled out. This chart drew the last twelve CALENDAR
           * months until 0502, on a page where every other panel was scoped to
           * the academic year — so on a school whose year runs April to March,
           * six of its columns sat before the year began and could never hold
           * anything, and six months of the year were not drawn at all. It
           * follows the year now, and says so, because a reader who has once
           * been misled by an axis checks it ever after.
           */
          description={
            counted?.name
              ? `${counted.name}, month by month — from the start of the year to the month we are in.`
              : 'The last twelve months.'
          }
          tone="primary"
        >
          {byMonth.some((point) => point.value > 0) ? (
            <ChartWell>
              <TrendArea data={byMonth} format="number" measure="Enquiries" />
            </ChartWell>
          ) : (
            nothing('Nothing to plot yet', 'A month with enquiries in it draws the first point.')
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'sources',
      title: 'Where they came from',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Where they came from"
          description="The eight largest sources."
          tone="warning"
        >
          {stats?.by_source.length ? (
            <ShareBar data={stats.by_source} format="number" measure="enquiries" />
          ) : (
            nothing(
              'No sources recorded',
              'Ask how a family heard about the school on the enquiry form and this fills in.',
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'sourcerate',
      title: 'Which sources convert',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Which sources actually convert"
          description="See how many children joined from each source. Compare that number with how many families asked about joining."
          tone="success"
        >
          {analytics.sources.length ? (
            <BarList
              data={analytics.sources.map((row) => ({
                label: row.name,
                value: Math.round(row.rate * 100),
                hint: `${formatNumber(row.converted)} of ${formatNumber(row.enquiries)}`,
              }))}
              format={(value) => `${value}%`}
              measure="Conversion by source"
            />
          ) : (
            nothing(
              'Nothing has converted yet',
              'Once enquiries start becoming students, this ranks the sources that produced them.',
              Percent,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'demand',
      title: 'Demand by class',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Demand by class"
          description="See enquiries in class order. If a parent named a class the school does not have, the list shows what they wrote."
          tone="info"
        >
          {stats?.by_class.length ? (
            <BarList
              data={stats.by_class.map((row) => ({ label: row.name, value: row.value }))}
              format={formatNumber}
              measure="Enquiries per class"
            />
          ) : (
            nothing('No classes applied for yet', 'Each enquiry names a class, and they stack up here.', Layers)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'classstage',
      title: 'Where each class stands',
      span: 12,
      node: (
        <GlassPanel
          className="h-full"
          title="Where each class stands"
          description="See how many applicants are at each step. The full bar shows the total for that class."
          tone="info"
        >
          {/*
            ── Why a stacked column and not four bar lists ──────────────────
            The question is "which classes are nearly done and which have not
            started", and that is a comparison of SHAPE across classes: a column
            that is mostly pale is a class still taking enquiries, one that is
            mostly dark is a class ready to admit. Four separate lists would put
            the four numbers a reader has to combine on four different rows.

            ── Why the ordinal ramp and not the categorical set ─────────────
            The stages are ORDERED. Colouring them with four unrelated hues
            throws away the one thing that matters — that Confirmation comes
            after Evaluation — so they read light-to-dark in pipeline order,
            which is what `ordinalRamp` is for. The palette file is explicit
            that this is the difference between the two sets.

            ── The total is on the column, not on every segment ─────────────
            A number on every segment of every column is forty numbers nobody
            reads. The hover carries the full breakdown, the legend carries the
            names, and the class list underneath the axis carries the identity.
          */}
          {analytics.stageByClass.length > 0 ? (
            <ChartWell>
              <StackedBars
                groups={analytics.stageByClass}
                series={[...ADMISSION_STAGES]}
                slots={ordinalRamp(ADMISSION_STAGES.length)}
                labels={ADMISSION_STAGE_LABELS}
                format={formatNumber}
                measure="Applicants"
                height={200}
              />
            </ChartWell>
          ) : (
            nothing(
              'No class named yet',
              'An enquiry that names the class it is for draws the first column.',
              Layers,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'pressure',
      title: 'Seat pressure',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Seat pressure"
          description="Applicants against the capacity each class publishes."
          tone="destructive"
          more={{ href: '/settings/classes', label: 'Set class capacity' }}
        >
          {analytics.classes.length ? (
            <BarList
              data={analytics.classes.map((row) => ({
                label: row.name,
                value: row.applicants,
                hint: row.capacity
                  ? `${row.ratio!.toFixed(1)}× the ${formatNumber(row.capacity)} seats${row.admissionOpen ? '' : ' · closed'}`
                  : 'No capacity published',
              }))}
              format={formatNumber}
              measure="Applicants per class"
            />
          ) : (
            <EmptyState
              icon={Tags}
              title="No capacity published"
              description="Set a total capacity against each class and this becomes the oversubscription list."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'classrate',
      title: 'Conversion by class',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Conversion by class"
          description="Where the offers are being accepted, and where they are not."
          tone="success"
        >
          {analytics.classConversion.length ? (
            <BarList
              data={analytics.classConversion.map((row) => ({
                label: row.name,
                value: Math.round(row.rate * 100),
                hint: `${formatNumber(row.converted)} of ${formatNumber(row.enquiries)}`,
              }))}
              format={(value) => `${value}%`}
              measure="Conversion by class"
            />
          ) : (
            nothing(
              'Nothing has converted yet',
              'This becomes the list of classes whose offers are being accepted, and those that are not.',
              Percent,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'ageing',
      title: 'How long they have been sitting',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="How long they have been sitting"
          description="Undecided records at each stage, by how long since anyone last updated them."
          tone="warning"
          more={{ href: '/admission', label: 'Work the pipeline' }}
        >
          <div className="space-y-0.5">
            {analytics.stageAges.map((row) => (
              <StatRow
                key={row.stage}
                label={ADMISSION_STAGE_LABELS[row.stage]}
                value={row.open > 0 ? `${formatNumber(row.open)} open` : '—'}
                hint={
                  row.open === 0
                    ? 'Nothing waiting'
                    : `${row.medianDays} days typical · ${formatNumber(row.stale)} past a fortnight`
                }
                href="/admission"
              />
            ))}
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'stalled',
      title: 'Not touched in a week',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Not touched in a week"
          description="Open records that no one has edited, oldest first."
          tone="destructive"
          more={{ href: '/admission', label: 'View every enquiry' }}
        >
          {analytics.stalled.length ? (
            <RecordList
              items={analytics.stalled.map((row) => ({
                id: row.id,
                title: row.name,
                meta: [row.enquiryNo, row.className, ADMISSION_STAGE_LABELS[row.stage]]
                  .filter(Boolean)
                  .join(' · '),
                href: `/admission/${row.id}`,
                trailing: <Badge variant="outline">{row.days} days</Badge>,
              }))}
            />
          ) : (
            <EmptyState
              icon={Hourglass}
              title="Nothing is going stale"
              description="Every open record has been touched within the week."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'evaluation',
      title: 'Entrance results',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Entrance results"
          description="Against each class's own pass rule."
          tone="primary"
          more={{ href: '/settings/admission-setup?tab=exam', label: 'Entrance exam setup' }}
        >
          {evaluation.candidates > 0 ? (
            <div className="space-y-4">
              <Meter
                label="Passed, of those marked"
                ratio={evaluation.marked > 0 ? evaluation.passed / evaluation.marked : 0}
                caption={`${formatNumber(evaluation.passed)} of ${formatNumber(evaluation.marked)} marked candidates`}
              />
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <StatRow
                  label="Average score"
                  value={evaluation.averagePercent !== null ? `${evaluation.averagePercent}%` : '—'}
                />
                <StatRow label="Failed" value={formatNumber(evaluation.failed)} />
                <StatRow
                  label="Half-marked"
                  hint="Some papers entered, some not"
                  value={formatNumber(evaluation.inProgress)}
                />
              </div>
              {evaluation.bands.length > 0 && (
                <div className="border-t border-border/50 pt-3">
                  <BarList
                    data={evaluation.bands.map((band) => ({ label: band.label, value: band.value }))}
                    format={formatNumber}
                    measure="Candidates per band"
                  />
                </div>
              )}
            </div>
          ) : (
            <EmptyState
              icon={GraduationCap}
              title="No entrance papers set"
              description="Once class exam subjects exist and marks are entered, the pass rate lands here."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'documents',
      title: 'Document compliance',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Document compliance"
          description="Across the document checklist each class asks for."
          tone="warning"
        >
          {docsTotal > 0 ? (
            <div className="space-y-4">
              <Meter
                label="Applicants with nothing outstanding"
                ratio={documents.tracked > 0 ? documents.complete / documents.tracked : 0}
                caption={`${formatNumber(documents.complete)} of ${formatNumber(documents.tracked)} applicants`}
              />
              {/* Three states of one document, so: the status palette, in the
                  order they improve. Collected is the good end; still pending is
                  the one somebody has to chase. */}
              <div className="space-y-3 border-t border-border/50 pt-3">
                <ShareBar
                  data={[
                    { name: 'Collected', value: documents.collected, slot: STATUS.good },
                    { name: 'Soft copy only', value: documents.softCopy, slot: STATUS.warning },
                    { name: 'Still pending', value: documents.pending, slot: STATUS.critical },
                  ].filter((slice) => slice.value > 0)}
                  format="number"
                  measure="documents"
                  preserveOrder
                />
                <div className="space-y-0.5">
                  <StatRow label="Collected" value={formatNumber(documents.collected)} />
                  <StatRow label="Soft copy only" value={formatNumber(documents.softCopy)} />
                  <StatRow label="Still pending" value={formatNumber(documents.pending)} />
                </div>
              </div>
            </div>
          ) : (
            <EmptyState
              icon={ClipboardList}
              title="No checklist in use"
              description="Name the documents each class must produce and they are tracked from here."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'followups',
      title: 'Follow-up workload',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Follow-up workload"
          description="What the phone list looks like."
          tone={followups.overdue > 0 ? 'destructive' : 'success'}
          more={{ href: '/admission', label: 'Work the list' }}
        >
          {/* Bars in urgency order, and deliberately NOT a ring: the four bands
              overlap — everything overdue by a week is also overdue, and today
              is also inside the week — so they have no total to be slices of.
              Off a common baseline they still answer the question the phone list
              asks, which is how the queue is weighted. The order is the scale,
              so these are never re-sorted by size. */}
          <div className="space-y-3">
            <BarList
              data={[
                {
                  label: 'Overdue by a week',
                  hint: 'no longer a slip',
                  value: followups.overdueLong,
                  slot: STATUS.critical,
                },
                {
                  label: 'Overdue',
                  value: followups.overdue,
                  href: '/admission',
                  slot: STATUS.serious,
                },
                {
                  label: 'Due today',
                  value: followups.dueToday,
                  href: '/admission',
                  slot: STATUS.warning,
                },
                { label: 'Due within the week', value: followups.dueThisWeek, slot: STATUS.good },
              ]}
              format={formatNumber}
              measure="Follow-ups by how late they are"
            />
            <div className="border-t border-border/50 pt-2">
              <StatRow
                label="Notes written in 30 days"
                hint="What the team has actually logged"
                value={formatNumber(followups.loggedRecently)}
              />
            </div>
          </div>
        </GlassPanel>
      ),
    },
    {
      id: 'gender',
      title: 'Boys and girls',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Boys and girls"
          description="As recorded on the enquiry form."
          tone="info"
        >
          {analytics.gender.length ? (
            <ShareBar
              data={analytics.gender.map((row) => ({ name: row.label, value: row.value }))}
              format="number"
              measure="applicants"
              preserveOrder
            />
          ) : (
            nothing('No applicants yet', 'Gender is taken from the enquiry form as it is filled in.', Users)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'channel',
      title: 'Counter or portal',
      span: 4,
      node: (
        <GlassPanel
          className="h-full"
          title="Counter or portal"
          description="How the season is reaching you."
          tone="primary"
          more={{ href: '/settings/admission-setup', label: 'Portal settings' }}
        >
          {season.length ? (
            <ShareBar
              data={[
                { name: 'Filed online', value: analytics.channel.online },
                { name: 'Typed at the counter', value: analytics.channel.counter },
              ]}
              format="number"
              measure="enquiries"
              preserveOrder
            />
          ) : (
            nothing(
              'Nothing has come in yet',
              'This splits the season between the public form and the front desk.',
              Globe,
            )
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'feepanel',
      title: 'Application fees taken',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Application fees taken"
          description="Collected at the counter before a seat is decided."
          tone="warning"
          more={{ href: '/settings/application-fees', label: 'Set up fees' }}
        >
          {chargeable.length > 0 ? (
            <div className="space-y-4">
              <Meter
                label="Applicants who have paid in full"
                ratio={settled / Math.max(1, chargeable.length)}
                caption={`${formatNumber(settled)} of ${formatNumber(chargeable.length)} applicants`}
              />
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <StatRow label="Collected" value={formatCurrency(collected)} />
                <StatRow
                  label="Still outstanding"
                  hint="Across applicants whose class carries a fee"
                  value={formatCurrency(owed)}
                />
              </div>
            </div>
          ) : (
            <EmptyState
              icon={IndianRupee}
              title="No application fee set"
              description="Set an amount for each class in this academic year, and collection is tracked here."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'seatpanel',
      title: 'Seats',
      span: 6,
      node: (
        <GlassPanel
          className="h-full"
          title="Seats"
          description="Capacity as published against each class."
          tone="destructive"
        >
          {seats.capacity > 0 ? (
            <div className="space-y-4">
              <Meter
                label="Capacity filled"
                ratio={seats.enrolled / Math.max(1, seats.capacity)}
                invert
                caption={`${formatNumber(seats.enrolled)} enrolled against ${formatNumber(seats.capacity)} places`}
              />
              <div className="space-y-0.5 border-t border-border/50 pt-3">
                <StatRow label="Places left" value={formatNumber(seats.available)} />
                <StatRow
                  label="Still competing for them"
                  hint="Shortlisted or waitlisted, not yet decided"
                  value={formatNumber(seats.in_pipeline)}
                />
              </div>
            </div>
          ) : (
            <EmptyState
              icon={Layers}
              title="No capacity published"
              description="Until a class has a total capacity there is nothing to fill."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'recent',
      title: 'Latest enquiries',
      span: 12,
      node: (
        <GlassPanel
          className="h-full"
          title="Latest enquiries"
          description="Newest first, whether typed at the counter or filed online."
          tone="success"
          more={{ href: '/admission', label: 'View every enquiry' }}
        >
          {recent.length === 0 ? (
            <EmptyState
              icon={UserCheck}
              title="Nothing has come in yet"
              description="New enquiries appear here as they are taken."
              className="py-8"
            />
          ) : (
            <RecordList
              items={recent.map((enquiry) => ({
                id: enquiry.id,
                title: enquiry.student_name,
                meta: [enquiry.enquiry_no, enquiry.class_applied, formatDate(enquiry.created_at)]
                  .filter(Boolean)
                  .join(' · '),
                href: `/admission/${enquiry.id}`,
                trailing: (
                  <>
                    {enquiry.submitted_online && (
                      <Badge variant="outline" className="gap-1">
                        <Globe className="size-3" aria-hidden />
                        Online
                      </Badge>
                    )}
                    <Badge variant="secondary">
                      {enquiry.outcome === 'confirmed'
                        ? 'Confirmed'
                        : ADMISSION_STAGE_LABELS[enquiry.status]}
                    </Badge>
                  </>
                ),
              }))}
            />
          )}
        </GlassPanel>
      ),
    },

    /* Off by default — real questions, but not the ones asked every morning. */
    {
      id: 'weekly',
      title: 'The last twelve weeks',
      span: 8,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="The last twelve weeks"
          description="This period is short, so a busy two-week stretch will not be visible on a monthly chart."
          tone="info"
        >
          {analytics.weekly.some((point) => point.value > 0) ? (
            <ChartWell>
              <TrendArea data={analytics.weekly} format="number" measure="Enquiries" />
            </ChartWell>
          ) : (
            nothing('No enquiries in twelve weeks', 'Nothing has come in over that span.', Timer)
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'feeders',
      title: 'Feeder schools',
      span: 6,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Feeder schools"
          description="Previous school as parents wrote it."
          tone="neutral"
        >
          {analytics.feeders.length ? (
            <BarList
              data={analytics.feeders.map((row) => ({ label: row.label, value: row.value }))}
              format={formatNumber}
              measure="Applicants per school"
            />
          ) : (
            <EmptyState
              icon={School}
              title="No previous school recorded"
              description="This is filled in from the previous school field on the enquiry form."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
    {
      id: 'siblings',
      title: 'Families already here',
      span: 4,
      defaultHidden: true,
      node: (
        <GlassPanel
          className="h-full"
          title="Families already here"
          description="Applicants matched to an enrolled child."
          tone="success"
        >
          {siblings.strong + siblings.possible > 0 ? (
            /* These three DO partition the applicants — every enquiry is
               matched strongly, weakly or not at all — and one figure leads:
               the share of the intake that is already a family here. That is
               the reading in the hole; the arcs are its context. */
            <div className="space-y-2">
              <Donut
                size={140}
                segments={[
                  { label: 'Strong match', value: siblings.strong },
                  { label: 'Possible match', value: siblings.possible },
                  { label: 'No match', value: siblings.unmatched, slot: DE_EMPHASIS },
                ]}
                centre={`${Math.round(
                  ((siblings.strong + siblings.possible) /
                    Math.max(1, siblings.strong + siblings.possible + siblings.unmatched)) *
                    100,
                )}%`}
                caption="Already a family here"
                format={formatNumber}
              />
              <p className="text-center text-xs text-muted-foreground">
                A mobile number, email or both parent names give a strong match. One parent name gives a possible match.
              </p>
            </div>
          ) : (
            <EmptyState
              icon={Users}
              title="No siblings matched"
              description="SchoolRadar looks for a student from the same family. It checks the parent’s name, mobile number and email."
              className="py-8"
            />
          )}
        </GlassPanel>
      ),
    },
  ];

  return (
    <DashField>
      <PageHeader
        title="Admission dashboard"
        description="See who asked about joining, how they found the school and which calls are late."
        breadcrumbs={[{ label: 'Admission Desk', href: '/admission' }, { label: 'Dashboard' }]}
        actions={
          <>
            {/*
              The scope, on the page rather than only in a sentence.

              Every figure below is one academic year's, and which year that is
              was a clause in the middle of a description nobody reads twice. A
              dashboard whose period is not plainly stated gets compared with
              last year's printout by somebody who assumes both cover the same
              months.
            */}
            <Badge variant="outline" className="h-10 gap-1.5 px-3 font-normal">
              <CalendarClock className="size-3.5 text-muted-foreground" aria-hidden />
              {scopeLine}
            </Badge>
            {/* The two acts this page exists to send somebody to, drawn at the
                size they are used at. A dashboard is read and then left: the
                way back to the list and the way to take the next record are
                the only things on it anybody clicks, and at the everyday
                button size they sat level with the scope badge beside them —
                furniture rather than the point. */}
            <Button asChild variant="soft" size="lg">
              <Link href="/admission">
                <ListChecks className="size-4" aria-hidden />
                Manage pipeline
              </Link>
            </Button>
            <Button asChild size="lg">
              <Link href="/admission/new">
                <Plus className="size-4" aria-hidden />
                New enquiry
              </Link>
            </Button>
          </>
        }
      />

      <DashHero
        label={`Enquiries taken${seasonName ? ` for ${seasonName}` : ''}`}
        value={formatNumber(total)}
        icon={BookOpenCheck}
        tone="info"
        caption={
          total === 0
            ? 'There are no enquiries for this admission period. Record one to start this chart.'
            : `${formatNumber(converted)} have become students — a conversion of ${
                total > 0 ? ((converted / total) * 100).toFixed(1) : '0'
              }% of everything that came in.`
        }
        facts={[
          { label: 'Confirmed', value: formatNumber(byOutcome.confirmed ?? 0) },
          { label: 'Arrived online', value: formatNumber(stats?.online ?? 0) },
          { label: 'Follow-ups due today', value: formatNumber(stats?.followups_due ?? 0) },
          { label: 'Overdue', value: formatNumber(overdue) },
        ]}
      />

      {overdue > 0 && (
        <GlassPanel tone="destructive">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <p className="font-medium">{formatNumber(overdue)} follow-ups are past their date</p>
              <p className="text-sm text-muted-foreground">
                These are calls that staff still need to make to families.
              </p>
            </div>
            <Button asChild variant="outline">
              <Link href="/admission">
                <Trophy className="size-4" aria-hidden />
                Work the list
              </Link>
            </Button>
          </div>
        </GlassPanel>
      )}

      <ArrangeableDashboard storageKey="admission" widgets={widgets} saved={layout} />
    </DashField>
  );
}
