import { Badge } from '@/components/ui/badge';
import { cn } from '@/lib/utils';

/**
 * The pieces `/parent/results` is drawn from.
 *
 * ── Why a subject is a BAR and not two numbers ─────────────────────────────
 * "68 / 80" and "34 / 50" are the same score, and a parent reading nine of them
 * down a list has to do nine divisions before they can tell which subject to
 * ask about. The page's whole job is to answer "how did she do, and where does
 * she need help" without arithmetic, so every marked subject gets its own bar
 * scaled to its own paper — and the pass mark the SCHOOL set for that subject is
 * a notch on it.
 *
 * ── Nothing here invents a verdict ─────────────────────────────────────────
 * The only thing this file colours red is a mark below `pass_marks`, which is a
 * number the school recorded against that paper. There is deliberately no
 * "below 40% is bad" band anywhere: the pass rules are per school, per class and
 * per assessment (see `exam_passfail_configs`), and a portal that painted its
 * own threshold would contradict the card the same button prints.
 */

/** One subject's line, from whichever function supplied it. */
export interface SubjectLine {
  subject: string;
  /** Nought on a co-scholastic subject — graded, never marked out of a number. */
  maxMarks: number;
  marks: number | null;
  isAbsent: boolean;
  /** The school's pass mark for this paper. Null where it never set one. */
  passMarks: number | null;
  /** False on a subject the total does not count — co-scholastic, or opted out. */
  countsToTotal: boolean;
  grade: string | null;
}

/** True when the school recorded a pass mark for this paper and the child is under it. */
export function isBelowPass(line: SubjectLine): boolean {
  return (
    !line.isAbsent &&
    line.maxMarks > 0 &&
    line.marks !== null &&
    line.passMarks !== null &&
    line.marks < line.passMarks
  );
}

/** A subject's score as a percentage of its own paper, or null where it has none. */
export function subjectPercent(line: SubjectLine): number | null {
  if (line.isAbsent || line.maxMarks <= 0 || line.marks === null) return null;
  return Math.round((line.marks / line.maxMarks) * 1000) / 10;
}

/**
 * The exam's percentage as a ring.
 *
 * The same argument as `AttendanceRing`, which this deliberately mirrors rather
 * than imports: that one is hard-wired to the register's green and the word
 * "Present", and a results ring has to be able to say something else. Plain SVG
 * either way — one arc of one value is not worth a charting runtime on the
 * portal's first paint.
 *
 * The arc is a stroked circle with a dash pattern, and the `-rotate-90` is on
 * the group so it starts at twelve o'clock instead of three.
 */
export function ScoreRing({
  percent,
  caption,
  tone,
  className,
}: {
  /** Null where the exam has no marked paper to make a percentage out of. */
  percent: number | null;
  caption: string;
  /** `warning` only ever means "under a pass mark the school itself set". */
  tone: 'neutral' | 'warning';
  className?: string;
}) {
  const RADIUS = 52;
  const CIRCUMFERENCE = 2 * Math.PI * RADIUS;
  const value = percent === null ? 0 : Math.max(0, Math.min(100, percent));
  const offset = CIRCUMFERENCE * (1 - value / 100);

  return (
    <div className={cn('relative size-28 shrink-0', className)}>
      <svg viewBox="0 0 120 120" className="size-full" role="presentation">
        <g className="origin-center -rotate-90">
          <circle cx="60" cy="60" r={RADIUS} fill="none" strokeWidth="11" className="stroke-muted" />
          {value > 0 && (
            <circle
              cx="60"
              cy="60"
              r={RADIUS}
              fill="none"
              strokeWidth="11"
              strokeLinecap="round"
              strokeDasharray={CIRCUMFERENCE}
              strokeDashoffset={offset}
              className={cn(
                'stroke-current',
                tone === 'warning' ? 'text-warning' : 'text-info-strong',
              )}
            />
          )}
        </g>
      </svg>

      <div className="absolute inset-0 flex flex-col items-center justify-center">
        <span className="text-2xl leading-none font-bold tabular-nums">
          {percent === null ? '—' : `${percent}%`}
        </span>
        <span className="mt-1 text-xs text-muted-foreground">{caption}</span>
      </div>
    </div>
  );
}

/**
 * One cell of the figures strip beside the ring.
 *
 * A grid of hairline-separated cells rather than a row of badges: five badges in
 * a panel head wrap into a ragged block on a 390px phone, and the one a family
 * came for — the grade — lands wherever the wrapping puts it. In a grid it is
 * always the second cell.
 */
export function Split({
  label,
  value,
  hint,
  ink,
}: {
  label: string;
  value: string;
  hint?: string;
  ink?: string;
}) {
  return (
    <div className="bg-card px-3 py-2.5">
      <dt className="truncate text-[0.6875rem] font-medium tracking-wide text-muted-foreground uppercase">
        {label}
      </dt>
      <dd className={cn('truncate text-base font-semibold tabular-nums', ink)}>{value}</dd>
      {hint && <dd className="truncate text-xs text-muted-foreground">{hint}</dd>}
    </div>
  );
}

/** The strip the `Split`s sit in — hairlines come from the gap, not from borders. */
export function SplitGrid({ children }: { children: React.ReactNode }) {
  return (
    <dl className="grid grid-cols-2 gap-px overflow-hidden rounded-lg border border-border bg-border sm:grid-cols-4 2xl:grid-fill-4">
      {children}
    </dl>
  );
}

/**
 * A subject, its mark, and how much of the paper that is.
 *
 * Three shapes, because a subject has three states and printing them all the
 * same way is what made the old list unreadable:
 *
 *  * **Marked** — bar, "45 / 50", and the percentage of its own paper.
 *  * **Graded** (`max_marks` nought — Art & Craft, PE) — the grade alone. "0 / 0"
 *    for a subject that was never out of a number is worse than no figure.
 *  * **Absent** — said in words, with an empty track, so it is not read as nought.
 */
export function SubjectRow({ line }: { line: SubjectLine }) {
  const percent = subjectPercent(line);
  const below = isBelowPass(line);
  const graded = line.maxMarks <= 0;
  const passAt =
    line.passMarks !== null && line.maxMarks > 0
      ? Math.max(0, Math.min(100, (line.passMarks / line.maxMarks) * 100))
      : null;

  return (
    <li className="px-3 py-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
        <p className="min-w-0 flex-1 basis-36 truncate text-sm font-medium">
          {line.subject}
          {!line.countsToTotal && !graded && (
            <span className="ml-1.5 text-xs font-normal text-muted-foreground">
              (not in the total)
            </span>
          )}
        </p>

        <div className="flex shrink-0 items-center gap-2">
          {line.isAbsent ? (
            <Badge variant="destructive">Absent</Badge>
          ) : graded ? (
            <Badge variant="secondary">{line.grade ?? '—'}</Badge>
          ) : (
            <>
              <span
                className={cn(
                  'text-sm font-semibold tabular-nums',
                  below && 'text-destructive',
                )}
              >
                {line.marks ?? 0}
                <span className="font-normal text-muted-foreground"> / {line.maxMarks}</span>
              </span>
              {percent !== null && (
                <span className="w-12 text-right text-xs text-muted-foreground tabular-nums">
                  {percent}%
                </span>
              )}
              {line.grade && <Badge variant="outline">{line.grade}</Badge>}
            </>
          )}
        </div>
      </div>

      {!graded && (
        <div
          className="relative mt-2 h-2 w-full overflow-hidden rounded-full bg-muted"
          role="img"
          aria-label={
            line.isAbsent
              ? `${line.subject}: absent`
              : `${line.subject}: ${line.marks ?? 0} out of ${line.maxMarks}`
          }
        >
          {percent !== null && (
            <div
              className={cn('h-full rounded-full', below ? 'bg-destructive' : 'bg-info-strong')}
              style={{ width: `${Math.max(percent, 1.5)}%` }}
            />
          )}
          {/* The pass mark, as a notch. It is the school's own number for this
              paper, which is the only line on this page anybody is entitled to
              call a threshold. */}
          {passAt !== null && (
            <span
              className="absolute inset-y-0 w-0.5 bg-foreground/45"
              style={{ left: `${passAt}%` }}
              aria-hidden
            />
          )}
        </div>
      )}

      {below && (
        <p className="mt-1.5 text-xs text-destructive">
          Under this subject&rsquo;s pass mark of {line.passMarks}.
        </p>
      )}
      {graded && (
        <p className="mt-1 text-xs text-muted-foreground">
          Graded by the teacher, because this subject is not marked out of a number.
        </p>
      )}
    </li>
  );
}
