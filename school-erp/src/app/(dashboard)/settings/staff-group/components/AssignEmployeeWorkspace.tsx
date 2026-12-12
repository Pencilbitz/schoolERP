'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { Download, Loader2, Search, UserCog, Users, UsersRound, X } from '@/components/icons';
import { toast } from 'sonner';

import { Tickable } from '@/components/shared/board-atoms';
import { EmptyState } from '@/components/shared/states';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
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
import { Input } from '@/components/ui/input';
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { ListPager, PAGE_SIZES } from './ListPager';
import { bulkAssignStaffToGroups, syncStaffGroupAssignments } from '../services/staffGroupService';

interface StaffItem {
  id: string;
  fullName: string;
  employeeId: string;
  designation: string | null;
  department: string | null;
  assignedGroups: { memberId: string; groupId: string; groupName: string }[];
  groupCount: number;
}

interface GroupItem {
  id: string;
  group_name: string;
  description: string | null;
}

/** How many group chips a row shows before the rest fold into a "+n". */
const CHIPS_PER_ROW = 2;

/**
 * Membership, from the employee's side.
 *
 * ── What changed, and why ─────────────────────────────────────────────────
 * The table fetched department and designation, filtered on them and exported
 * them — and never drew either. So the two filters at the top could narrow the
 * list to six rows without those rows ever saying what they had in common, and
 * anyone checking the filter had done what they meant had to trust it. Both are
 * columns now.
 *
 * The groups a person is in were behind a popover on a "2 Groups" pill: a click
 * to answer the one question the page exists to answer. The names are on the
 * row, and only the overflow past the first couple stays behind a click.
 *
 * The bulk bar used to be a button that appeared in the toolbar and pushed the
 * search box sideways as rows were ticked. It is its own strip above the table
 * now, so nothing moves under the pointer, and it says plainly that bulk assign
 * *adds* groups where the single-employee dialog *replaces* them — the two verbs
 * were indistinguishable before, and only one of them can quietly wipe a
 * membership somebody else set.
 */
export function AssignEmployeeWorkspace({
  initialStaff,
  groups,
  departments,
  designations,
}: {
  initialStaff: StaffItem[];
  groups: GroupItem[];
  departments: string[];
  designations: string[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [searchTerm, setSearchTerm] = useState('');
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [designationFilter, setDesignationFilter] = useState('all');
  const [groupFilter, setGroupFilter] = useState('all');

  const [selectedStaffIds, setSelectedStaffIds] = useState<string[]>([]);

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);

  // Single-employee dialog.
  const [assigning, setAssigning] = useState<StaffItem | null>(null);
  const [selectedGroupIds, setSelectedGroupIds] = useState<string[]>([]);

  // Bulk dialog.
  const [bulkOpen, setBulkOpen] = useState(false);
  const [bulkGroupIds, setBulkGroupIds] = useState<string[]>([]);

  // Search inside either dialog's group list, so a school with forty groups is
  // not a scroll.
  const [groupQuery, setGroupQuery] = useState('');

  const filteredStaff = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return initialStaff.filter((s) => {
      if (departmentFilter !== 'all' && s.department !== departmentFilter) return false;
      if (designationFilter !== 'all' && s.designation !== designationFilter) return false;
      if (groupFilter === 'none' && s.groupCount > 0) return false;
      if (groupFilter !== 'all' && groupFilter !== 'none') {
        if (!s.assignedGroups.some((g) => g.groupId === groupFilter)) return false;
      }
      if (!query) return true;
      return (
        s.fullName.toLowerCase().includes(query) || s.employeeId.toLowerCase().includes(query)
      );
    });
  }, [initialStaff, searchTerm, departmentFilter, designationFilter, groupFilter]);

  const totalRows = filteredStaff.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const currentPage = Math.min(page, totalPages);
  const paginatedStaff = useMemo(
    () => filteredStaff.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [filteredStaff, currentPage, pageSize],
  );

  const isFiltered =
    searchTerm.trim().length > 0 ||
    departmentFilter !== 'all' ||
    designationFilter !== 'all' ||
    groupFilter !== 'all';

  const unassignedCount = useMemo(
    () => initialStaff.filter((s) => s.groupCount === 0).length,
    [initialStaff],
  );

  const selectedOnPage = paginatedStaff.filter((s) => selectedStaffIds.includes(s.id)).length;
  const headerCheckboxState: boolean | 'indeterminate' =
    paginatedStaff.length > 0 && selectedOnPage === paginatedStaff.length
      ? true
      : selectedOnPage > 0
        ? 'indeterminate'
        : false;

  const visibleGroups = useMemo(() => {
    const query = groupQuery.trim().toLowerCase();
    if (!query) return groups;
    return groups.filter(
      (g) =>
        g.group_name.toLowerCase().includes(query) ||
        (g.description ?? '').toLowerCase().includes(query),
    );
  }, [groups, groupQuery]);

  function resetFilters() {
    setSearchTerm('');
    setDepartmentFilter('all');
    setDesignationFilter('all');
    setGroupFilter('all');
    setPage(1);
  }

  function toggleSelectPage() {
    const pageIds = paginatedStaff.map((s) => s.id);
    if (headerCheckboxState === true) {
      const drop = new Set(pageIds);
      setSelectedStaffIds((prev) => prev.filter((id) => !drop.has(id)));
    } else {
      setSelectedStaffIds((prev) => Array.from(new Set([...prev, ...pageIds])));
    }
  }

  function toggleStaff(staffId: string) {
    setSelectedStaffIds((prev) =>
      prev.includes(staffId) ? prev.filter((id) => id !== staffId) : [...prev, staffId],
    );
  }

  function openAssign(staff: StaffItem) {
    setAssigning(staff);
    setSelectedGroupIds(staff.assignedGroups.map((g) => g.groupId));
    setGroupQuery('');
  }

  function openBulk() {
    setBulkGroupIds([]);
    setGroupQuery('');
    setBulkOpen(true);
  }

  function handleSaveAssignment() {
    if (!assigning) return;
    const staff = assigning;
    startTransition(async () => {
      try {
        await syncStaffGroupAssignments(staff.id, selectedGroupIds);
        toast.success(`Groups updated for ${staff.fullName}.`);
        setAssigning(null);
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'The assignment could not be saved.');
      }
    });
  }

  function handleSaveBulk() {
    if (selectedStaffIds.length === 0 || bulkGroupIds.length === 0) return;
    const count = selectedStaffIds.length;
    startTransition(async () => {
      try {
        await bulkAssignStaffToGroups(selectedStaffIds, bulkGroupIds);
        toast.success(`${bulkGroupIds.length === 1 ? 'Group' : 'Groups'} added to ${count} ${count === 1 ? 'employee' : 'employees'}.`);
        setBulkOpen(false);
        setSelectedStaffIds([]);
        router.refresh();
      } catch (err) {
        toast.error(err instanceof Error ? err.message : 'The groups could not be assigned.');
      }
    });
  }

  function handleExport() {
    // Quote-doubling, not stripping: a designation like Head of Section ("A")
    // used to end the CSV field early and shift every later column by one.
    const cell = (value: string | null | undefined) => `"${(value ?? '').replace(/"/g, '""')}"`;
    const rows = [
      ['Employee Name', 'Employee ID', 'Department', 'Designation', 'Groups'].join(','),
      ...filteredStaff.map((s) =>
        [
          cell(s.fullName),
          cell(s.employeeId),
          cell(s.department),
          cell(s.designation),
          cell(s.assignedGroups.map((g) => g.groupName).join('; ')),
        ].join(','),
      ),
    ].join('\n');

    // A Blob rather than a `data:` URI: the old encodeURI(...) build broke on
    // any name containing a '#' and silently truncated the file there.
    const url = URL.createObjectURL(new Blob([rows], { type: 'text/csv;charset=utf-8;' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = 'staff-group-allocation.csv';
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
    toast.success(`Exported ${filteredStaff.length} rows.`);
  }

  if (groups.length === 0) {
    return (
      <EmptyState
        icon={UsersRound}
        title="There are no groups to assign yet"
        description="Create a staff group first. This screen only adds people to groups that already exist."
        action={
          <Button asChild>
            <Link href="/settings/staff-group">Go to groups</Link>
          </Button>
        }
      />
    );
  }

  return (
    <div className="space-y-4">
      {/* Filters */}
      <div className="flex flex-col gap-3 rounded-lg border border-border bg-surface/60 p-3 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-60">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              placeholder="Name or employee ID"
              value={searchTerm}
              onChange={(event) => {
                setSearchTerm(event.target.value);
                setPage(1);
              }}
              className="bg-card pl-8"
              aria-label="Search employees"
            />
          </div>

          <Select
            value={departmentFilter}
            onValueChange={(value) => {
              setDepartmentFilter(value);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-[10.5rem] bg-card" aria-label="Filter by department">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All departments</SelectItem>
              {departments.map((d) => (
                <SelectItem key={d} value={d}>
                  {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          <Select
            value={designationFilter}
            onValueChange={(value) => {
              setDesignationFilter(value);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-[10.5rem] bg-card" aria-label="Filter by designation">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All designations</SelectItem>
              {designations.map((d) => (
                <SelectItem key={d} value={d}>
                  {d}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {/* The filter the screen was missing: "who is in nothing yet" is the
              question anybody setting groups up actually opens this page with. */}
          <Select
            value={groupFilter}
            onValueChange={(value) => {
              setGroupFilter(value);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-[11.5rem] bg-card" aria-label="Filter by group">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any group</SelectItem>
              <SelectItem value="none">In no group ({unassignedCount})</SelectItem>
              {groups.map((g) => (
                <SelectItem key={g.id} value={g.id}>
                  {g.group_name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>

          {isFiltered && (
            <Button variant="ghost" size="sm" onClick={resetFilters}>
              <X className="size-3.5" aria-hidden />
              Clear
            </Button>
          )}
        </div>

        <Button variant="outline" onClick={handleExport} disabled={filteredStaff.length === 0}>
          <Download className="size-4" aria-hidden />
          Export CSV
        </Button>
      </div>

      {/* Selection strip — its own row, so ticking a box never moves the toolbar. */}
      {selectedStaffIds.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-primary/30 bg-primary-subtle px-4 py-2.5">
          <p className="text-sm font-medium text-primary-subtle-foreground">
            {selectedStaffIds.length} {selectedStaffIds.length === 1 ? 'employee' : 'employees'}{' '}
            selected
          </p>
          <div className="flex items-center gap-2">
            <Button variant="ghost" size="sm" onClick={() => setSelectedStaffIds([])}>
              Clear selection
            </Button>
            <Button size="sm" onClick={openBulk}>
              <Users className="size-4" aria-hidden />
              Add to groups
            </Button>
          </div>
        </div>
      )}

      {/* Roll */}
      <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>
                <Checkbox
                  checked={headerCheckboxState}
                  onCheckedChange={toggleSelectPage}
                  disabled={paginatedStaff.length === 0}
                  aria-label="Select every employee on this page"
                />
              </TableHead>
              <TableHead className="min-w-[15rem]">Employee</TableHead>
              <TableHead className="min-w-[9rem]">Department</TableHead>
              <TableHead className="min-w-[9rem]">Designation</TableHead>
              <TableHead className="min-w-[14rem]">Groups</TableHead>
              <TableHead className="w-28 text-right">Action</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {paginatedStaff.map((staff) => {
              const isSelected = selectedStaffIds.includes(staff.id);
              const shown = staff.assignedGroups.slice(0, CHIPS_PER_ROW);
              const hidden = staff.assignedGroups.slice(CHIPS_PER_ROW);

              return (
                <TableRow key={staff.id} data-state={isSelected ? 'selected' : undefined}>
                  <TableCell>
                    <Checkbox
                      checked={isSelected}
                      onCheckedChange={() => toggleStaff(staff.id)}
                      aria-label={`Select ${staff.fullName}`}
                    />
                  </TableCell>

                  <TableCell className="py-2">
                    <div className="flex items-center gap-2.5">
                      <Avatar className="size-8 border border-border">
                        <AvatarFallback className="bg-muted text-xs font-medium text-muted-foreground">
                          {initials(staff.fullName)}
                        </AvatarFallback>
                      </Avatar>
                      <div className="min-w-0">
                        <span className="block truncate font-medium">{staff.fullName}</span>
                        <span className="block truncate text-xs text-muted-foreground tabular-nums">
                          {staff.employeeId}
                        </span>
                      </div>
                    </div>
                  </TableCell>

                  <TableCell className="text-muted-foreground">
                    {staff.department || <Dash />}
                  </TableCell>
                  <TableCell className="text-muted-foreground">
                    {staff.designation || <Dash />}
                  </TableCell>

                  <TableCell className="whitespace-normal">
                    {staff.assignedGroups.length === 0 ? (
                      <span className="text-xs text-muted-foreground">In no group</span>
                    ) : (
                      <div className="flex flex-wrap items-center gap-1">
                        {shown.map((g) => (
                          <Badge key={g.groupId} variant="secondary">
                            {g.groupName}
                          </Badge>
                        ))}
                        {hidden.length > 0 && (
                          <Popover>
                            <PopoverTrigger asChild>
                              <button
                                type="button"
                                className="rounded-md px-1.5 py-0.5 text-xs font-medium text-muted-foreground underline-offset-4 hover:text-foreground hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                              >
                                +{hidden.length} more
                              </button>
                            </PopoverTrigger>
                            <PopoverContent align="start" className="w-56 p-2">
                              <p className="eyebrow mb-1.5 px-1">Also in</p>
                              <div className="flex flex-wrap gap-1">
                                {hidden.map((g) => (
                                  <Badge key={g.groupId} variant="secondary">
                                    {g.groupName}
                                  </Badge>
                                ))}
                              </div>
                            </PopoverContent>
                          </Popover>
                        )}
                      </div>
                    )}
                  </TableCell>

                  <TableCell className="text-right">
                    <Button variant="outline" size="sm" onClick={() => openAssign(staff)}>
                      <UserCog className="size-3.5" aria-hidden />
                      Manage
                    </Button>
                  </TableCell>
                </TableRow>
              );
            })}

            {paginatedStaff.length === 0 && (
              <TableRow className="hover:bg-transparent">
                <TableCell colSpan={6} className="py-12 text-center whitespace-normal">
                  <p className="text-sm font-medium">
                    {initialStaff.length === 0
                      ? 'There are no staff records yet'
                      : 'No employee matches these filters'}
                  </p>
                  {isFiltered && (
                    <Button variant="link" size="sm" className="mt-1" onClick={resetFilters}>
                      Clear the filters
                    </Button>
                  )}
                </TableCell>
              </TableRow>
            )}
          </TableBody>
        </Table>

        {totalRows > PAGE_SIZES[0] && (
          <ListPager
            page={currentPage}
            pageSize={pageSize}
            totalRows={totalRows}
            totalPages={totalPages}
            onPage={setPage}
            onPageSize={(size) => {
              setPageSize(size);
              setPage(1);
            }}
          />
        )}
      </div>

      {/* One employee — replaces their whole membership */}
      <Dialog open={assigning !== null} onOpenChange={(open) => !open && setAssigning(null)}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>Groups for {assigning?.fullName}</DialogTitle>
            <DialogDescription>
              Ticked is in and unticked is out. Saving replaces this employee&rsquo;s whole membership.
            </DialogDescription>
          </DialogHeader>

          <GroupPicker
            groups={visibleGroups}
            total={groups.length}
            query={groupQuery}
            onQuery={setGroupQuery}
            selectedIds={selectedGroupIds}
            onToggle={(id) =>
              setSelectedGroupIds((prev) =>
                prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id],
              )
            }
            onClear={() => setSelectedGroupIds([])}
          />

          <DialogFooter>
            <Button variant="outline" onClick={() => setAssigning(null)}>
              Cancel
            </Button>
            <Button onClick={handleSaveAssignment} disabled={isPending}>
              {isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Save membership
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {/* Many employees — adds, never removes */}
      <Dialog open={bulkOpen} onOpenChange={setBulkOpen}>
        <DialogContent className="sm:max-w-lg">
          <DialogHeader>
            <DialogTitle>
              Add {selectedStaffIds.length} {selectedStaffIds.length === 1 ? 'employee' : 'employees'} to
              groups
            </DialogTitle>
            <DialogDescription>
              These groups are added to everybody selected. Memberships they already have are kept —
              nothing here removes anyone.
            </DialogDescription>
          </DialogHeader>

          <GroupPicker
            groups={visibleGroups}
            total={groups.length}
            query={groupQuery}
            onQuery={setGroupQuery}
            selectedIds={bulkGroupIds}
            onToggle={(id) =>
              setBulkGroupIds((prev) =>
                prev.includes(id) ? prev.filter((g) => g !== id) : [...prev, id],
              )
            }
            onClear={() => setBulkGroupIds([])}
          />

          <DialogFooter>
            <Button variant="outline" onClick={() => setBulkOpen(false)}>
              Cancel
            </Button>
            <Button onClick={handleSaveBulk} disabled={isPending || bulkGroupIds.length === 0}>
              {isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
              Add to {bulkGroupIds.length || 'no'} {bulkGroupIds.length === 1 ? 'group' : 'groups'}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

/**
 * The checkbox list both dialogs use. Shared rather than copied, because the two
 * copies it replaces had already drifted — one carried a running tally of what
 * was ticked and the other did not, on the screen where a mistake is multiplied
 * by the number of people selected.
 */
function GroupPicker({
  groups,
  total,
  query,
  onQuery,
  selectedIds,
  onToggle,
  onClear,
}: {
  groups: GroupItem[];
  total: number;
  query: string;
  onQuery: (value: string) => void;
  selectedIds: string[];
  onToggle: (id: string) => void;
  onClear: () => void;
}) {
  return (
    <div className="space-y-2">
      {total > 6 && (
        <div className="relative">
          <Search
            className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
            aria-hidden
          />
          <Input
            placeholder="Find a group"
            value={query}
            onChange={(event) => onQuery(event.target.value)}
            className="pl-8"
            aria-label="Find a group"
          />
        </div>
      )}

      <div className="max-h-64 divide-y divide-border overflow-y-auto rounded-lg border border-border">
        {groups.map((group) => {
          const checked = selectedIds.includes(group.id);
          /* `Tickable`, not `<label><Checkbox/></label>`. Radix renders the
             checkbox as a `<button>`, a button is a labelable element, and the
             wrapping label forwarded the click back at it — the two re-fired at
             each other until the main thread stopped answering, so the first
             tick in either dialog froze the tab. One button that draws its own
             box: nothing nested, nothing to forward to, and the whole row is
             still the hit area. */
          return (
            <Tickable
              key={group.id}
              on={checked}
              onToggle={() => onToggle(group.id)}
              className={cn(
                'items-start rounded-none px-3 py-2.5',
                checked ? 'bg-primary-subtle' : 'hover:bg-accent/45',
              )}
            >
              <span className="min-w-0">
                <span className="block text-sm font-medium">{group.group_name}</span>
                {group.description && (
                  <span className="block text-xs text-pretty text-muted-foreground">
                    {group.description}
                  </span>
                )}
              </span>
            </Tickable>
          );
        })}

        {groups.length === 0 && (
          <p className="px-3 py-6 text-center text-sm text-muted-foreground">
            No group matches “{query}”.
          </p>
        )}
      </div>

      <div className="flex items-center justify-between text-xs text-muted-foreground">
        <span className="tabular-nums">{selectedIds.length} selected</span>
        {selectedIds.length > 0 && (
          <Button variant="link" size="xs" onClick={onClear} className="h-auto p-0">
            Untick all
          </Button>
        )}
      </div>
    </div>
  );
}

function Dash() {
  return (
    <span className="text-muted-foreground/60" aria-label="Not set">
      —
    </span>
  );
}

/** Two letters from the first and last word, so "Anita Rao" is AR, not AN. */
function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  const first = parts[0][0] ?? '';
  const last = parts.length > 1 ? (parts[parts.length - 1][0] ?? '') : (parts[0][1] ?? '');
  return (first + last).toUpperCase();
}
