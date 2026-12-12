'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { useRouter } from 'next/navigation';
import { useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';

import {
  Building2,
  Check,
  Download,
  FileUp,
  Loader2,
  Network,
  TriangleAlert,
  UserCog,
  UserRoundX,
  Users,
} from '@/components/icons';
import { DataTable } from '@/components/shared/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import { PersonAvatar } from '@/features/leave/person-avatar';
import {
  applyDepartmentHeadsAsManagers,
  assignReportingManagerByDepartment,
  importReportingManagers,
  setReportingManager,
  type ImportReportingIssue,
  type ReportingWriteResult,
} from '@/features/staff/reporting/actions';
import { readReportingRows } from '@/features/staff/reporting/csv';
import { ManagerPicker } from '@/features/staff/reporting/manager-picker';
import type {
  ReportingDepartment,
  ReportingPerson,
  ReportingRoster,
} from '@/features/staff/reporting/queries';
import { useTransition } from '@/hooks/use-transition';
import { downloadCsv, toCsv } from '@/lib/csv';
import { toastResult } from '@/lib/forms';

const ALL = 'all';
const MAPPED = 'mapped';
const UNMAPPED = 'unmapped';
const BROKEN = 'broken';

/**
 * Mapping reporting managers wholesale — the four ways a school actually does
 * it, and the roster that shows the result.
 *
 * ── Why four ────────────────────────────────────────────────────────────────
 * A reporting line is set once and then repaired forever, and the repair is
 * shaped differently every time: the school switches this on (every department
 * onto its own head), a department is reorganised (one department, one
 * manager), six people were hired last week (a ticked selection), or the whole
 * answer already exists in the spreadsheet HR has kept since 2019 (a file).
 * Each is the same UPDATE underneath; only the way the list of people is
 * arrived at differs, so they are four controls on one screen rather than four
 * screens.
 *
 * The table is the spine rather than a confirmation, because what a person
 * wants after clicking any of the four is the column that read "Not mapped"
 * reading a name.
 */
export function ReportingBulkPanel({
  roster,
  canEdit,
}: {
  roster: ReportingRoster;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [department, setDepartment] = useState(ALL);
  const [designation, setDesignation] = useState(ALL);
  const [state, setState] = useState(ALL);
  const [selection, setSelection] = useState<Record<string, boolean>>({});

  const [bulkOpen, setBulkOpen] = useState(false);
  const [deptOpen, setDeptOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [headsOpen, setHeadsOpen] = useState(false);

  const unmapped = roster.people.filter((person) => !person.headId);
  const broken = roster.people.filter((person) => person.headInactive || person.inLoop);
  const departmentsWithHead = roster.departments.filter((row) => row.headStaffId && row.headcount > 0);

  const rows = useMemo(
    () =>
      roster.people.filter((person) => {
        if (department !== ALL && person.departmentId !== department) return false;
        if (designation !== ALL && person.designation !== designation) return false;
        if (state === MAPPED && !person.headId) return false;
        if (state === UNMAPPED && person.headId) return false;
        if (state === BROKEN && !(person.headInactive || person.inLoop)) return false;
        return true;
      }),
    [roster.people, department, designation, state],
  );

  const selectedIds = useMemo(
    () => Object.entries(selection).filter(([, on]) => on).map(([id]) => id),
    [selection],
  );

  /**
   * Runs an action and reports what it actually did.
   *
   * The count matters here in a way a fixed "Saved" never covers: these buttons
   * act on people who are not all on screen, and the difference between "40
   * changed" and "3 changed, 37 already reported to her" is the difference
   * between a working button and one somebody clicks again.
   */
  function run(action: () => Promise<unknown>, after?: () => void) {
    startTransition(async () => {
      const result = (await action()) as Parameters<typeof toastResult>[0];
      const data = toastResult(result) as ReportingWriteResult | undefined;
      if (!data) return;

      toast.success(summarise(data));
      if (data.issues.length > 0) {
        toast.warning(
          `${data.issues.length} left unchanged`,
          { description: data.issues.slice(0, 3).map((issue) => `${issue.name} — ${issue.reason}`).join(' · ') },
        );
      }
      after?.();
      router.refresh();
    });
  }

  /** The roster as it stands, so a school can edit it in Excel and send it back. */
  function exportRoster() {
    downloadCsv(
      'reporting-managers.csv',
      toCsv(
        ['employee_no', 'manager_employee_no', 'name', 'manager', 'department', 'designation'],
        roster.people.map((person) => [
          person.employeeNo ?? '',
          person.headEmployeeNo ?? '',
          person.name,
          person.headName ?? '',
          person.department ?? '',
          person.designation ?? '',
        ]),
      ),
    );
  }

  const columns = useMemo<ColumnDef<ReportingPerson, unknown>[]>(() => {
    const base: ColumnDef<ReportingPerson, unknown>[] = [
      {
        id: 'person',
        header: 'Employee',
        accessorFn: (row) => `${row.name} ${row.employeeNo ?? ''}`,
        cell: ({ row }) => (
          <div className="flex items-center gap-2.5">
            <PersonAvatar name={row.original.name} className="size-8" />
            <div className="min-w-0">
              <p className="truncate font-medium">{row.original.name}</p>
              <p className="truncate font-mono text-xs text-muted-foreground">
                {row.original.employeeNo ?? '—'}
              </p>
            </div>
          </div>
        ),
      },
      {
        id: 'department',
        header: 'Department',
        accessorFn: (row) => row.department ?? '',
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate text-sm">
              {row.original.department ?? <span className="text-muted-foreground">—</span>}
            </p>
            <p className="truncate text-xs text-muted-foreground">{row.original.designation ?? '—'}</p>
          </div>
        ),
      },
      {
        id: 'manager',
        header: 'Reports to',
        accessorFn: (row) => row.headName ?? 'Not mapped',
        cell: ({ row }) => <ManagerCell person={row.original} />,
      },
      {
        id: 'reports',
        header: 'Direct reports',
        accessorFn: (row) => row.directReports,
        cell: ({ row }) =>
          row.original.directReports > 0 ? (
            <Badge variant="secondary" className="tabular-nums">
              <Users className="size-3" aria-hidden />
              {row.original.directReports}
            </Badge>
          ) : (
            <span className="text-xs text-muted-foreground">—</span>
          ),
      },
    ];

    if (!canEdit) return base;

    return [
      {
        id: 'select',
        enableSorting: false,
        header: ({ table }) => (
          <Checkbox
            aria-label="Select every row on this page"
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && 'indeterminate')
            }
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(Boolean(value))}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            aria-label={`Select ${row.original.name}`}
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(Boolean(value))}
          />
        ),
      },
      ...base,
    ];
  }, [canEdit]);

  return (
    <div className="space-y-4">
      {/* ----------------------------------------------------------------- */}
      {/* The four routes in                                                */}
      {/* ----------------------------------------------------------------- */}
      {canEdit && (
        <Card>
          <CardHeader>
            <CardTitle>Map in bulk</CardTitle>
            <CardDescription>
              Every route here writes the same one field. Nobody is ever placed under somebody who
              already reports up to them — a chain that closes on itself is refused and named.
            </CardDescription>
          </CardHeader>
          <CardContent className="grid gap-3 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
            <BulkTile
              icon={Network}
              title="Use department heads"
              description={
                departmentsWithHead.length > 0
                  ? departmentsWithHead.length === 1
                    ? 'One department has a head set. Everyone in it reports to them.'
                    : `${departmentsWithHead.length} departments have a head set. Everyone in them reports to theirs.`
                  : 'No department has a head yet — set one under Departments & Designations.'
              }
              action={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending || departmentsWithHead.length === 0}
                  onClick={() => setHeadsOpen(true)}
                >
                  Apply heads
                </Button>
              }
            />
            <BulkTile
              icon={Building2}
              title="One department"
              description="Move a whole department to one manager, either its head or any other staff member."
              action={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={roster.departments.length === 0}
                  onClick={() => setDeptOpen(true)}
                >
                  Choose a department
                </Button>
              }
            />
            <BulkTile
              icon={UserCog}
              title="Ticked rows"
              description={
                selectedIds.length > 0
                  ? `${selectedIds.length} selected below.`
                  : 'Tick any number of rows in the list below, then map them together.'
              }
              action={
                <Button
                  size="sm"
                  variant="outline"
                  disabled={selectedIds.length === 0}
                  onClick={() => setBulkOpen(true)}
                >
                  Map selected
                </Button>
              }
            />
            <BulkTile
              icon={FileUp}
              title="From a file"
              description="Two columns: employee number, and their manager's employee number."
              action={
                <Button size="sm" variant="outline" onClick={() => setImportOpen(true)}>
                  Upload or paste
                </Button>
              }
            />
          </CardContent>
        </Card>
      )}

      {/* ----------------------------------------------------------------- */}
      {/* The roster                                                        */}
      {/* ----------------------------------------------------------------- */}
      <Card>
        <CardHeader className="flex flex-row flex-wrap items-start justify-between gap-3">
          <div>
            <CardTitle>Staff and their managers</CardTitle>
            <CardDescription>
              {canEdit
                ? 'Tick rows to map them together. To set one person and see their chain, use One by one.'
                : 'Read-only — you do not have permission to change reporting lines.'}
            </CardDescription>
          </div>
          <Button size="sm" variant="outline" onClick={exportRoster}>
            <Download className="size-4" aria-hidden />
            Export list
          </Button>
        </CardHeader>

        <CardContent className="space-y-3">
          {/* Its own strip above the table rather than a button that appears in
              the toolbar: nothing moves under the pointer as rows are ticked,
              and the count is stated rather than implied. */}
          {canEdit && selectedIds.length > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary/40 bg-primary/5 px-3 py-2">
              <p className="text-sm font-medium">
                {selectedIds.length} selected
                <span className="ml-2 font-normal text-muted-foreground">
                  across every page of this list
                </span>
              </p>
              <div className="flex flex-wrap gap-2">
                <Button size="sm" variant="ghost" onClick={() => setSelection({})}>
                  Clear selection
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={pending}
                  onClick={() =>
                    run(
                      () => setReportingManager({ staff_ids: selectedIds, head_id: null }),
                      () => setSelection({}),
                    )
                  }
                >
                  <UserRoundX className="size-4" aria-hidden />
                  Unmap
                </Button>
                <Button size="sm" onClick={() => setBulkOpen(true)}>
                  <UserCog className="size-4" aria-hidden />
                  Set manager
                </Button>
              </div>
            </div>
          )}

          <DataTable
            columns={columns}
            data={rows}
            getRowId={(row) => row.id}
            rowSelection={selection}
            onRowSelectionChange={canEdit ? setSelection : undefined}
            searchPlaceholder="Search by name or employee number"
            hideColumnToggle
            pageSize={15}
            emptyTitle="Nobody matches"
            emptyDescription="Widen the filters, or check that the staff records are active."
            toolbar={() => (
              <>
                <Select value={department} onValueChange={setDepartment}>
                  <SelectTrigger className="h-9 w-full sm:w-48">
                    <SelectValue placeholder="Department" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Every department</SelectItem>
                    {roster.departments
                      .filter((row) => row.headcount > 0)
                      .map((row) => (
                        <SelectItem key={row.id} value={row.id}>
                          {row.name} ({row.mapped}/{row.headcount})
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>

                <Select value={designation} onValueChange={setDesignation}>
                  <SelectTrigger className="h-9 w-full sm:w-44">
                    <SelectValue placeholder="Designation" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Every designation</SelectItem>
                    {roster.designations.map((name) => (
                      <SelectItem key={name} value={name}>
                        {name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>

                <Select value={state} onValueChange={setState}>
                  <SelectTrigger className="h-9 w-full sm:w-44">
                    <SelectValue placeholder="Mapping" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={ALL}>Any state</SelectItem>
                    <SelectItem value={MAPPED}>Mapped</SelectItem>
                    <SelectItem value={UNMAPPED}>Not mapped ({unmapped.length})</SelectItem>
                    <SelectItem value={BROKEN}>Needs attention ({broken.length})</SelectItem>
                  </SelectContent>
                </Select>
              </>
            )}
          />
        </CardContent>
      </Card>

      {/* ----------------------------------------------------------------- */}
      {/* Everybody ticked                                                  */}
      {/* ----------------------------------------------------------------- */}
      <MapDialog
        open={bulkOpen}
        title={`Map ${selectedIds.length} employee${selectedIds.length === 1 ? '' : 's'}`}
        description="They all report to the same person afterwards. Anyone that manager already reports up to is left alone and named."
        managers={roster.managers}
        pending={pending}
        onClose={() => setBulkOpen(false)}
        onSubmit={(headId) =>
          run(
            () => setReportingManager({ staff_ids: selectedIds, head_id: headId }),
            () => {
              setBulkOpen(false);
              setSelection({});
            },
          )
        }
      />

      {/* A whole department                                                */}
      <DepartmentDialog
        open={deptOpen}
        departments={roster.departments}
        managers={roster.managers}
        pending={pending}
        onClose={() => setDeptOpen(false)}
        onSubmit={(values) =>
          run(() => assignReportingManagerByDepartment(values), () => setDeptOpen(false))
        }
      />

      {/* Every department at once                                          */}
      <DepartmentHeadsDialog
        open={headsOpen}
        departments={departmentsWithHead}
        pending={pending}
        onClose={() => setHeadsOpen(false)}
        onSubmit={(onlyUnmapped) =>
          run(
            () => applyDepartmentHeadsAsManagers({ only_unmapped: onlyUnmapped }),
            () => setHeadsOpen(false),
          )
        }
      />

      {/* A file                                                            */}
      <ImportDialog
        open={importOpen}
        roster={roster}
        pending={pending}
        onClose={() => setImportOpen(false)}
        onDone={() => router.refresh()}
      />
    </div>
  );
}

/** "12 mapped, 30 already were" — what the write actually did. */
function summarise(result: ReportingWriteResult): string {
  const parts: string[] = [];
  if (result.updated > 0) parts.push(`${result.updated} mapped`);
  if (result.unchanged > 0) parts.push(`${result.unchanged} already reported there`);
  if (parts.length === 0) return 'Nothing to change.';
  return `${parts.join(' · ')}.`;
}

/** Who somebody reports to, and the two ways that answer can be wrong. */
function ManagerCell({ person }: { person: ReportingPerson }) {
  if (!person.headId) {
    return (
      <Badge variant="outline" className="border-warning/50 text-warning-foreground">
        <TriangleAlert className="size-3" aria-hidden />
        Not mapped
      </Badge>
    );
  }

  return (
    <div className="min-w-0 space-y-0.5">
      <p className="truncate text-sm font-medium">{person.headName}</p>
      <p className="truncate font-mono text-xs text-muted-foreground">
        {person.headEmployeeNo ?? '—'}
      </p>
      {person.inLoop && (
        <Badge variant="destructive" className="mt-0.5">
          <TriangleAlert className="size-3" aria-hidden />
          Circular chain
        </Badge>
      )}
      {person.headInactive && !person.inLoop && (
        <Badge variant="warning" className="mt-0.5">
          Manager has left
        </Badge>
      )}
    </div>
  );
}

function BulkTile({
  icon: Icon,
  title,
  description,
  action,
}: {
  icon: typeof Users;
  title: string;
  description: string;
  action: React.ReactNode;
}) {
  return (
    <div className="flex h-full flex-col gap-2 rounded-none border bg-card p-3">
      <p className="flex items-center gap-2 text-sm font-medium">
        <Icon className="size-4 text-muted-foreground" aria-hidden />
        {title}
      </p>
      <p className="flex-1 text-xs text-muted-foreground">{description}</p>
      <div>{action}</div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/* The shared "which manager" form                                            */
/* -------------------------------------------------------------------------- */

function MapDialog({
  open,
  title,
  description,
  managers,
  pending,
  onClose,
  onSubmit,
}: {
  open: boolean;
  title: string;
  description: string;
  managers: ReportingRoster['managers'];
  pending: boolean;
  onClose: () => void;
  onSubmit: (headId: string) => void;
}) {
  const [headId, setHeadId] = useState<string | null>(null);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setHeadId(null);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>

        <div className="space-y-1.5 py-1">
          <Label>Reporting manager</Label>
          {/* No "reports to nobody" here: unmapping in bulk is the Unmap button
              on the selection strip, and an accidental pick of it inside a
              dialog headed "Map 40 employees" would do the opposite of the
              thing the dialog is named after. */}
          <ManagerPicker
            managers={managers}
            value={headId}
            onChange={setHeadId}
            allowNone={false}
            placeholder="Choose a manager"
          />
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button disabled={pending || !headId} onClick={() => headId && onSubmit(headId)}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Check className="size-4" aria-hidden />
            )}
            Map
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DepartmentDialog({
  open,
  departments,
  managers,
  pending,
  onClose,
  onSubmit,
}: {
  open: boolean;
  departments: ReportingDepartment[];
  managers: ReportingRoster['managers'];
  pending: boolean;
  onClose: () => void;
  onSubmit: (values: {
    department_id: string;
    head_id: string | null;
    only_unmapped: boolean;
  }) => void;
}) {
  const [departmentId, setDepartmentId] = useState('');
  const [headId, setHeadId] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);
  const [onlyUnmapped, setOnlyUnmapped] = useState(false);

  const chosen = departments.find((row) => row.id === departmentId) ?? null;
  // The department's own head, until somebody picks otherwise. Pre-selecting it
  // is the whole ergonomic point: it is the right answer nearly every time, and
  // `touched` is what stops it from overwriting a deliberate choice when the
  // department is changed afterwards.
  const effectiveHead = touched ? headId : (chosen?.headStaffId ?? null);

  function reset() {
    setDepartmentId('');
    setHeadId(null);
    setTouched(false);
    setOnlyUnmapped(false);
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          reset();
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Map a department</DialogTitle>
          <DialogDescription>
            Everyone active in it reports to the manager you choose.
          </DialogDescription>
        </DialogHeader>

        <div className="grid gap-3 py-1">
          <div className="space-y-1.5">
            <Label>Department</Label>
            <Select
              value={departmentId}
              onValueChange={(next) => {
                setDepartmentId(next);
                setTouched(false);
              }}
            >
              <SelectTrigger>
                <SelectValue placeholder="Choose a department" />
              </SelectTrigger>
              <SelectContent>
                {departments
                  .filter((row) => row.headcount > 0)
                  .map((row) => (
                    <SelectItem key={row.id} value={row.id}>
                      {row.name} · {row.headcount} active
                    </SelectItem>
                  ))}
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label>Reporting manager</Label>
            {/* Dead until a department is chosen: the field is pre-filled from
                that department's head, so offering it first would be offering a
                choice this dialog is about to overwrite. */}
            <ManagerPicker
              managers={managers}
              value={effectiveHead}
              onChange={(next) => {
                setTouched(true);
                setHeadId(next);
              }}
              allowNone
              disabled={!departmentId}
              emptyLabel={departmentId ? undefined : 'Choose a department first'}
            />
            {chosen?.headName && !touched && (
              <p className="text-xs text-muted-foreground">
                {chosen.headName} is the head of {chosen.name}, so they are chosen by default.
              </p>
            )}
          </div>

          <div className="flex items-start gap-3">
            <Checkbox
              id="dept-only-unmapped"
              checked={onlyUnmapped}
              onCheckedChange={(next) => setOnlyUnmapped(Boolean(next))}
              className="mt-0.5"
            />
            <div className="space-y-0.5 leading-none">
              <Label htmlFor="dept-only-unmapped" className="cursor-pointer">
                Only those without a manager
              </Label>
              <p className="text-xs text-muted-foreground">
                Leaves every line someone set by hand exactly as it is.
              </p>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button
            disabled={pending || !departmentId}
            onClick={() =>
              onSubmit({
                department_id: departmentId,
                head_id: effectiveHead,
                only_unmapped: onlyUnmapped,
              })
            }
          >
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Check className="size-4" aria-hidden />
            )}
            Map department
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DepartmentHeadsDialog({
  open,
  departments,
  pending,
  onClose,
  onSubmit,
}: {
  open: boolean;
  departments: ReportingDepartment[];
  pending: boolean;
  onClose: () => void;
  onSubmit: (onlyUnmapped: boolean) => void;
}) {
  const [onlyUnmapped, setOnlyUnmapped] = useState(true);

  const affected = departments.reduce(
    (total, row) => total + (onlyUnmapped ? row.headcount - row.mapped : row.headcount),
    0,
  );

  return (
    <Dialog open={open} onOpenChange={(next) => !next && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Everyone under their department head</DialogTitle>
          <DialogDescription>
            The one-click answer for a school setting this up for the first time. A department with
            no head is skipped, and no head is ever made to report to themselves.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3 py-1">
          <div className="max-h-56 overflow-y-auto rounded-lg border">
            <table className="w-full text-sm">
              <tbody className="divide-y">
                {departments.map((row) => (
                  <tr key={row.id}>
                    <td className="px-3 py-2">{row.name}</td>
                    <td className="px-3 py-2 text-muted-foreground">{row.headName}</td>
                    <td className="px-3 py-2 text-right tabular-nums text-muted-foreground">
                      {onlyUnmapped ? row.headcount - row.mapped : row.headcount} to map
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="flex items-start gap-3">
            <Checkbox
              id="heads-only-unmapped"
              checked={onlyUnmapped}
              onCheckedChange={(next) => setOnlyUnmapped(Boolean(next))}
              className="mt-0.5"
            />
            <div className="space-y-0.5 leading-none">
              <Label htmlFor="heads-only-unmapped" className="cursor-pointer">
                Only those without a manager
              </Label>
              <p className="text-xs text-muted-foreground">
                Untick to overwrite every existing line, including ones set by hand.
              </p>
            </div>
          </div>
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button disabled={pending || affected === 0} onClick={() => onSubmit(onlyUnmapped)}>
            {pending ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <Network className="size-4" aria-hidden />
            )}
            Map {affected} employee{affected === 1 ? '' : 's'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/* -------------------------------------------------------------------------- */
/* A file                                                                     */
/* -------------------------------------------------------------------------- */

function ImportDialog({
  open,
  roster,
  pending,
  onClose,
  onDone,
}: {
  open: boolean;
  roster: ReportingRoster;
  pending: boolean;
  onClose: () => void;
  onDone: () => void;
}) {
  const [text, setText] = useState('');
  const [issues, setIssues] = useState<ImportReportingIssue[]>([]);
  const [running, setRunning] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);

  const parsed = useMemo(() => (text.trim() ? readReportingRows(text) : []), [text]);

  function template() {
    downloadCsv(
      'reporting-managers-template.csv',
      toCsv(
        ['employee_no', 'manager_employee_no'],
        roster.people.slice(0, 200).map((person) => [
          person.employeeNo ?? '',
          person.headEmployeeNo ?? '',
        ]),
      ),
    );
  }

  async function submit() {
    setRunning(true);
    const result = await importReportingManagers({
      rows: parsed.map((row) => ({
        employee_no: row.employeeNo,
        manager_employee_no: row.managerEmployeeNo,
      })),
    });
    setRunning(false);

    const data = toastResult(result);
    if (!data) return;

    setIssues(data.issues);
    toast.success(summarise(data));

    if (data.issues.length === 0) {
      setText('');
      onClose();
    }
    onDone();
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) {
          setText('');
          setIssues([]);
          onClose();
        }
      }}
    >
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Reporting managers from a file</DialogTitle>
          <DialogDescription>
            Two columns — employee number, then their manager&apos;s employee number. A blank
            manager column unmaps that person. The header row is optional.
          </DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          <div className="flex flex-wrap gap-2">
            <Button size="sm" variant="outline" onClick={() => fileRef.current?.click()}>
              <FileUp className="size-4" aria-hidden />
              Choose a file
            </Button>
            <Button size="sm" variant="ghost" onClick={template}>
              <Download className="size-4" aria-hidden />
              Download template
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,.tsv,.txt,text/csv"
              className="hidden"
              onChange={async (event) => {
                const file = event.target.files?.[0];
                if (!file) return;
                setText(await file.text());
                setIssues([]);
                // Cleared so choosing the same file twice fires a change again.
                event.target.value = '';
              }}
            />
          </div>

          <Textarea
            value={text}
            onChange={(event) => {
              setText(event.target.value);
              setIssues([]);
            }}
            rows={8}
            className="font-mono text-xs"
            placeholder={'employee_no,manager_employee_no\nEMP014,EMP002\nEMP015,EMP002'}
          />

          <p className="text-xs text-muted-foreground">
            {parsed.length > 0
              ? `${parsed.length} row${parsed.length === 1 ? '' : 's'} read. Nothing is written until you press Import.`
              : 'Paste the rows above, or choose a file.'}
          </p>

          {issues.length > 0 && (
            <div className="max-h-48 space-y-1 overflow-y-auto rounded-lg border border-warning/40 bg-warning-subtle/40 p-3">
              <p className="text-sm font-medium text-warning-foreground">
                {issues.length} row{issues.length === 1 ? '' : 's'} could not be applied
              </p>
              <ul className="space-y-0.5 text-xs text-muted-foreground">
                {issues.map((issue) => (
                  <li key={`${issue.line}-${issue.employeeNo}`}>
                    Line {issue.line} · {issue.employeeNo || issue.name} — {issue.reason}
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>

        <DialogFooter>
          <Button variant="ghost" onClick={onClose} disabled={running || pending}>
            Close
          </Button>
          <Button disabled={running || pending || parsed.length === 0} onClick={submit}>
            {running ? (
              <Loader2 className="size-4 animate-spin" aria-hidden />
            ) : (
              <FileUp className="size-4" aria-hidden />
            )}
            Import {parsed.length > 0 ? `${parsed.length} row${parsed.length === 1 ? '' : 's'}` : ''}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
