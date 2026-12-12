'use client';

import { Table2 } from '@/components/icon-set';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { buildMarkTable, type SubjectMetric } from '@/features/exams/mark-table';
import { cn } from '@/lib/utils';

/**
 * The Dynamic Mark Table dialog.
 *
 * ── Why a generator and not a blank table ───────────────────────────────────
 * A CBSE scholastic block is two terms of four assessments across nine
 * subjects with a total column and a grade — 120-odd cells, every one of them a
 * positional Card Code that has to be right. Typed by hand, `$!gp2_es3_s7_om`
 * is one wrong digit away from a mark belonging to a different child's
 * different paper, and nothing on the page would say so.
 *
 * So nobody types a code. The school describes the table it wants — which
 * terms, how many assessments, how many subjects, which figures — and this
 * writes it.
 *
 * ── Why the preview and the insert are the same string ──────────────────────
 * `buildMarkTable` is a pure function and is called once. The preview below IS
 * what gets inserted; two code paths for "what this table looks like" is how a
 * preview comes to lie, and that is the one thing a preview exists not to do.
 */
const METRICS: { value: SubjectMetric; label: string; hint: string }[] = [
  { value: 'marks', label: 'Marks', hint: '$!…_om' },
  { value: 'scaled_marks', label: 'Weightage', hint: '$!…_wm' },
  { value: 'grade', label: 'Grade', hint: '$!…_gd' },
  { value: 'percentage', label: '%', hint: '$!…_pc' },
  { value: 'max_marks', label: 'Max', hint: '$!…_mm' },
];

export function MarkTableDialog({ onInsert }: { onInsert: (html: string) => void }) {
  const [open, setOpen] = useState(false);
  const [terms, setTerms] = useState(2);
  const [assessments, setAssessments] = useState(4);
  const [subjects, setSubjects] = useState(9);
  const [metrics, setMetrics] = useState<SubjectMetric[]>(['marks']);
  const [dynamic, setDynamic] = useState(true);
  const [totals, setTotals] = useState(true);
  const [heading, setHeading] = useState('Scholastic Areas');
  /*
    The filter. Empty means "all of them, in order", which is the common case
    and what the counts above already say. Typed, it wins — and it is the only
    way to express the two things a count cannot: SKIPPING a position, and
    putting them in the school's own order.

    `buildMarkTable` was written for exactly this and called it a STATIC
    sequence: "the school typed the positions — 2,3,4,5,6,7,1 — and wants
    exactly those, in that order, because its card has always read that way."
  */
  const [onlyAssessments, setOnlyAssessments] = useState('');
  const [onlySubjects, setOnlySubjects] = useState('');

  /**
   * `1,2,4` → `[1, 2, 4]`, bounded and de-duplicated, in the order typed.
   *
   * Anything unreadable is dropped rather than refused: a half-typed list is
   * what a box looks like mid-keystroke, and a preview that blanks on every
   * comma is a preview nobody can use.
   */
  const positions = (typed: string, count: number): number[] => {
    const listed = typed
      .split(/[,\s]+/)
      .map((part) => Number(part))
      .filter((n) => Number.isFinite(n) && n >= 1 && n <= count)
      .map((n) => Math.floor(n));

    const unique = [...new Set(listed)];
    return unique.length > 0 ? unique : Array.from({ length: count }, (_, i) => i + 1);
  };

  const html = useMemo(
    () =>
      buildMarkTable({
        layout: 'subject_x_assessment',
        includeTerm: true,
        assessmentDirection: 'columns',
        /*
          `dynamic` puts `data-hide-if-empty` on every subject row, so a class
          that teaches six of the nine designed rows drops the other three at
          print. `static` keeps them — which is what a card that is a FORM
          wants, where the ruled line is the point.
        */
        sequence: dynamic ? 'dynamic' : 'static',
        termTotals: totals,
        terms: Array.from({ length: terms }, (_, t) => ({
          termOrder: t + 1,
          assessmentSeq: positions(onlyAssessments, assessments),
          subjectSeq: positions(onlySubjects, subjects),
        })),
        subjectMetrics: metrics.length > 0 ? metrics : ['marks'],
        assessmentMetrics: [],
        totals: [],
        rowHeading: heading,
      }),
    [terms, assessments, subjects, metrics, dynamic, totals, heading, onlyAssessments, onlySubjects],
  );

  const number = (value: number, set: (n: number) => void, max: number, label: string) => (
    <label className="text-xs">
      <span className="mb-1 block text-muted-foreground">{label}</span>
      <Input
        type="number"
        min={1}
        max={max}
        value={value}
        onChange={(event) => {
          const wanted = Number(event.target.value);
          if (Number.isFinite(wanted)) set(Math.min(Math.max(Math.floor(wanted), 1), max));
        }}
        className="h-8 w-20 text-xs"
      />
    </label>
  );

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>
        <Button size="sm" variant="outline">
          <Table2 className="size-3.5" aria-hidden />
          Mark table
        </Button>
      </DialogTrigger>
      <DialogContent className="sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle>Build a mark table</DialogTitle>
          <DialogDescription>
            Describe the table and it is written for you, Card Codes and all. Nothing here is
            registered anywhere — the terms, assessments and subjects come from this school’s own
            setup at print time.
          </DialogDescription>
        </DialogHeader>

        <div className="flex flex-wrap items-end gap-3">
          {number(terms, setTerms, 6, 'Terms')}
          {number(assessments, setAssessments, 12, 'Assessments each')}
          {number(subjects, setSubjects, 40, 'Subject rows')}
          <label className="text-xs">
            <span className="mb-1 block text-muted-foreground">First column</span>
            <Input
              value={heading}
              onChange={(event) => setHeading(event.target.value)}
              className="h-8 w-44 text-xs"
            />
          </label>
        </div>

        {/*
          Named positions. Offered beside the counts rather than instead of
          them: most cards want every assessment and every subject, and a school
          made to type `1,2,3,4` to say so would be doing the count's job by
          hand.
        */}
        <div className="flex flex-wrap items-end gap-3">
          <label className="text-xs">
            <span className="mb-1 block text-muted-foreground">Only these assessments</span>
            <Input
              value={onlyAssessments}
              onChange={(event) => setOnlyAssessments(event.target.value)}
              placeholder={`all ${assessments}`}
              className="h-8 w-32 text-xs"
            />
          </label>
          <label className="text-xs">
            <span className="mb-1 block text-muted-foreground">Only these subject rows</span>
            <Input
              value={onlySubjects}
              onChange={(event) => setOnlySubjects(event.target.value)}
              placeholder={`all ${subjects}`}
              className="h-8 w-40 text-xs"
            />
          </label>
          <p className="pb-1 text-xs text-muted-foreground">
            Positions, in the order they should print — <span className="font-mono">2,3,1</span>.
            Leave empty for all of them.
          </p>
        </div>

        <div className="space-y-1.5">
          <p className="text-xs text-muted-foreground">Figures shown per assessment</p>
          <div className="flex flex-wrap gap-1.5">
            {METRICS.map((metric) => {
              const on = metrics.includes(metric.value);
              return (
                <button
                  key={metric.value}
                  type="button"
                  onClick={() =>
                    setMetrics((current) =>
                      on
                        ? current.filter((value) => value !== metric.value)
                        : [...current, metric.value],
                    )
                  }
                  title={metric.hint}
                  className={cn(
                    'rounded-full border px-2.5 py-1 text-xs transition-colors',
                    on
                      ? 'border-primary bg-primary/10 font-medium text-primary-strong'
                      : 'border-input bg-background text-muted-foreground',
                  )}
                >
                  {metric.label}
                </button>
              );
            })}
          </div>
        </div>

        <label className="flex items-start gap-2 rounded-md border border-input p-2 text-xs">
          <input
            type="checkbox"
            checked={totals}
            onChange={(event) => setTotals(event.target.checked)}
            className="mt-0.5"
          />
          <span>
            <span className="font-medium">End each term with a total and a grade</span>
            <span className="mt-0.5 block text-muted-foreground">
              A “Marks Obtained” column and a “Grade” column for each term, with a Grand
              Total row under the table. The term’s assessments are added up,
              and the school’s band is shown against the total.
            </span>
          </span>
        </label>

        <label className="flex items-start gap-2 rounded-md border border-input p-2 text-xs">
          <input
            type="checkbox"
            checked={dynamic}
            onChange={(event) => setDynamic(event.target.checked)}
            className="mt-0.5"
          />
          <span>
            <span className="font-medium">Drop rows the class does not teach</span>
            <span className="mt-0.5 block text-muted-foreground">
              {dynamic
                ? `${positions(onlySubjects, subjects).length} rows are written; a class teaching fewer prints fewer.`
                : `${positions(onlySubjects, subjects).length} rows print, ruled and empty where there is no subject.`}
            </span>
          </span>
        </label>

        <div className="max-h-64 overflow-auto rounded-md border border-border bg-surface p-2">
          {/* The codes as they will be written, not a rendered card — this is
              what goes into the design, and seeing it is the point. */}
          <div
            className="tpl-scope text-[10px] [&_table]:w-full [&_td]:border [&_td]:border-border [&_td]:p-1"
            dangerouslySetInnerHTML={{ __html: html }}
          />
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={() => setOpen(false)}>
            Cancel
          </Button>
          <Button
            onClick={() => {
              onInsert(html);
              setOpen(false);
            }}
          >
            Insert into the design
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
