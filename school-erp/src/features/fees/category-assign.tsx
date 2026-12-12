'use client';

import { IndianRupee, Loader2, TriangleAlert, UserCog } from '@/components/icon-set';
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
import { assignFeeCategory } from '@/features/fees/actions';
import { ReallocationDialog } from '@/features/fees/reallocation-dialog';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

export interface AssignableStudent {
  id: string;
  name: string;
  admissionNo: string | null;
  categoryId: string | null;
  categoryName: string | null;
  /** True when the class this student sits in has no structure for their category. */
  unpriced: boolean;
  /**
   * Live receipts less approved refunds — what the school is holding for them.
   *
   * The whole reason this screen has two paths. Zero means the category is
   * still a setting and moving them is a column write; anything above zero
   * means it is a record, and the money has to be re-attached to whatever the
   * new price list charges before the move can happen (0274).
   */
  collected: number;
}

export interface CategoryOption {
  id: string;
  name: string;
  isRte: boolean;
  /**
   * Whether the class being looked at has a fee structure for this category.
   *
   * Shown because the two halves of this decision live on different screens:
   * moving forty children into a category nobody has priced charges them
   * nothing, and every screen downstream then reports that they owe nothing.
   */
  priced: boolean;
}

/** The sentinel for "take them out of every category". */
const NONE = '__none__';

/**
 * Which price list each child is charged from.
 *
 * ── Why a roll rather than a field on a form ────────────────────────────────
 * The category was already editable — one student at a time, halfway down the
 * student edit form, between the guardian's occupation and the transport route.
 * Nobody allocates a school that way, so nobody did: the field stayed empty and
 * every fee screen reported zero, which is indistinguishable from a school that
 * has collected everything.
 *
 * A school thinks about this in one sentence — "everyone is General except the
 * four staff wards and the RTE children" — so the screen is that sentence:
 * select all, apply, untick four, apply again.
 *
 * ── Why the current category is on the row, not in the picker ───────────────
 * Setting a category is not filling in a blank. Most rows already have one, and
 * a bulk apply that silently moved a Staff Ward child onto General would change
 * what that family is billed with nothing on screen to say it had happened. So
 * the row shows where the student is now, and the count under the button says
 * how many of the selected are actually about to move.
 */
export function CategoryAssign({
  students,
  categories,
  canEdit,
}: {
  students: AssignableStudent[];
  categories: CategoryOption[];
  canEdit: boolean;
}) {
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [choice, setChoice] = useState('');
  const [pending, startTransition] = useTransition();
  /**
   * The students whose move needs a preview, in the order they were selected.
   *
   * A queue rather than one dialog per row, because a bulk apply that touched
   * four children who have paid has four decisions in it and each one is a
   * different table. They are shown one after another, and cancelling one
   * leaves that child where they are without abandoning the rest.
   */
  const [queue, setQueue] = useState<string[]>([]);

  const unallocated = useMemo(
    () => students.filter((student) => !student.categoryId),
    [students],
  );

  const targetId = choice === '' ? undefined : choice === NONE ? null : choice;
  const chosen = targetId ? (categories.find((row) => row.id === targetId) ?? null) : null;

  // What the button is actually about to change. A student already sitting in
  // the chosen category is not a change, and saying "Apply to 40" when 36 of
  // them are already there invites somebody to believe they did more than they
  // did.
  const moving = useMemo(() => {
    if (targetId === undefined) return [];
    return students.filter(
      (student) => selected.has(student.id) && student.categoryId !== targetId,
    );
  }, [students, selected, targetId]);

  /**
   * The two halves of an Apply.
   *
   * A child nobody has paid for is a setting and moves in one write. A child
   * with money against them is a re-pricing of a year that has been partly paid
   * for, and every rupee has to be re-attached to the new price list — which is
   * a decision, with a table under it, taken one child at a time.
   */
  const free = useMemo(() => moving.filter((student) => student.collected <= 0), [moving]);
  const paid = useMemo(() => moving.filter((student) => student.collected > 0), [moving]);

  function toggle(id: string) {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function apply() {
    if (targetId === undefined || moving.length === 0) return;

    // Nobody has paid: nothing to reallocate, and the bulk write is the whole
    // act. This is April, and it must stay one click.
    if (free.length === 0) {
      setQueue(paid.map((student) => student.id));
      return;
    }

    startTransition(async () => {
      const result = await assignFeeCategory({
        student_ids: free.map((student) => student.id),
        category_id: targetId,
      });
      const data = toastResult(
        result,
        targetId === null
          ? `Category removed from ${free.length} student${free.length === 1 ? '' : 's'}.`
          : `${free.length} student${free.length === 1 ? '' : 's'} moved.`,
      );
      if (data) {
        setSelected(new Set());
        setChoice('');
        // And now the ones the money makes a decision. Queued after the plain
        // ones so the easy majority is already done when the first table opens.
        setQueue(paid.map((student) => student.id));
      }
    });
  }

  /** Off the queue either way — confirmed or left where they were. */
  function advance() {
    setQueue((current) => current.slice(1));
  }

  const allSelected = students.length > 0 && selected.size === students.length;
  const someSelected = selected.size > 0 && !allSelected;

  return (
    <div className="space-y-3">
      {canEdit && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-surface p-3">
          <span className="text-sm font-medium">
            {selected.size === 0
              ? 'Nobody selected'
              : `${selected.size} selected`}
          </span>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => setSelected(new Set(students.map((student) => student.id)))}
          >
            Select all
          </Button>

          {/* The single most useful selection on a school that has never done
              this: the children no structure currently reaches. */}
          {unallocated.length > 0 && (
            <Button
              type="button"
              variant="ghost"
              size="sm"
              onClick={() => setSelected(new Set(unallocated.map((student) => student.id)))}
            >
              Select unallocated ({unallocated.length})
            </Button>
          )}

          {selected.size > 0 && (
            <Button type="button" variant="ghost" size="sm" onClick={() => setSelected(new Set())}>
              Clear
            </Button>
          )}

          <div className="ml-auto flex flex-wrap items-center gap-2">
            <Select value={choice} onValueChange={setChoice}>
              <SelectTrigger className="w-56" aria-label="Fee category">
                <SelectValue placeholder="Move them to…" />
              </SelectTrigger>
              <SelectContent>
                {categories.map((category) => (
                  <SelectItem key={category.id} value={category.id}>
                    {category.name}
                    {category.isRte && ' · RTE'}
                    {!category.priced && ' · not priced for this class'}
                  </SelectItem>
                ))}
                {/* Removal is an ordinary option rather than a second control:
                    correcting a wrong allocation is the same act as making
                    one. */}
                <SelectItem value={NONE}>No category</SelectItem>
              </SelectContent>
            </Select>

            <Button
              type="button"
              onClick={apply}
              disabled={pending || targetId === undefined || moving.length === 0}
            >
              {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              {targetId !== undefined && selected.size > 0 && moving.length === 0
                ? 'Already there'
                : `Apply${moving.length > 0 ? ` to ${moving.length}` : ''}`}
            </Button>
          </div>
        </div>
      )}

      {/* What Apply is actually about to do, when the two paths differ. Said
          before it is pressed, because "and four of them will each ask you a
          question" is not something to discover halfway through. */}
      {canEdit && targetId !== undefined && paid.length > 0 && (
        <p className="flex items-start gap-2 rounded-md border border-border bg-surface p-3 text-sm text-muted-foreground">
          <IndianRupee className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span>
            {paid.length === 1 ? 'One of the students has' : `${paid.length} of the students have`}{' '}
            already paid
            {free.length > 0
              ? `, so ${free.length === 1 ? 'the other moves' : `the other ${free.length} move`} straight away and ${paid.length === 1 ? 'that one is' : 'those are'} shown one at a time`
              : ', so each is shown one at a time'}
            . You will see what happens to their money before anything changes.
          </span>
        </p>
      )}

      {/* Said at the moment it matters — after the category is chosen and
          before Apply is pressed — rather than as a standing note nobody
          reads. */}
      {canEdit && chosen && !chosen.priced && (
        <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle p-3 text-sm text-warning-strong">
          <TriangleAlert className="mt-0.5 size-4 shrink-0 text-warning-strong" aria-hidden />
          <span>
            This class has no fee structure for <strong>{chosen.name}</strong>. Students moved
            into it will be charged nothing until one is priced — which reads as “owes nothing”
            on every fee screen.
          </span>
        </p>
      )}

      <div className="overflow-hidden rounded-md border border-border">
        <table className="w-full text-sm">
          <thead className="border-b border-border bg-surface">
            <tr className="text-left [&>th]:px-4 [&>th]:py-2.5 [&>th]:text-[0.65rem] [&>th]:font-semibold [&>th]:tracking-[0.1em] [&>th]:text-surface-foreground [&>th]:uppercase">
              {canEdit && (
                <th className="w-10">
                  <Checkbox
                    checked={allSelected ? true : someSelected ? 'indeterminate' : false}
                    onCheckedChange={(value) =>
                      setSelected(
                        value === true ? new Set(students.map((student) => student.id)) : new Set(),
                      )
                    }
                    aria-label="Select every student in this class"
                  />
                </th>
              )}
              <th>Student</th>
              <th>Fee category</th>
              <th>Collected</th>
              <th>Priced</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {students.map((student) => {
              const checked = selected.has(student.id);
              return (
                <tr
                  key={student.id}
                  className={cn(canEdit && 'cursor-pointer', checked && 'bg-accent/40')}
                  onClick={canEdit ? () => toggle(student.id) : undefined}
                >
                  {/* The checkbox stops its own click. Without that it also
                      reaches the row handler above and the two toggles cancel
                      each other out. */}
                  {canEdit && (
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
                      <span>{student.categoryName}</span>
                    ) : (
                      <span className="text-warning-strong">Not allocated</span>
                    )}
                  </td>
                  {/* The column that decides which path an Apply takes for this
                      row, so it is on the row rather than in a tooltip. */}
                  <td className="px-4 py-3 tabular-nums">
                    {student.collected > 0 ? (
                      <span className="font-medium">{formatCurrency(student.collected)}</span>
                    ) : (
                      <span className="text-muted-foreground">Nothing yet</span>
                    )}
                  </td>
                  <td className="px-4 py-3 text-muted-foreground">
                    {student.unpriced ? (
                      <span className="text-warning-strong">No structure reaches them</span>
                    ) : (
                      'Yes'
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {!canEdit && (
        <p className="flex items-center gap-2 text-xs text-muted-foreground">
          <UserCog className="size-3.5" aria-hidden />
          You can see how students are allocated but not change it.
        </p>
      )}

      {/* Keyed on the child it is about, so the next one in the queue opens as
          a fresh dialog rather than one still holding the last table. */}
      <ReallocationDialog
        key={queue[0] ?? 'idle'}
        studentId={queue[0] ?? null}
        categoryId={targetId ?? null}
        categoryName={chosen?.name ?? null}
        onDone={advance}
        onCancel={advance}
      />
    </div>
  );
}
