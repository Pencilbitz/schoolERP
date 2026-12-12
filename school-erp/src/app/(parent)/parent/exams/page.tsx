import type { Metadata } from 'next';

import { CalendarRange } from '@/components/icons';
import { Badge } from '@/components/ui/badge';
import { PageHeader } from '@/components/shared/page-header';
import { EmptyState } from '@/components/shared/states';
import { MyExamTimetableActions } from '@/features/exams/my-exam-timetable-actions';
import { clockLabel } from '@/features/exams/timetable-print';
import { PortalPanel } from '@/features/parents/portal-panel';
import { PreviewNotice } from '@/features/parents/portal-states';
import { parentCan } from '@/lib/auth/parent-permissions';
import { requireParentPage } from '@/lib/auth/parent-session';
import { formatDate } from '@/lib/format';
import { schoolToday } from '@/lib/school-time';
import { createClient } from '@/lib/supabase/server';
import { cn } from '@/lib/utils';

export const metadata: Metadata = { title: 'Exam timetable' };

/**
 * When each paper is — the family's copy of the date sheet (0628).
 *
 * Read through `my_exam_timetable()` (0580, latched by 0628), which answers
 * only for the caller's own children and only for sheets the school has
 * RELEASED. There is no "is it out yet" check here because there is nothing to
 * check: an unreleased sheet simply is not in the answer, so the page says
 * "nothing yet" rather than showing a half-filled draft.
 *
 * Gated on `parent_results`, not a key of its own: an exam timetable is the
 * front half of the same story Results finishes, and a school that has chosen
 * to keep exams off the portal has chosen that for both. Download follows the
 * Results "Download" tick, as the report card's does.
 *
 * Upcoming assessments first, soonest first; finished ones after, greyed, the
 * most recent first — a family checking "when is Science" wants this term's
 * sheet, not last term's.
 */

type Paper = {
  subject: string;
  date: string;
  startsAt: string | null;
  endsAt: string | null;
};

function hours(startsAt: string | null, endsAt: string | null): string {
  if (startsAt && endsAt) return `${clockLabel(startsAt)} – ${clockLabel(endsAt)}`;
  if (startsAt) return `From ${clockLabel(startsAt)}`;
  return 'Time to be announced';
}

export default async function ParentExamTimetablePage() {
  const session = await requireParentPage('parent_results');
  const child = session.activeChild;

  const header = (description: string) => (
    <PageHeader title="Exam timetable" description={description} />
  );

  if (!child) {
    return (
      <>
        {header('Dates and times of the papers the school has announced.')}
        <PreviewNotice what="the exam timetable" />
      </>
    );
  }

  const supabase = await createClient();
  const { data: rows, error } = await supabase.rpc('my_exam_timetable');

  if (error) {
    return (
      <>
        {header('Dates and times of the papers the school has announced.')}
        <EmptyState
          icon={CalendarRange}
          title="The timetable could not be loaded right now"
          description="We could not load the exam dates. Please try again in a moment."
        />
      </>
    );
  }

  const today = schoolToday();
  const canDownload = parentCan(
    { role: session.role, permissions: session.permissions },
    'parent_results',
    'print',
  );

  /* One block per assessment, papers already in date order from the function. */
  const exams = new Map<string, { name: string; papers: Paper[] }>();
  for (const row of rows ?? []) {
    if (row.student_id !== child.id) continue;
    const exam = exams.get(row.exam_id) ?? { name: row.exam_name, papers: [] };
    exam.papers.push({
      subject: row.subject_name,
      date: row.exam_date,
      startsAt: row.starts_at?.slice(0, 5) ?? null,
      endsAt: row.ends_at?.slice(0, 5) ?? null,
    });
    exams.set(row.exam_id, exam);
  }

  const blocks = [...exams.entries()].map(([id, exam]) => {
    const first = exam.papers[0].date;
    const last = exam.papers[exam.papers.length - 1].date;
    return { id, ...exam, first, last, done: last < today };
  });
  blocks.sort((a, b) =>
    a.done !== b.done
      ? Number(a.done) - Number(b.done)
      : a.done
        ? b.last.localeCompare(a.last)
        : a.first.localeCompare(b.first),
  );

  const description = `When ${child.first_name}'s papers are, as the school has announced them.`;

  if (blocks.length === 0) {
    return (
      <>
        {header(description)}
        <EmptyState
          icon={CalendarRange}
          title="No exam timetable yet"
          description="Exam dates will appear here when the school shares them."
        />
      </>
    );
  }

  return (
    <>
      {header(description)}

      <div className="space-y-4">
        {blocks.map((exam) => {
          const span =
            exam.first === exam.last
              ? formatDate(exam.first, 'EEE, dd MMM yyyy')
              : `${formatDate(exam.first, 'dd MMM')} – ${formatDate(exam.last, 'dd MMM yyyy')}`;
          const next = exam.papers.find((paper) => paper.date >= today);

          return (
            <PortalPanel
              key={exam.id}
              tone={exam.done ? 'slate' : 'violet'}
              icon={CalendarRange}
              title={exam.name}
              hint={`${span} · ${exam.papers.length} paper${exam.papers.length === 1 ? '' : 's'}`}
              actions={
                <span className="flex flex-wrap items-center gap-2">
                  {exam.done ? <Badge variant="outline">Completed</Badge> : null}
                  {canDownload ? (
                    <MyExamTimetableActions
                      examId={exam.id}
                      studentId={child.id}
                      examName={exam.name}
                    />
                  ) : null}
                </span>
              }
              className={exam.done ? 'opacity-80' : undefined}
              bodyClassName="p-0"
            >
              <ol className="divide-y">
                {exam.papers.map((paper, index) => {
                  const past = paper.date < today;
                  const isToday = paper.date === today;
                  const isNext = !isToday && paper === next;
                  return (
                    <li
                      key={`${paper.date}-${paper.subject}-${index}`}
                      className={cn(
                        'flex items-center gap-3 px-4 py-3',
                        past && 'text-muted-foreground',
                        (isToday || isNext) && 'bg-primary/5',
                      )}
                    >
                      <span
                        className={cn(
                          'flex w-12 shrink-0 flex-col items-center rounded-lg border py-1 leading-none',
                          past ? 'border-border' : 'border-primary/30 bg-background',
                        )}
                      >
                        <span className="text-[10px] font-semibold uppercase tracking-wide opacity-70">
                          {formatDate(paper.date, 'EEE')}
                        </span>
                        <span className="text-lg font-bold tabular-nums">
                          {formatDate(paper.date, 'dd')}
                        </span>
                        <span className="text-[10px] uppercase opacity-70">
                          {formatDate(paper.date, 'MMM')}
                        </span>
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="block truncate text-sm font-semibold">{paper.subject}</span>
                        <span className="block text-xs text-muted-foreground">
                          {hours(paper.startsAt, paper.endsAt)}
                        </span>
                      </span>
                      {isToday ? (
                        <Badge>Today</Badge>
                      ) : isNext ? (
                        <Badge variant="secondary">Next</Badge>
                      ) : past ? (
                        <span className="text-xs">Done</span>
                      ) : null}
                    </li>
                  );
                })}
              </ol>
            </PortalPanel>
          );
        })}
      </div>
    </>
  );
}
