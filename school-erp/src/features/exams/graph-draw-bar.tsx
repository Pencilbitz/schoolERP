'use client';

import { useRouter } from 'next/navigation';

import { Loader2, SlidersHorizontal } from '@/components/icons';
import { Crown, FILTER_SELECT, FilterField, PanelHead } from '@/features/exams/grading-ui';
import { GRAPH_CHART_ICON, GRAPH_SIZES, type GraphSize } from '@/features/exams/graph-shape';
import {
  EXAM_GRAPH_CHART_LABELS,
  EXAM_GRAPH_CHART_TYPES,
} from '@/features/exams/graph-schema';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import type { ExamGraphChartType } from '@/types/database';

/**
 * The questions in front of a drawn graph — 0349.
 *
 * ── Why one bar and not three little forms ────────────────────────────────
 * It used to be a native GET form per control, each with its own Draw button,
 * because a change of class has to clear the section and the child — a roll
 * number from another class draws somebody else's line under the right
 * heading. Three forms made that safe and made the screen read as three
 * unrelated controls with three identical buttons, and picking a class then a
 * section was two round trips through a button nobody could tell apart.
 *
 * One bar, the same four-question shape as mark entry, and the clearing rule
 * lives in `go()` where it can be stated once. Every change is still a
 * NAVIGATION: a graph of 6B is a URL somebody sends to a colleague, and the
 * marks are read on the server.
 *
 * ── Why the display toggles sit in the same panel ─────────────────────────
 * Because they are the same kind of thing — a question about this visit, not
 * about the definition. The shape and the size are in the address bar beside
 * the class, and neither writes to the saved row. The band says so, because a
 * control that looks like it might be editing the definition gets used once
 * and then avoided.
 */

const TONE = 'emerald' as const;

export interface DrawChoice {
  value: string;
  label: string;
}

export function GraphDrawBar({
  basePath,
  classes,
  classId,
  pinned,
  sections,
  sectionId,
  students,
  studentId,
  wantsStudent,
  chart,
  savedChart,
  size,
  cohort,
}: {
  basePath: string;
  classes: DrawChoice[];
  classId: string;
  /** The definition names its own class — the picker has nothing to offer. */
  pinned: boolean;
  sections: DrawChoice[];
  sectionId: string;
  students: DrawChoice[];
  studentId: string;
  /** False when the definition draws no `student` series — the picker is moot. */
  wantsStudent: boolean;
  chart: ExamGraphChartType;
  savedChart: ExamGraphChartType;
  size: GraphSize;
  cohort: number;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();

  /**
   * The address for a change.
   *
   * A change of CLASS drops the section and the child: both name a row inside
   * the class that was there before. A change of SECTION drops the child for
   * the same reason. The shape and the size survive everything — they are how
   * somebody is reading, not what is being read.
   */
  const go = (patch: Record<string, string | null>) => {
    const params = new URLSearchParams();
    const merged: Record<string, string | null> = {
      class: classId,
      section: sectionId,
      student: studentId,
      chart: chart === savedChart ? null : chart,
      size: size === 'standard' ? null : size,
      ...patch,
    };
    for (const [key, value] of Object.entries(merged)) if (value) params.set(key, value);
    const search = params.toString();
    start(() => router.push(search ? `${basePath}?${search}` : basePath, { scroll: false }));
  };

  return (
    <section className="panel">
      <Crown tone={TONE} />

      <PanelHead
        tone={TONE}
        icon={SlidersHorizontal}
        title="Which class is this drawn for?"
        hint={
          cohort > 0
            ? `Class figures over ${cohort} ${cohort === 1 ? 'child' : 'children'} with a result.`
            : 'The definition is saved once; the class it is read for is chosen here.'
        }
      >
        {pending && (
          <span className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Loader2 className="size-3.5 animate-spin" aria-hidden />
            Drawing…
          </span>
        )}
      </PanelHead>

      <div className="grid gap-px bg-border sm:grid-cols-2 lg:grid-cols-3">
        <FilterField
          label="Class"
          step={1}
          answered={Boolean(classId)}
          hint={
            pinned
              ? 'This graph is pinned to one class'
              : classes.length === 0
                ? 'This year has no classes yet'
                : null
          }
        >
          <select
            aria-label="Class"
            value={classId}
            disabled={pending || pinned || classes.length === 0}
            onChange={(event) => go({ class: event.target.value, section: null, student: null })}
            className={FILTER_SELECT}
          >
            {classes.length === 0 && <option value="">No classes</option>}
            {classes.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField
          label="Section"
          step={2}
          answered={Boolean(sectionId)}
          hint={
            !classId
              ? 'Pick a class first'
              : sections.length === 0
                ? 'This class has no sections'
                : sectionId
                  ? null
                  : 'Every section together'
          }
        >
          <select
            aria-label="Section"
            value={sectionId}
            disabled={pending || !classId || sections.length === 0}
            onChange={(event) => go({ section: event.target.value || null, student: null })}
            className={FILTER_SELECT}
          >
            <option value="">Whole class</option>
            {sections.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>

        <FilterField
          label="Child"
          step={3}
          answered={Boolean(studentId)}
          hint={
            !wantsStudent
              ? 'This graph draws class figures only'
              : !classId
                ? 'Pick a class first'
                : students.length === 0
                  ? 'Nobody on this roll'
                  : studentId
                    ? null
                    : 'The child’s own line is off'
          }
        >
          <select
            aria-label="Child"
            value={studentId}
            disabled={pending || !wantsStudent || !classId || students.length === 0}
            onChange={(event) => go({ student: event.target.value || null })}
            className={FILTER_SELECT}
          >
            <option value="">
              {wantsStudent ? 'Nobody — class figures only' : 'Not drawn by this graph'}
            </option>
            {students.map((option) => (
              <option key={option.value} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
        </FilterField>
      </div>

      <div className="flex flex-wrap items-center gap-x-4 gap-y-2 border-t border-border bg-surface/40 px-4 py-2.5">
        <Segmented
          label="Shown as"
          value={chart}
          disabled={pending}
          onPick={(value) => go({ chart: value === savedChart ? null : value })}
          options={EXAM_GRAPH_CHART_TYPES.map((value) => ({
            value,
            label: EXAM_GRAPH_CHART_LABELS[value].replace(' graph', ''),
            icon: GRAPH_CHART_ICON[value],
          }))}
        />

        {/* A bar graph is as tall as it has rows — the height option has
            nothing to act on, and a toggle that highlights and does nothing is
            read as a bug in the chart. */}
        <Segmented
          label="Size"
          value={size}
          disabled={pending || chart === 'bar'}
          title={chart === 'bar' ? 'A bar graph is as tall as the rows it draws' : undefined}
          onPick={(value) => go({ size: value === 'standard' ? null : value })}
          options={GRAPH_SIZES.map((option) => ({ ...option }))}
        />

        <p className="ml-auto text-xs text-muted-foreground">
          {chart === savedChart
            ? 'Trying another shape here does not change the saved definition.'
            : `Being shown as a ${EXAM_GRAPH_CHART_LABELS[chart].toLowerCase()} — the definition still says ${EXAM_GRAPH_CHART_LABELS[savedChart].toLowerCase()}.`}
        </p>
      </div>
    </section>
  );
}

/** A run of choices as one control. Small, because it is a view option. */
function Segmented({
  label,
  value,
  options,
  onPick,
  disabled,
  title,
}: {
  label: string;
  value: string;
  options: { value: string; label: string; icon?: typeof Loader2 }[];
  onPick: (value: string) => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <div className={cn('flex min-w-0 items-center gap-2', disabled && 'opacity-60')} title={title}>
      <span className="text-xs font-medium text-muted-foreground">{label}</span>
      <div
        className="flex items-center gap-0.5 rounded-md border border-input bg-background p-0.5"
        role="group"
        aria-label={label}
      >
        {options.map((option) => {
          const Icon = option.icon;
          const on = option.value === value;
          return (
            <button
              key={option.value}
              type="button"
              disabled={disabled}
              aria-pressed={on}
              onClick={() => onPick(option.value)}
              className={cn(
                'flex items-center gap-1.5 rounded-[5px] px-2 py-1 text-xs font-medium transition-colors',
                on
                  ? 'bg-primary text-primary-foreground'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground',
                disabled && 'cursor-not-allowed opacity-60',
              )}
            >
              {Icon && <Icon className="size-3.5" aria-hidden />}
              {option.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
