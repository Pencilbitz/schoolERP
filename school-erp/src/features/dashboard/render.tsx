import type { ReactNode } from 'react';

import { ActionList, type ActionRow } from '@/components/dashboard/action-list';
import { ActivityFeed } from '@/components/dashboard/activity-feed';
import { BarList } from '@/components/dashboard/bar-list';
import { DialFigure } from '@/components/dashboard/dial-figure';
import { Donut } from '@/components/dashboard/donut';
import { DualTrend } from '@/components/dashboard/dual-trend';
import { Gauge } from '@/components/dashboard/gauge';
import { ChartWell, GlassPanel } from '@/components/dashboard/glass';
import { InsightList } from '@/components/dashboard/insight-list';
import { Meter } from '@/components/dashboard/meter';
import { MetricTile, type MetricTone } from '@/components/dashboard/metric-tile';
import { STATUS } from '@/components/dashboard/palette';
import { RankSplit } from '@/components/dashboard/rank-split';
import { RecordList } from '@/components/dashboard/record-list';
import { RingRow, RingStat } from '@/components/dashboard/ring-stat';
import { ShareBar } from '@/components/dashboard/share-bar';
import { StageFunnel } from '@/components/dashboard/stage-funnel';
import { StatusSplit } from '@/components/dashboard/status-split';
import { TrendArea } from '@/components/dashboard/trend-area';
import { compactMoney } from '@/components/dashboard/value-format';
import {
  CircleCheckBig,
  ClipboardCheck,
  FileText,
  ListChecks,
  Search,
  Sparkles,
} from '@/components/icons';
import type { AppIcon } from '@/components/icon-set';
import { EmptyState } from '@/components/shared/states';
import {
  ADMISSION_OUTCOME_LABELS,
  ADMISSION_STAGE_LABELS,
  ADMISSION_STAGES,
} from '@/features/admission/constants';
import { can, type AccessContext } from '@/lib/auth/permissions';
import { formatCurrency, formatDate, formatNumber, titleCase } from '@/lib/format';
import { cn } from '@/lib/utils';

import { MyMonth, monthDay } from '@/components/dashboard/my-month';

import {
  compareAverages,
  comparePeriods,
  percent,
  points,
  rank,
  rankSectionsPresent,
  sortInsights,
  type TrendWindow,
} from './analysis';
import { WIDGET_BY_ID } from './catalogue';
import { todayPresentDays } from '@/features/attendance/dashboard-credit';
import { closedMonths, markedTotal, presentRate } from './overview-data';
import type { BoardData } from './sources';
import type { AdmissionStage } from '@/types/database';

/**
 * Every catalogue widget, drawn.
 *
 * ── The grant is checked here, not only upstream ───────────────────────────
 * `access.ts` decides what the gallery offers and what the loader fetches.
 * This decides what the server will actually put on the page, and it asks
 * `can()` again for every single widget before drawing it.
 *
 * That is not belt and braces for its own sake. The arrangement lives in a
 * cookie, and a cookie is a string the reader controls: anybody can add
 * `pay-latest` to theirs. The upstream filter would not have loaded payroll for
 * them — so the panel would draw empty rather than leak — but "it happens to
 * have no data" is not an access rule. This is the access rule.
 *
 * ── A panel with no figure draws nothing ───────────────────────────────────
 * Every renderer returns `null` when its source is absent, and the board simply
 * leaves the widget out. The alternative — an empty card with a title — reads
 * as a fault in the page rather than as an answer, and on a board the reader
 * assembled themselves it reads as their arrangement being broken.
 *
 * The exception is a panel whose emptiness IS the answer: "nothing marked yet
 * today", "no follow-ups waiting". Those draw an `EmptyState` saying so,
 * because a fee counter that has taken nothing this morning is a fact worth
 * putting on a screen.
 */

export interface RenderContext {
  ctx: AccessContext;
  data: BoardData;
  /** The academic year the sidebar is pointed at, for the panels that name it. */
  sessionName: string | null;
  /** The comparison window the money panels are cut to. */
  period: TrendWindow;
}

/* -------------------------------------------------------------------------- */
/* Small shared pieces                                                         */
/* -------------------------------------------------------------------------- */

/** A "nothing yet" block, stretched — see the note on `nothing` in the admin board. */
function nothing(title: string, description: string) {
  return <EmptyState title={title} description={description} className="h-full py-8" />;
}

const money = (value: number) => formatCurrency(value);
const count = (value: number) => formatNumber(value);

/** Panels drawn at a fixed height so a row of them lines up. */
const WELL = 'h-full';

/**
 * A glyph per admission stage.
 *
 * ── Keyed, not positional ──────────────────────────────────────────────────
 * This was an array indexed by position, which is wrong the moment the stage
 * list changes length — and it had: 0234 folded `registration` into
 * `application`, leaving four stages against five icons, so Confirmation was
 * drawn with a pair of scales and Evaluation with a clipboard meant for
 * Registration. Nothing failed; the funnel simply described the wrong steps.
 *
 * `Record<AdmissionStage, …>` cannot drift the same way: adding a stage to the
 * union is a type error here until it is given a glyph.
 */
const STAGE_ICONS: Record<AdmissionStage, AppIcon> = {
  enquiry: Search,
  application: FileText,
  evaluation: ClipboardCheck,
  confirmation: CircleCheckBig,
};

/* -------------------------------------------------------------------------- */
/* The switch                                                                  */
/* -------------------------------------------------------------------------- */

/**
 * One widget, or null.
 *
 * A long switch rather than a map of closures, deliberately: the renderers are
 * not interchangeable — each one knows its own source, its own empty case and
 * its own link — and a registry of forty arrow functions is the same switch
 * with the labels moved somewhere they cannot be read next to each other.
 */
export function renderWidget(id: string, scope: RenderContext): ReactNode | null {
  const def = WIDGET_BY_ID[id];
  if (!def) return null;

  // The access rule. See the note at the top of this file.
  if (!can(scope.ctx, def.page, def.action ?? 'view')) return null;

  const { data, sessionName, period } = scope;

  switch (id) {
    /* ── Attendance ───────────────────────────────────────────────────────── */
    case 'att-rate': {
      const a = data.attendance;
      if (!a) return null;
      const today = a.today ?? {};
      // A half-day status counts half (0630).
      const rate = presentRate(today, todayPresentDays(a));
      const marked = markedTotal(today);
      const trend = a.present_rate ?? [];
      const window = [7, 5, 3].find((n) => trend.length >= n * 2) ?? null;
      const compare = window ? compareAverages(trend, window) : null;

      return (
        <MetricTile
          wash
          label="Attendance today"
          value={rate === null ? 'Not marked' : `${rate.toFixed(rate < 99.95 ? 1 : 0)}%`}
          icon={def.icon}
          tone={
            rate === null ? 'neutral' : rate >= 90 ? 'success' : rate >= 75 ? 'warning' : 'destructive'
          }
          href="/attendance/dashboard"
          trend={trend.map((point) => point.value)}
          delta={
            compare === null
              ? undefined
              : {
                  value: Number(compare.pointsChange.toFixed(1)),
                  label: `pts vs the ${window} days before`,
                  goodWhen: 'up',
                }
          }
          hint={
            marked === 0
              ? 'Nothing marked yet today'
              : `${formatNumber(marked)} of ${formatNumber(a.roll ?? 0)} children marked`
          }
        />
      );
    }

    case 'att-marked': {
      const a = data.attendance;
      if (!a) return null;
      const marked = markedTotal(a.today ?? {});
      const roll = a.roll ?? 0;
      return (
        <MetricTile
          wash
          label="Marked today"
          value={formatNumber(marked)}
          icon={def.icon}
          tone={roll > 0 && marked >= roll ? 'success' : marked === 0 ? 'destructive' : 'warning'}
          href="/attendance"
          hint={roll > 0 ? `of ${formatNumber(roll)} on the roll` : 'No roll to measure against'}
        />
      );
    }

    case 'att-register': {
      const a = data.attendance;
      if (!a) return null;
      const today = a.today ?? {};
      const marked = markedTotal(today);
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Today's register"
          description={
            marked === 0 ? 'Nothing marked yet today.' : `${formatNumber(marked)} children marked.`
          }
          more={{ href: '/attendance', label: 'Open the register' }}
        >
          {marked === 0
            ? nothing('Not marked yet', 'The register opens as soon as somebody marks a class.')
            : <StatusSplit counts={today} />}
        </GlassPanel>
      );
    }

    case 'att-donut': {
      const a = data.attendance;
      if (!a) return null;
      const today = a.today ?? {};
      const marked = markedTotal(today);
      if (marked === 0) return null;
      // The centre is days, a half day counting half (0630); the arcs stay
      // heads, because a child is in one slice or another, not half of each.
      const rate = presentRate(today, todayPresentDays(a));

      /*
       * Holidays are dropped from the ring, not drawn grey.
       *
       * `presentRate` already excludes them from its denominator — a holiday is
       * not a day somebody failed to attend — so an arc for them would be a
       * slice of a whole the figure in the middle was not computed against.
       * The ring and its own centre reading have to agree.
       */
      const segments = (
        [
          { label: 'Present', value: today.present ?? 0, slot: STATUS.good },
          { label: 'Late', value: today.late ?? 0, slot: STATUS.warning },
          { label: 'On leave', value: today.leave ?? 0, slot: STATUS.serious },
          { label: 'Absent', value: today.absent ?? 0, slot: STATUS.critical },
        ] as const
      ).filter((segment) => segment.value > 0);

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Register ring"
          description={`${formatNumber(marked)} of ${formatNumber(a.roll ?? 0)} children marked today.`}
          more={{ href: '/attendance', label: 'Open the register' }}
        >
          <Donut
            segments={[...segments]}
            centre={
              <span className="text-xl font-semibold tabular-nums">
                {rate === null ? '—' : `${rate.toFixed(rate < 99.95 ? 1 : 0)}%`}
              </span>
            }
            caption="present"
            format={count}
          />
        </GlassPanel>
      );
    }

    case 'att-trend': {
      const trend = data.attendance?.present_rate ?? [];
      if (trend.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Attendance trend"
          description={`The present rate across the last ${trend.length} marked days.`}
          more={{ href: '/attendance/reports/monthly-trend', label: 'Monthly trend' }}
        >
          <ChartWell label="Present rate">
            <TrendArea data={trend} format="percent1" measure="Present rate" height={180} />
          </ChartWell>
        </GlassPanel>
      );
    }

    case 'att-sections': {
      const sections = data.attendance?.today_by_section ?? [];
      if (sections.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Present by section"
          description="Every class-section marked today."
          more={{ href: '/attendance/reports/class-summary', label: 'Class summary' }}
        >
          <BarList
            data={sections.slice(0, 10).map((row) => ({
              label: row.name,
              value: row.value - row.absent,
              hint: `${formatNumber(row.absent)} absent`,
              href: '/attendance/reports/absentees',
            }))}
            format={count}
            measure="Children present"
          />
        </GlassPanel>
      );
    }

    case 'att-worst': {
      const a = data.attendance;
      if (!a) return null;
      const ranking = rankSectionsPresent(
        a.today_by_section ?? [],
        presentRate(a.today ?? {}, todayPresentDays(a)),
      );
      if (!ranking) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Best and worst sections"
          description="Today's present rate, against the school's own."
        >
          <RankSplit
            ranking={ranking}
            format={(value) => `${value.toFixed(1)}%`}
            gap={points}
            bottomLabel="Lowest today"
          />
        </GlassPanel>
      );
    }

    case 'att-source': {
      const bySource = data.attendance?.today_by_source ?? {};
      const total = markedTotal(bySource);
      if (total === 0) return null;
      const devices = data.attendance?.devices ?? {};
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Marked by hand or device"
          description={`${formatNumber(devices.online ?? 0)} of ${formatNumber(devices.total ?? 0)} terminals online.`}
          more={{ href: '/attendance/reports/source-mix', label: 'Source mix' }}
        >
          <ShareBar
            data={[
              { name: 'Biometric', value: bySource.device ?? 0 },
              { name: 'By hand', value: bySource.manual ?? 0 },
            ].filter((slice) => slice.value > 0)}
            format="number"
            measure="Rows marked today"
          />
        </GlassPanel>
      );
    }

    case 'att-staff': {
      const register = data.attendance?.staff_today ?? {};
      if (markedTotal(register) === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Staff register"
          description="Today's position so far."
          more={{ href: '/attendance/staff', label: 'Staff attendance' }}
        >
          <StatusSplit counts={register} />
        </GlassPanel>
      );
    }

    /* ── Fees ─────────────────────────────────────────────────────────────── */
    case 'fee-collected': {
      const f = data.fees;
      if (!f) return null;
      const compare = comparePeriods(f.by_month ?? [], period);
      return (
        <MetricTile
          wash
          label="Fees collected"
          value={formatCurrency(f.collected ?? 0)}
          icon={def.icon}
          tone="success"
          href="/fees"
          trend={closedMonths(f.by_month ?? [])}
          delta={
            compare.change === null
              ? undefined
              : {
                  value: Number(compare.change.toFixed(1)),
                  label: `vs the previous ${period} months`,
                  unit: '%',
                  goodWhen: 'up',
                }
          }
          hint={sessionName ?? 'Across every year'}
        />
      );
    }

    case 'fee-pending': {
      const challans = data.fees?.challans;
      if (!challans) return null;
      const onDemand = challans.issued?.amount ?? 0;
      return (
        <MetricTile
          wash
          label="Pending fees"
          value={formatCurrency(onDemand)}
          icon={def.icon}
          tone={onDemand > 0 ? 'destructive' : 'success'}
          href="/fees/dues"
          hint={
            onDemand > 0
              ? `${formatNumber(challans.issued?.n ?? 0)} challans issued and unpaid`
              : // Nothing outstanding and nothing ever raised both land here, and
                // only the first is a school that has collected what it asked for.
                Object.values(challans).some((bucket) => (bucket?.n ?? 0) > 0)
                ? 'Every challan raised has been settled'
                : 'No challan has been raised yet'
          }
        />
      );
    }

    case 'fee-today': {
      const f = data.fees;
      if (!f) return null;
      return (
        <MetricTile
          wash
          label="Taken today"
          value={formatCurrency(f.today ?? 0)}
          icon={def.icon}
          tone={(f.today ?? 0) > 0 ? 'success' : 'neutral'}
          href="/fees/collection"
          hint={
            (f.today_receipts ?? 0) > 0
              ? `${formatNumber(f.today_receipts ?? 0)} receipts at the counter`
              : 'Nothing taken yet today'
          }
        />
      );
    }

    case 'fee-hub': {
      const f = data.fees;
      if (!f) return null;
      const challans = f.challans ?? {};
      const settled = challans.paid?.amount ?? 0;
      const onDemand = challans.issued?.amount ?? 0;
      const demanded = settled + onDemand;
      const collected = f.collected ?? 0;
      const compare = comparePeriods(f.by_month ?? [], period);

      /*
       * The dial is read against DEMAND, not against collection.
       *
       * A dial needs a full scale, and the only honest one here is what the
       * school has actually asked for. Scaling it to the collection figure
       * itself would pin the needle at 100% every single day, which is an
       * instrument that cannot report a bad morning. Where nothing has been
       * challaned there is no scale at all, and the card falls back to the
       * year's own collection so the figure still has something to sit on —
       * stated in the target line rather than implied by the needle.
       */
      const hasDemand = demanded > 0;

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          tone="success"
          wash
          title="Fees collection hub"
          description={sessionName ? `Across ${sessionName}.` : 'Across every year.'}
          more={{ href: '/fees/reports/summary', label: 'Collection summary' }}
        >
          <DialFigure
            label="Total fees"
            value={formatCurrency(collected)}
            // No dial until something has been billed: there is no scale to
            // read it against, and a needle at nothing says nothing.
            dial={
              hasDemand ? { value: settled, max: demanded, format: compactMoney } : undefined
            }
            target={
              hasDemand
                ? {
                    label: `Challaned ${formatCurrency(demanded)}`,
                    ratio: settled / demanded,
                  }
                : undefined
            }
            deltas={
              compare.change === null
                ? []
                : [
                    {
                      value: Number(compare.change.toFixed(1)),
                      label: `vs the previous ${period} months`,
                      unit: '%',
                      goodWhen: 'up',
                    },
                  ]
            }
            footer={
              (f.by_month ?? []).length > 1 ? (
                <ChartWell label="Fee collection">
                  <TrendArea
                    data={f.by_month ?? []}
                    format="currency"
                    measure="Collected"
                    height={140}
                  />
                </ChartWell>
              ) : undefined
            }
          />
        </GlassPanel>
      );
    }

    case 'fee-trend': {
      const months = data.fees?.by_month ?? [];
      if (months.length === 0) return null;
      const compare = comparePeriods(months, period);
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Collection trend"
          description={
            compare.change === null
              ? `Money in across the last ${months.length} months.`
              : `${formatCurrency(compare.currentTotal)} over the last ${period} closed months — ${percent(compare.change)} ${compare.change >= 0 ? 'above' : 'below'} the ${period} before.`
          }
          more={{ href: '/fees/reports/summary', label: 'Collection summary' }}
        >
          <ChartWell label="Collected">
            {compare.previous.length > 0 ? (
              <DualTrend
                current={compare.current}
                previous={compare.previous}
                format="currency"
                measure="Collected"
                currentLabel={`Last ${period} months`}
                previousLabel={`The ${period} before`}
                height={180}
              />
            ) : (
              <TrendArea data={months} format="currency" measure="Collected" height={180} />
            )}
          </ChartWell>
        </GlassPanel>
      );
    }

    case 'fee-demand': {
      const challans = data.fees?.challans;
      if (!challans) return null;
      const settled = challans.paid?.amount ?? 0;
      const onDemand = challans.issued?.amount ?? 0;
      const demanded = settled + onDemand;
      if (demanded <= 0) {
        return (
          <GlassPanel className={WELL} title="Settled against demand">
            {nothing('No challans raised', 'This panel fills once the school issues its first challan.')}
          </GlassPanel>
        );
      }
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Settled against demand"
          description="Of everything the school has challaned."
          more={{ href: '/fees/dues', label: 'Outstanding dues' }}
        >
          <Gauge
            value={settled}
            max={demanded}
            format={compactMoney}
            label={`${percent((settled / demanded) * 100, 0)} settled`}
          />
        </GlassPanel>
      );
    }

    case 'fee-modes': {
      const modes = (data.fees?.by_mode ?? []).filter((slice) => slice.value > 0);
      if (modes.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="How fees were paid"
          description="Every rupee taken this year, by mode."
          more={{ href: '/fees/collection', label: 'Collection register' }}
        >
          <ShareBar
            data={modes.map((slice) => ({ name: titleCase(slice.name), value: slice.value }))}
            format="currency"
            measure="Collected"
          />
        </GlassPanel>
      );
    }

    case 'fee-split': {
      const modes = (data.fees?.by_mode ?? []).filter((slice) => slice.value > 0);
      if (modes.length === 0) return null;
      const total = modes.reduce((sum, slice) => sum + slice.value, 0);
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Collection ring"
          description="Every rupee taken this year, by mode."
          more={{ href: '/fees/collection', label: 'Collection register' }}
        >
          <Donut
            segments={modes.slice(0, 6).map((slice) => ({
              label: titleCase(slice.name),
              value: slice.value,
            }))}
            centre={
              <span className="text-base font-semibold tabular-nums">{compactMoney(total)}</span>
            }
            caption="collected"
            format={money}
          />
        </GlassPanel>
      );
    }

    case 'fee-class': {
      const classes = (data.fees?.by_class ?? []).filter((row) => row.value > 0);
      if (classes.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Collection by class"
          description="Classes differ in size and in what they are charged, so this ranks collection amounts, not performance."
          more={{ href: '/fees/reports/class-wise', label: 'Class-wise report' }}
        >
          <BarList
            data={classes.slice(0, 10).map((row) => ({
              label: row.name,
              value: row.value,
              hint: row.hint,
              href: '/fees/reports/class-wise',
            }))}
            format={money}
            measure="Collected"
          />
        </GlassPanel>
      );
    }

    case 'fee-receipts': {
      const receipts = data.extras?.receipts;
      if (!receipts) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Latest receipts"
          description="The last few payments the counter took."
          more={{ href: '/fees/collection', label: 'Collection register' }}
        >
          {receipts.length === 0
            ? nothing('No receipts yet', 'Payments appear here as the counter takes them.')
            : (
              <RecordList
                items={receipts.map((receipt) => ({
                  id: receipt.id,
                  title: receipt.student,
                  meta: [receipt.receiptNo, receipt.className].filter(Boolean).join(' · ') || undefined,
                  trailing: (
                    <span className="text-sm font-semibold tabular-nums">
                      {formatCurrency(receipt.amount)}
                    </span>
                  ),
                  href: '/fees/collection',
                }))}
              />
            )}
        </GlassPanel>
      );
    }

    /* ── Students ─────────────────────────────────────────────────────────── */
    case 'stu-total': {
      const total = data.students?.total ?? data.stats?.students ?? null;
      if (total === null) return null;
      return (
        <MetricTile
          wash
          label="Students on the roll"
          value={formatNumber(total)}
          icon={def.icon}
          tone="primary"
          href="/students/dashboard"
          trend={closedMonths(data.students?.admissions_by_month ?? [])}
          hint={sessionName ? `On the roll in ${sessionName}` : 'No academic year set up'}
        />
      );
    }

    case 'stu-class': {
      const classes = (data.students?.by_class ?? []).filter((row) => row.value > 0);
      if (classes.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Class strength"
          description="How the students are spread across the classes."
          more={{ href: '/students', label: 'Open the student hub' }}
        >
          <BarList
            data={classes.slice(0, 12).map((row) => ({
              label: row.name,
              value: row.value,
              hint: row.hint,
              href: '/students',
            }))}
            format={count}
            measure="Children"
          />
        </GlassPanel>
      );
    }

    case 'stu-gender': {
      const split = (data.students?.by_gender ?? []).filter((slice) => slice.value > 0);
      if (split.length === 0) return null;
      const total = split.reduce((sum, slice) => sum + slice.value, 0);
      return (
        <GlassPanel className={WELL} title="Boys and girls" description="Enrolled students, by gender.">
          <Donut
            segments={split.map((slice) => ({ label: titleCase(slice.name), value: slice.value }))}
            centre={
              <span className="text-lg font-semibold tabular-nums">{formatNumber(total)}</span>
            }
            caption="on the roll"
            format={count}
          />
        </GlassPanel>
      );
    }

    case 'stu-growth': {
      const months = data.students?.admissions_by_month ?? [];
      if (months.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="New enrolments"
          description="Children joining the school, month by month."
          more={{ href: '/students', label: 'Open the student hub' }}
        >
          <ChartWell label="Joined">
            <TrendArea data={months} format="number" measure="New enrolments" height={170} />
          </ChartWell>
        </GlassPanel>
      );
    }

    case 'stu-gaps': {
      const s = data.students;
      if (!s) return null;
      const rows: ActionRow[] = [
        {
          label: 'No class allocated',
          hint: 'Left out of registers, marks and fee runs',
          value: s.no_class ?? 0,
          href: '/students?filter=no-class',
          late: true,
        },
        {
          label: 'No fee category',
          hint: 'Nothing can be billed to them',
          value: s.unallocated_fee_category ?? 0,
          href: '/students?filter=no-fee-category',
          late: true,
        },
        {
          label: 'No roll number',
          hint: 'Sorts last on every list',
          value: s.no_roll_no ?? 0,
          href: '/students?filter=no-roll-no',
          late: false,
        },
      ].filter((row) => row.value > 0);

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Records needing attention"
          description="Gaps that make a child invisible to another module."
          tone={rows.some((row) => row.late) ? 'warning' : undefined}
          more={{ href: '/students', label: 'Open the student hub' }}
        >
          {rows.length === 0
            ? nothing('Nothing missing', 'Every student record carries a class, a roll number and a fee category.')
            : <ActionList rows={rows} />}
        </GlassPanel>
      );
    }

    case 'stu-health': {
      const s = data.students;
      if (!s || (s.total ?? 0) === 0) return null;
      const total = s.total;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Record completeness"
          description="How many students are ready for the modules that follow."
          more={{ href: '/students', label: 'Open the student hub' }}
        >
          <RingRow>
            <RingStat
              label="In a class"
              display={formatNumber(total - (s.no_class ?? 0))}
              value={total - (s.no_class ?? 0)}
              max={total}
              caption={`of ${formatNumber(total)}`}
              href="/students?filter=no-class"
            />
            <RingStat
              label="Fee category"
              display={formatNumber(total - (s.unallocated_fee_category ?? 0))}
              value={total - (s.unallocated_fee_category ?? 0)}
              max={total}
              caption={`of ${formatNumber(total)}`}
              href="/students?filter=no-fee-category"
            />
            <RingStat
              label="Roll number"
              display={formatNumber(total - (s.no_roll_no ?? 0))}
              value={total - (s.no_roll_no ?? 0)}
              max={total}
              caption={`of ${formatNumber(total)}`}
              href="/students?filter=no-roll-no"
            />
          </RingRow>
        </GlassPanel>
      );
    }

    /* ── Staff ────────────────────────────────────────────────────────────── */
    case 'staff-total': {
      const total = data.staff?.total ?? data.stats?.staff ?? null;
      if (total === null) return null;
      const today = data.staff?.today ?? {};
      return (
        <MetricTile
          wash
          label="Staff on the books"
          value={formatNumber(total)}
          icon={def.icon}
          tone="info"
          href="/staff/dashboard"
          trend={closedMonths(data.staff?.joined_by_month ?? [])}
          hint={
            markedTotal(today) > 0
              ? `${formatNumber(today.present ?? 0)} in today · ${formatNumber(today.leave ?? 0)} on leave`
              : `${formatNumber(data.staff?.active ?? 0)} active`
          }
        />
      );
    }

    case 'staff-today': {
      const today = data.staff?.today ?? {};
      if (markedTotal(today) === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Staff in today"
          description="Today's staff register."
          more={{ href: '/attendance/staff', label: 'Staff attendance' }}
        >
          <StatusSplit counts={today} />
        </GlassPanel>
      );
    }

    case 'staff-dept': {
      const depts = (data.staff?.by_department ?? []).filter((row) => row.value > 0);
      if (depts.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Staff by department"
          description={
            (data.staff?.no_department ?? 0) > 0
              ? `${formatNumber(data.staff?.no_department ?? 0)} are in no department at all.`
              : 'Everybody is in a department.'
          }
          more={{ href: '/staff', label: 'Open the staff room' }}
        >
          <BarList
            data={depts.slice(0, 10).map((row) => ({
              label: row.name,
              value: row.value,
              hint: row.hint,
              href: '/staff',
            }))}
            format={count}
            measure="Staff"
          />
        </GlassPanel>
      );
    }

    case 'staff-designation': {
      const roles = (data.staff?.by_designation ?? []).filter((slice) => slice.value > 0);
      if (roles.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Staff by designation"
          description="The shape of the staff body."
        >
          <ShareBar
            data={roles.map((slice) => ({ name: titleCase(slice.name), value: slice.value }))}
            format="number"
            measure="Staff"
          />
        </GlassPanel>
      );
    }

    case 'staff-joined': {
      const months = data.staff?.joined_by_month ?? [];
      if (months.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Staff joining"
          description="New staff, month by month."
          more={{ href: '/staff', label: 'Open the staff room' }}
        >
          <ChartWell label="Joined">
            <TrendArea data={months} format="number" measure="Staff joined" height={170} />
          </ChartWell>
        </GlassPanel>
      );
    }

    case 'staff-health': {
      const st = data.staff;
      if (!st || (st.total ?? 0) === 0) return null;
      const total = st.total;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Staff coverage"
          description="What the staff records can and cannot support."
          more={{ href: '/staff', label: 'Open the staff room' }}
        >
          <RingRow>
            <RingStat
              label="Active"
              display={formatNumber(st.active ?? 0)}
              value={st.active ?? 0}
              max={total}
              caption={`of ${formatNumber(total)}`}
              href="/staff"
            />
            <RingStat
              label="In a department"
              display={formatNumber(total - (st.no_department ?? 0))}
              value={total - (st.no_department ?? 0)}
              max={total}
              caption={`of ${formatNumber(total)}`}
              href="/staff"
            />
            <RingStat
              label="Can sign in"
              display={formatNumber(st.with_login ?? 0)}
              value={st.with_login ?? 0}
              max={total}
              caption={`of ${formatNumber(total)}`}
              href="/settings/staff-credentials"
            />
          </RingRow>
        </GlassPanel>
      );
    }

    /* ── Admission ────────────────────────────────────────────────────────── */
    case 'adm-total': {
      const total = data.admission?.total ?? data.stats?.enquiries_total ?? null;
      if (total === null) return null;
      const converted = data.admission?.converted ?? data.stats?.admissions_confirmed ?? 0;
      return (
        <MetricTile
          wash
          label="Enquiries this year"
          value={formatNumber(total)}
          icon={def.icon}
          tone="info"
          href="/admission/dashboard"
          hint={
            total > 0
              ? `${formatNumber(converted)} confirmed — ${percent((converted / total) * 100, 0)}`
              : 'No enquiries raised yet'
          }
        />
      );
    }

    case 'adm-pipeline': {
      const byStage = data.admission?.by_stage ?? data.stats?.enquiries_by_stage ?? {};
      const stages = ADMISSION_STAGES.map((stage) => ({
        key: stage,
        label: ADMISSION_STAGE_LABELS[stage],
        value: byStage[stage] ?? 0,
        href: `/admission?stage=${stage}`,
      }));
      if (stages.every((stage) => stage.value === 0)) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          tone="info"
          title="Admission pipeline"
          description="Where this year's applicants have got to."
          more={{ href: '/admission', label: 'Open the admission desk' }}
        >
          <StageFunnel
            stages={stages.map((stage) => ({ ...stage, icon: STAGE_ICONS[stage.key] }))}
            format={count}
          />
        </GlassPanel>
      );
    }

    case 'adm-seats': {
      const seats = data.admission?.seats;
      if (!seats || seats.capacity <= 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Seat pressure"
          description={`${formatNumber(seats.enrolled)} enrolled, ${formatNumber(seats.in_pipeline)} still in the pipeline.`}
          more={{ href: '/settings/admission', label: 'Seat matrix' }}
        >
          <Gauge
            value={seats.enrolled}
            max={seats.capacity}
            format={count}
            label={`${formatNumber(seats.available)} seats left`}
          />
        </GlassPanel>
      );
    }

    case 'adm-source': {
      const sources = (data.admission?.by_source ?? []).filter((row) => row.value > 0);
      if (sources.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Where enquiries come from"
          description="The channels bringing applicants in."
          more={{ href: '/admission/reports', label: 'Admission reports' }}
        >
          <BarList
            data={sources.slice(0, 8).map((row) => ({
              label: titleCase(row.name),
              value: row.value,
              hint: row.hint,
            }))}
            format={count}
            measure="Enquiries"
          />
        </GlassPanel>
      );
    }

    case 'adm-outcome': {
      const outcomes = Object.entries(data.admission?.by_outcome ?? {})
        .filter(([, value]) => (value ?? 0) > 0)
        .map(([key, value]) => ({
          name: ADMISSION_OUTCOME_LABELS[key as keyof typeof ADMISSION_OUTCOME_LABELS] ?? titleCase(key),
          value: value ?? 0,
        }));
      if (outcomes.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Admission outcomes"
          description="How applications ended."
          more={{ href: '/admission/reports', label: 'Admission reports' }}
        >
          <ShareBar data={outcomes} format="number" measure="Applications" />
        </GlassPanel>
      );
    }

    case 'adm-followups': {
      const a = data.admission;
      if (!a) return null;
      const rows: ActionRow[] = [
        {
          label: 'Follow-ups overdue',
          hint: 'The call date has already passed',
          value: a.followups_overdue ?? 0,
          href: '/admission?followup=overdue',
          late: true,
          action: 'Call',
        },
        {
          label: 'Follow-ups due',
          hint: 'Due today or soon',
          value: a.followups_due ?? 0,
          href: '/admission?followup=due',
          late: false,
          action: 'Call',
        },
      ].filter((row) => row.value > 0);

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Follow-ups waiting"
          tone={(a.followups_overdue ?? 0) > 0 ? 'destructive' : undefined}
          description="Applicants waiting for someone to call them."
          more={{ href: '/admission', label: 'Open the admission desk' }}
        >
          {rows.length === 0
            ? // An empty desk and a cleared desk are not the same report.
              Object.values(a.by_stage ?? {}).some((n) => (n ?? 0) > 0)
              ? nothing('Nobody waiting', 'Every follow-up on the desk has been cleared.')
              : nothing('Nothing on the desk yet', 'Applicants appear here once enquiries are taken.')
            : <ActionList rows={rows} />}
        </GlassPanel>
      );
    }

    case 'adm-conversion': {
      const ad = data.admission;
      if (!ad || (ad.total ?? 0) === 0) return null;
      const total = ad.total;
      const converted = ad.converted ?? 0;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Conversion"
          description="What became of this year's enquiries."
          more={{ href: '/admission/reports', label: 'Admission reports' }}
        >
          <RingRow>
            <RingStat
              label="Converted"
              display={`${Math.round((converted / total) * 100)}%`}
              value={converted}
              max={total}
              caption={`${formatNumber(converted)} of ${formatNumber(total)}`}
              href="/admission"
            />
            <RingStat
              label="Applied online"
              display={formatNumber(ad.online ?? 0)}
              value={ad.online ?? 0}
              max={total}
              caption={`of ${formatNumber(total)}`}
              href="/admission"
            />
            <RingStat
              label="Follow-ups late"
              display={formatNumber(ad.followups_overdue ?? 0)}
              value={ad.followups_overdue ?? 0}
              max={Math.max(1, (ad.followups_due ?? 0) + (ad.followups_overdue ?? 0))}
              // High is the problem here, so the bands run the other way: a ring
              // full of overdue calls must not be drawn in the same green as a
              // roll that is fully allocated.
              invert
              caption="of those waiting"
              href="/admission?followup=overdue"
            />
          </RingRow>
        </GlassPanel>
      );
    }

    /* ── Examinations ─────────────────────────────────────────────────────── */
    case 'exam-count': {
      const e = data.exams;
      if (!e) return null;
      return (
        <MetricTile
          wash
          label="Exams conducted"
          value={formatNumber(e.exams ?? 0)}
          icon={def.icon}
          tone="warning"
          href="/exams/dashboard"
          hint={
            e.average_percent === null || e.average_percent === undefined
              ? `${formatNumber(e.marks ?? 0)} marks entered`
              : `${e.average_percent.toFixed(1)}% average mark`
          }
        />
      );
    }

    case 'exam-average': {
      const average = data.exams?.average_percent;
      if (average === null || average === undefined) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Average mark"
          description={`Across ${formatNumber(data.exams?.marks ?? 0)} marks entered.`}
          more={{ href: '/exams/reports', label: 'Exam reports' }}
        >
          <Gauge
            value={average}
            max={100}
            format={(value) => `${Math.round(value)}%`}
            label={
              data.exams?.pass_rate === null || data.exams?.pass_rate === undefined
                ? undefined
                : `${data.exams.pass_rate.toFixed(0)}% passing`
            }
          />
        </GlassPanel>
      );
    }

    case 'exam-class': {
      const e = data.exams;
      if (!e) return null;
      const ranking = rank(
        'Average mark',
        (e.average_by_class ?? []).map((row) => ({
          label: row.name,
          value: row.value,
          hint: row.hint,
          href: '/exams/reports',
        })),
        { average: e.average_percent ?? null },
      );
      if (!ranking) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Best and weakest classes"
          description="Average mark, against the school's own."
        >
          <RankSplit
            ranking={ranking}
            format={(value) => `${value.toFixed(1)}%`}
            gap={points}
            bottomLabel="Needs attention"
          />
        </GlassPanel>
      );
    }

    case 'exam-entry': {
      const progress = data.exams?.entry_progress ?? [];
      if (progress.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Mark entry progress"
          description="Marks entered against the subjects in each assessment."
          more={{ href: '/exams', label: 'Open examinations' }}
        >
          <BarList
            data={progress.slice(0, 8).map((row) => ({
              label: row.name,
              value: row.marks,
              hint: `${formatNumber(row.subjects)} subjects · ${titleCase(row.status)}`,
              href: '/exams/marks',
            }))}
            format={count}
            measure="Marks entered"
          />
        </GlassPanel>
      );
    }

    case 'exam-status': {
      const statuses = Object.entries(data.exams?.by_status ?? {})
        .filter(([, value]) => (value ?? 0) > 0)
        .map(([key, value]) => ({ name: titleCase(key), value: value ?? 0 }));
      if (statuses.length === 0) return null;
      return (
        <GlassPanel className={WELL} title="Exams by status" description="The current status of each assessment.">
          <ShareBar data={statuses} format="number" measure="Assessments" />
        </GlassPanel>
      );
    }

    case 'exam-pass': {
      const e = data.exams;
      if (!e) return null;
      const passRate = e.pass_rate;
      if (passRate === null || passRate === undefined) return null;
      const sat = e.students ?? 0;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Pass rate"
          description="Across every mark entered this academic year."
          more={{ href: '/exams/reports', label: 'Exam reports' }}
        >
          <RingRow>
            <RingStat
              label="Passing"
              display={`${passRate.toFixed(0)}%`}
              value={passRate}
              max={100}
              caption={`${formatNumber(e.marks ?? 0)} marks`}
              href="/exams/reports"
            />
            <RingStat
              label="Average mark"
              display={
                e.average_percent === null || e.average_percent === undefined
                  ? '—'
                  : `${e.average_percent.toFixed(0)}%`
              }
              value={e.average_percent ?? 0}
              max={e.average_percent === null || e.average_percent === undefined ? null : 100}
              caption="of the paper"
              href="/exams/reports"
            />
            <RingStat
              label="Absent"
              display={formatNumber(e.absent ?? 0)}
              value={e.absent ?? 0}
              max={Math.max(1, sat)}
              invert
              caption={sat > 0 ? `of ${formatNumber(sat)} sitting` : undefined}
              href="/exams/reports"
            />
          </RingRow>
        </GlassPanel>
      );
    }

    /* ── Messages ─────────────────────────────────────────────────────────── */
    case 'comm-volume': {
      const months = data.communication?.by_month ?? [];
      if (months.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Messages sent"
          description="Campaign volume, month by month."
          more={{ href: '/communication', label: 'Open messages' }}
        >
          <ChartWell label="Campaigns">
            <TrendArea data={months} format="number" measure="Campaigns" height={170} />
          </ChartWell>
        </GlassPanel>
      );
    }

    case 'comm-channel': {
      const channels = (data.communication?.by_channel ?? []).filter((slice) => slice.value > 0);
      if (channels.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="By channel"
          description="Which channels the school actually uses."
          more={{ href: '/communication/dashboard', label: 'Communication dashboard' }}
        >
          <ShareBar
            data={channels.map((slice) => ({ name: titleCase(slice.name), value: slice.value }))}
            format="number"
            measure="Campaigns"
          />
        </GlassPanel>
      );
    }

    case 'comm-health': {
      const c = data.communication;
      if (!c) return null;
      const attempted = (c.delivered ?? 0) + (c.failures ?? 0);
      if (attempted === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Delivery health"
          description={`${formatNumber(attempted)} recipients attempted.`}
          more={{ href: '/communication/dashboard', label: 'Communication dashboard' }}
        >
          <RingRow>
            <RingStat
              label="Delivered"
              display={`${Math.round(((c.delivered ?? 0) / attempted) * 100)}%`}
              value={c.delivered ?? 0}
              max={attempted}
              caption={`${formatNumber(c.delivered ?? 0)} arrived`}
              href="/communication"
            />
            <RingStat
              label="Failed"
              display={formatNumber(c.failures ?? 0)}
              value={c.failures ?? 0}
              max={attempted}
              invert
              caption={`of ${formatNumber(attempted)}`}
              href="/communication"
            />
            <RingStat
              label="Sent"
              display={formatNumber(c.sent ?? 0)}
              value={c.sent ?? 0}
              max={Math.max(1, c.total ?? 0)}
              caption={`of ${formatNumber(c.total ?? 0)} composed`}
              href="/communication"
            />
          </RingRow>
        </GlassPanel>
      );
    }

    case 'comm-quota': {
      const usage = data.communication?.usage ?? {};
      const quota = data.communication?.quota ?? {};
      const meters = (
        [
          quota.sms
            ? { label: 'SMS', used: usage.sms ?? 0, cap: quota.sms }
            : null,
          quota.email
            ? { label: 'Email', used: usage.email ?? 0, cap: quota.email }
            : null,
        ] as const
      ).filter((meter): meter is Exclude<typeof meter, null> => meter !== null);
      if (meters.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Allowance used"
          description="This calendar month, not the academic year."
          more={{ href: '/settings/integrations', label: 'Integrations' }}
        >
          <RingRow>
            {meters.map((meter) => (
              <RingStat
                key={meter.label}
                label={meter.label}
                display={`${Math.round((meter.used / meter.cap) * 100)}%`}
                value={meter.used}
                max={meter.cap}
                // An allowance is one of the few figures where a full ring is
                // the bad outcome, so the severity bands run the other way.
                invert
                caption={`${formatNumber(meter.used)} of ${formatNumber(meter.cap)}`}
              />
            ))}
          </RingRow>
        </GlassPanel>
      );
    }

    case 'comm-notices': {
      const notices = data.extras?.notices;
      if (!notices) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Recent notices"
          description="The last few things the school sent out."
          more={{ href: '/communication', label: 'Open messages' }}
        >
          {notices.length === 0
            ? nothing('Nothing sent yet', 'Notices and campaigns appear here as they are composed.')
            : (
              <RecordList
                items={notices.map((notice) => ({
                  id: notice.id,
                  title: notice.title,
                  meta: `${titleCase(notice.channel)} · ${titleCase(notice.status)}`,
                  trailing: notice.sent ? (
                    <span className="text-xs text-muted-foreground tabular-nums">
                      {formatNumber(notice.delivered)} delivered
                    </span>
                  ) : undefined,
                  href: '/communication',
                }))}
              />
            )}
        </GlassPanel>
      );
    }

    /* ── Transport ────────────────────────────────────────────────────────── */
    case 'trn-fleet': {
      const fleet = data.extras?.fleet;
      if (!fleet) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Fleet at a glance"
          description="The buses, and who rides them."
          more={{ href: '/transport/dashboard', label: 'Transport dashboard' }}
        >
          <RingRow>
            <RingStat
              label="Buses running"
              display={formatNumber(fleet.active)}
              value={fleet.active}
              max={Math.max(1, fleet.vehicles)}
              caption={`of ${formatNumber(fleet.vehicles)}`}
              href="/transport/vehicles"
            />
            <RingStat
              label="Routes"
              display={formatNumber(fleet.routes)}
              value={fleet.routes}
              caption="in service"
              href="/transport/routes"
            />
            <RingStat
              label="Riders"
              display={formatNumber(fleet.riders)}
              value={fleet.riders}
              caption="children aboard"
              href="/transport/assign"
            />
          </RingRow>
        </GlassPanel>
      );
    }

    case 'trn-load': {
      const routes = data.transport?.routes ?? [];
      if (routes.length === 0) return null;
      const overloaded = data.transport?.overloaded ?? [];
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Route load"
          tone={overloaded.length > 0 ? 'warning' : undefined}
          description={
            overloaded.length > 0
              ? `${formatNumber(overloaded.length)} routes carry more riders than the bus has seats.`
              : 'Riders on every route that runs.'
          }
          more={{ href: '/transport/routes', label: 'Route management' }}
        >
          <BarList
            data={routes.slice(0, 10).map((route) => ({
              label: route.route_name,
              value: route.riders,
              // Null capacity is "unknown", not "none free" — see the note on
              // `seats_free`. Saying "0 seats" of a bus nobody has measured is
              // the one reading this panel must not offer.
              hint:
                route.capacity && route.capacity > 0
                  ? `${formatNumber(route.capacity)} seats`
                  : 'No capacity recorded',
              href: '/transport/routes',
            }))}
            format={count}
            measure="Riders"
          />
        </GlassPanel>
      );
    }

    case 'trn-paperwork': {
      const t = data.transport;
      if (!t) return null;
      const rows: ActionRow[] = [
        {
          label: 'Certificates lapsed',
          hint: 'The bus is not road legal today',
          value: t.expired.length,
          href: '/transport/documents',
          late: true,
          action: 'Renew',
        },
        {
          label: 'Expiring soon',
          hint: 'Inside the warning window',
          value: t.expiring.length,
          href: '/transport/documents',
          late: false,
          action: 'Renew',
        },
        {
          label: 'Drivers missing papers',
          hint: 'Licence, police check or medical',
          value: t.paperwork.driversIncomplete,
          href: '/transport/drivers',
          late: true,
        },
      ].filter((row) => row.value > 0);

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Paperwork expiring"
          tone={rows.some((row) => row.late) ? 'destructive' : undefined}
          description="What would stop a bus running."
          more={{ href: '/transport/documents', label: 'Fleet documents' }}
        >
          {rows.length === 0
            ? // "Every bus has current paperwork" needs a bus.
              t.vehicles.total > 0 || t.drivers.total > 0
              ? nothing('All in order', 'Every bus and driver has current paperwork.')
              : nothing('No fleet yet', 'Buses and drivers appear here once the yard has them.')
            : <ActionList rows={rows} />}
        </GlassPanel>
      );
    }

    case 'trn-cost': {
      const months = data.transport?.costByMonth ?? [];
      if (months.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Running cost"
          description="Fuel against workshop spend."
          more={{ href: '/transport/dashboard', label: 'Transport dashboard' }}
        >
          <ChartWell label="Cost per month">
            <DualTrend
              current={months.map((month) => ({ label: month.label, value: month.fuel }))}
              previous={months.map((month) => ({ label: month.label, value: month.workshop }))}
              format="currency"
              measure="Running cost"
              currentLabel="Fuel"
              previousLabel="Workshop"
              height={180}
            />
          </ChartWell>
        </GlassPanel>
      );
    }

    case 'trn-unstaffed': {
      const t = data.transport;
      if (!t) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Routes that cannot run"
          tone={t.unstaffed.length > 0 ? 'destructive' : undefined}
          description="No bus, or a bus with no driver."
          more={{ href: '/transport/routes', label: 'Route management' }}
        >
          {t.unstaffed.length === 0
            ? // A yard with no routes is not a yard whose routes are all crewed.
              t.routes.length > 0
              ? nothing('Every route is crewed', 'Each route has a bus and a driver against it.')
              : nothing('No route yet', 'Routes appear here once the yard has one.')
            : (
              <RecordList
                items={t.unstaffed.slice(0, 6).map((route) => ({
                  id: route.route_id,
                  title: route.route_name,
                  meta: `${formatNumber(route.riders)} riders waiting`,
                  href: '/transport/routes',
                }))}
              />
            )}
        </GlassPanel>
      );
    }

    case 'school-workshop': {
      const recent = data.transport?.workshop.recent ?? [];
      if (recent.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Workshop jobs"
          description={`${formatNumber(data.transport?.workshop.jobs ?? 0)} jobs across the window.`}
          more={{ href: '/transport/service', label: 'Service log' }}
        >
          <RecordList
            items={recent.slice(0, 6).map((job) => ({
              id: job.id,
              title: job.title,
              meta: job.meta,
              trailing: (
                <span className="text-sm font-semibold tabular-nums">
                  {formatCurrency(job.cost)}
                </span>
              ),
              href: '/transport/service',
            }))}
          />
        </GlassPanel>
      );
    }

    case 'trn-economy': {
      const t = data.transport;
      if (!t) return null;
      const { distance, fuel } = t;
      // Every figure here can be genuinely unknown — a fleet with no chained
      // odometer readings has no distance, and therefore no economy. `max: null`
      // draws the ring full and uncoloured rather than inventing a denominator.
      if (fuel.fills === 0 && distance.km === null) return null;

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Fuel economy"
          description={
            distance.km === null
              ? 'No odometer chain, so distance-based figures cannot be worked out.'
              : `${formatNumber(Math.round(distance.km))} km covered across the window.`
          }
          more={{ href: '/transport/fuel', label: 'Fuel log' }}
        >
          <RingRow>
            <RingStat
              label="Km per litre"
              display={distance.kmPerLitre === null ? '—' : distance.kmPerLitre.toFixed(1)}
              value={distance.kmPerLitre ?? 0}
              // A bus doing 8 km/l is doing well; 12 is the top of the scale a
              // school fleet realistically reaches, so that is what the ring is
              // drawn against rather than an open-ended number.
              max={distance.kmPerLitre === null ? null : 12}
              caption={`${formatNumber(Math.round(fuel.litres))} litres`}
              href="/transport/fuel"
            />
            <RingStat
              label="Cost per km"
              display={distance.costPerKm === null ? '—' : `₹${distance.costPerKm.toFixed(1)}`}
              value={distance.costPerKm ?? 0}
              max={distance.costPerKm === null ? null : 40}
              invert
              caption={compactMoney(fuel.cost)}
              href="/transport/fuel"
            />
            <RingStat
              label="Bills missing"
              display={formatNumber(fuel.billsMissing)}
              value={fuel.billsMissing}
              max={Math.max(1, fuel.fills)}
              invert
              caption={`of ${formatNumber(fuel.fills)} refills`}
              href="/transport/fuel"
            />
          </RingRow>
        </GlassPanel>
      );
    }

    /* ── Library ──────────────────────────────────────────────────────────── */
    case 'lib-overdue': {
      const l = data.library;
      if (!l) return null;
      return (
        <MetricTile
          wash
          label="Books overdue"
          value={formatNumber(l.currently_overdue ?? 0)}
          icon={def.icon}
          tone={(l.currently_overdue ?? 0) > 0 ? 'destructive' : 'success'}
          href="/library/dashboard"
          hint={`${formatNumber(l.available_copies ?? 0)} of ${formatNumber(l.copies ?? 0)} copies on the shelf`}
        />
      );
    }

    case 'lib-circulation': {
      const days = data.library?.by_day ?? [];
      if (days.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Circulation"
          description={`${formatNumber(data.library?.issued_today ?? 0)} issued and ${formatNumber(data.library?.returned_today ?? 0)} returned today.`}
          more={{ href: '/library/dashboard', label: 'Library dashboard' }}
        >
          <ChartWell label="Issues">
            <TrendArea data={days} format="number" measure="Books issued" height={170} />
          </ChartWell>
        </GlassPanel>
      );
    }

    case 'lib-top-books': {
      const books = (data.library?.top_books ?? []).filter((row) => row.value > 0);
      if (books.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Most borrowed"
          description="The titles going out most often."
          more={{ href: '/library', label: 'Open the library' }}
        >
          <BarList
            data={books.slice(0, 8).map((row) => ({
              label: row.name,
              value: row.value,
              hint: row.hint,
            }))}
            format={count}
            measure="Times issued"
          />
        </GlassPanel>
      );
    }

    case 'lib-fines': {
      const l = data.library;
      if (!l) return null;
      const outstanding = l.fines_outstanding ?? 0;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Library fines"
          tone={outstanding > 0 ? 'warning' : undefined}
          description="Collected this month, and what is still owed."
          more={{ href: '/library', label: 'Open the library' }}
        >
          <RingRow>
            <RingStat
              label="Collected"
              display={compactMoney(l.fines_collected_month ?? 0)}
              value={l.fines_collected_month ?? 0}
              max={Math.max(1, (l.fines_collected_month ?? 0) + outstanding)}
              caption="this month"
              href="/library"
            />
            <RingStat
              label="Outstanding"
              display={compactMoney(outstanding)}
              value={outstanding}
              max={Math.max(1, (l.fines_collected_month ?? 0) + outstanding)}
              invert
              caption="still owed"
              href="/library"
            />
            <RingStat
              label="Members active"
              display={formatNumber(l.active_members ?? 0)}
              value={l.active_members ?? 0}
              max={Math.max(1, l.members ?? 0)}
              caption={`of ${formatNumber(l.members ?? 0)}`}
              href="/library"
            />
          </RingRow>
        </GlassPanel>
      );
    }

    /* ── Inventory ────────────────────────────────────────────────────────── */
    case 'inv-value': {
      const i = data.inventory;
      if (!i) return null;
      return (
        <MetricTile
          wash
          label="Stock value"
          value={formatCurrency(i.stock_value ?? 0)}
          icon={def.icon}
          tone="primary"
          href="/inventory/dashboard"
          hint={`${formatNumber(i.items ?? 0)} lines across ${formatNumber(i.stores ?? 0)} stores`}
        />
      );
    }

    case 'inv-low': {
      const i = data.inventory;
      if (!i) return null;
      const rows: ActionRow[] = [
        {
          label: 'Out of stock',
          hint: 'Nothing left on the shelf',
          value: i.out_of_stock ?? 0,
          href: '/inventory',
          late: true,
          action: 'Order',
        },
        {
          label: 'Below reorder level',
          hint: 'Running low',
          value: i.low_stock ?? 0,
          href: '/inventory',
          late: false,
          action: 'Order',
        },
        {
          label: 'No reorder level set',
          hint: 'Will never warn you',
          value: i.no_reorder_level ?? 0,
          href: '/inventory',
          late: false,
        },
      ].filter((row) => row.value > 0);

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Running low"
          tone={(i.out_of_stock ?? 0) > 0 ? 'destructive' : undefined}
          description="What the stores are about to run out of."
          more={{ href: '/inventory', label: 'Open the store' }}
        >
          {rows.length === 0
            ? // Empty stores and well-stocked stores both produce no rows.
              (i.items ?? 0) > 0
              ? nothing('Nothing running low', 'Every line is above its reorder level.')
              : nothing('No stock yet', 'Lines appear here once the store has items on it.')
            : <ActionList rows={rows} />}
        </GlassPanel>
      );
    }

    case 'inv-category': {
      const categories = (data.inventory?.value_by_category ?? []).filter((slice) => slice.value > 0);
      if (categories.length === 0) return null;
      const total = categories.reduce((sum, slice) => sum + slice.value, 0);
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Value by category"
          description="Where the money in the stores is sitting."
        >
          <Donut
            segments={categories.slice(0, 8).map((slice) => ({
              label: titleCase(slice.name),
              value: slice.value,
            }))}
            centre={<span className="text-base font-semibold tabular-nums">{compactMoney(total)}</span>}
            caption="held in stock"
            format={money}
          />
        </GlassPanel>
      );
    }

    case 'inv-top': {
      const items = (data.inventory?.top_items ?? []).filter((row) => row.value > 0);
      if (items.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Dearest lines"
          description="The stock worth the most."
          more={{ href: '/inventory', label: 'Open the store' }}
        >
          <BarList
            data={items.slice(0, 10).map((row) => ({
              label: row.name,
              value: row.value,
              hint: row.hint,
            }))}
            format={money}
            measure="Stock value"
          />
        </GlassPanel>
      );
    }

    case 'inv-health': {
      const i = data.inventory;
      if (!i || (i.items ?? 0) === 0) return null;
      const items = i.items;
      const healthy = Math.max(0, items - (i.low_stock ?? 0) - (i.out_of_stock ?? 0));
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Stock health"
          description="Every line the stores carry, by how much is left of it."
          more={{ href: '/inventory', label: 'Open the store' }}
        >
          <RingRow>
            <RingStat
              label="In stock"
              display={formatNumber(healthy)}
              value={healthy}
              max={items}
              caption={`of ${formatNumber(items)} lines`}
              href="/inventory"
            />
            <RingStat
              label="Running low"
              display={formatNumber(i.low_stock ?? 0)}
              value={i.low_stock ?? 0}
              max={items}
              invert
              caption="below reorder level"
              href="/inventory"
            />
            <RingStat
              label="Out of stock"
              display={formatNumber(i.out_of_stock ?? 0)}
              value={i.out_of_stock ?? 0}
              max={items}
              invert
              caption="nothing on the shelf"
              href="/inventory"
            />
          </RingRow>
        </GlassPanel>
      );
    }

    /* ── Payroll ──────────────────────────────────────────────────────────── */
    case 'pay-latest': {
      const latest = data.payroll?.latest;
      if (!latest) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Last payroll run"
          description={latest.label}
          more={{ href: '/payroll', label: 'Open payroll' }}
        >
          <Donut
            segments={[
              { label: 'Net paid', value: latest.net, slot: STATUS.good },
              { label: 'Deductions', value: latest.deductions, slot: STATUS.warning },
            ].filter((segment) => segment.value > 0)}
            centre={
              <span className="text-base font-semibold tabular-nums">
                {compactMoney(latest.gross)}
              </span>
            }
            caption={`gross · ${formatNumber(latest.staff)} staff`}
            format={money}
          />
        </GlassPanel>
      );
    }

    case 'pay-trend': {
      const months = data.payroll?.netByMonth ?? [];
      if (months.length === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Net paid"
          description="What payroll has cost, month by month."
          more={{ href: '/payroll/dashboard', label: 'Payroll dashboard' }}
        >
          <ChartWell label="Net paid">
            <TrendArea data={months} format="currency" measure="Net paid" height={170} />
          </ChartWell>
        </GlassPanel>
      );
    }

    case 'pay-coverage': {
      const p = data.payroll;
      if (!p) return null;
      const total = p.covered + p.uncovered;
      if (total === 0) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Payroll coverage"
          tone={p.uncovered > 0 ? 'warning' : undefined}
          description="The run skips anyone who has no salary structure, without showing a warning."
          more={{ href: '/payroll', label: 'Open payroll' }}
        >
          <Meter
            label="Covered by a structure"
            ratio={p.covered / total}
            caption={
              p.uncovered > 0
                ? `${formatNumber(p.uncovered)} active staff would be skipped`
                : 'Every active member of staff is covered'
            }
          />
          {p.drafts > 0 && (
            <p className="mt-3 text-sm text-muted-foreground">
              {formatNumber(p.drafts)} {p.drafts === 1 ? 'cycle is' : 'cycles are'} calculated and
              not yet committed.
            </p>
          )}
        </GlassPanel>
      );
    }

    /* ── Around the school ────────────────────────────────────────────────── */
    case 'cal-events': {
      const events = data.extras?.events;
      if (!events) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="What is coming up"
          description="The next few things on the school calendar."
          more={{ href: '/academics/calendar', label: 'School calendar' }}
        >
          {events.length === 0
            ? nothing('Nothing scheduled', 'Holidays and events appear here once the calendar has them.')
            : (
              <RecordList
                items={events.map((event) => ({
                  id: event.id,
                  title: event.name,
                  meta: formatDate(event.date),
                  trailing: event.closesSchool ? (
                    <span className="text-xs font-medium text-destructive">School closed</span>
                  ) : undefined,
                  href: '/academics/calendar',
                }))}
              />
            )}
        </GlassPanel>
      );
    }

    case 'school-activity': {
      const activity = data.activity;
      if (!activity) return null;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Recent activity"
          description="What people have been changing."
        >
          {activity.length === 0
            ? nothing('Nothing logged yet', 'Changes across the school appear here as they happen.')
            : <ActivityFeed entries={activity} />}
        </GlassPanel>
      );
    }

    case 'school-headcount': {
      const students = data.students?.total ?? data.stats?.students ?? null;
      const teaching = data.staff?.by_designation ?? [];
      const staffTotal = data.staff?.total ?? data.stats?.staff ?? 0;
      if (students === null && staffTotal === 0) return null;

      /*
       * "Teaching" is whatever the school called it.
       *
       * There is no `is_teaching` column — designations are free text per
       * tenant — so a designation counts as teaching when its name says so.
       * Crude, and stated rather than hidden: the ratio underneath names the
       * two figures it divided, so a school whose designations do not match
       * can see at once why the number looks wrong.
       */
      const isTeaching = (name: string) => /teach|faculty|lectur|professor|tutor/i.test(name);
      const teachingCount = teaching
        .filter((row) => isTeaching(row.name))
        .reduce((sum, row) => sum + row.value, 0);
      const nonTeaching = Math.max(0, staffTotal - teachingCount);
      const ratio = teachingCount > 0 && students ? Math.round(students / teachingCount) : null;

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Head count"
          description="Active records across the school."
          more={{ href: '/students', label: 'Open the student hub' }}
        >
          <RingRow>
            <RingStat
              label="Students"
              display={formatNumber(students ?? 0)}
              value={students ?? 0}
              caption="on the roll"
              href="/students/dashboard"
            />
            <RingStat
              label="Teaching"
              display={formatNumber(teachingCount)}
              value={teachingCount}
              max={staffTotal || null}
              caption={`of ${formatNumber(staffTotal)} staff`}
              href="/staff/dashboard"
            />
            <RingStat
              label="Non-teaching"
              display={formatNumber(nonTeaching)}
              value={nonTeaching}
              max={staffTotal || null}
              caption="support staff"
              href="/staff/dashboard"
            />
          </RingRow>
          {ratio !== null && (
            <p className="mt-4 text-center text-sm text-muted-foreground">
              {formatNumber(ratio)} students to 1 teaching staff
            </p>
          )}
        </GlassPanel>
      );
    }

    case 'school-attrition': {
      const students = data.students;
      const staff = data.staff;
      if (!students && !staff) return null;

      const studentJoined = (students?.admissions_by_month ?? []).reduce(
        (sum, month) => sum + month.value,
        0,
      );
      const studentLeft = Object.values(students?.exits ?? {}).reduce<number>(
        (sum, n) => sum + (n ?? 0),
        0,
      );
      const staffJoined = (staff?.joined_by_month ?? []).reduce((sum, m) => sum + m.value, 0);
      const staffLeft = staff?.exits?.relieved ?? 0;

      const rows = [
        students ? { label: 'Students', joined: studentJoined, left: studentLeft } : null,
        staff ? { label: 'Staff', joined: staffJoined, left: staffLeft } : null,
      ].filter((row): row is { label: string; joined: number; left: number } => row !== null);

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="Joining and attrition"
          description="Who joined and who left this academic year."
          more={{ href: '/students', label: 'Open the student hub' }}
        >
          <div className="space-y-5">
            {rows.map((row) => {
              const net = row.joined - row.left;
              const span = Math.max(1, row.joined + row.left);
              return (
                <div key={row.label}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-sm font-medium">{row.label}</span>
                    <span
                      className={cn(
                        'rounded-full px-2 py-0.5 text-xs font-semibold tabular-nums',
                        net >= 0
                          ? 'bg-success-subtle text-success-strong'
                          : 'bg-destructive-subtle text-destructive',
                      )}
                    >
                      {net >= 0 ? '+' : ''}
                      {formatNumber(net)} net {net >= 0 ? '↑' : '↓'}
                    </span>
                  </div>

                  {/* One bar, two shares — joiners from the left, leavers from
                      the right. Two separate bars would invite the reader to
                      compare their LENGTHS, which are drawn to different scales
                      the moment the two figures differ. */}
                  <div className="mt-2 flex h-2 overflow-hidden rounded-full bg-muted">
                    <div
                      className="bg-success"
                      style={{ width: `${(row.joined / span) * 100}%` }}
                    />
                    <div
                      className="bg-destructive"
                      style={{ width: `${(row.left / span) * 100}%` }}
                    />
                  </div>

                  <div className="mt-1.5 flex items-center gap-4 text-sm">
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-success" aria-hidden />
                      <span className="font-semibold tabular-nums">
                        {formatNumber(row.joined)}
                      </span>
                      <span className="text-muted-foreground">joined</span>
                    </span>
                    <span className="flex items-center gap-1.5">
                      <span className="size-2 rounded-full bg-destructive" aria-hidden />
                      <span className="font-semibold tabular-nums">{formatNumber(row.left)}</span>
                      <span className="text-muted-foreground">exited</span>
                    </span>
                  </div>
                </div>
              );
            })}
          </div>
        </GlassPanel>
      );
    }

    case 'school-accounts': {
      const parents = data.accounts?.parents ?? null;
      const students = data.students;
      const staff = data.staff;
      if (parents === null && !students && !staff) return null;

      /*
       * Two of these are proportions and one is a count, and they are drawn
       * differently for that reason.
       *
       * Students and staff are records that may or may not have been given a
       * login, so "4 of 12 activated" is a real fraction and a bar is the right
       * mark. A parent IS a login — 0316 mints one per relation, and there is
       * no parent row sitting somewhere un-activated — so there is no
       * denominator to divide by. Drawing it as a bar meant rendering 0/0 as
       * "Parent 0%", which reads as a school that has failed to activate
       * anybody rather than one that has not minted any parent logins yet.
       *
       * A proportion of nothing, drawn convincingly, is the one thing every
       * mark in this kit is supposed to refuse.
       */
      const bars = [
        students
          ? { label: 'Student', total: students.total, done: students.with_login ?? 0 }
          : null,
        staff ? { label: 'Staff', total: staff.total, done: staff.with_login ?? 0 } : null,
      ].filter((row): row is { label: string; total: number; done: number } => row !== null);

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="User accounts"
          description="Records that can actually sign in."
          more={{ href: '/settings/accounts', label: 'Manage accounts' }}
        >
          <div className="space-y-4">
            {bars.map((bar) => (
              <Meter
                key={bar.label}
                label={bar.label}
                ratio={bar.total > 0 ? bar.done / bar.total : 0}
                caption={`${formatNumber(bar.done)} of ${formatNumber(bar.total)} activated`}
              />
            ))}

            {parents !== null && (
              <div className="flex items-baseline justify-between gap-3 border-t border-border/50 pt-3">
                <span className="min-w-0">
                  <span className="block text-sm">Parent logins</span>
                  <span className="block text-xs text-muted-foreground">
                    {parents === 0
                      ? 'None minted yet — the portal reaches nobody'
                      : 'One login per relation, so there is no total to measure against'}
                  </span>
                </span>
                <span
                  className={cn(
                    'shrink-0 text-sm font-semibold tabular-nums',
                    parents === 0 ? 'text-destructive' : 'text-foreground',
                  )}
                >
                  {formatNumber(parents)}
                </span>
              </div>
            )}
          </div>
        </GlassPanel>
      );
    }

    case 'school-celebrations': {
      const c = data.celebrations;
      if (!c) return null;
      const today = c.birthdaysToday;
      const soon = c.birthdaysSoon;
      const anniversaries = c.anniversaries;
      if (today.length === 0 && soon.length === 0 && anniversaries.length === 0) {
        return (
          <GlassPanel className={WELL} title="Celebrations" description="Birthdays and anniversaries.">
            {nothing('Nothing this fortnight', 'Birthdays and work anniversaries appear here two weeks ahead.')}
          </GlassPanel>
        );
      }

      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          tone={today.length > 0 ? 'primary' : undefined}
          title="Celebrations"
          description={
            today.length > 0
              ? `${formatNumber(today.length)} ${today.length === 1 ? 'birthday' : 'birthdays'} today.`
              : 'Coming up over the next fortnight.'
          }
          more={{ href: '/students', label: 'Open the student hub' }}
        >
          <RecordList
            items={[...today, ...soon, ...anniversaries].slice(0, 7).map((person) => ({
              id: person.id,
              title: person.name,
              meta: person.meta,
              trailing:
                person.years === undefined ? (
                  <span
                    className={cn(
                      'rounded-full px-2 py-0.5 text-xs font-medium',
                      today.includes(person)
                        ? 'bg-primary-subtle text-primary-subtle-foreground'
                        : 'text-muted-foreground',
                    )}
                  >
                    {today.includes(person) ? 'Today' : monthDay(person.day)}
                  </span>
                ) : (
                  <span className="rounded-full bg-success-subtle px-2 py-0.5 text-xs font-medium text-success-strong">
                    {person.years} {person.years === 1 ? 'year' : 'years'}
                  </span>
                ),
            }))}
          />
        </GlassPanel>
      );
    }

    case 'my-attendance': {
      const mine = data.mine;
      if (!mine) return null;
      if (!mine.staffId) {
        return (
          <GlassPanel className={WELL} title="My attendance" description="Your own month.">
            {nothing(
              'No staff record linked',
              'This login is not attached to a staff record, so it has no register of its own.',
            )}
          </GlassPanel>
        );
      }
      /*
       * The panel itself is ungoverned on purpose — your own register is your
       * own record, which is why it reads 0587's caller-scoped definers rather
       * than the `staff` tables. `/attendance/staff` is the SCHOOL-WIDE
       * register and sits behind `requirePage('staff')`, a grant the product's
       * own Teacher role does not hold: following the link bounced her to
       * `/dashboard?denied=staff` from a panel about herself. There is no web
       * screen for one person's own month yet, so a reader who cannot open the
       * school-wide one is offered no link rather than a door that refuses.
       */
      const staffRegister = can(scope.ctx, 'staff')
        ? { href: '/attendance/staff', label: 'Staff attendance' }
        : undefined;
      return (
        <GlassPanel
          className={WELL}
          icon={def.icon}
          title="My attendance"
          description="Your own working days, leave and holidays this month."
          more={staffRegister}
        >
          <MyMonth mine={mine} />
        </GlassPanel>
      );
    }

    case 'school-findings':
      return renderFindings(scope);

    case 'school-worklist':
      return renderWorklist(scope);

    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/* The two derived panels                                                      */
/* -------------------------------------------------------------------------- */

/**
 * The findings panel, cut to the reader's own grants.
 *
 * Every sentence is arithmetic on a figure this reader is allowed to see, and
 * every one names its own numbers — a finding that says "attendance has
 * improved" and makes the reader go and find by how much has saved them
 * nothing. Where a reader's grants leave nothing to say, the panel is not
 * drawn at all rather than drawn empty.
 */
function renderFindings({ ctx, data, period }: RenderContext): ReactNode | null {
  const fees = can(ctx, 'fees') ? data.fees : null;
  const attendance = can(ctx, 'attendance') ? data.attendance : null;
  const admission = can(ctx, 'admissions') ? data.admission : null;
  const comms = can(ctx, 'communication') ? data.communication : null;

  const feeCompare = fees ? comparePeriods(fees.by_month ?? [], period) : null;
  const challans = fees?.challans ?? {};
  const settled = challans.paid?.amount ?? 0;
  const onDemand = challans.issued?.amount ?? 0;
  const demanded = settled + onDemand;
  const collected = fees?.collected ?? 0;

  const rateTrend = attendance?.present_rate ?? [];
  const rateWindow = [7, 5, 3].find((n) => rateTrend.length >= n * 2) ?? null;
  const rateCompare = rateWindow ? compareAverages(rateTrend, rateWindow) : null;

  const seats = admission?.seats;
  const quota = comms?.quota ?? {};
  const usage = comms?.usage ?? {};
  const smsBurn = quota.sms ? ((usage.sms ?? 0) / quota.sms) * 100 : null;

  const insights = sortInsights([
    feeCompare?.change != null && {
      id: 'fee-period',
      tone: feeCompare.change >= 0 ? ('good' as const) : ('warning' as const),
      text: `Collection over the last ${period} closed months is ${formatCurrency(feeCompare.currentTotal)} — ${percent(feeCompare.change)} ${feeCompare.change >= 0 ? 'above' : 'below'} the ${period} months before it.`,
      href: '/fees/reports/summary',
    },
    demanded > 0 && {
      id: 'demand',
      // A counter taking cash against the fee structure rather than against a
      // printed challan settles almost nothing and collects everything, so a
      // low settled share is only distress when the money is genuinely missing.
      tone:
        (settled / demanded) * 100 >= 90
          ? ('good' as const)
          : collected >= demanded
            ? ('neutral' as const)
            : (settled / demanded) * 100 >= 70
              ? ('warning' as const)
              : ('critical' as const),
      text:
        collected >= demanded
          ? `${formatCurrency(onDemand)} of the ${formatCurrency(demanded)} challaned is still on demand — the rest of this year's ${formatCurrency(collected)} came in without a challan behind it.`
          : `${percent((settled / demanded) * 100, 0)} of the ${formatCurrency(demanded)} the school has challaned is settled; ${formatCurrency(onDemand)} is still on demand.`,
      href: '/fees/dues',
    },
    rateCompare !== null && {
      id: 'rate-move',
      tone:
        rateCompare.pointsChange >= 0.5
          ? ('good' as const)
          : rateCompare.pointsChange <= -2
            ? ('warning' as const)
            : ('neutral' as const),
      text: `Attendance averaged ${rateCompare.current.toFixed(1)}% over the last ${rateWindow} marked days — ${points(rateCompare.pointsChange)} ${rateCompare.pointsChange >= 0 ? 'up on' : 'down on'} the ${rateWindow} before.`,
      href: '/attendance/reports/monthly-trend',
    },
    admission != null &&
      (admission.followups_overdue ?? 0) > 0 && {
        id: 'followups',
        tone: 'warning' as const,
        text: `${formatNumber(admission.followups_overdue ?? 0)} admission follow-ups are past the date somebody was meant to ring.`,
        href: '/admission',
      },
    seats != null &&
      seats.capacity > 0 && {
        id: 'seat-pressure',
        tone:
          seats.available <= 0
            ? ('critical' as const)
            : seats.enrolled + seats.in_pipeline > seats.capacity
              ? ('warning' as const)
              : ('neutral' as const),
        text: `${formatNumber(seats.enrolled)} of ${formatNumber(seats.capacity)} seats are taken, with ${formatNumber(seats.in_pipeline)} still in the pipeline.`,
        href: '/admission/dashboard',
      },
    smsBurn !== null &&
      smsBurn >= 70 && {
        id: 'sms-quota',
        tone: smsBurn >= 90 ? ('critical' as const) : ('warning' as const),
        text: `${percent(smsBurn, 0)} of this month's SMS allowance has been used.`,
        href: '/settings/integrations',
      },
  ]);

  if (insights.length === 0) return null;

  return (
    <GlassPanel
      className={WELL}
      icon={Sparkles}
      tone="primary"
      title="What the figures say"
      description="Arithmetic on the panels you already have, said out loud."
    >
      <InsightList insights={insights} />
    </GlassPanel>
  );
}

/**
 * Everything across the school that is waiting on somebody.
 *
 * ── Late first, then biggest ───────────────────────────────────────────────
 * Sorting the whole list by size buries one overdue follow-up under nine
 * hundred drafts. The two halves are sorted separately and the late half always
 * leads, which is the order somebody clearing a desk actually works in.
 *
 * Each row is gated on the module's EDIT grant, for the same reason the quick
 * actions are: a queue you cannot touch is not a worklist, it is a reproach.
 */
function renderWorklist({ ctx, data }: RenderContext): ReactNode | null {
  const rows = (
    [
      can(ctx, 'fees', 'edit') &&
        data.fees && {
          label: 'Challans unpaid',
          hint: 'Raised and still on demand',
          value: data.fees.challans?.issued?.n ?? 0,
          href: '/fees/dues',
          late: true,
          action: 'Collect',
        },
      can(ctx, 'admissions', 'edit') &&
        data.admission && {
          label: 'Follow-ups overdue',
          hint: 'The call date has passed',
          value: data.admission.followups_overdue ?? 0,
          href: '/admission?followup=overdue',
          late: true,
          action: 'Call',
        },
      can(ctx, 'students', 'edit') &&
        data.students && {
          label: 'Students with no fee category',
          hint: 'Nothing can be billed to them',
          value: data.students.unallocated_fee_category ?? 0,
          href: '/students?filter=no-fee-category',
          late: true,
        },
      can(ctx, 'attendance', 'edit') &&
        data.attendance && {
          label: 'Register not marked',
          hint: 'Enrolled children with no mark today',
          value: Math.max(0, (data.attendance.roll ?? 0) - markedTotal(data.attendance.today ?? {})),
          href: '/attendance',
          late: false,
          action: 'Mark',
        },
      can(ctx, 'admissions', 'edit') &&
        data.admission && {
          label: 'Follow-ups due',
          hint: 'Due today or soon',
          value: data.admission.followups_due ?? 0,
          href: '/admission?followup=due',
          late: false,
          action: 'Call',
        },
      can(ctx, 'communication', 'edit') &&
        data.communication && {
          label: 'Messages in draft',
          hint: 'Composed and never sent',
          value: data.communication.draft ?? 0,
          href: '/communication',
          late: false,
          action: 'Send',
        },
      can(ctx, 'students', 'edit') &&
        data.students && {
          label: 'Students with no class',
          hint: 'Left out of registers and marks',
          value: data.students.no_class ?? 0,
          href: '/students?filter=no-class',
          late: false,
        },
    ] as const
  )
    .filter((row): row is Exclude<typeof row, false | null> => Boolean(row))
    .filter((row) => row.value > 0)
    .sort((a, b) => Number(b.late) - Number(a.late) || b.value - a.value) as ActionRow[];

  const overdue = rows.filter((row) => row.late).length;

  return (
    <GlassPanel
      className={WELL}
      icon={ListChecks}
      tone={overdue > 0 ? 'destructive' : 'success'}
      title="Needs attention"
      description={
        rows.length === 0
          ? 'Nothing is waiting on anybody.'
          : overdue > 0
            ? `${formatNumber(overdue)} of these are already late.`
            : 'Queues, none of them overdue.'
      }
    >
      {rows.length === 0
        ? nothing('Everything is clear', 'No queue you can act on is waiting for anybody today.')
        : <ActionList rows={rows.slice(0, 7)} />}
    </GlassPanel>
  );
}

/** Re-exported so the board can tone a KPI row without importing the tile. */
export type { MetricTone };
/** Kept beside the renderers — the palette the status split reads from. */
export { STATUS };
