'use client';

import { useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import {
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  UserCog,
  Users,
  UsersRound,
  X,
} from '@/components/icons';
import Link from 'next/link';
import { toast } from 'sonner';

import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState } from '@/components/shared/states';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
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
import { Switch } from '@/components/ui/switch';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Textarea } from '@/components/ui/textarea';
import { useTransition } from '@/hooks/use-transition';
import { cn } from '@/lib/utils';
import { ListPager, PAGE_SIZES } from './ListPager';
import { createStaffGroup, deleteStaffGroup, updateStaffGroup } from '../services/staffGroupService';

interface GroupItem {
  id: string;
  group_name: string;
  description: string | null;
  is_active: boolean;
  assignedStaffCount: number;
}

type StatusFilter = 'all' | 'active' | 'inactive';

/**
 * The group register: define a group, see how many people are in it, retire it.
 *
 * ── What changed, and why ─────────────────────────────────────────────────
 * The screen was drawn as a hand-rolled `<table>` in hard-coded emerald and
 * slate at `text-xs` throughout — a palette and a type scale that exist nowhere
 * else in the ERP, so it read as a different product bolted on beside Settings,
 * and it did not follow the theme at all.  It now uses the shared table, the
 * semantic tokens and the standard row height.
 *
 * The substantive gap was Status.  Create and Edit both asked for it and the
 * list never showed it, so a group switched off was indistinguishable from one
 * that was on: the only way to learn a group was inactive was to open it. It is
 * a column now, and something you can filter the list by.
 *
 * Create and Edit were two near-identical 60-line dialogs kept in step by hand.
 * They are one dialog with a mode, because the second copy is where the two
 * drift apart.
 */
export function GroupsWorkspace({ initialGroups }: { initialGroups: GroupItem[] }) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('all');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);

  // `editing` carries the dialog's mode as well as its subject: null is closed,
  // 'new' is create, a row is edit. One piece of state cannot contradict itself
  // the way an `open` boolean beside a `selected` row can.
  const [editing, setEditing] = useState<GroupItem | 'new' | null>(null);
  const [deleting, setDeleting] = useState<GroupItem | null>(null);

  const [formName, setFormName] = useState('');
  const [formDesc, setFormDesc] = useState('');
  const [formActive, setFormActive] = useState(true);
  const [formError, setFormError] = useState<string | null>(null);

  const totals = useMemo(
    () => ({
      groups: initialGroups.length,
      active: initialGroups.filter((g) => g.is_active).length,
      members: initialGroups.reduce((sum, g) => sum + g.assignedStaffCount, 0),
    }),
    [initialGroups],
  );

  const filteredGroups = useMemo(() => {
    const query = searchTerm.trim().toLowerCase();
    return initialGroups.filter((g) => {
      if (statusFilter === 'active' && !g.is_active) return false;
      if (statusFilter === 'inactive' && g.is_active) return false;
      if (!query) return true;
      return (
        g.group_name.toLowerCase().includes(query) ||
        (g.description ?? '').toLowerCase().includes(query)
      );
    });
  }, [initialGroups, searchTerm, statusFilter]);

  const totalRows = filteredGroups.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  // A filter that shortens the list can strand the pager past the end; clamp on
  // read rather than resetting from three different onChange handlers.
  const currentPage = Math.min(page, totalPages);
  const paginatedGroups = useMemo(
    () => filteredGroups.slice((currentPage - 1) * pageSize, currentPage * pageSize),
    [filteredGroups, currentPage, pageSize],
  );

  const isFiltered = searchTerm.trim().length > 0 || statusFilter !== 'all';

  function openCreate() {
    setFormName('');
    setFormDesc('');
    setFormActive(true);
    setFormError(null);
    setEditing('new');
  }

  function openEdit(group: GroupItem) {
    setFormName(group.group_name);
    setFormDesc(group.description ?? '');
    setFormActive(group.is_active);
    setFormError(null);
    setEditing(group);
  }

  function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    const name = formName.trim();
    if (!name) {
      setFormError('Give the group a name.');
      return;
    }

    const clash = initialGroups.some(
      (g) =>
        g.group_name.trim().toLowerCase() === name.toLowerCase() &&
        (editing === 'new' || g.id !== editing?.id),
    );
    if (clash) {
      setFormError(`A group called “${name}” already exists.`);
      return;
    }

    setFormError(null);
    startTransition(async () => {
      try {
        if (editing === 'new') {
          await createStaffGroup(name, formDesc, formActive);
          toast.success(`“${name}” created.`);
        } else if (editing) {
          await updateStaffGroup(editing.id, name, formDesc, formActive);
          toast.success(`“${name}” updated.`);
        }
        setEditing(null);
        router.refresh();
      } catch (err) {
        const message = err instanceof Error ? err.message : 'The group could not be saved.';
        setFormError(message);
        toast.error(message);
      }
    });
  }

  async function handleDelete(group: GroupItem) {
    try {
      await deleteStaffGroup(group.id);
      toast.success(`“${group.group_name}” deleted.`);
      setDeleting(null);
      router.refresh();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'The group could not be deleted.');
    }
  }

  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-3">
        <StatCard label="Groups" value={totals.groups} icon={UsersRound} tone="primary" index={0} />
        <StatCard
          label="Active"
          value={totals.active}
          hint={
            totals.groups === 0
              ? undefined
              : totals.groups - totals.active > 0
                ? `${totals.groups - totals.active} switched off`
                : 'All groups in use'
          }
          icon={Users}
          tone="success"
          index={1}
        />
        <StatCard
          label="Memberships"
          value={totals.members}
          hint="Across every group"
          icon={UserCog}
          tone="info"
          index={2}
        />
      </div>

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 flex-wrap items-center gap-2">
          <div className="relative w-full sm:w-72">
            <Search
              className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground"
              aria-hidden
            />
            <Input
              placeholder="Search groups"
              value={searchTerm}
              onChange={(event) => {
                setSearchTerm(event.target.value);
                setPage(1);
              }}
              className="pl-8"
              aria-label="Search staff groups"
            />
          </div>

          <Select
            value={statusFilter}
            onValueChange={(value) => {
              setStatusFilter(value as StatusFilter);
              setPage(1);
            }}
          >
            <SelectTrigger className="w-[9.5rem]" aria-label="Filter by status">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All statuses</SelectItem>
              <SelectItem value="active">Active only</SelectItem>
              <SelectItem value="inactive">Inactive only</SelectItem>
            </SelectContent>
          </Select>

          {isFiltered && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                setSearchTerm('');
                setStatusFilter('all');
                setPage(1);
              }}
            >
              <X className="size-3.5" aria-hidden />
              Clear
            </Button>
          )}
        </div>

        <div className="flex items-center gap-2">
          <Button variant="outline" asChild>
            <Link href="/settings/staff-group/assign-employee">
              <UserCog className="size-4" aria-hidden />
              Assign employees
            </Link>
          </Button>
          <Button onClick={openCreate}>
            <Plus className="size-4" aria-hidden />
            New group
          </Button>
        </div>
      </div>

      {initialGroups.length === 0 ? (
        <EmptyState
          icon={UsersRound}
          title="No staff groups yet"
          description="A group is a named set of employees, such as Class Teachers, Transport Staff or Exam Duty. Use a group whenever a notice or a duty goes to more than one person."
          action={
            <Button onClick={openCreate}>
              <Plus className="size-4" aria-hidden />
              Create the first group
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="min-w-[16rem]">Group</TableHead>
                <TableHead className="w-32 text-right">Members</TableHead>
                <TableHead className="w-28">Status</TableHead>
                <TableHead className="w-36 text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {paginatedGroups.map((group) => (
                <TableRow key={group.id} className={cn(!group.is_active && 'text-muted-foreground')}>
                  <TableCell className="py-2.5 whitespace-normal">
                    <span className="block font-medium text-foreground">{group.group_name}</span>
                    {group.description && (
                      <span className="mt-0.5 block max-w-xl text-xs text-pretty text-muted-foreground">
                        {group.description}
                      </span>
                    )}
                  </TableCell>

                  <TableCell className="text-right">
                    {group.assignedStaffCount > 0 ? (
                      <Link
                        href="/settings/staff-group/assign-employee"
                        className="rounded-sm tabular-nums underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ring focus-visible:outline-none"
                        title="Manage who is in this group"
                      >
                        {group.assignedStaffCount}
                      </Link>
                    ) : (
                      <span className="text-muted-foreground tabular-nums">0</span>
                    )}
                  </TableCell>

                  <TableCell>
                    <Badge variant={group.is_active ? 'success' : 'secondary'}>
                      {group.is_active ? 'Active' : 'Inactive'}
                    </Badge>
                  </TableCell>

                  <TableCell className="text-right">
                    <div className="flex items-center justify-end gap-1">
                      <Button variant="ghost" size="sm" onClick={() => openEdit(group)}>
                        <Pencil className="size-3.5" aria-hidden />
                        Edit
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon-sm"
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => setDeleting(group)}
                        aria-label={`Delete ${group.group_name}`}
                      >
                        <Trash2 className="size-3.5" aria-hidden />
                      </Button>
                    </div>
                  </TableCell>
                </TableRow>
              ))}

              {paginatedGroups.length === 0 && (
                <TableRow className="hover:bg-transparent">
                  <TableCell colSpan={4} className="py-12 text-center whitespace-normal">
                    <p className="text-sm font-medium">No group matches these filters</p>
                    <Button
                      variant="link"
                      size="sm"
                      className="mt-1"
                      onClick={() => {
                        setSearchTerm('');
                        setStatusFilter('all');
                        setPage(1);
                      }}
                    >
                      Clear the filters
                    </Button>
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
      )}

      {/* Create / edit */}
      <Dialog open={editing !== null} onOpenChange={(open) => !open && setEditing(null)}>
        <DialogContent className="sm:max-w-lg">
          <form onSubmit={handleSubmit} className="space-y-5">
            <DialogHeader>
              <DialogTitle>{editing === 'new' ? 'New staff group' : 'Edit staff group'}</DialogTitle>
              <DialogDescription>
                {editing === 'new'
                  ? 'Use a group to send a notice or assign duties and shifts to several people at once.'
                  : 'Renaming a group keeps everybody already in it.'}
              </DialogDescription>
            </DialogHeader>

            {formError && (
              <p
                role="alert"
                className="rounded-md border border-destructive/25 bg-destructive-subtle px-3 py-2 text-sm text-destructive"
              >
                {formError}
              </p>
            )}

            <div className="space-y-2">
              <Label htmlFor="group-name">Group name</Label>
              <Input
                id="group-name"
                placeholder="Class Teachers"
                value={formName}
                onChange={(event) => setFormName(event.target.value)}
                autoFocus
                required
              />
            </div>

            <div className="space-y-2">
              <Label htmlFor="group-description">
                Description <span className="font-normal text-muted-foreground">(optional)</span>
              </Label>
              <Textarea
                id="group-description"
                placeholder="What this group is used for, such as who is messaged, or which duty it covers."
                value={formDesc}
                onChange={(event) => setFormDesc(event.target.value)}
                rows={3}
              />
            </div>

            <div className="flex items-start justify-between gap-4 rounded-lg border border-border bg-surface/60 px-3 py-2.5">
              <div className="space-y-0.5">
                <Label htmlFor="group-active" className="cursor-pointer">
                  Active
                </Label>
                <p className="text-xs text-muted-foreground">
                  An inactive group keeps its members but stops being offered when a message or a
                  duty picks a group.
                </p>
              </div>
              <Switch id="group-active" checked={formActive} onCheckedChange={setFormActive} />
            </div>

            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button type="submit" disabled={isPending}>
                {isPending && <Loader2 className="size-4 animate-spin" aria-hidden />}
                {editing === 'new' ? 'Create group' : 'Save changes'}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      {/* Delete */}
      <ConfirmDialog
        open={deleting !== null}
        onOpenChange={(open) => !open && setDeleting(null)}
        title={`Delete “${deleting?.group_name}”?`}
        description={
          deleting && deleting.assignedStaffCount > 0 ? (
            <>
              {deleting.assignedStaffCount}{' '}
              {deleting.assignedStaffCount === 1 ? 'employee is' : 'employees are'} in this group.
              They keep their staff records; only the membership goes. Anything that sends to this
              group will stop reaching them.
            </>
          ) : (
            'Nobody is in this group, so nothing else is affected.'
          )
        }
        confirmLabel="Delete group"
        destructive
        onConfirm={() => (deleting ? handleDelete(deleting) : undefined)}
      />
    </div>
  );
}
