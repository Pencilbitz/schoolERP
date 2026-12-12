import Link from 'next/link';

import { BookOpen, ClipboardCheck, Sparkles, TriangleAlert } from '@/components/icons';
import { EXAM_ENTRY_MODE_LABELS } from '@/features/exams/masters-schema';
import type { ClassSummary, SubjectSummary } from '@/features/exams/build-data';
import { cn } from '@/lib/utils';

/**
 * Every class this assessment examines, side by side.
 *
 * ── Why this step exists at all ───────────────────────────────────────────
 * A school setting up an assessment does the same thing twelve times, and the
 * only question that matters afterwards is whether the twelve agree. One class
 * out of 90 among eleven out of 100 is invisible while you are editing them one
 * at a time — it is discovered on a printed report card, in front of a parent.
 *
 * So this is a comparison, not a summary. The totals are lined up in one
 * column, and a class that disagrees with the rest is marked before anybody has
 * keyed a mark against it.
 *
 * ── Why a disagreement is a warning and not an error ──────────────────────
 * Because schools do it on purpose. A senior class sitting an extra paper is
 * genuinely out of more, and a screen that refused to proceed would be wrong
 * about a real school. It is flagged, and the school decides.
 */
export function ExamBuildReview({
  examId,
  examName,
  classes,
  summary,
}: {
  examId: string;
  examName: string;
  classes: { id: string; name: string }[];
  summary: ClassSummary[];
}) {
  if (summary.length === 0) {
    return (
      <div className="rounded-card border border-card-border bg-card p-8 text-center shadow-[var(--card-shadow)]">
        <span className="mx-auto mb-3 flex size-10 items-center justify-center rounded-lg bg-primary/15 text-primary">
          <BookOpen className="size-5" aria-hidden />
        </span>
        <p className="font-medium">{examName} examines nobody yet</p>
        <p className="mx-auto mt-1 max-w-md text-sm text-muted-foreground">
          Go back to the first step and say which subjects each class sits. Until then there is
          nothing to review, nothing to key and nothing to print.
        </p>
        <Link
          href={`/exams/${examId}/build?step=subjects`}
          className="mt-4 inline-block text-sm underline"
        >
          Choose subjects
        </Link>
      </div>
    );
  }

  /**
   * The commonest total, which is what "the rest of the school" means here.
   *
   * Not the average: an average of 100, 100, 100 and 90 is 97.5, which no class
   * is out of, and flagging every class against a number none of them uses
   * would flag all four.
   */
  const totals = summary.map((row) => row.total).filter((value): value is number => value !== null);
  const tally = new Map<number, number>();
  for (const value of totals) tally.set(value, (tally.get(value) ?? 0) + 1);
  const usual =
    [...tally.entries()].sort((a, b) => b[1] - a[1] || b[0] - a[0])[0]?.[0] ?? null;

  const odd = summary.filter((row) => row.total !== null && usual !== null && row.total !== usual);

  /**
   * The shape MOST of a class's subjects share, so the rest of them do not
   * have to repeat it.
   *
   * Every subject row printed "2 columns · Marks · pass 33" — the same eleven
   * words, down seven classes, forty-six times on one screen. It is the single
   * thing on this page a reader does not need: a comparison screen must make
   * the ODD one findable, and forty-six identical captions are what hides it.
   *
   * So the common shape is stated once in the class's head and a row prints
   * its own only when it differs. Art & Craft keyed as a grade among five
   * subjects keyed as marks is then the only caption in the card, which is
   * exactly the row somebody is looking for.
   */
  const shapeOf = (subject: SubjectSummary) =>
    `${subject.columns}|${subject.entryMode}|${subject.passMarks ?? ''}|${subject.countsToTotal ? 'T' : '-'}`;

  const shapeWords = (subject: SubjectSummary) =>
    [
      `${subject.columns} column${subject.columns === 1 ? '' : 's'}`,
      EXAM_ENTRY_MODE_LABELS[subject.entryMode],
      subject.passMarks !== null ? `pass ${subject.passMarks}` : null,
    ]
      .filter(Boolean)
      .join(' · ');

  /** The commonest shape in one class — the same "modal, not mean" rule. */
  const usualShape = (subjects: SubjectSummary[]): string | null => {
    if (subjects.length < 2) return null;
    const count = new Map<string, number>();
    for (const subject of subjects) {
      const key = shapeOf(subject);
      count.set(key, (count.get(key) ?? 0) + 1);
    }
    const [key, n] = [...count.entries()].sort((a, b) => b[1] - a[1])[0];
    /* A shape only ONE subject wears is not "the usual" — stating it in the
       head would make the single odd row the unremarkable one. */
    return n >= 2 ? key : null;
  };

  return (
    <div className="space-y-4">
      <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
        <div className="h-[3px] w-full bg-gradient-to-r from-emerald-500 via-emerald-500/60 to-emerald-500/5" aria-hidden />
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-gradient-to-br from-emerald-50/90 to-transparent px-4 py-3 dark:from-emerald-500/10">
          <span
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-emerald-700 dark:bg-emerald-500/20 dark:text-emerald-200"
            aria-hidden
          >
            <ClipboardCheck className="size-4" />
          </span>
          <span className="min-w-0">
            <span className="block text-sm leading-tight font-semibold">
              {summary.length} class{summary.length === 1 ? '' : 'es'} set up
              {usual !== null && (
                <span className="font-normal text-muted-foreground">
                  {' '}· most are out of {usual}
                </span>
              )}
            </span>
            <span className="mt-0.5 block text-xs leading-snug text-muted-foreground">
              {odd.length === 0
                ? 'Every class is examined out of the same total. Nothing here needs a second look.'
                : `${odd.length} class${odd.length === 1 ? '' : 'es'} out of a different total — deliberate for a senior paper, a mistake otherwise.`}
            </span>
          </span>
          <Link
            href={`/exams/${examId}/build?step=card`}
            className="ml-auto text-sm underline"
          >
            Choose the report card
          </Link>
        </div>

        {odd.length > 0 && (
          <div className="flex items-start gap-2 border-b border-border bg-amber-50/80 px-4 py-3 text-sm text-amber-900 dark:bg-amber-500/10 dark:text-amber-100">
            <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>
              {odd.map((row) => `${row.className} (out of ${row.total})`).join(', ')} — check these
              are meant to differ before marks are keyed. Changing a maximum afterwards means every
              mark against it has to be looked at again.
            </span>
          </div>
        )}
      </div>

      {/* `items-start`, so a short card stops stretching to the height of the
          tall one beside it. Grade 3's seven subjects sat in a card as tall as
          Grade 4's nine, with 100px of nothing under the last row, which reads
          as a card that failed to load the rest. */}
      <div className="grid items-start gap-3 lg:grid-cols-2">
        {summary.map((klass) => {
          const different = klass.total !== null && usual !== null && klass.total !== usual;
          const norm = usualShape(klass.subjects);
          const normWords = norm
            ? shapeWords(klass.subjects.find((subject) => shapeOf(subject) === norm)!)
            : null;
          return (
            <div
              key={klass.classId}
              className={cn(
                'overflow-hidden rounded-card border bg-card shadow-[var(--card-shadow)]',
                different ? 'border-amber-400' : 'border-card-border',
              )}
            >
              <div className="border-b border-border px-3 py-2">
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <span className="text-sm font-semibold">{klass.className}</span>
                  <span className="text-xs text-muted-foreground">
                    {klass.subjects.length} subject{klass.subjects.length === 1 ? '' : 's'}
                  </span>
                  <span
                    className={cn(
                      'ml-auto text-sm font-semibold tabular-nums',
                      different && 'text-amber-700 dark:text-amber-300',
                    )}
                  >
                    {klass.total === null ? '—' : `out of ${klass.total}`}
                  </span>
                </div>
                {/* Said once for the class, so the rows below need only say
                    how they DIFFER from it — see `usualShape`. */}
                {normWords && (
                  <p className="mt-0.5 text-[11px] text-muted-foreground">
                    {`Most subjects: ${normWords}`}
                  </p>
                )}
              </div>

              <ul className="divide-y divide-border/60">
                {klass.subjects.map((subject, index) => {
                  const ordinary = norm !== null && shapeOf(subject) === norm;
                  return (
                    <li
                      key={`${klass.classId}:${subject.name}:${index}`}
                      className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 px-3 py-1.5 text-sm"
                    >
                      <span className="font-medium">{subject.name}</span>
                      {!ordinary && (
                        <span className="text-xs text-warning-foreground">
                          {shapeWords(subject)}
                        </span>
                      )}
                      {!subject.countsToTotal && (
                        <span className="rounded-full bg-sky-100 px-1.5 py-0.5 text-[10px] font-medium text-sky-700 dark:bg-sky-500/20 dark:text-sky-200">
                          not in the total
                        </span>
                      )}
                      <span className="ml-auto tabular-nums text-muted-foreground">
                        {subject.outOf === null ? '—' : subject.outOf}
                      </span>
                    </li>
                  );
                })}
              </ul>

              <div className="border-t border-border px-3 py-1.5">
                <Link
                  href={`/exams/${examId}/build?step=subjects&class=${klass.classId}`}
                  className="text-xs underline"
                >
                  Change {klass.className}
                </Link>
              </div>
            </div>
          );
        })}
      </div>

      {classes.length > summary.length && (
        <p className="rounded-lg border border-dashed border-border px-4 py-3 text-sm text-muted-foreground">
          <Sparkles className="mr-1.5 inline size-3.5" aria-hidden />
          {classes.length - summary.length} class
          {classes.length - summary.length === 1 ? '' : 'es'} in this session sit nothing in{' '}
          {examName}. That is fine if it is meant — an assessment does not have to examine
          everybody.
        </p>
      )}
    </div>
  );
}
