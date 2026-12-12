'use client';

import { Check, Lock } from '@/components/icon-set';
import { useMemo } from 'react';

import { cn } from '@/lib/utils';
import { formatDate } from '@/lib/format';

import type { FineClaim, FineClass, FineSchedule } from './fine-data';

/**
 * Where a fine lands, as a grid.
 *
 * ── Why a grid and not an accordion ────────────────────────────────────────
 * The question is two-dimensional — which instalments, of which classes — and
 * every list-shaped answer to it hides one axis. An accordion of instalments
 * with a class list inside each shows you one instalment at a time, so "have I
 * covered Class VIII everywhere?" takes twelve clicks and a memory. A school
 * mapping a late fee is doing exactly that check, repeatedly, and getting it
 * wrong means a class is quietly never fined.
 *
 * Ruled, dense, one plan per sheet: instalments down the side because they are
 * the thing with dates, classes across the top because there are more of them
 * and the eye scans a row faster than a column.
 *
 * ── Why claimed cells are shown rather than hidden ─────────────────────────
 * A line can carry only one fine (0178). A cell already held by another rule is
 * drawn locked and names its holder on hover, because "not available" and "not
 * ticked" look identical when the unavailable one is simply absent — and a
 * school that cannot see WHY would tick it again and meet a save error.
 */

export interface FineMapValue {
  /** classId → the instalments named within it. Empty is the whole class. */
  [classId: string]: string[];
}

export function FineMap({
  mode,
  classes,
  schedules,
  claims,
  value,
  onChange,
  disabled,
}: {
  mode: 'installment' | 'class';
  classes: FineClass[];
  schedules: FineSchedule[];
  claims: FineClaim[];
  value: FineMapValue;
  onChange: (next: FineMapValue) => void;
  disabled?: boolean;
}) {
  const className = useMemo(
    () => new Map(classes.map((row) => [row.id, row.name])),
    [classes],
  );

  /** Who holds one cell, if anybody — keyed the way the grid asks for it. */
  const heldBy = useMemo(() => {
    const map = new Map<string, string>();
    for (const claim of claims) {
      map.set(`${claim.classId}:${claim.installmentId ?? 'class'}`, claim.fineName);
    }
    return map;
  }, [claims]);

  const holder = (classId: string, installmentId: string | null) =>
    heldBy.get(`${classId}:${installmentId ?? 'class'}`) ?? null;

  const ticked = (classId: string, installmentId: string) =>
    (value[classId] ?? []).includes(installmentId);

  function toggleCell(classId: string, installmentId: string) {
    if (disabled || holder(classId, installmentId)) return;
    const current = value[classId] ?? [];
    const next = current.includes(installmentId)
      ? current.filter((id) => id !== installmentId)
      : [...current, installmentId];

    const updated = { ...value };
    // A class with nothing left ticked is not a class this rule reaches, and
    // leaving an empty array behind would write a whole-class target the school
    // never asked for.
    if (next.length === 0) delete updated[classId];
    else updated[classId] = next;
    onChange(updated);
  }

  function toggleWholeClass(classId: string) {
    if (disabled || holder(classId, null)) return;
    const updated = { ...value };
    if (classId in updated) delete updated[classId];
    else updated[classId] = [];
    onChange(updated);
  }

  /** Every free cell in one instalment's row, on or off together. */
  function toggleRow(schedule: FineSchedule, installmentId: string) {
    if (disabled) return;
    const free = schedule.classIds.filter((classId) => !holder(classId, installmentId));
    const allOn = free.every((classId) => ticked(classId, installmentId));

    const updated = { ...value };
    for (const classId of free) {
      const current = updated[classId] ?? [];
      const next = allOn
        ? current.filter((id) => id !== installmentId)
        : current.includes(installmentId)
          ? current
          : [...current, installmentId];
      if (next.length === 0) delete updated[classId];
      else updated[classId] = next;
    }
    onChange(updated);
  }

  /** Every free cell in one class's column, on or off together. */
  function toggleColumn(schedule: FineSchedule, classId: string) {
    if (disabled) return;
    const free = schedule.instalments
      .filter((inst) => !holder(classId, inst.id))
      .map((inst) => inst.id);
    if (free.length === 0) return;

    const current = value[classId] ?? [];
    const allOn = free.every((id) => current.includes(id));
    const next = allOn
      ? current.filter((id) => !free.includes(id))
      : [...new Set([...current, ...free])];

    const updated = { ...value };
    if (next.length === 0) delete updated[classId];
    else updated[classId] = next;
    onChange(updated);
  }

  /* ---- Whole classes ----------------------------------------------------- */

  if (mode === 'class') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1.5">
          {classes.map((klass) => {
            const held = holder(klass.id, null);
            const on = klass.id in value;
            return (
              <button
                key={klass.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                disabled={disabled || Boolean(held)}
                onClick={() => toggleWholeClass(klass.id)}
                title={held ? `Held by ${held}` : undefined}
                className={cn(
                  'inline-flex items-center gap-1.5 rounded-md border px-3 py-1.5 text-sm font-medium transition-colors',
                  'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                  held
                    ? 'cursor-not-allowed border-dashed border-border bg-muted text-muted-foreground/70'
                    : on
                      ? 'border-primary bg-primary text-primary-foreground'
                      : 'border-border hover:bg-accent',
                )}
              >
                {held ? (
                  <Lock className="size-3.5" aria-hidden />
                ) : (
                  on && <Check className="size-3.5" aria-hidden />
                )}
                {klass.name}
              </button>
            );
          })}
        </div>

        <p className="text-xs leading-relaxed text-muted-foreground">
          A whole class means every instalment it is billed on, however the plan changes later.
          Classes shown locked are already carried by another rule — a line can only hold one
          fine.
        </p>
      </div>
    );
  }

  /* ---- Named instalments -------------------------------------------------- */

  const usable = schedules.filter(
    (schedule) => schedule.instalments.length > 0 && schedule.classIds.length > 0,
  );

  if (usable.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-border px-4 py-6 text-center text-sm text-muted-foreground">
        No billing plan in this session is mapped to a class yet, so there are no instalments to
        fine. Map a plan to its classes under Fee schedules first.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {usable.map((schedule) => {
        const held = schedule.classIds.reduce(
          (sum, classId) =>
            sum + schedule.instalments.filter((inst) => ticked(classId, inst.id)).length,
          0,
        );
        const total = schedule.classIds.length * schedule.instalments.length;

        return (
          <div key={schedule.id} className="overflow-hidden rounded-md border border-border">
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-border bg-surface px-4 py-2">
              <p className="text-[0.7rem] font-semibold tracking-[0.1em] text-surface-foreground uppercase">
                {schedule.name}
              </p>
              <p className="text-xs text-muted-foreground tabular-nums">
                {held} of {total} lines
              </p>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className="sticky left-0 z-10 bg-card px-4 py-2 text-left text-xs font-medium text-muted-foreground">
                      Instalment
                    </th>
                    {schedule.classIds.map((classId) => (
                      <th key={classId} className="px-1 py-2 text-center">
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => toggleColumn(schedule, classId)}
                          className="rounded-sm px-1.5 py-0.5 text-xs font-semibold hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed"
                          title={`Every instalment of ${className.get(classId) ?? 'this class'}`}
                        >
                          {className.get(classId) ?? '—'}
                        </button>
                      </th>
                    ))}
                  </tr>
                </thead>

                <tbody className="divide-y divide-border">
                  {schedule.instalments.map((inst) => (
                    <tr key={inst.id}>
                      <th
                        scope="row"
                        className="sticky left-0 z-10 bg-card px-4 py-1.5 text-left font-normal"
                      >
                        <button
                          type="button"
                          disabled={disabled}
                          onClick={() => toggleRow(schedule, inst.id)}
                          className="rounded-sm text-left hover:text-primary-strong focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed"
                          title="Every class on this line"
                        >
                          <span className="block text-sm font-medium">{inst.name}</span>
                          <span className="block text-xs text-muted-foreground">
                            {/* The date is the whole reason a fine exists, so it
                                belongs beside the line rather than a click away. */}
                            {inst.dueOn ? `due ${formatDate(inst.dueOn)}` : 'no due date'}
                          </span>
                        </button>
                      </th>

                      {schedule.classIds.map((classId) => {
                        const owner = holder(classId, inst.id);
                        const on = ticked(classId, inst.id);
                        return (
                          <td key={classId} className="px-1 py-1.5 text-center">
                            <button
                              type="button"
                              role="checkbox"
                              aria-checked={on}
                              aria-label={`${inst.name}, ${className.get(classId) ?? 'class'}`}
                              disabled={disabled || Boolean(owner)}
                              onClick={() => toggleCell(classId, inst.id)}
                              title={owner ? `Held by ${owner}` : undefined}
                              className={cn(
                                'inline-flex size-6 items-center justify-center rounded-sm border transition-colors',
                                'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                                owner
                                  ? 'cursor-not-allowed border-dashed border-border bg-muted text-muted-foreground/60'
                                  : on
                                    ? 'border-primary bg-primary text-primary-foreground'
                                    : 'border-border hover:border-primary/50 hover:bg-accent',
                              )}
                            >
                              {owner ? (
                                <Lock className="size-3" aria-hidden />
                              ) : (
                                on && <Check className="size-3.5" aria-hidden />
                              )}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        );
      })}

      <p className="text-xs leading-relaxed text-muted-foreground">
        Click an instalment name to take its whole row, or a class name to take its
        whole column. A locked cell is already carried by another rule. A line
        can hold only one fine, so a family is never told two penalties for
        one late payment.
      </p>
    </div>
  );
}
