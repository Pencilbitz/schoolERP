'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { BookOpen, Loader2, Save, Search, UserCheck, Users } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { setElectiveRoll } from '@/features/academics/elective-actions';
import type {
  ElectiveAllocation,
  ElectiveStudent,
} from '@/features/academic-setup/constants';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { ClassRow } from '@/types/database';
import { Figure, Tickable } from './shared';

/**
 * Who takes each optional subject, class by class.
 *
 * ── The gap this closes ───────────────────────────────────────────────────
 * `class_subjects.is_elective` has said "this subject is optional for this
 * class" since 0015, and nothing anywhere said WHICH children take it. So an
 * elective could not be marked or printed correctly: the marks grid offered a
 * column to all forty, and a mark keyed for one of the twenty-eight who do not
 * take it would have printed on their card.
 *
 * ── Why it is a tab here and not its own screen ───────────────────────────
 * It was its own screen, and it was the third stop in a three-stop errand:
 * create the subject, mark it optional against a class, then go somewhere else
 * to say who takes it. A school that did the first two and not the third had
 * no signal that anything was outstanding — the subject looked configured from
 * every angle. Sitting one tab away from the switch that made it optional, with
 * a roll count on every row, is what makes the third stop visible.
 *
 * ── Why a roll is saved whole, and unticking ends rather than deletes ─────
 * "These twelve take Sanskrit" is one decision, so the set is posted at once
 * and a save is idempotent. Unticking ENDS an enrolment: a child who took
 * Sanskrit until December took it, their marks for that term are real, and
 * "was this child taking Sanskrit in September" is a question a report card
 * actually asks.
 */
export function ElectivesBoard({
  allocations,
  students,
  classes,
  canEdit,
  onGoToMapping,
}: {
  allocations: ElectiveAllocation[];
  students: ElectiveStudent[];
  classes: ClassRow[];
  canEdit: boolean;
  onGoToMapping: () => void;
}) {
  /* Only classes that actually have an optional subject. A rail of thirteen
     names, eleven of which lead to an empty panel, is a rail that has to be
     read twice to find the two that mean anything. */
  const withElectives = useMemo(() => {
    const held = new Set(allocations.map((row) => row.classId));
    return classes.filter((cls) => held.has(cls.id));
  }, [allocations, classes]);

  const [classId, setClassId] = useState(withElectives[0]?.id ?? '');

  const countByClass = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of allocations) {
      counts.set(row.classId, (counts.get(row.classId) ?? 0) + 1);
    }
    return counts;
  }, [allocations]);

  const mine = useMemo(
    () => allocations.filter((row) => row.classId === classId),
    [allocations, classId],
  );

  const roll = useMemo(
    () => students.filter((student) => student.classId === classId),
    [students, classId],
  );

  const emptyRolls = mine.filter((row) => row.enrolled.length === 0).length;
  const currentClass = classes.find((cls) => cls.id === classId);

  if (allocations.length === 0) {
    return (
      <section className="surface-card overflow-hidden">
        <EmptyState
          icon={BookOpen}
          title="No optional subjects anywhere"
          description="Every subject mapped to a class is studied by the whole class. Mark a subject as optional on the Class mapping tab, and its student list appears here."
          action={
            canEdit ? (
              <Button onClick={onGoToMapping}>Class mapping</Button>
            ) : undefined
          }
          className="border-0 bg-transparent"
        />
      </section>
    );
  }

  return (
    <div className="space-y-5">
      <section className="surface-card overflow-hidden">
        <div className="border-b border-border px-4 py-3 sm:px-5">
          <p className="text-sm font-semibold">Classes with optional subjects</p>
          <p className="text-xs text-muted-foreground">
            Only classes carrying an optional subject appear. The number is how many they carry.
          </p>
        </div>

        <div className="flex flex-wrap gap-2 px-4 py-3 sm:px-5">
          {withElectives.map((cls) => {
            const on = cls.id === classId;
            return (
              <button
                key={cls.id}
                type="button"
                onClick={() => setClassId(cls.id)}
                aria-pressed={on}
                className={cn(
                  'flex cursor-pointer items-center gap-2 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors',
                  on
                    ? 'border-primary bg-primary-subtle text-primary-subtle-foreground'
                    : 'border-border text-muted-foreground hover:border-primary/40 hover:text-foreground',
                )}
              >
                {cls.name}
                <span
                  className={cn(
                    'rounded-full px-1.5 text-xs tabular-nums',
                    on ? 'bg-card/70' : 'bg-muted',
                  )}
                >
                  {countByClass.get(cls.id) ?? 0}
                </span>
              </button>
            );
          })}
        </div>
      </section>

      <div className="grid gap-3 sm:grid-cols-3 2xl:grid-fill-3">
        <Figure
          icon={BookOpen}
          tone="primary"
          value={mine.length}
          label={mine.length === 1 ? 'optional subject' : 'optional subjects'}
          hint={currentClass ? `offered to ${currentClass.name}` : ''}
        />
        <Figure
          icon={Users}
          tone="neutral"
          value={roll.length}
          label="children on the roll"
          hint="active students of this class"
        />
        <Figure
          icon={UserCheck}
          tone={emptyRolls > 0 ? 'destructive' : 'success'}
          value={emptyRolls}
          label="with nobody chosen"
          hint={
            emptyRolls > 0
              ? 'these cannot be marked or printed'
              : 'every optional subject has a roll'
          }
        />
      </div>

      {mine.map((allocation) => (
        <SubjectRoll
          key={allocation.classSubjectId}
          allocation={allocation}
          students={roll}
          canEdit={canEdit}
        />
      ))}

      {roll.length === 0 && (
        <section className="surface-card overflow-hidden">
          <EmptyState
            icon={Users}
            title={`${currentClass?.name ?? 'This class'} has no active students`}
            description="An optional subject needs students to offer it to. Admit or promote students into this class first."
            action={
              <Button asChild variant="outline">
                <Link href="/students">Students</Link>
              </Button>
            }
            className="border-0 bg-transparent"
          />
        </section>
      )}
    </div>
  );
}

/** One optional subject's roll. */
function SubjectRoll({
  allocation,
  students,
  canEdit,
}: {
  allocation: ElectiveAllocation;
  students: ElectiveStudent[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const [query, setQuery] = useState('');

  /**
   * The picked set, seeded from the server and then owned here.
   *
   * Keyed on what the server last sent, the same way the sequence draft on the
   * mapping tab is: after a save the refresh takes seconds, and a set cleared
   * on success would show the OLD roll for all of them — every tick the person
   * just made appearing to undo itself.
   */
  const savedKey = allocation.enrolled.join(',');
  const [draft, setDraft] = useState<{ key: string; ids: string[] } | null>(null);
  const picked = useMemo(
    () => new Set(draft && draft.key === savedKey ? draft.ids : allocation.enrolled),
    [draft, savedKey, allocation.enrolled],
  );

  /* An allocation made for one section is offered to that section only. */
  const roll = useMemo(
    () =>
      allocation.sectionId
        ? students.filter((student) => student.sectionId === allocation.sectionId)
        : students,
    [students, allocation.sectionId],
  );

  const visible = useMemo(() => {
    const needle = query.trim().toLowerCase();
    if (!needle) return roll;
    return roll.filter(
      (student) =>
        student.name.toLowerCase().includes(needle) ||
        (student.admissionNo ?? '').toLowerCase().includes(needle) ||
        String(student.rollNo ?? '').includes(needle),
    );
  }, [roll, query]);

  const changed =
    picked.size !== allocation.enrolled.length ||
    allocation.enrolled.some((id) => !picked.has(id));

  const commit = (ids: string[]) => setDraft({ key: savedKey, ids });

  const toggle = (id: string) =>
    commit(picked.has(id) ? [...picked].filter((value) => value !== id) : [...picked, id]);

  const save = () =>
    start(async () => {
      const done = toastResult(
        await setElectiveRoll({
          class_subject_id: allocation.classSubjectId,
          student_ids: [...picked],
        }),
        `${allocation.subjectName}: ${picked.size} child${picked.size === 1 ? '' : 'ren'} on the roll.`,
      );
      /* The draft is NOT cleared — it retires on its own when the refresh lands
         and `savedKey` becomes the set it was describing. */
      if (done) router.refresh();
    });

  return (
    <section className="surface-card overflow-hidden">
      <div
        className="h-[3px] w-full bg-gradient-to-r from-primary via-primary/60 to-primary/5"
        aria-hidden
      />

      <div className="flex flex-wrap items-center gap-x-4 gap-y-3 bg-gradient-to-br from-primary-subtle/50 to-transparent px-4 py-3.5 sm:px-5">
        <div className="min-w-0">
          <p className="flex items-center gap-2 text-sm font-semibold">
            {allocation.subjectName}
            <Badge variant="outline">Optional</Badge>
            {allocation.enrolled.length === 0 && !changed && (
              <Badge variant="destructive">Nobody chosen</Badge>
            )}
          </p>
          <p className="text-xs text-muted-foreground">
            {allocation.sectionName ? `Section ${allocation.sectionName}` : 'Whole class'} ·{' '}
            {picked.size} of {roll.length} taking it
            {allocation.subjectCode ? ` · ${allocation.subjectCode}` : ''}
          </p>
        </div>

        {canEdit && (
          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Button
              variant="ghost"
              size="sm"
              disabled={pending || roll.length === 0}
              onClick={() => commit(roll.map((student) => student.id))}
            >
              Everyone
            </Button>
            <Button
              variant="ghost"
              size="sm"
              disabled={pending || picked.size === 0}
              onClick={() => commit([])}
            >
              Nobody
            </Button>
            <Button size="sm" disabled={pending || !changed} onClick={save}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Save className="size-4" aria-hidden />
              )}
              Save roll
            </Button>
          </div>
        )}
      </div>

      {roll.length === 0 ? (
        <p className="px-4 py-6 text-sm text-muted-foreground sm:px-5">
          Nobody is on this roll — this{' '}
          {allocation.sectionName ? 'section' : 'class'} has no active students.
        </p>
      ) : (
        <>
          <div className="border-y border-border bg-surface/40 px-4 py-3 sm:px-5">
            <div className="relative w-full max-w-xs">
              <Search
                className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Find a child"
                aria-label={`Find a child on the ${allocation.subjectName} roll`}
                className="h-9 pl-9"
              />
            </div>
          </div>

          <ul className="grid gap-1 p-3 sm:grid-cols-2 lg:grid-cols-3">
            {visible.map((student) => (
              <li key={student.id}>
                {/* `Tickable`, not a `<label>` around a Radix `Checkbox`: the
                    checkbox renders a button, a label forwards activation to
                    the control it wraps, and the two loop until the main thread
                    stops answering. The page paints and then everything on it
                    freezes, which reads as a dead server. */}
                <Tickable
                  on={picked.has(student.id)}
                  disabled={!canEdit || pending}
                  onToggle={() => toggle(student.id)}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{student.name}</span>
                    <span className="block truncate text-xs text-muted-foreground">
                      {[student.rollNo, student.admissionNo].filter(Boolean).join(' · ') ||
                        'No roll number'}
                    </span>
                  </span>
                </Tickable>
              </li>
            ))}

            {visible.length === 0 && (
              <li className="col-span-full px-2 py-6 text-center text-sm text-muted-foreground">
                No child matches “{query}”.
              </li>
            )}
          </ul>
        </>
      )}
    </section>
  );
}
