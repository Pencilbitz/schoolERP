'use client';

import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import {
  AlertTriangle,
  IdCard,
  Loader2,
  Pencil,
  ShieldCheck,
  Sparkles,
  Users,
} from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';

import { DataTable } from '@/components/shared/data-table';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  createCustomAccess,
  setStaffRoles,
  type StaffRolesOutcome,
} from '@/features/access/actions';
import type {
  AssignableRole,
  RoleAssignmentData,
  StaffRoleRow,
} from '@/features/access/role-assignment';
import { useTransition } from '@/hooks/use-transition';
import { toastResult } from '@/lib/forms';
import { cn } from '@/lib/utils';

const ALL = '__all__';
const NONE = '__none__';
const ADMINS = '__admins__';

/** A row the screen may change: not an administrator, not the person saving. */
const editable = (row: StaffRoleRow) => !row.is_admin && !row.is_self;

/** The toast after a save, in the order somebody reads it. */
function report(outcome: StaffRolesOutcome) {
  const parts: string[] = [];
  if (outcome.updated) parts.push(`${outcome.updated} updated`);
  if (outcome.noLogin) {
    parts.push(
      `${outcome.noLogin} without a login keep${outcome.noLogin === 1 ? 's' : ''} one role, given to the login when it is created`,
    );
  }
  if (outcome.skipped) parts.push(`${outcome.skipped} skipped (administrators or you)`);
  if (parts.length) toast.success(`Roles saved: ${parts.join('; ')}.`);
  if (outcome.failedNames.length) {
    toast.error(
      `Not saved for ${outcome.failedNames.join(', ')}: their login is not attached to this school. Open them on User accounts.`,
    );
  }
}

export function RoleAssignment({
  staff,
  roles,
  parentRole,
  parentLogins,
  canEdit,
}: RoleAssignmentData & { canEdit: boolean }) {
  const [filter, setFilter] = useState<string>(ALL);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [editing, setEditing] = useState<StaffRoleRow[] | null>(null);

  const roleById = useMemo(() => new Map(roles.map((role) => [role.id, role] as const)), [roles]);

  const counts = useMemo(() => {
    const byRole = new Map<string, number>();
    let none = 0;
    let admins = 0;
    // Administrators are counted once, as administrators: the role they also
    // hold decides nothing for them, and counting it would list them twice.
    for (const row of staff) {
      if (row.is_admin) {
        admins += 1;
        continue;
      }
      if (row.role_ids.length === 0) none += 1;
      for (const id of row.role_ids) byRole.set(id, (byRole.get(id) ?? 0) + 1);
    }
    return { byRole, none, admins };
  }, [staff]);

  const visible = useMemo(() => {
    switch (filter) {
      case ALL:
        return staff;
      case NONE:
        return staff.filter((row) => !row.is_admin && row.role_ids.length === 0);
      case ADMINS:
        return staff.filter((row) => row.is_admin);
      default:
        return staff.filter((row) => !row.is_admin && row.role_ids.includes(filter));
    }
  }, [staff, filter]);

  const selected = staff.filter((row) => selection[row.id] && editable(row));

  const columns = useMemo<ColumnDef<StaffRoleRow, unknown>[]>(
    () => [
      {
        id: 'select',
        enableSorting: false,
        enableHiding: false,
        header: ({ table }) => (
          <Checkbox
            checked={
              table.getIsAllPageRowsSelected() ||
              (table.getIsSomePageRowsSelected() && 'indeterminate')
            }
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(Boolean(value))}
            aria-label="Select all"
            disabled={!canEdit}
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected() && editable(row.original)}
            onCheckedChange={(value) => row.toggleSelected(Boolean(value))}
            aria-label={`Select ${row.original.name}`}
            disabled={!canEdit || !editable(row.original)}
          />
        ),
      },
      {
        id: 'name',
        header: 'Staff member',
        meta: 'Staff member',
        accessorFn: (row) => `${row.name} ${row.employee_no ?? ''} ${row.detail}`,
        cell: ({ row }) => (
          <div className="min-w-0">
            <p className="truncate font-medium">
              {row.original.name}
              {row.original.is_self && (
                <span className="ml-2 text-xs font-normal text-muted-foreground">(you)</span>
              )}
            </p>
            <p className="truncate text-xs text-muted-foreground">{row.original.detail || '—'}</p>
          </div>
        ),
      },
      {
        accessorKey: 'employee_no',
        header: 'Employee ID',
        meta: 'Employee ID',
        cell: ({ row }) => <span className="tabular-nums">{row.original.employee_no ?? '—'}</span>,
      },
      {
        id: 'login',
        header: 'Login',
        meta: 'Login',
        enableSorting: false,
        cell: ({ row }) =>
          !row.original.has_login ? (
            <span className="text-sm text-muted-foreground">Not created yet</span>
          ) : row.original.login_enabled ? (
            <Badge variant="outline">Can sign in</Badge>
          ) : (
            <Badge variant="secondary">Login off</Badge>
          ),
      },
      {
        id: 'roles',
        header: 'Roles',
        meta: 'Roles',
        enableSorting: false,
        cell: ({ row }) => {
          if (row.original.is_admin) {
            return (
              <span className="inline-flex items-center gap-1.5 text-sm text-muted-foreground">
                <ShieldCheck className="size-4 text-primary-strong" aria-hidden />
                Administrator · full access
              </span>
            );
          }
          if (row.original.role_ids.length === 0) {
            return (
              <span className="inline-flex items-center gap-1.5 text-sm text-warning-foreground">
                <AlertTriangle className="size-3.5" aria-hidden />
                No role
              </span>
            );
          }
          return (
            <div className="flex flex-wrap gap-1">
              {row.original.role_ids.map((id) => (
                <Badge key={id} variant="secondary" className="font-normal">
                  {roleById.get(id)?.name ?? 'Unknown role'}
                </Badge>
              ))}
            </div>
          );
        },
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) =>
          canEdit && editable(row.original) ? (
            <Button
              variant="ghost"
              size="sm"
              className="gap-1.5"
              onClick={() => setEditing([row.original])}
            >
              <Pencil className="size-3.5" aria-hidden />
              Change
            </Button>
          ) : null,
      },
    ],
    [canEdit, roleById],
  );

  const chips: { value: string; label: string; count: number }[] = [
    { value: ALL, label: 'All staff', count: staff.length },
    { value: NONE, label: 'No role', count: counts.none },
    ...roles
      .filter((role) => counts.byRole.get(role.id))
      .map((role) => ({ value: role.id, label: role.name, count: counts.byRole.get(role.id) ?? 0 })),
    ...(counts.admins ? [{ value: ADMINS, label: 'Administrators', count: counts.admins }] : []),
  ];

  const withRole = staff.filter((row) => row.is_admin || row.role_ids.length > 0).length;

  return (
    <div className="space-y-5">
      <div className="grid gap-3 sm:grid-cols-2">
        <section className="surface-card flex items-start gap-3 p-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground">
            <IdCard className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="flex items-baseline gap-2">
              <span className="font-semibold">Staff</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {withRole} of {staff.length} have a role
              </span>
            </p>
            <p className="mt-0.5 text-xs text-muted-foreground">
              Give one role, several, or custom access made for one person.
            </p>
            {counts.none > 0 && (
              <button
                type="button"
                onClick={() => setFilter(NONE)}
                className="mt-1.5 inline-flex items-center gap-1 rounded-full bg-warning-subtle px-2 py-0.5 text-[11px] font-medium text-warning-foreground"
              >
                <AlertTriangle className="size-3" aria-hidden />
                {counts.none} with no role
              </button>
            )}
          </div>
        </section>

        <section className="surface-card flex items-start gap-3 p-4">
          <span className="flex size-10 shrink-0 items-center justify-center rounded-lg bg-muted text-muted-foreground">
            <Users className="size-5" aria-hidden />
          </span>
          <div className="min-w-0">
            <p className="flex items-baseline gap-2">
              <span className="font-semibold">Parents</span>
              <span className="text-xs text-muted-foreground tabular-nums">
                {parentLogins} parent login{parentLogins === 1 ? '' : 's'}
              </span>
            </p>
            {parentRole ? (
              <>
                <p className="mt-0.5 text-xs text-muted-foreground">
                  Always the default role, <span className="font-medium text-foreground">{parentRole.name}</span>{' '}
                  ({parentRole.pages} page{parentRole.pages === 1 ? '' : 's'}). Parents are not assigned
                  roles. To change what every family can open, edit this one role.
                </p>
                {canEdit && (
                  <Link
                    href={`/settings/roles/${parentRole.id}`}
                    className="mt-1.5 inline-block text-xs font-medium text-primary-strong underline underline-offset-4"
                  >
                    Edit the {parentRole.name} role
                  </Link>
                )}
              </>
            ) : (
              <p className="mt-0.5 text-xs text-muted-foreground">
                The default Parent role is created with the first parent login.
              </p>
            )}
          </div>
        </section>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        <span className="eyebrow">Show</span>
        <div
          role="radiogroup"
          aria-label="Filter by role"
          className="inline-flex max-w-full flex-wrap gap-1 rounded-lg bg-muted p-1"
        >
          {chips.map((chip) => {
            const active = chip.value === filter;
            return (
              <button
                key={chip.value}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setFilter(chip.value)}
                className={cn(
                  'rounded-md px-2.5 py-1 text-xs font-medium transition-colors',
                  active
                    ? 'bg-card text-foreground shadow-sm'
                    : 'text-muted-foreground hover:text-foreground',
                )}
              >
                {chip.label}
                <span className="ml-1 tabular-nums opacity-70">{chip.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {selected.length > 0 && (
        <div className="sticky top-2 z-20 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary-subtle px-4 py-3 shadow-sm">
          <p className="text-sm font-medium text-primary-subtle-foreground">
            {selected.length} staff member{selected.length === 1 ? '' : 's'} selected
          </p>
          <div className="flex flex-wrap gap-2">
            <Button size="sm" onClick={() => setEditing(selected)}>
              <ShieldCheck className="size-4" aria-hidden />
              Assign roles ({selected.length})
            </Button>
            <Button size="sm" variant="ghost" onClick={() => setSelection({})}>
              Clear
            </Button>
          </div>
        </div>
      )}

      <DataTable
        columns={columns}
        data={visible}
        searchPlaceholder="Search by name, employee ID or department…"
        emptyTitle={staff.length === 0 ? 'No staff yet' : 'Nobody matches that filter'}
        emptyDescription={
          staff.length === 0
            ? 'Add staff in the Staff Room, then give them roles here.'
            : 'Pick another filter above.'
        }
        getRowId={(row) => row.id}
        rowSelection={selection}
        onRowSelectionChange={setSelection}
      />

      {editing && (
        <RolesDialog
          people={editing}
          roles={roles}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            setSelection({});
          }}
        />
      )}
    </div>
  );
}

/**
 * Tick the roles for one person, or for a batch.
 *
 * One person: the boxes start as what they hold, and saving makes that the
 * whole set. A batch: the boxes start empty and the default is to ADD — five
 * teachers being given "Exam cell" should not lose "Teacher" — with replace a
 * deliberate second choice.
 */
function RolesDialog({
  people,
  roles,
  onClose,
  onSaved,
}: {
  people: StaffRoleRow[];
  roles: AssignableRole[];
  onClose: () => void;
  onSaved: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const single = people.length === 1 ? people[0] : null;
  const oneOnly = Boolean(single && !single.has_login);

  const [picked, setPicked] = useState<Set<string>>(() => new Set(single?.role_ids ?? []));
  const [mode, setMode] = useState<'replace' | 'add'>(single ? 'replace' : 'add');
  const [copyFrom, setCopyFrom] = useState<string>(single?.role_ids[0] ?? NONE);

  const noLogin = people.filter((row) => !row.has_login).length;

  function toggle(id: string, on: boolean) {
    setPicked((current) => {
      // Without a login there is one role to hold, so ticking one is choosing it.
      if (oneOnly) return new Set(on ? [id] : []);
      const next = new Set(current);
      if (on) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  function save() {
    startTransition(async () => {
      const outcome = toastResult(
        await setStaffRoles({
          staffIds: people.map((row) => row.id),
          // In the order they are listed, so "the first" is the one they read first.
          roleIds: roles.filter((role) => picked.has(role.id)).map((role) => role.id),
          mode,
        }),
      );
      if (!outcome) return;
      report(outcome);
      onSaved();
      router.refresh();
    });
  }

  function createCustom() {
    if (!single) return;
    startTransition(async () => {
      const created = toastResult(
        await createCustomAccess({
          staffId: single.id,
          copyFromRoleId: copyFrom === NONE ? null : copyFrom,
        }),
      );
      if (!created) return;
      toast.success(`${created.name} created and given to ${single.name}. Tick the pages it opens.`);
      onSaved();
      router.push(`/settings/roles/${created.roleId}`);
    });
  }

  const title = single ? `Roles for ${single.name}` : `Roles for ${people.length} staff members`;

  return (
    <Dialog open onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>
            {oneOnly
              ? 'They have no login yet, so pick one role. Their login gets it when it is created; you can add more roles after that.'
              : 'Tick every role they need. They can open everything those roles open together.'}
          </DialogDescription>
        </DialogHeader>

        {!single && (
          <div
            role="radiogroup"
            aria-label="How to apply"
            className="grid gap-2 sm:grid-cols-2"
          >
            {(
              [
                ['add', 'Add to their roles', 'Everyone keeps the roles they have.'],
                ['replace', 'Replace their roles', 'Everyone ends with exactly these.'],
              ] as const
            ).map(([value, label, hint]) => (
              <button
                key={value}
                type="button"
                role="radio"
                aria-checked={mode === value}
                onClick={() => setMode(value)}
                className={cn(
                  'rounded-lg border p-3 text-left transition-colors',
                  mode === value
                    ? 'border-primary/50 bg-primary-subtle/40'
                    : 'border-border hover:bg-accent/30',
                )}
              >
                <span className="block text-sm font-medium">{label}</span>
                <span className="block text-xs text-muted-foreground">{hint}</span>
              </button>
            ))}
          </div>
        )}

        <div className="max-h-[45vh] space-y-1.5 overflow-y-auto pr-1">
          {roles.length === 0 ? (
            <p className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
              This school has no staff roles yet. Create one on{' '}
              <Link href="/settings/roles" className="font-medium underline underline-offset-4">
                Roles &amp; permissions
              </Link>
              .
            </p>
          ) : (
            roles.map((role) => {
              const on = picked.has(role.id);
              return (
                <label
                  key={role.id}
                  className={cn(
                    'flex cursor-pointer items-start gap-3 rounded-lg border p-3 transition-colors',
                    on ? 'border-primary/50 bg-primary-subtle/30' : 'border-border hover:bg-accent/30',
                  )}
                >
                  <Checkbox
                    checked={on}
                    onCheckedChange={(value) => toggle(role.id, Boolean(value))}
                    className="mt-0.5"
                  />
                  <span className="min-w-0 flex-1">
                    <span className="flex items-baseline justify-between gap-2">
                      <span className="text-sm font-medium">{role.name}</span>
                      <span
                        className={cn(
                          'shrink-0 text-xs tabular-nums',
                          role.pages === 0 ? 'text-warning-foreground' : 'text-muted-foreground',
                        )}
                      >
                        {role.pages === 0 ? 'No pages yet' : `${role.pages} page${role.pages === 1 ? '' : 's'}`}
                      </span>
                    </span>
                    {role.description && (
                      <span className="block text-xs text-muted-foreground">{role.description}</span>
                    )}
                  </span>
                </label>
              );
            })
          )}
        </div>

        {!single && noLogin > 0 && (
          <p className="rounded-lg bg-muted px-3 py-2 text-xs text-muted-foreground">
            {noLogin} of them {noLogin === 1 ? 'has' : 'have'} no login yet and can hold only one role
            until it is created. {mode === 'add' ? 'Anyone who already has one keeps it; the rest get' : 'They get'}{' '}
            the first ticked role.
          </p>
        )}

        {single && (
          <div className="space-y-2 rounded-lg border border-dashed p-3">
            <p className="flex items-center gap-1.5 text-sm font-medium">
              <Sparkles className="size-4 text-primary-strong" aria-hidden />
              Custom access for {single.name.split(' ')[0]}
            </p>
            <p className="text-xs text-muted-foreground">
              None of these fit? Make a role just for them, starting from a copy of an existing role.
              It replaces the roles they hold, and opens next so you can tick its pages.
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Select value={copyFrom} onValueChange={setCopyFrom} disabled={pending}>
                <SelectTrigger size="sm" className="w-56">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value={NONE}>Start empty</SelectItem>
                  {roles.map((role) => (
                    <SelectItem key={role.id} value={role.id}>
                      Copy of {role.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <Button size="sm" variant="outline" onClick={createCustom} disabled={pending}>
                Create custom access
              </Button>
            </div>
          </div>
        )}

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose} disabled={pending}>
            Cancel
          </Button>
          <Button type="button" onClick={save} disabled={pending || picked.size === 0}>
            {pending && <Loader2 className="size-4 animate-spin" aria-hidden />}
            Save roles
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
