'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';

import { Check, Download, FileUp, Loader2, Plus, Trash2 } from '@/components/icons';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  importLeaveCounts,
  removeLeaveGrant,
  saveLeaveGrants,
  type LeaveCountIssue,
} from '@/features/leave/actions';
import { LEAVE_COUNT_HEADERS, readLeaveCountRows } from '@/features/leave/config/csv';
import { useTransition } from '@/hooks/use-transition';
import { downloadCsv, toCsv } from '@/lib/csv';
import type {
  LeaveCalendarSummary,
  LeaveGrantRowView,
  RosterRow,
} from '@/features/leave/config/queries';
import { LeaveRosterPanel } from '@/features/leave/config/roster-panel';
import { leaveTypeColor } from '@/features/leave/leave-display';
import { formatDate } from '@/lib/format';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { LeaveTypeRow } from '@/types/database';

const ALL = 'all';

type Scope = 'school' | 'department' | 'staff';

export interface GrantsPanelProps {
  grants: LeaveGrantRowView[];
  types: LeaveTypeRow[];
  departments: { id: string; name: string }[];
  staff: { id: string; name: string; employeeNo: string | null; departmentId: string | null }[];
  calendars: LeaveCalendarSummary[];
  /** Every employee and what actually reaches them — the other end of the plans. */
  roster: RosterRow[];
  canEdit: boolean;
}

interface PlanDraft {
  name: string;
  days: string;
  scope: Scope;
  departmentId: string;
  staffId: string;
  effectiveFrom: string;
  effectiveTo: string;
}

/**
 * Assigning leave: a leave type, and the plans that grant it.
 *
 * ── Type first, because that is how the decision is made ─────────────────────
 * Somebody opens this to settle Casual Leave — how much of it, and for whom —
 * not to settle "the Academics department" across every kind of leave at once.
 * So the rail on the left is the types, and the panel beside it is the plans
 * granting the one that is selected.
 *
 * ── A plan ───────────────────────────────────────────────────────────────────
 * A name, a number of days a year, who it covers, and the window it runs for.
 * The window lives INSIDE the leave year: 0518 refuses a plan that runs past
 * its calendar, because a plan crediting days outside the year the ledger files
 * them under would leave the balance and the plan disagreeing about what was
 * granted.
 *
 * Where two plans cover the same person, the narrowest wins — their own, then
 * their department's, then the school's — so a school states the common case
 * once and then says only what differs.
 */
export function LeaveGrantsPanel({
  grants,
  types,
  departments,
  staff,
  calendars,
  roster,
  canEdit,
}: GrantsPanelProps) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const liveTypes = useMemo(() => types.filter((type) => type.is_active), [types]);
  const current = useMemo(
    () => calendars.find((row) => row.isCurrent) ?? calendars[0] ?? null,
    [calendars],
  );

  const [selectedType, setSelectedType] = useState<string>(liveTypes[0]?.id ?? '');
  const [calendarId, setCalendarId] = useState<string>(current?.id ?? '');
  const [department, setDepartment] = useState(ALL);
  const [draft, setDraft] = useState<PlanDraft | null>(null);
  /*
   * Which way round the screen is read.
   *
   * "By type" answers "who gets Casual Leave"; "By person" answers "what does
   * this teacher get". They are the same facts from opposite ends, and a school
   * needs both — reading four plans and working out what one person ends up
   * with is exactly the arithmetic this module exists to do.
   */
  const [view, setView] = useState<'type' | 'person'>('type');
  const [issues, setIssues] = useState<LeaveCountIssue[] | null>(null);

  const calendar = calendars.find((row) => row.id === calendarId) ?? current;
  const type = liveTypes.find((row) => row.id === selectedType) ?? null;

  /** The plans granting the selected type, in the chosen year, past the filter. */
  const plans = useMemo(
    () =>
      grants.filter(
        (row) =>
          row.leaveTypeId === selectedType &&
          row.calendarId === calendarId &&
          (department === ALL ||
            row.scope === 'school' ||
            row.departmentId === department ||
            (row.scope === 'staff' &&
              staff.find((s) => s.id === row.staffId)?.departmentId === department)),
      ),
    [grants, selectedType, calendarId, department, staff],
  );

  /** How many plans each type has, so the rail shows where the gaps are. */
  const countByType = useMemo(() => {
    const out = new Map<string, number>();
    for (const row of grants) {
      if (row.calendarId !== calendarId) continue;
      out.set(row.leaveTypeId, (out.get(row.leaveTypeId) ?? 0) + 1);
    }
    return out;
  }, [grants, calendarId]);

  function openNew() {
    if (!calendar || !type) return;
    setDraft({
      name: type.name,
      days: '',
      scope: department === ALL ? 'school' : 'department',
      departmentId: department === ALL ? '' : department,
      staffId: '',
      // The whole leave year by default — the commonest plan, and always legal.
      effectiveFrom: calendar.startsOn,
      effectiveTo: calendar.endsOn,
    });
  }

  /**
   * The sheet a school edits: one row per person per leave type.
   *
   * Long rather than wide — a column per type would put the leave types in the
   * HEADER, so adding one changes the file's shape and last month's template
   * stops matching. A row per pair reads the same however many types exist, and
   * a school that only wants to change four people deletes the other rows.
   *
   * `days_now`, `used` and `available` are there to be read, not sent back:
   * somebody overriding an entitlement should be able to see what they are
   * overriding without opening another screen.
   */
  function downloadTemplate() {
    const rows = roster.flatMap((person) =>
      liveTypes.map((row) => {
        const held = person.entitlement.find((e) => e.typeName === row.name);
        return [
          person.employeeNo ?? '',
          person.name,
          person.department ?? '',
          row.name,
          held?.days ?? 0,
          '',
          '',
          '',
          '',
          '',
        ];
      }),
    );

    downloadCsv(
      `leave-counts-${calendar?.name ?? 'year'}.csv`,
      toCsv([...LEAVE_COUNT_HEADERS], rows),
    );
  }

  function upload(file: File) {
    if (!calendar) return;
    startTransition(async () => {
      const parsed = readLeaveCountRows(await file.text());
      if (parsed.length === 0) {
        toastResult(
          { ok: false, error: 'No rows found. Keep the header row the template came with.' },
          '',
        );
        return;
      }

      const result = await importLeaveCounts({
        calendar_id: calendar.id,
        rows: parsed.map((row) => ({
          line: row.line,
          employee_no: row.employeeNo,
          leave_type: row.leaveType,
          new_days: row.newDays,
          adjust: row.adjust,
          opening_used: row.openingUsed,
        })),
      });

      const data = toastResult(result, 'Leave counts updated.');
      if (data === undefined) return;

      setIssues(data.issues);
      router.refresh();
    });
  }

  function save() {
    if (!draft || !calendar || !type) return;
    startTransition(async () => {
      const result = await saveLeaveGrants({
        scope: draft.scope,
        department_id: draft.scope === 'department' ? draft.departmentId : null,
        staff_id: draft.scope === 'staff' ? draft.staffId : null,
        calendar_id: calendar.id,
        name: draft.name,
        effective_from: draft.effectiveFrom,
        effective_to: draft.effectiveTo,
        lines: [{ leave_type_id: type.id, annual_days: draft.days }],
      });

      if (toastResult(result, `${draft.name} saved, and balances updated.`) !== undefined) {
        setDraft(null);
        router.refresh();
      }
    });
  }

  function remove(row: LeaveGrantRowView) {
    startTransition(async () => {
      const result = await removeLeaveGrant({ id: row.id });
      if (toastResult(result, `${row.name} withdrawn.`) !== undefined) router.refresh();
    });
  }

  const ready =
    draft !== null &&
    draft.name.trim() !== '' &&
    draft.days !== '' &&
    (draft.scope !== 'department' || draft.departmentId !== '') &&
    (draft.scope !== 'staff' || draft.staffId !== '');

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Assign leave</CardTitle>
            <CardDescription>
              Pick a leave type, then add the plans that grant it — to everybody, to a department,
              or to one person. Where more than one covers somebody, the most specific wins.
            </CardDescription>
          </div>

          <div className="flex flex-wrap items-end gap-2">
            <div className="grid gap-1.5">
              <Label htmlFor="grant-view" className="text-xs">
                Read it
              </Label>
              <Select
                value={view}
                onValueChange={(next) => setView(next as 'type' | 'person')}
              >
                <SelectTrigger id="grant-view" className="w-40">
                  <SelectValue>{view === 'type' ? 'By leave type' : 'By person'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="type">By leave type</SelectItem>
                  <SelectItem value="person">By person</SelectItem>
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="grant-year" className="text-xs">
                Leave year
              </Label>
              <Select value={calendarId} onValueChange={setCalendarId}>
                <SelectTrigger id="grant-year" className="w-44">
                  <SelectValue>{calendar?.name ?? 'No leave year'}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {calendars.map((row) => (
                    <SelectItem key={row.id} value={row.id}>
                      {row.name}
                      {row.isCurrent ? ' — current' : ''}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>

            <div className="grid gap-1.5">
              <Label htmlFor="grant-dept-filter" className="text-xs">
                Department
              </Label>
              <Select value={department} onValueChange={setDepartment}>
                <SelectTrigger id="grant-dept-filter" className="w-44">
                  <SelectValue>
                    {department === ALL
                      ? 'All'
                      : (departments.find((row) => row.id === department)?.name ?? 'All')}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={ALL}>All</SelectItem>
                  {departments.map((row) => (
                    <SelectItem key={row.id} value={row.id}>
                      {row.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
        </CardHeader>

        <CardContent>
          {canEdit && calendar && (
            <div className="mb-3 flex flex-wrap items-center gap-2 rounded-lg border border-dashed p-3">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-medium">Set counts in bulk</p>
                <p className="text-xs text-muted-foreground">
                  Download every employee against every leave type, change the ones that differ,
                  and send it back. Blank rows are left alone.
                </p>
              </div>
              <Button size="sm" variant="outline" onClick={downloadTemplate} disabled={pending}>
                <Download className="size-4" aria-hidden />
                Download
              </Button>
              <Button size="sm" variant="outline" disabled={pending} asChild>
                <label className="cursor-pointer">
                  <FileUp className="size-4" aria-hidden />
                  Upload
                  <input
                    type="file"
                    accept=".csv,text/csv"
                    className="sr-only"
                    onChange={(event) => {
                      const file = event.target.files?.[0];
                      // Cleared so the same file can be re-sent after a fix;
                      // without this the second pick of one filename is silent.
                      event.target.value = '';
                      if (file) upload(file);
                    }}
                  />
                </label>
              </Button>
            </div>
          )}

          {issues !== null && (
            <div className="mb-3 rounded-lg border border-warning/40 bg-warning-subtle/40 p-3">
              <p className="text-sm font-medium text-warning-foreground">
                {issues.length === 0
                  ? 'Every row was applied.'
                  : `${issues.length} row(s) were not applied`}
              </p>
              {issues.length > 0 && (
                <ul className="mt-1 space-y-0.5 text-xs text-muted-foreground">
                  {issues.slice(0, 12).map((issue) => (
                    <li key={`${issue.line}-${issue.leaveType}`}>
                      Line {issue.line} · {issue.employeeNo} · {issue.leaveType} — {issue.reason}
                    </li>
                  ))}
                  {issues.length > 12 && <li>…and {issues.length - 12} more.</li>}
                </ul>
              )}
              <Button size="sm" variant="ghost" className="mt-1" onClick={() => setIssues(null)}>
                Dismiss
              </Button>
            </div>
          )}

          {view === 'person' ? (
            <LeaveRosterPanel
              roster={roster}
              departments={departments}
              calendarName={calendar?.name ?? null}
            />
          ) : calendars.length === 0 ? (
            <EmptyState
              icon={Plus}
              title="No leave year yet"
              description="A plan runs inside a leave year, so one has to exist first. Create it on the Leave Calendar tab."
              className="border-0 bg-transparent py-10"
            />
          ) : liveTypes.length === 0 ? (
            <EmptyState
              icon={Plus}
              title="No leave types yet"
              description="Add a leave type first, because a plan grants one of them."
              className="border-0 bg-transparent py-10"
            />
          ) : (
            <div className="grid gap-4 md:grid-cols-[minmax(11rem,14rem)_1fr]">
              {/* The rail: every type, and how many plans grant it this year. */}
              <ul className="flex gap-1 overflow-x-auto md:flex-col md:overflow-visible">
                {liveTypes.map((row) => {
                  const count = countByType.get(row.id) ?? 0;
                  const active = row.id === selectedType;
                  return (
                    <li key={row.id}>
                      <button
                        type="button"
                        onClick={() => setSelectedType(row.id)}
                        className={cn(
                          'flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm transition-colors',
                          active
                            ? 'bg-primary-subtle font-medium text-primary-subtle-foreground'
                            : 'hover:bg-accent/40',
                        )}
                      >
                        <span
                          className="size-2.5 shrink-0 rounded-full"
                          style={{ backgroundColor: leaveTypeColor(row.color) }}
                          aria-hidden
                        />
                        <span className="min-w-0 flex-1 truncate">{row.name}</span>
                        <span
                          className={cn(
                            'shrink-0 text-xs tabular-nums',
                            count === 0 ? 'text-warning-foreground' : 'text-muted-foreground',
                          )}
                        >
                          {count}
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>

              <div className="space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    {type?.name}
                    <span className="ml-2 text-xs font-normal text-muted-foreground">
                      {type?.assign_cycle === 'monthly'
                        ? 'credited monthly'
                        : type?.assign_cycle === 'quarterly'
                          ? 'credited quarterly'
                          : 'credited once a year'}
                      {(type?.carry_forward_max ?? 0) > 0 &&
                        ` · carries up to ${type?.carry_forward_max}`}
                    </span>
                  </p>
                  {canEdit && (
                    <Button size="sm" onClick={openNew} disabled={!calendar || !type}>
                      <Plus className="size-4" aria-hidden />
                      Add plan
                    </Button>
                  )}
                </div>

                {plans.length === 0 ? (
                  <p className="rounded-lg border border-dashed px-3 py-8 text-center text-sm text-muted-foreground">
                    No plan grants {type?.name} in {calendar?.name}, so nobody can apply for it.
                  </p>
                ) : (
                  <ul className="space-y-2">
                    {plans.map((row) => (
                      <li
                        key={row.id}
                        className="flex flex-wrap items-center justify-between gap-2 rounded-none border bg-card px-3 py-2"
                      >
                        <div className="min-w-0">
                          <p className="flex flex-wrap items-center gap-2 text-sm font-medium">
                            {row.name}
                            <Badge variant={row.scope === 'school' ? 'secondary' : 'outline'}>
                              {row.who}
                            </Badge>
                          </p>
                          <p className="text-xs text-muted-foreground">
                            <span className="font-semibold tabular-nums">{row.annualDays}</span> a
                            year · {formatDate(row.effectiveFrom)} — {formatDate(row.effectiveTo)} ·
                            reaches {row.reaches} {row.reaches === 1 ? 'person' : 'people'}
                          </p>
                        </div>
                        {canEdit && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={pending}
                            onClick={() => remove(row)}
                          >
                            <Trash2 className="size-4 text-destructive" aria-hidden />
                            <span className="sr-only">Withdraw {row.name}</span>
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      <Dialog open={draft !== null} onOpenChange={(next) => !next && setDraft(null)}>
        <DialogContent className="sm:max-w-xl">
          <DialogHeader>
            <DialogTitle>{type?.name}</DialogTitle>
            <DialogDescription>
              A plan grants this leave type to a group of people for a stretch of the leave year.
            </DialogDescription>
          </DialogHeader>

          {draft && calendar && (
            <div className="grid gap-3">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="plan-name">Plan name</Label>
                  <Input
                    id="plan-name"
                    value={draft.name}
                    onChange={(event) => setDraft({ ...draft, name: event.target.value })}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="plan-days">Leaves per year</Label>
                  <Input
                    id="plan-days"
                    type="number"
                    min={0}
                    value={draft.days}
                    onChange={(event) => setDraft({ ...draft, days: event.target.value })}
                  />
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="plan-scope">Who gets it</Label>
                  <Select
                    value={draft.scope}
                    onValueChange={(next) => setDraft({ ...draft, scope: next as Scope })}
                  >
                    <SelectTrigger id="plan-scope">
                      <SelectValue>
                        {draft.scope === 'school'
                          ? 'Everybody'
                          : draft.scope === 'department'
                            ? 'A department'
                            : 'One person'}
                      </SelectValue>
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="school">Everybody</SelectItem>
                      <SelectItem value="department">A department</SelectItem>
                      <SelectItem value="staff">One person</SelectItem>
                    </SelectContent>
                  </Select>
                </div>

                {draft.scope === 'department' && (
                  <div className="grid gap-1.5">
                    <Label htmlFor="plan-department">Department</Label>
                    <Select
                      value={draft.departmentId}
                      onValueChange={(next) => setDraft({ ...draft, departmentId: next })}
                    >
                      <SelectTrigger id="plan-department">
                        <SelectValue placeholder="Choose">
                          {departments.find((row) => row.id === draft.departmentId)?.name}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {departments.map((row) => (
                          <SelectItem key={row.id} value={row.id}>
                            {row.name}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}

                {draft.scope === 'staff' && (
                  <div className="grid gap-1.5">
                    <Label htmlFor="plan-staff">Employee</Label>
                    <Select
                      value={draft.staffId}
                      onValueChange={(next) => setDraft({ ...draft, staffId: next })}
                    >
                      <SelectTrigger id="plan-staff">
                        <SelectValue placeholder="Choose">
                          {staff.find((row) => row.id === draft.staffId)?.name}
                        </SelectValue>
                      </SelectTrigger>
                      <SelectContent>
                        {staff.map((row) => (
                          <SelectItem key={row.id} value={row.id}>
                            {row.name}
                            {row.employeeNo ? ` · ${row.employeeNo}` : ''}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                )}
              </div>

              <div className="grid gap-3 sm:grid-cols-2">
                <div className="grid gap-1.5">
                  <Label htmlFor="plan-from">Effective from</Label>
                  <Input
                    id="plan-from"
                    type="date"
                    min={calendar.startsOn}
                    max={calendar.endsOn}
                    value={draft.effectiveFrom}
                    onChange={(event) =>
                      setDraft({ ...draft, effectiveFrom: event.target.value })
                    }
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="plan-to">Effective to</Label>
                  <Input
                    id="plan-to"
                    type="date"
                    min={calendar.startsOn}
                    max={calendar.endsOn}
                    value={draft.effectiveTo}
                    onChange={(event) => setDraft({ ...draft, effectiveTo: event.target.value })}
                  />
                </div>
              </div>

              <p className="text-xs text-muted-foreground">
                {calendar.name} runs {formatDate(calendar.startsOn)} to{' '}
                {formatDate(calendar.endsOn)}. A plan has to run inside it.
              </p>
            </div>
          )}

          <DialogFooter>
            <Button variant="ghost" onClick={() => setDraft(null)} disabled={pending}>
              Cancel
            </Button>
            <Button onClick={save} disabled={pending || !ready}>
              {pending ? (
                <Loader2 className="size-4 animate-spin" aria-hidden />
              ) : (
                <Check className="size-4" aria-hidden />
              )}
              Add
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
