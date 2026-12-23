'use client';

import { Loader2, TriangleAlert, UserCog } from '@/components/icon-set';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { setOptionalFeeTakeUp } from '@/features/fees/actions';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export interface OptionalFeeStudent {
  id: string;
  name: string;
  admissionNo: string | null;
  categoryId: string | null;
  categoryName: string | null;
  /** Currently taking the head, in this session. */
  taking: boolean;
  /** The day they started, when they are taking it. */
  since: string | null;
  /**
   * True when the head names fee categories and this student's is not one of
   * them — so ticking them changes nothing about the bill.
   */
  outOfReach: boolean;
}

export interface RollCategory {
  id: string;
  name: string;
}

const ALL = '__all__';
const NONE = '__none__';

/**
 * Who is taking an optional head.
 *
 * ── Why this screen exists ─────────────────────────────────────────────────
 * `nature = 'optional'` means the head is charged only to a family who took it
 * up. Outside transport nothing could record that anybody had, so an optional
 * head was priced into a structure and billed to nobody — silently, and
 * indistinguishably from a school that had collected it all.
 *
 * ── Why it is a roll, and why it filters by category ───────────────────────
 * A school does not decide this child by child. It decides it in one sentence
 * — "every General child in Grade 5 is in the club, the RTE children are not" —
 * so the screen is that sentence: filter to a category, select all, take up.
 * The category filter is the point rather than a convenience, because the fee
 * category is what a school's exemptions are actually written against.
 *
 * ── Why the current state is on the row, not in a picker ───────────────────
 * Same reason as the category roll. Most rows already have an answer, and a
 * bulk apply that silently added a head to forty bills with nothing on screen
 * to say so is how a family finds a charge nobody can explain. The row says
 * where the student is now, and each button counts only what it would change.
 */
export function OptionalFeeRoll({
  headName,
  feeTypeId,
  sessionId,
  students,
  categories,
  canEdit,
}: {
  headName: string;
  feeTypeId: string;
  sessionId: string;
  students: OptionalFeeStudent[];
  categories: RollCategory[];
  canEdit: boolean;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [filter, setFilter] = useState<string>(ALL);
  const [pending, startTransition] = useTransition();

  const shown = useMemo(() => {
    if (filter === ALL) return students;
    if (filter === NONE) return students.filter((student) => !student.categoryId);
    return students.filter((student) => student.categoryId === filter);
  }, [students, filter]);

  // Only what is on screen can be acted on. A filter that hides a row but still
  // submits it is how somebody charges a category they had just excluded.
  const visibleSelected = useMemo(
    () => shown.filter((student) => selected.has(student.id)),
    [shown, selected],
  );

  const joining = visibleSelected.filter((student) => !student.taking);
  const leaving = visibleSelected.filter((student) => student.taking);
  const blocked = joining.filter((student) => student.outOfReach);

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function apply(takingUp: boolean) {
    const batch = takingUp ? joining : leaving;
    if (batch.length === 0) return;

    startTransition(async () => {
      const result = await setOptionalFeeTakeUp({
        fee_type_id: feeTypeId,
        academic_session_id: sessionId,
        student_ids: batch.map((student) => student.id),
        taking_up: takingUp,
      });

      const data = toastResult(
        result,
        takingUp
          ? `${batch.length} student${batch.length === 1 ? '' : 's'} now taking ${headName}.`
          : `${batch.length} student${batch.length === 1 ? '' : 's'} taken off ${headName}.`,
      );
      if (data) setSelected(new Set());
    });
  }

  const allShownSelected = shown.length > 0 && visibleSelected.length === shown.length;
  const someShownSelected = visibleSelected.length > 0 && !allShownSelected;
  const notTaking = shown.filter((student) => !student.taking);

  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface p-3">
          <span className="text-sm font-medium">
            {visibleSelected.length === 0 ? 'Nobody selected' : `${visibleSelected.length} selected`}
          </span>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelected(new Set(shown.map((student) => student.id)))}
          >
            Select all
          </Button>

          {/* The selection a school actually reaches for: everyone the head is
              not yet charged to, inside the category they just filtered to. */}
          {notTaking.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelected(new Set(notTaking.map((student) => student.id)))}
            >
              Select not taking ({notTaking.length})
            </Button>
          )}

          {visibleSelected.length > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Select value={filter} onValueChange={setFilter}>
              <SelectTrigger className="w-52" aria-label="Filter by fee category">
                <SelectValue placeholder="Every category" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Every category</SelectItem>
                {categories.map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name}
                  </SelectItem>
                ))}
                <SelectItem value={NONE}>No category</SelectItem>
              </SelectContent>
            </Select>

            <Button
              type="button"
              variant="outline"
              onClick={() => apply(false)}
              disabled={pending || leaving.length === 0}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Take off{leaving.length > 0 ? ` ${leaving.length}` : ''}
            </Button>

            <Button
              type="button"
              onClick={() => apply(true)}
              disabled={pending || joining.length === 0}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {visibleSelected.length > 0 && joining.length === 0
                ? 'Already taking'
                : `Take up${joining.length > 0 ? ` for ${joining.length}` : ''}`}
            </Button>
          </div>
        </div>
      )}

      {/* Said after the selection is made and before Apply is pressed, which is
          the only moment it is the answer to a question somebody is asking. */}
      {canEdit && blocked.length > 0 && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm text-warning-strong">
          <TriangleAlert className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            <strong>{blocked.length}</strong> of the selected are in a fee category this head does
            not charge, so taking it up will not put it on their bill. Widen the head&rsquo;s
            categories first, or leave them out.
          </span>
        </p>
      )}

      <div className="overflow-x-auto rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              {canEdit && (
                <th className="w-10">
                  <Checkbox
                    checked={allShownSelected ? true : someShownSelected ? 'indeterminate' : false}
                    onCheckedChange={(value) =>
                      setSelected(
                        value === true ? new Set(shown.map((student) => student.id)) : new Set(),
                      )
                    }
                    aria-label="Select every student shown"
                  />
                </th>
              )}
              <th>Student</th>
              <th>Fee category</th>
              <th>{headName}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {shown.map((student) => {
              const checked = selected.has(student.id);
              return (
                <tr
                  key={student.id}
                  className={cn(canEdit && 'cursor-pointer', checked && 'bg-accent/40')}
                  onClick={canEdit ? () => toggle(student.id) : undefined}
                >
                  {canEdit && (
                    // The checkbox stops its own click, or it also reaches the
                    // row handler and the two toggles cancel out.
                    <td className="px-4 py-3" onClick={(event) => event.stopPropagation()}>
                      <Checkbox
                        checked={checked}
                        onCheckedChange={() => toggle(student.id)}
                        aria-label={`Select ${student.name}`}
                      />
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <p className="font-medium">{student.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {student.admissionNo ?? 'No admission number'}
                    </p>
                  </td>
                  <td className="px-4 py-3">
                    {student.categoryName ? (
                      <span className={cn(student.outOfReach && 'text-warning-strong')}>
                        {student.categoryName}
                        {student.outOfReach && ' · not charged this head'}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not allocated</span>
                    )}
                  </td>
                  <td className="px-4 py-3">
                    {student.taking ? (
                      <span className="font-medium text-success-strong">
                        Taking{student.since ? ` since ${student.since}` : ''}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not taking</span>
                    )}
                  </td>
                </tr>
              );
            })}

            {shown.length === 0 && (
              <tr>
                <td
                  colSpan={canEdit ? 4 : 3}
                  className="px-4 py-8 text-center text-sm text-muted-foreground"
                >
                  No student in this class sits in that fee category.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      {!canEdit && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <UserCog className="size-3.5" aria-hidden />
          You can see who is taking this head but not change it.
        </p>
      )}
    </div>
  );
}
