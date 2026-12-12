'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { KeyRound, Mail, Phone, Plus, Users } from '@/components/icon-set';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useMemo, useState, type ReactNode } from 'react';

import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { DataTable } from '@/components/shared/data-table';
import {
  departmentTone,
  departmentTones,
  NO_DEPARTMENT_TONE,
  type DepartmentTone,
} from '@/features/staff/department-tone';
import { formatDate, formatRelative, fullName, initials } from '@/lib/format';
import { cn } from '@/lib/utils';
import type { RecordStatus } from '@/types/database';

export interface StaffListItem {
  id: string;
  employee_no: string | null;
  first_name: string;
  last_name: string | null;
  gender: string | null;
  email: string | null;
  phone: string | null;
  photo_url: string | null;
  department: string | null;
  designation: string | null;
  department_id: string | null;
  designation_id: string | null;
  role_id: string | null;
  reporting_head_id: string | null;
  date_of_joining: string | null;
  status: RecordStatus;
  username: string | null;
  login_enabled: boolean;
  created_at: string;
}

const ALL = '__all__';
/** The bucket for people whose department has never been filled in. */
const NONE = '__none__';

export function StaffTable({
  staff,
  departments,
  canEdit,
  canManageAccounts,
}: {
  staff: StaffListItem[];
  departments: { id: string; name: string }[];
  canEdit: boolean;
  canManageAccounts: boolean;
}) {
  const router = useRouter();
  const [departmentFilter, setDepartmentFilter] = useState(ALL);
  const [statusFilter, setStatusFilter] = useState<'all' | RecordStatus>('all');

  const tones = useMemo(() => departmentTones(departments), [departments]);

  /*
   * The status filter narrows the population the department chips count, and
   * the department filter does not. A chip has to answer "how many would I get
   * if I pressed this", which is only true of a population the chip itself is
   * not already narrowing.
   */
  const byStatus = useMemo(
    () => staff.filter((member) => statusFilter === 'all' || member.status === statusFilter),
    [staff, statusFilter],
  );

  const filtered = useMemo(
    () =>
      byStatus.filter((member) => {
        if (departmentFilter === ALL) return true;
        if (departmentFilter === NONE) return !member.department_id;
        return member.department_id === departmentFilter;
      }),
    [byStatus, departmentFilter],
  );

  /*
   * Only the departments that actually have somebody in them. A school's
   * catalogue outlives its staffing, and a strip of thirty chips, twenty of
   * which filter to nothing, is a worse index than no index at all.
   */
  const chips = useMemo(() => {
    const counts = new Map<string, number>();
    let unassigned = 0;
    for (const member of byStatus) {
      if (!member.department_id) unassigned += 1;
      else counts.set(member.department_id, (counts.get(member.department_id) ?? 0) + 1);
    }

    const listed = departments
      .filter((department) => counts.has(department.id))
      .map((department) => ({
        value: department.id,
        label: department.name,
        count: counts.get(department.id) ?? 0,
        tone: departmentTone(tones, department.id),
      }));

    return unassigned > 0
      ? [
          ...listed,
          { value: NONE, label: 'No department', count: unassigned, tone: NO_DEPARTMENT_TONE },
        ]
      : listed;
  }, [byStatus, departments, tones]);

  /*
   * Who reports to whom, resolved against the rows already on the page.
   *
   * `staff.reporting_head_id` points at another staff row, and the page fetches
   * every one of them — so this is a lookup rather than a second query or an
   * embedded self-join. It is built from `staff` and not from `filtered`: a
   * manager who is inactive, or who sits in a department the strip is currently
   * filtering out, is still that person's manager and must still be named.
   */
  const heads = useMemo(
    () =>
      new Map(
        staff.map((member) => [
          member.id,
          {
            name: fullName(member.first_name, member.last_name),
            designation: member.designation,
            department_id: member.department_id,
          },
        ]),
      ),
    [staff],
  );

  const columns = useMemo<ColumnDef<StaffListItem, unknown>[]>(
    () => [
      {
        id: 'name',
        header: 'Staff member',
        meta: 'Staff member',
        accessorFn: (row) =>
          `${fullName(row.first_name, row.last_name)} ${row.employee_no ?? ''} ${row.phone ?? ''}`,
        cell: ({ row }) => {
          const tone = departmentTone(tones, row.original.department_id);
          const name = fullName(row.original.first_name, row.original.last_name);

          return (
            <div className="flex items-center gap-3">
              {/* The department, as a tick down the start of the row — the
                  colour groups a mixed page before a word of it is read. */}
              <span className={cn('h-9 w-1 shrink-0 rounded-full', tone.rail)} aria-hidden />

              <Avatar className="size-9 shrink-0">
                {row.original.photo_url && <AvatarImage src={row.original.photo_url} alt="" />}
                <AvatarFallback
                  className={cn('text-xs font-semibold ring-1 ring-inset', tone.avatar)}
                >
                  {initials(name)}
                </AvatarFallback>
              </Avatar>

              <div className="min-w-0">
                <p className="truncate font-medium">{name}</p>
                <p className="truncate text-xs tabular-nums text-muted-foreground">
                  {row.original.employee_no ?? 'No employee ID'}
                </p>
              </div>
            </div>
          );
        },
      },
      {
        id: 'role',
        header: 'Department',
        meta: 'Department',
        accessorFn: (row) => `${row.department ?? ''} ${row.designation ?? ''}`,
        cell: ({ row }) => {
          const tone = departmentTone(tones, row.original.department_id);

          return (
            <div className="min-w-0 space-y-1">
              <span
                className={cn(
                  'inline-flex w-fit items-center gap-1.5 rounded-md px-2 py-0.5',
                  'text-xs font-medium ring-1 ring-inset',
                  tone.chip,
                )}
              >
                <span className={cn('size-1.5 shrink-0 rounded-full', tone.dot)} aria-hidden />
                {row.original.department ?? 'No department'}
              </span>
              <p className="truncate text-xs text-muted-foreground">
                {row.original.designation ?? '—'}
              </p>
            </div>
          );
        },
      },
      {
        id: 'contact',
        header: 'Contact',
        meta: 'Contact',
        accessorFn: (row) => `${row.phone ?? ''} ${row.email ?? ''}`,
        cell: ({ row }) => (
          <div className="min-w-0 space-y-1">
            <p className="flex items-center gap-1.5 truncate text-sm">
              <Phone className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
              {row.original.phone ?? '—'}
            </p>
            {row.original.email && (
              <p className="flex items-center gap-1.5 truncate text-xs text-muted-foreground">
                <Mail className="size-3.5 shrink-0" aria-hidden />
                {row.original.email}
              </p>
            )}
          </div>
        ),
      },
      {
        accessorKey: 'date_of_joining',
        header: 'Joined',
        meta: 'Joined',
        cell: ({ row }) => (
          <div className="space-y-1">
            <p className="text-sm tabular-nums">{formatDate(row.original.date_of_joining)}</p>
            {row.original.date_of_joining && (
              <p className="text-xs text-muted-foreground">
                {formatRelative(row.original.date_of_joining)}
              </p>
            )}
          </div>
        ),
      },
      {
        id: 'account',
        header: 'Account',
        meta: 'Account',
        accessorFn: (row) => (row.login_enabled ? 'active' : 'none'),
        cell: ({ row }) => (
          <div className="flex flex-wrap gap-1">
            <Badge variant={row.original.status === 'active' ? 'success' : 'secondary'}>
              {row.original.status === 'active' ? 'Active' : 'Inactive'}
            </Badge>
            {row.original.login_enabled ? (
              /*
               * The username, when there is one to show. A login minted from an
               * email has no separate username, and the badge used to render as
               * a key icon with nothing beside it — a chip that looked broken
               * rather than one that said "this person can sign in".
               */
              <Badge variant="info" className="gap-1">
                <KeyRound className="size-3" aria-hidden />
                {row.original.username ?? 'Login'}
              </Badge>
            ) : (
              <Badge variant="outline" className="text-muted-foreground">
                No login
              </Badge>
            )}
          </div>
        ),
      },
      {
        id: 'reporting_head',
        header: 'Reporting head',
        meta: 'Reporting head',
        /*
         * The manager's name feeds the search box as well as the column, so
         * typing a manager's name lists their whole team — the question this
         * column gets asked far more often than "who does this one person
         * report to".
         */
        accessorFn: (row) => heads.get(row.reporting_head_id ?? '')?.name ?? '',
        cell: ({ row }) => {
          const head = heads.get(row.original.reporting_head_id ?? '');

          /*
           * Two different blanks, said differently. Nobody set a reporting head
           * — that is a gap somebody can fill. A head who is set but no longer
           * on the list is a dangling pointer, and calling it "not set" would
           * send them to fix a field that already has a value in it.
           */
          if (!head) {
            return (
              <span className="text-sm text-muted-foreground">
                {row.original.reporting_head_id ? 'Not on the list' : '—'}
              </span>
            );
          }

          const tone = departmentTone(tones, head.department_id);

          return (
            <div className="flex items-center gap-2">
              <span
                className={cn(
                  'flex size-6 shrink-0 items-center justify-center rounded-full',
                  'text-[0.625rem] font-semibold ring-1 ring-inset',
                  tone.avatar,
                )}
                aria-hidden
              >
                {initials(head.name)}
              </span>
              <div className="min-w-0">
                <p className="truncate text-sm">{head.name}</p>
                {head.designation && (
                  <p className="truncate text-xs text-muted-foreground">{head.designation}</p>
                )}
              </div>
            </div>
          );
        },
      },
    ],
    [heads, tones],
  );

  return (
    <div className="space-y-3">
      <DepartmentChips
        chips={chips}
        total={byStatus.length}
        value={departmentFilter}
        onChange={setDepartmentFilter}
      />

      <DataTable
        columns={columns}
        data={filtered}
        searchPlaceholder="Search by name, employee ID or phone…"
        getRowId={(row) => row.id}
        onRowClick={(row) => router.push(`/staff/${row.id}`)}
        emptyTitle="No staff yet"
        emptyDescription="Add your teaching and administrative staff to build the directory."
        emptyAction={
          canEdit ? (
            <Button asChild>
              <Link href="/staff/new">
                <Plus className="size-4" aria-hidden />
                Add staff
              </Link>
            </Button>
          ) : undefined
        }
        toolbar={() => (
          <div className="flex flex-wrap items-center gap-2">
            <Select
              value={statusFilter}
              onValueChange={(value) => setStatusFilter(value as typeof statusFilter)}
            >
              <SelectTrigger size="sm" className="w-32" aria-label="Filter by status">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All statuses</SelectItem>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="inactive">Inactive</SelectItem>
              </SelectContent>
            </Select>

            {canManageAccounts && (
              <Button asChild size="sm" variant="outline">
                <Link href="/settings/accounts">
                  <KeyRound className="size-4" aria-hidden />
                  Activate logins
                </Link>
              </Button>
            )}

            {canEdit && (
              <Button asChild size="sm">
                <Link href="/staff/new">
                  <Plus className="size-4" aria-hidden />
                  Add staff
                </Link>
              </Button>
            )}
          </div>
        )}
      />
    </div>
  );
}

/**
 * The departments, as a strip of coloured filters above the table.
 *
 * This replaced a department dropdown, which hid both the list of departments
 * and their sizes behind a click: you could not see that Academics has five
 * people and Accounts has one without opening the menu, choosing, and reading
 * the row count afterwards. The strip is the index and the filter at once, and
 * it carries the same colours the rows below are ticked with, so pressing a
 * chip and scanning for its colour are the same gesture.
 */
function DepartmentChips({
  chips,
  total,
  value,
  onChange,
}: {
  chips: { value: string; label: string; count: number; tone: DepartmentTone }[];
  total: number;
  value: string;
  onChange: (value: string) => void;
}) {
  if (chips.length === 0) return null;

  return (
    <div
      className="-mx-1 flex flex-wrap items-center gap-2 px-1"
      role="group"
      aria-label="Filter by department"
    >
      <Chip
        active={value === ALL}
        onClick={() => onChange(ALL)}
        activeClassName="bg-primary-subtle text-primary-subtle-foreground ring-primary/25"
      >
        <Users className="size-3.5 shrink-0" aria-hidden />
        All staff
        <Count active={value === ALL}>{total}</Count>
      </Chip>

      {chips.map((chip) => (
        <Chip
          key={chip.value}
          active={value === chip.value}
          /* Pressing the chip you are already on clears the filter — the way
             back to everybody, without hunting for the "All staff" chip. */
          onClick={() => onChange(value === chip.value ? ALL : chip.value)}
          activeClassName={chip.tone.chip}
        >
          <span className={cn('size-2 shrink-0 rounded-full', chip.tone.dot)} aria-hidden />
          {chip.label}
          <Count active={value === chip.value}>{chip.count}</Count>
        </Chip>
      ))}
    </div>
  );
}

function Chip({
  active,
  onClick,
  activeClassName,
  children,
}: {
  active: boolean;
  onClick: () => void;
  activeClassName: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-3 py-1.5',
        'text-xs font-medium ring-1 ring-inset transition-colors',
        'focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none',
        active
          ? cn('shadow-xs', activeClassName)
          : 'bg-card text-muted-foreground ring-border hover:bg-accent hover:text-accent-foreground',
      )}
    >
      {children}
    </button>
  );
}

function Count({ active, children }: { active: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        'rounded-full px-1.5 text-[0.6875rem] tabular-nums',
        active ? 'bg-background/60' : 'bg-muted text-muted-foreground',
      )}
    >
      {children}
    </span>
  );
}
