'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import {
  Building2,
  IdCard,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserRound,
  Users,
  UserX,
} from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { Input } from '@/components/ui/input';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { SelectField, TextField, type Option } from '@/components/shared/form-fields';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState } from '@/components/shared/states';
import {
  createDepartment,
  createDesignation,
  deleteDepartment,
  deleteDesignation,
  updateDepartment,
  updateDesignation,
} from '@/features/organization/actions';
import {
  departmentSchema,
  designationSchema,
  type DepartmentFormValues,
  type DepartmentInput,
  type DesignationInput,
} from '@/features/organization/schema';
import { departmentTone, departmentTones } from '@/features/staff/department-tone';
import { useTransition } from '@/hooks/use-transition';
import { initials } from '@/lib/format';
import { handleActionResult, toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';
import type { DepartmentRow, DesignationRow } from '@/types/database';

interface Props {
  departments: DepartmentRow[];
  designations: DesignationRow[];
  staffByDepartment: Record<string, number>;
  staffByDesignation: Record<string, number>;
  headNames: Record<string, string>;
  staffOptions: Option[];
  unassignedStaff: number;
  totalStaff: number;
  canEdit: boolean;
}

/** "3 titles", but "1 title". */
function count(value: number, singular: string, plural = `${singular}s`): string {
  return `${value} ${value === 1 ? singular : plural}`;
}

/**
 * Two lists that are really one list.
 *
 * A designation only means anything inside a department — "Senior Teacher" in
 * Teaching is not the "Senior Teacher" row Transport would create — so the two
 * masters are shown as a master-detail pair rather than as two tables stacked
 * up the page. The left column is the whole of the first master and stays put;
 * the right column is the department you are standing in.
 */
export function DepartmentsManager({
  departments,
  designations,
  staffByDepartment,
  staffByDesignation,
  headNames,
  staffOptions,
  unassignedStaff,
  totalStaff,
  canEdit,
}: Props) {
  const router = useRouter();
  const [selectedId, setSelectedId] = useState<string | null>(departments[0]?.id ?? null);
  const [query, setQuery] = useState('');
  const [deptDialog, setDeptDialog] = useState<{ open: boolean; record: DepartmentRow | null }>({
    open: false,
    record: null,
  });
  const [desigDialog, setDesigDialog] = useState<{ open: boolean; record: DesignationRow | null }>({
    open: false,
    record: null,
  });

  // The colours the staff list already paints departments in, assigned by the
  // same rule, so "Science" is the same violet on both screens.
  const tones = useMemo(() => departmentTones(departments), [departments]);

  const byDepartment = useMemo(() => {
    const map = new Map<string, DesignationRow[]>();
    for (const row of designations) {
      const list = map.get(row.department_id);
      if (list) list.push(row);
      else map.set(row.department_id, [row]);
    }
    return map;
  }, [designations]);

  // Search matches a department's own name OR any job title inside it: people
  // look for "Lab Assistant" far more often than for the department that
  // happens to hold it, and a title is otherwise invisible until you click.
  const visible = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return departments;
    return departments.filter(
      (row) =>
        row.name.toLowerCase().includes(term) ||
        (byDepartment.get(row.id) ?? []).some((d) => d.name.toLowerCase().includes(term)),
    );
  }, [byDepartment, departments, query]);

  const selected = useMemo(
    () => visible.find((d) => d.id === selectedId) ?? visible[0] ?? null,
    [visible, selectedId],
  );

  const scopedDesignations = selected ? (byDepartment.get(selected.id) ?? []) : [];
  const emptyDepartments = departments.filter((row) => !byDepartment.has(row.id)).length;

  if (departments.length === 0) {
    return (
      <>
        <EmptyState
          icon={Building2}
          title="No departments yet"
          description="Departments such as Teaching, Administration or Transport group your staff records."
          action={
            canEdit ? (
              <Button onClick={() => setDeptDialog({ open: true, record: null })}>
                <Plus className="size-4" aria-hidden />
                Add department
              </Button>
            ) : undefined
          }
        />
        <DepartmentDialog
          open={deptDialog.open}
          record={deptDialog.record}
          staffOptions={staffOptions}
          onClose={() => setDeptDialog({ open: false, record: null })}
        />
      </>
    );
  }

  return (
    <div className="space-y-5">
      {/* The four numbers somebody opens this page to check: how many groups
          exist, how many titles hang off them, and whether every staff record
          has landed in one. The last tile is the only actionable one. */}
      <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <StatCard
          label="Departments"
          value={departments.length}
          hint={
            emptyDepartments > 0
              ? `${emptyDepartments} with no job titles yet`
              : 'Every one has job titles'
          }
          icon={Building2}
          tone="primary"
          index={0}
        />
        <StatCard
          label="Designations"
          value={designations.length}
          hint="Job titles across all departments"
          icon={IdCard}
          tone="info"
          index={1}
        />
        <StatCard
          label="Staff placed"
          value={totalStaff - unassignedStaff}
          hint={`of ${count(totalStaff, 'active staff record')}`}
          icon={Users}
          tone="success"
          index={2}
        />
        <StatCard
          label="No department"
          value={unassignedStaff}
          hint={unassignedStaff > 0 ? 'Records with a gap' : 'Every record is placed'}
          icon={UserX}
          tone={unassignedStaff > 0 ? 'warning' : 'neutral'}
          index={3}
        />
      </div>

      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,20rem)_minmax(0,1fr)]">
        {/* ------------------------------------------------------------------ */}
        {/* The departments                                                     */}
        {/* ------------------------------------------------------------------ */}
        <Card className="gap-0 py-0 lg:sticky lg:top-4">
          <div className="space-y-3 border-b border-border p-3">
            <div className="flex items-center justify-between gap-2 px-1">
              <p className="eyebrow">Departments</p>
              <Badge variant="secondary" className="tabular-nums">
                {visible.length === departments.length
                  ? departments.length
                  : `${visible.length} of ${departments.length}`}
              </Badge>
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
                aria-hidden
              />
              <Input
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Search departments or titles"
                aria-label="Search departments or job titles"
                className="pl-8"
              />
            </div>
          </div>

          {visible.length === 0 ? (
            <p className="px-4 py-8 text-center text-sm text-muted-foreground">
              Nothing matches “{query.trim()}”.
            </p>
          ) : (
            <ul className="max-h-[28rem] space-y-1 overflow-y-auto p-2 lg:max-h-[32rem]">
              {visible.map((row) => {
                const tone = departmentTone(tones, row.id);
                const isSelected = row.id === selected?.id;

                return (
                  <li key={row.id}>
                    <button
                      type="button"
                      onClick={() => setSelectedId(row.id)}
                      aria-current={isSelected ? 'true' : undefined}
                      className={cn(
                        'flex w-full items-center gap-2.5 rounded-lg py-2 pr-2.5 pl-1.5 text-left',
                        'transition-colors focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
                        isSelected ? tone.wash : 'hover:bg-muted',
                      )}
                    >
                      {/* The tick carries the colour, the wash carries the
                          selection — two signals, so neither has to be read
                          as a hue on its own. */}
                      <span
                        className={cn(
                          'h-8 w-1 shrink-0 rounded-full transition-opacity',
                          tone.rail,
                          isSelected ? 'opacity-100' : 'opacity-45',
                        )}
                        aria-hidden
                      />
                      <span className="min-w-0 flex-1">
                        <span
                          className={cn(
                            'block truncate text-sm',
                            isSelected ? 'font-semibold' : 'font-medium',
                          )}
                        >
                          {row.name}
                        </span>
                        <span className="block truncate text-xs text-muted-foreground">
                          {count((byDepartment.get(row.id) ?? []).length, 'title')} ·{' '}
                          {staffByDepartment[row.id] ?? 0} staff
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}

          {canEdit && (
            <div className="border-t border-border p-2">
              <Button
                className="w-full"
                onClick={() => setDeptDialog({ open: true, record: null })}
              >
                <Plus className="size-4" aria-hidden />
                Add department
              </Button>
            </div>
          )}
        </Card>

        {/* ------------------------------------------------------------------ */}
        {/* The department that is open                                         */}
        {/* ------------------------------------------------------------------ */}
        <Card className="gap-0 py-0">
          {selected && (
            <>
              <div
                className={cn(
                  'flex flex-col gap-4 border-b border-border p-5 sm:flex-row sm:items-start sm:justify-between',
                  departmentTone(tones, selected.id).wash,
                )}
              >
                <div className="flex min-w-0 items-start gap-3">
                  <span
                    className={cn(
                      'flex size-11 shrink-0 items-center justify-center rounded-lg text-sm font-semibold ring-1 ring-inset',
                      departmentTone(tones, selected.id).avatar,
                    )}
                    aria-hidden
                  >
                    {initials(selected.name)}
                  </span>

                  <div className="min-w-0 space-y-1.5">
                    <h2 className="truncate text-lg font-semibold tracking-tight">
                      {selected.name}
                    </h2>
                    <div className="flex flex-wrap items-center gap-1.5">
                      <Badge variant="secondary" className="tabular-nums">
                        <Users className="size-3" aria-hidden />
                        {staffByDepartment[selected.id] ?? 0} staff
                      </Badge>
                      <Badge variant="secondary" className="tabular-nums">
                        <IdCard className="size-3" aria-hidden />
                        {count(scopedDesignations.length, 'designation')}
                      </Badge>
                    </div>
                    {/* The head is only read by level 2 of the leave chain,
                        so an empty one is not an error — but it is a silently
                        skipped approval, which is worth saying out loud. */}
                    <p className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
                      <UserRound className="size-3.5 shrink-0" aria-hidden />
                      {selected.head_staff_id ? (
                        <>Head: {headNames[selected.head_staff_id] ?? 'Unknown staff'}</>
                      ) : (
                        <>
                          No head named — leave approvals skip this level
                          {canEdit && (
                            <button
                              type="button"
                              onClick={() => setDeptDialog({ open: true, record: selected })}
                              className="rounded-sm font-medium text-primary-strong underline underline-offset-2 hover:text-primary-hover focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                            >
                              Assign one
                            </button>
                          )}
                        </>
                      )}
                    </p>
                  </div>
                </div>

                {canEdit && (
                  <div className="flex flex-wrap gap-2 sm:justify-end">
                    <Button
                      size="sm"
                      variant="outline"
                      onClick={() => setDeptDialog({ open: true, record: selected })}
                    >
                      <Pencil className="size-3.5" aria-hidden />
                      Edit
                    </Button>
                    <ConfirmDialog
                      trigger={
                        <Button size="sm" variant="ghost" className="text-destructive">
                          <Trash2 className="size-3.5" aria-hidden />
                          Delete
                        </Button>
                      }
                      title={`Delete ${selected.name}?`}
                      description="Its designations are removed too. Staff assigned to it keep their record but lose the department link."
                      confirmLabel="Delete department"
                      destructive
                      onConfirm={async () => {
                        toastResult(await deleteDepartment(selected.id), 'Department deleted.');
                        setSelectedId(null);
                        router.refresh();
                      }}
                    />
                    <Button size="sm" onClick={() => setDesigDialog({ open: true, record: null })}>
                      <Plus className="size-3.5" aria-hidden />
                      Add designation
                    </Button>
                  </div>
                )}
              </div>

              <CardContent className="p-5">
                {scopedDesignations.length === 0 ? (
                  <EmptyState
                    icon={IdCard}
                    title="No designations yet"
                    description="Add job titles such as Principal, Senior Teacher or Lab Assistant. A staff record chooses one of these once it is assigned to this department."
                    className="py-10"
                    action={
                      canEdit ? (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() => setDesigDialog({ open: true, record: null })}
                        >
                          <Plus className="size-3.5" aria-hidden />
                          Add designation
                        </Button>
                      ) : undefined
                    }
                  />
                ) : (
                  <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border">
                    {scopedDesignations.map((designation) => {
                      const held = staffByDesignation[designation.id] ?? 0;

                      return (
                        <li
                          key={designation.id}
                          className="flex items-center justify-between gap-3 bg-card px-3 py-2.5 transition-colors hover:bg-accent/25"
                        >
                          <div className="flex min-w-0 items-center gap-2.5">
                            <span
                              className={cn(
                                'size-1.5 shrink-0 rounded-full',
                                departmentTone(tones, selected.id).dot,
                              )}
                              aria-hidden
                            />
                            <p className="truncate text-sm font-medium">{designation.name}</p>
                          </div>

                          <div className="flex shrink-0 items-center gap-1">
                            {/* The count is what decides whether a title may
                                safely be deleted, so it sits next to the
                                button that deletes it. */}
                            <span
                              className={cn(
                                'mr-1 text-xs tabular-nums',
                                held > 0 ? 'text-muted-foreground' : 'text-muted-foreground/60',
                              )}
                            >
                              {held === 0 ? 'Unused' : count(held, 'staff', 'staff')}
                            </span>

                            {canEdit && (
                              <>
                                <Button
                                  size="icon"
                                  variant="ghost"
                                  className="size-8"
                                  onClick={() => setDesigDialog({ open: true, record: designation })}
                                  aria-label={`Edit ${designation.name}`}
                                >
                                  <Pencil className="size-3.5" aria-hidden />
                                </Button>
                                <ConfirmDialog
                                  trigger={
                                    <Button
                                      size="icon"
                                      variant="ghost"
                                      className="size-8 text-destructive"
                                      aria-label={`Delete ${designation.name}`}
                                    >
                                      <Trash2 className="size-3.5" aria-hidden />
                                    </Button>
                                  }
                                  title={`Delete ${designation.name}?`}
                                  description="Staff holding this designation keep their record but lose the link."
                                  confirmLabel="Delete"
                                  destructive
                                  onConfirm={async () => {
                                    toastResult(
                                      await deleteDesignation(designation.id),
                                      'Designation deleted.',
                                    );
                                    router.refresh();
                                  }}
                                />
                              </>
                            )}
                          </div>
                        </li>
                      );
                    })}
                  </ul>
                )}
              </CardContent>
            </>
          )}
        </Card>
      </div>

      <DepartmentDialog
        open={deptDialog.open}
        record={deptDialog.record}
        staffOptions={staffOptions}
        onClose={() => setDeptDialog({ open: false, record: null })}
      />
      {selected && (
        <DesignationDialog
          open={desigDialog.open}
          record={desigDialog.record}
          departmentId={selected.id}
          departmentName={selected.name}
          onClose={() => setDesigDialog({ open: false, record: null })}
        />
      )}
    </div>
  );
}

function DepartmentDialog({
  open,
  record,
  staffOptions,
  onClose,
}: {
  open: boolean;
  record: DepartmentRow | null;
  staffOptions: Option[];
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<DepartmentFormValues, unknown, DepartmentInput>({
    resolver: zodResolver(departmentSchema),
    values: { name: record?.name ?? '', head_staff_id: record?.head_staff_id ?? null },
  });

  function onSubmit(values: DepartmentInput) {
    startTransition(async () => {
      const result = record
        ? await updateDepartment(record.id, values)
        : await createDepartment(values);
      // Tested against `result.ok`, not against what the helper returns: an
      // update resolves to `data: null`, which is falsy, so a truthiness test
      // here left the dialog sitting open over a write that had succeeded.
      handleActionResult(form, result, {
        successMessage: record ? 'Department saved.' : 'Department created.',
      });
      if (!result.ok) return;

      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{record ? 'Edit department' : 'Add department'}</DialogTitle>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField
              control={form.control}
              name="name"
              label="Department name"
              placeholder="Teaching"
              required
            />
            <SelectField
              control={form.control}
              name="head_staff_id"
              label="Department head"
              placeholder="Nobody yet"
              description="Signs off level 2 of a leave request from this department. Leave it empty and that level is skipped."
              allowClear
              clearLabel="Nobody"
              options={staffOptions}
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}

function DesignationDialog({
  open,
  record,
  departmentId,
  departmentName,
  onClose,
}: {
  open: boolean;
  record: DesignationRow | null;
  departmentId: string;
  departmentName: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<DesignationInput>({
    resolver: zodResolver(designationSchema),
    values: {
      department_id: record?.department_id ?? departmentId,
      name: record?.name ?? '',
    },
  });

  function onSubmit(values: DesignationInput) {
    startTransition(async () => {
      const result = record
        ? await updateDesignation(record.id, values)
        : await createDesignation(values);
      handleActionResult(form, result, {
        successMessage: record ? 'Designation saved.' : 'Designation created.',
      });
      if (!result.ok) return;

      onClose();
      router.refresh();
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>{record ? 'Rename designation' : 'Add designation'}</DialogTitle>
          {/* Which department this title lands in is the one thing the form
              itself cannot show — the field is fixed, not a picker. */}
          <DialogDescription>
            In <span className="font-medium">{departmentName}</span>
          </DialogDescription>
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <TextField
              control={form.control}
              name="name"
              label="Designation name"
              placeholder="Senior Teacher"
              required
            />
            <DialogFooter>
              <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
                Cancel
              </Button>
              <Button type="submit" disabled={pending}>
                {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                Save
              </Button>
            </DialogFooter>
          </form>
        </Form>
      </DialogContent>
    </Dialog>
  );
}
