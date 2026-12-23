'use client';

import { Loader2, Search, Shield, UserMinus, UserPlus, Users, X } from '@/components/icon-set';
import { useRouter, useSearchParams } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { EmptyState } from '@/components/shared/states';
import { UrlPager } from '@/components/shared/url-pager';
import {
  assignScopeToHouse,
  assignStudentsToHouse,
  clearStudentsHouse,
} from '@/features/academic-setup/house-actions';
import type { AssignableStudent, StudentScope } from '@/features/academic-setup/house-queries';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { HouseRow } from '@/types/database';

interface AssignStudentsProps {
  house: HouseRow;
  members: number;
  byClass: { className: string; count: number }[];
  classes: string[];
  students: AssignableStudent[];
  total: number;
  page: number;
  size: number;
  scope: StudentScope;
  yearName: string | null;
  canAssign: boolean;
}

const SHOW_TABS = [
  { value: 'all', label: 'All students' },
  { value: 'unassigned', label: 'Without a house' },
  { value: 'member', label: 'In this house' },
] as const;

function readableOn(hex: string): string {
  const value = hex.replace('#', '');
  if (value.length !== 6) return '#ffffff';
  const channel = (from: number) => {
    const raw = parseInt(value.slice(from, from + 2), 16) / 255;
    return raw <= 0.03928 ? raw / 12.92 : ((raw + 0.055) / 1.055) ** 2.4;
  };
  const luminance = 0.2126 * channel(0) + 0.7152 * channel(2) + 0.0722 * channel(4);
  return luminance > 0.36 ? '#111827' : '#ffffff';
}

function fullName(student: AssignableStudent): string {
  return `${student.first_name} ${student.last_name ?? ''}`.trim();
}

export function AssignStudents({
  house,
  members,
  byClass,
  classes,
  students,
  total,
  page,
  size,
  scope,
  yearName,
  canAssign,
}: AssignStudentsProps) {
  const router = useRouter();
  const params = useSearchParams();
  const [pending, startTransition] = useTransition();

  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [draft, setDraft] = useState(scope.search);

  const ink = readableOn(house.color);
  const onPage = students.map((row) => row.id);
  const allTicked = onPage.length > 0 && onPage.every((id) => picked.has(id));

  /**
   * What the buttons act on is derived from what is ON SCREEN, not from every
   * box ever ticked.
   *
   * Selection is kept across pages so returning to page 1 does not lose the
   * work, but the intersection is taken here — ids the user cannot currently
   * see are not ids they are pressing the button about. Without it, narrowing
   * to a class that holds three of twelve ticked students would still move the
   * other nine, and they would never have appeared on screen. The whole-filter
   * button below is the deliberate way to act on rows you have not looked at,
   * and it says how many and asks first.
   *
   * Derived rather than reset in an effect: an effect clears AFTER a render, so
   * the count in the bulk bar is briefly the old one — and that stale number is
   * on a button that writes to student records.
   */
  const chosen = useMemo(
    () => students.filter((row) => picked.has(row.id)).map((row) => row.id),
    [students, picked],
  );
  const chosenMembers = students.filter(
    (row) => picked.has(row.id) && row.house_id === house.id,
  ).length;

  /** Filters live in the URL; this is the one place that writes them. */
  function setParam(patch: Record<string, string | null>) {
    const next = new URLSearchParams(params.toString());
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === '') next.delete(key);
      else next.set(key, value);
    }
    // Any filter change invalidates the page number — page 4 of "Grade 6"
    // is rarely page 4 of "all classes".
    if (!('page' in patch)) next.delete('page');
    router.push(`?${next.toString()}`);
  }

  function toggleAll(on: boolean) {
    setPicked((current) => {
      const next = new Set(current);
      for (const id of onPage) if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function toggleOne(id: string, on: boolean) {
    setPicked((current) => {
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function run(work: () => Promise<{ ok: boolean }>, done: string) {
    startTransition(async () => {
      const result = await work();
      toastResult(result as Parameters<typeof toastResult>[0], done);
      setPicked(new Set());
      router.refresh();
    });
  }

  const filtered = Boolean(scope.className || scope.search || scope.membership !== 'all');

  return (
    <div className="space-y-5">
      {/* ---- The house itself ------------------------------------------- */}
      <Card className="gap-0 overflow-hidden py-0">
        <div
          className="flex flex-wrap items-center justify-between gap-3 px-5 py-4"
          style={{ backgroundColor: house.color, color: ink }}
        >
          <div className="flex min-w-0 items-center gap-3">
            <span
              className="flex size-11 shrink-0 items-center justify-center rounded-lg text-sm font-bold ring-1 ring-inset"
              style={{ backgroundColor: `${ink}1f`, borderColor: ink, color: ink }}
            >
              {house.code ?? house.name.slice(0, 2).toUpperCase()}
            </span>
            <div className="min-w-0">
              <p className="truncate text-base font-semibold tracking-tight">{house.name}</p>
              <p className="truncate text-xs opacity-90">
                {members} student{members === 1 ? '' : 's'}
                {yearName && ` in ${yearName}`}
              </p>
            </div>
          </div>
        </div>

        {byClass.length > 0 && (
          <CardContent className="py-3">
            <p className="mb-2 text-xs font-medium text-muted-foreground">Members by class</p>
            <div className="flex flex-wrap gap-1.5">
              {byClass.map((row) => (
                <Badge key={row.className} variant="secondary" className="font-normal">
                  {row.className}
                  <span className="ml-1 font-semibold tabular-nums">{row.count}</span>
                </Badge>
              ))}
            </div>
          </CardContent>
        )}
      </Card>

      {!canAssign && (
        <p className="rounded-lg border border-border bg-surface/60 px-4 py-3 text-sm text-muted-foreground">
          You can see who is in this house, but changing it needs permission to edit students.
        </p>
      )}

      {/* ---- Filters ----------------------------------------------------- */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-1.5">
          {SHOW_TABS.map((tab) => (
            <Button
              key={tab.value}
              size="sm"
              variant={scope.membership === tab.value ? 'default' : 'outline'}
              onClick={() => setParam({ show: tab.value === 'all' ? null : tab.value })}
            >
              {tab.label}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-3">
          <div className="space-y-1.5">
            <Label htmlFor="house-class" className="text-xs text-muted-foreground">
              Class
            </Label>
            <Select
              value={scope.className || '__all__'}
              onValueChange={(value) => setParam({ class: value === '__all__' ? null : value })}
            >
              <SelectTrigger id="house-class" className="w-[13rem]">
                {/* Given the label rather than left to find it: Radix populates
                    `SelectValue` from the selected ITEM, and the items live in
                    `SelectContent`, which is not mounted until the select is
                    opened. The trigger renders empty until then — not always,
                    which is worse, because the screen looks right on the render
                    you happen to check. */}
                <SelectValue>{scope.className || 'All classes'}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="__all__">All classes</SelectItem>
                {classes.map((name) => (
                  <SelectItem key={name} value={name}>
                    {name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>

          <form
            className="flex-1 space-y-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              setParam({ q: draft.trim() || null });
            }}
          >
            <Label htmlFor="house-search" className="text-xs text-muted-foreground">
              Search
            </Label>
            <div className="relative">
              <Search
                className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                id="house-search"
                value={draft}
                onChange={(event) => setDraft(event.target.value)}
                placeholder="Name, admission number or guardian…"
                className="pl-8 pr-8"
              />
              {draft && (
                <button
                  type="button"
                  onClick={() => {
                    setDraft('');
                    setParam({ q: null });
                  }}
                  className="absolute right-2 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                  aria-label="Clear search"
                >
                  <X className="size-4" />
                </button>
              )}
            </div>
          </form>
        </div>
      </div>

      {/* ---- Bulk bar ---------------------------------------------------- */}
      {canAssign && (
        <div className="flex flex-wrap items-center gap-2 rounded-lg border border-border bg-surface/60 px-3 py-2.5">
          <span className="text-sm tabular-nums">
            <span className="font-semibold">{total}</span> match
            {filtered ? ' this filter' : ' in this year'}
            {chosen.length > 0 && (
              <>
                {' · '}
                <span className="font-semibold">{chosen.length}</span> ticked
              </>
            )}
          </span>

          <div className="ml-auto flex flex-wrap items-center gap-2">
            {pending && <Loader2 className="size-4 animate-spin text-muted-foreground" aria-hidden />}

            {chosen.length > 0 && (
              <>
                <Button
                  size="sm"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => assignStudentsToHouse(house.id, chosen),
                      `Moved into ${house.name}.`,
                    )
                  }
                >
                  <UserPlus className="size-4" aria-hidden />
                  Assign {chosen.length} to {house.name}
                </Button>
                {chosenMembers > 0 && (
                  <Button
                    size="sm"
                    variant="outline"
                    disabled={pending}
                    onClick={() =>
                      run(
                        () => clearStudentsHouse(chosen, house.id),
                        'Removed from their house.',
                      )
                    }
                  >
                    <UserMinus className="size-4" aria-hidden />
                    Remove {chosenMembers}
                  </Button>
                )}
              </>
            )}

            {/* The "whole class" and "everyone without a house" button.
                Offered whenever anything matches — NOT only when the filter
                overflows the page, which is where this started and which hid it
                exactly when it was most wanted: a class of twelve fits on one
                page, so "assign all of Grade 2" had no button and the header
                tick box was the only way. A control that appears based on how
                many rows happen to fit is a control nobody learns. */}
            {total > 0 && scope.membership !== 'member' && (
              <ConfirmDialog
                trigger={
                  <Button size="sm" variant="secondary" disabled={pending}>
                    <Users className="size-4" aria-hidden />
                    Assign all {total}
                    {scope.className && ` in ${scope.className}`}
                  </Button>
                }
                title={`Assign all ${total} to ${house.name}?`}
                description={`Every student matching the current filter${
                  total > students.length
                    ? ` — including the ${total - students.length} not shown on this page —`
                    : ''
                } moves into ${house.name}. Students already in another house are moved out of it.`}
                confirmLabel={`Assign ${total} students`}
                onConfirm={() =>
                  new Promise<void>((resolve) =>
                    run(async () => {
                      const result = await assignScopeToHouse(house.id, scope, total);
                      resolve();
                      return result;
                    }, `Moved into ${house.name}.`),
                  )
                }
              />
            )}
          </div>
        </div>
      )}

      {/* ---- The list ---------------------------------------------------- */}
      {students.length === 0 ? (
        <EmptyState
          icon={Shield}
          title="No students match"
          description={
            filtered
              ? 'Nothing in this class, house or search. Widen the filter and try again.'
              : 'There are no active students in this academic year yet.'
          }
        />
      ) : (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-sm">
            <thead className="bg-surface text-xs text-muted-foreground">
              <tr>
                {canAssign && (
                  <th scope="col" className="w-10 px-3 py-2.5">
                    <Checkbox
                      checked={allTicked}
                      onCheckedChange={(next) => toggleAll(next === true)}
                      aria-label="Select every student on this page"
                    />
                  </th>
                )}
                <th scope="col" className="px-3 py-2.5 text-left font-medium">
                  Student
                </th>
                <th scope="col" className="px-3 py-2.5 text-left font-medium">
                  Class
                </th>
                <th scope="col" className="px-3 py-2.5 text-left font-medium">
                  House
                </th>
              </tr>
            </thead>
            <tbody>
              {students.map((student) => {
                const ticked = picked.has(student.id);
                const here = student.house_id === house.id;

                return (
                  <tr
                    key={student.id}
                    className={cn(
                      'border-t border-border transition-colors',
                      ticked ? 'bg-primary-subtle/50' : 'hover:bg-accent/20',
                    )}
                  >
                    {canAssign && (
                      <td className="px-3 py-2">
                        <Checkbox
                          checked={ticked}
                          onCheckedChange={(next) => toggleOne(student.id, next === true)}
                          aria-label={`Select ${fullName(student)}`}
                        />
                      </td>
                    )}
                    <td className="px-3 py-2">
                      <p className="font-medium">{fullName(student)}</p>
                      {student.admission_no && (
                        <p className="text-xs text-muted-foreground tabular-nums">
                          {student.admission_no}
                        </p>
                      )}
                    </td>
                    <td className="px-3 py-2 text-muted-foreground">
                      {student.class_name ?? '—'}
                      {student.section && ` · ${student.section}`}
                      {student.roll_no !== null && (
                        <span className="tabular-nums"> · Roll {student.roll_no}</span>
                      )}
                    </td>
                    <td className="px-3 py-2">
                      {here ? (
                        <Badge
                          style={{ backgroundColor: house.color, color: ink }}
                          className="ring-transparent"
                        >
                          {house.name}
                        </Badge>
                      ) : student.house_id ? (
                        <Badge variant="outline" className="font-normal">
                          Another house
                        </Badge>
                      ) : (
                        <span className="text-xs text-muted-foreground">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      <UrlPager page={page} size={size} total={total} />
    </div>
  );
}
