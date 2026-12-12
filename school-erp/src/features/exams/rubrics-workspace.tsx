'use client';

import { Loader2, Plus, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useState } from 'react';

import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { deleteRubric, saveRubric, saveRubricGrade } from '@/features/exams/rubric-actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';

interface Activity {
  id: string;
  name: string;
  serialNo: number;
  subject: string;
  /** Which class's — an exam spans several, each with its own subject map. */
  className: string;
}

interface Rubric {
  id: string;
  name: string;
  serialNo: number;
}

/**
 * The statements under one activity, and the class judged against them (0368).
 *
 * ── Why the grid is statements × students and not the other way round ───────
 * A teacher judging a class works down ONE statement at a time — "who follows
 * two-step instructions" — rather than finishing one child across ten
 * statements before starting the next. The row is therefore the statement, and
 * the class runs across it, which is also the only orientation that fits: ten
 * statements down a page is a page, and forty children down one is a scroll.
 */
export function RubricsWorkspace({
  examId,
  activities,
  activityId,
  rubrics,
  students,
  grades,
  canEdit,
}: {
  examId: string;
  activities: Activity[];
  activityId: string;
  rubrics: Rubric[];
  students: { id: string; name: string; rollNo: number | null }[];
  /** `${rubricId}:${studentId}` → the grade keyed, where there is one. */
  grades: Record<string, string>;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [draft, setDraft] = useState<Record<string, string>>(grades);
  const [adding, setAdding] = useState('');

  function addStatement() {
    const name = adding.trim();
    if (!name) return;
    start(async () => {
      const done = toastResult(
        await saveRubric(null, {
          activity_id: activityId,
          name,
          // Next free place. The database refuses a duplicate, so this is a
          // convenience rather than the guarantee.
          serial_no: (rubrics.at(-1)?.serialNo ?? 0) + 1,
        }),
        'Statement added.',
      );
      if (done) setAdding('');
      router.refresh();
    });
  }

  /** Save as soon as the box loses focus — a teacher tabbing across a class. */
  function commit(rubricId: string, studentId: string, value: string) {
    const key = `${rubricId}:${studentId}`;
    if ((grades[key] ?? '') === value.trim()) return;
    start(async () => {
      toastResult(await saveRubricGrade({ rubric_id: rubricId, student_id: studentId, grade: value }));
      router.refresh();
    });
  }

  return (
    <div className="space-y-4">
      {/* Which activity is being judged. A plain list of links rather than a
          select: a subject has a handful of activities and seeing them all is
          how a teacher knows what is left to do. */}
      <div className="flex flex-wrap gap-1.5">
        {activities.map((activity) => (
          <a
            key={activity.id}
            href={`/exams/${examId}/rubrics?activity=${activity.id}`}
            className={
              activity.id === activityId
                ? 'rounded-full border border-primary bg-primary/10 px-3 py-1 text-xs font-medium text-primary-strong'
                : 'rounded-full border border-input px-3 py-1 text-xs text-muted-foreground hover:bg-surface'
            }
          >
            <span className="opacity-70">{activity.className}</span> · {activity.subject} ·{' '}
            {activity.name}
          </a>
        ))}
      </div>

      {canEdit && (
        <div className="flex items-center gap-2">
          <Input
            value={adding}
            onChange={(event) => setAdding(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault();
                addStatement();
              }
            }}
            placeholder="Follows two-step instructions"
            className="h-9 max-w-md text-sm"
            aria-label="A statement to judge against"
          />
          <Button size="sm" onClick={addStatement} disabled={!adding.trim() || pending}>
            <Plus className="size-3.5" aria-hidden />
            Add statement
          </Button>
        </div>
      )}

      {rubrics.length === 0 ? (
        <p className="rounded-lg border border-dashed border-border p-6 text-center text-sm text-muted-foreground">
          Nothing is judged under this activity yet. Add a statement above, and it becomes
          <span className="mx-1 font-mono text-xs">$!…_b1</span>
          on the card.
        </p>
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-muted/60 text-left">
              <tr>
                <th className="sticky left-0 z-10 w-72 bg-muted/60 px-3 py-2 font-medium">
                  Statement
                </th>
                {students.map((student) => (
                  <th key={student.id} className="min-w-24 px-2 py-2 text-center font-medium">
                    <span className="block truncate text-xs">{student.name}</span>
                    <span className="block text-[10px] font-normal text-muted-foreground">
                      {student.rollNo ?? '—'}
                    </span>
                  </th>
                ))}
                {canEdit && <th className="w-10 px-2 py-2" />}
              </tr>
            </thead>
            <tbody>
              {rubrics.map((rubric) => (
                <tr key={rubric.id} className="border-t border-border">
                  <td className="sticky left-0 z-10 bg-card px-3 py-2">
                    <span className="mr-1.5 font-mono text-[10px] text-muted-foreground">
                      b{rubric.serialNo}
                    </span>
                    {rubric.name}
                  </td>
                  {students.map((student) => {
                    const key = `${rubric.id}:${student.id}`;
                    return (
                      <td key={student.id} className="px-1 py-1 text-center">
                        <Input
                          value={draft[key] ?? ''}
                          disabled={!canEdit || pending}
                          onChange={(event) =>
                            setDraft((current) => ({ ...current, [key]: event.target.value }))
                          }
                          onBlur={(event) => commit(rubric.id, student.id, event.target.value)}
                          className="h-8 w-16 text-center text-sm"
                          aria-label={`${rubric.name} — ${student.name}`}
                        />
                      </td>
                    );
                  })}
                  {canEdit && (
                    <td className="px-2 py-1">
                      <Button
                        size="icon"
                        variant="ghost"
                        className="size-7"
                        disabled={pending}
                        onClick={() =>
                          start(async () => {
                            toastResult(await deleteRubric(rubric.id), 'Statement removed.');
                            router.refresh();
                          })
                        }
                        aria-label={`Remove “${rubric.name}”`}
                      >
                        {pending ? (
                          <Loader2 className="size-3.5 animate-spin" aria-hidden />
                        ) : (
                          <Trash2 className="size-3.5" aria-hidden />
                        )}
                      </Button>
                    </td>
                  )}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
