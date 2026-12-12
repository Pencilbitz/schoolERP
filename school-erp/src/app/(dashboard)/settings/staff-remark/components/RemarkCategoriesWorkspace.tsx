'use client';

import { useState, useMemo } from 'react';
import { useRouter } from 'next/navigation';
import {
  Search,
  Plus,
  Pencil,
  Trash2,
  Tags,
  CheckCircle2,
  XCircle,
  Loader2,
  AlertTriangle,
  Info,
} from '@/components/icon-set';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Textarea } from '@/components/ui/textarea';
import { Checkbox } from '@/components/ui/checkbox';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { EmptyState } from '@/components/shared/states';
import { StatCard } from '@/components/shared/stat-card';
import { useTransition } from '@/hooks/use-transition';
import { formatDate } from '@/lib/format';
import { cn } from '@/lib/utils';
import {
  createStaffRemarkCategory,
  updateStaffRemarkCategory,
  deleteStaffRemarkCategory,
  bulkDeleteStaffRemarkCategories,
  type RemarkCategory,
} from '../../../staff/remarks/services/staffRemarkService';

export function RemarkCategoriesWorkspace({
  initialCategories,
}: {
  initialCategories: RemarkCategory[];
}) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();

  const [categories, setCategories] = useState<RemarkCategory[]>(initialCategories);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  // Modal State
  const [isAddEditOpen, setIsAddEditOpen] = useState(false);
  const [editingCategory, setEditingCategory] = useState<RemarkCategory | null>(null);

  // Form Fields
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [status, setStatus] = useState<'active' | 'inactive'>('active');
  const [formError, setFormError] = useState<string | null>(null);

  // Delete State
  const [deleteCategory, setDeleteCategory] = useState<RemarkCategory | null>(null);
  const [isBulkDeleteOpen, setIsBulkDeleteOpen] = useState(false);

  const activeCount = useMemo(
    () => categories.filter((c) => c.status === 'active').length,
    [categories],
  );
  const inactiveCount = categories.length - activeCount;

  // Filter Categories — by status first, then by the search box.
  //
  // The status tabs exist because a deactivated category still shows in this
  // list (it has to: it is the label on historic remarks) and there was no way
  // to see only the ones a new remark can actually be filed under, which is the
  // question this screen is usually opened to answer.
  const filteredCategories = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return categories.filter((c) => {
      if (statusFilter !== 'all' && c.status !== statusFilter) return false;
      if (!q) return true;
      return (
        c.name.toLowerCase().includes(q) ||
        (c.description ? c.description.toLowerCase().includes(q) : false)
      );
    });
  }, [categories, searchTerm, statusFilter]);

  // Selection handlers
  const isAllSelected = useMemo(() => {
    if (filteredCategories.length === 0) return false;
    return filteredCategories.every((c) => selectedIds.includes(c.id));
  }, [filteredCategories, selectedIds]);

  const handleSelectAll = (checked: boolean) => {
    if (checked) {
      const allFilteredIds = filteredCategories.map((c) => c.id);
      setSelectedIds((prev) => Array.from(new Set([...prev, ...allFilteredIds])));
    } else {
      const filteredSet = new Set(filteredCategories.map((c) => c.id));
      setSelectedIds((prev) => prev.filter((id) => !filteredSet.has(id)));
    }
  };

  const handleSelectRow = (id: string, checked: boolean) => {
    if (checked) {
      setSelectedIds((prev) => [...prev, id]);
    } else {
      setSelectedIds((prev) => prev.filter((item) => item !== id));
    }
  };

  // Open Add Modal
  const handleOpenAdd = () => {
    setEditingCategory(null);
    setName('');
    setDescription('');
    setStatus('active');
    setFormError(null);
    setIsAddEditOpen(true);
  };

  // Open Edit Modal
  const handleOpenEdit = (cat: RemarkCategory) => {
    setEditingCategory(cat);
    setName(cat.name);
    setDescription(cat.description || '');
    setStatus(cat.status);
    setFormError(null);
    setIsAddEditOpen(true);
  };

  // Save Category (Add or Edit)
  const handleSave = () => {
    const trimmedName = name.trim();
    if (!trimmedName) {
      setFormError('Category name is required.');
      return;
    }

    // Check duplicate locally
    const isDuplicate = categories.some(
      (c) =>
        c.name.toLowerCase() === trimmedName.toLowerCase() &&
        (!editingCategory || c.id !== editingCategory.id)
    );

    if (isDuplicate) {
      setFormError(`A category named "${trimmedName}" already exists.`);
      return;
    }

    setFormError(null);

    startTransition(async () => {
      try {
        if (editingCategory) {
          await updateStaffRemarkCategory(editingCategory.id, {
            name: trimmedName,
            description: description.trim() || undefined,
            status,
          });
          setCategories((prev) =>
            prev.map((c) =>
              c.id === editingCategory.id
                ? {
                  ...c,
                  name: trimmedName,
                  description: description.trim() || null,
                  status,
                }
                : c
            )
          );
          toast.success('Remark category updated.');
        } else {
          const created = await createStaffRemarkCategory({
            name: trimmedName,
            description: description.trim() || undefined,
          });
          setCategories((prev) => [
            ...prev,
            {
              id: created.id || 'cat-' + Date.now(),
              name: trimmedName,
              description: description.trim() || null,
              status: 'active',
              createdAt: new Date().toISOString(),
            },
          ]);
          toast.success('Remark category created.');
        }
        setIsAddEditOpen(false);
        router.refresh();
      } catch (err: any) {
        setFormError(err.message || 'Failed to save remark category.');
        toast.error(err.message || 'Failed to save remark category');
      }
    });
  };

  // Confirm Single Delete
  const handleConfirmDelete = () => {
    if (!deleteCategory) return;

    startTransition(async () => {
      try {
        await deleteStaffRemarkCategory(deleteCategory.id);
        setCategories((prev) => prev.filter((c) => c.id !== deleteCategory.id));
        setSelectedIds((prev) => prev.filter((id) => id !== deleteCategory.id));
        toast.success(`Category "${deleteCategory.name}" removed successfully`);
        setDeleteCategory(null);
        router.refresh();
      } catch (err: any) {
        toast.error(err.message || 'Failed to delete category');
      }
    });
  };

  // Confirm Bulk Delete
  const handleConfirmBulkDelete = () => {
    if (selectedIds.length === 0) return;

    startTransition(async () => {
      try {
        await bulkDeleteStaffRemarkCategories(selectedIds);
        const count = selectedIds.length;
        setCategories((prev) => prev.filter((c) => !selectedIds.includes(c.id)));
        setSelectedIds([]);
        toast.success(`${count} selected category/categories removed successfully`);
        setIsBulkDeleteOpen(false);
        router.refresh();
      } catch (err: any) {
        toast.error(err.message || 'Failed to delete selected categories');
      }
    });
  };

  return (
    <TooltipProvider delayDuration={200}>
      <div className="space-y-4">
        {/* ------------------------------------------------------------- */}
        {/* What the list amounts to.                                     */}
        {/*                                                               */}
        {/* These three numbers used to be a run-on line inside the       */}
        {/* toolbar, competing with the search box and two buttons for    */}
        {/* the same row — so on a narrow window the toolbar wrapped into */}
        {/* four stacked pieces and the counts were the ones that moved.  */}
        {/* ------------------------------------------------------------- */}
        {/* Both the tiles and the toolbar are chrome around the list, so a
            school with no list yet gets neither: three tiles reading 0 above
            three tabs reading (0) above an empty table is four ways of saying
            the same nothing. The empty state below carries the Add button. */}
        {categories.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-3 2xl:grid-fill-3">
          <StatCard
            index={0}
            label="Categories"
            value={categories.length}
            hint="Everything a remark can be filed under"
            icon={Tags}
            tone="primary"
          />
          <StatCard
            index={1}
            label="Active"
            value={activeCount}
            hint="Offered when logging a new remark"
            icon={CheckCircle2}
            tone="success"
          />
          <StatCard
            index={2}
            label="Inactive"
            value={inactiveCount}
            hint="Kept for historic remarks only"
            icon={XCircle}
            tone="neutral"
          />
        </div>

        )}

        {/* Toolbar: the filter on the left, the search and the actions on
            the right, each half free to wrap without disturbing the other. */}
        {categories.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-card border border-card-border bg-card shadow-[var(--card-shadow)] p-2.5">
          <Tabs
            value={statusFilter}
            onValueChange={(next) => setStatusFilter(next as 'all' | 'active' | 'inactive')}
          >
            <TabsList>
              <TabsTrigger value="all">All ({categories.length})</TabsTrigger>
              <TabsTrigger value="active">Active ({activeCount})</TabsTrigger>
              <TabsTrigger value="inactive">Inactive ({inactiveCount})</TabsTrigger>
            </TabsList>
          </Tabs>

          <div className="flex flex-1 flex-wrap items-center justify-end gap-2">
            <div className="relative min-w-[12rem] flex-1 sm:max-w-xs">
              <Search className="absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" aria-hidden />
              <Input
                type="search"
                placeholder="Search categories…"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="h-9 pl-8"
                aria-label="Search remark categories"
              />
            </div>

            <Button size="sm" onClick={handleOpenAdd}>
              <Plus aria-hidden />
              Add category
            </Button>
          </div>
        </div>

        )}

        {/* ------------------------------------------------------------- */}
        {/* The selection bar.                                            */}
        {/*                                                               */}
        {/* Its own row rather than a destructive button that appears in  */}
        {/* the middle of the toolbar and shoves everything beside it     */}
        {/* sideways. It also says what is selected and offers a way out, */}
        {/* which a lone Delete button did not.                           */}
        {/* ------------------------------------------------------------- */}
        {selectedIds.length > 0 && (
          <div
            className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-lg border border-primary/30 bg-primary-subtle/40 px-3 py-2"
            aria-live="polite"
          >
            <p className="text-sm font-medium">
              {selectedIds.length} {selectedIds.length === 1 ? 'category' : 'categories'} selected
            </p>
            <div className="flex flex-wrap items-center gap-2">
              <Button variant="ghost" size="sm" onClick={() => setSelectedIds([])}>
                Clear selection
              </Button>
              <Button variant="destructive" size="sm" onClick={() => setIsBulkDeleteOpen(true)}>
                <Trash2 aria-hidden />
                Delete selected
              </Button>
            </div>
          </div>
        )}

        {/* Main Table */}
        <div className="overflow-hidden rounded-card border border-card-border bg-card shadow-[var(--card-shadow)]">
          {filteredCategories.length === 0 ? (
            /* Three different nothings, and they are not the same message:
               a school with no categories needs the Add button, and somebody
               who has filtered them all away needs the filter cleared. */
            <EmptyState
              icon={Tags}
              title={
                categories.length === 0
                  ? 'No remark categories yet'
                  : 'No matching categories'
              }
              description={
                categories.length === 0
                  ? 'Categories are what a staff remark is filed under, and what the remarks list filters by.'
                  : searchTerm
                    ? `Nothing matches “${searchTerm}”${statusFilter === 'all' ? '' : ` among the ${statusFilter} ones`}. Try a different word.`
                    : `This school has no ${statusFilter} categories.`
              }
              action={
                categories.length === 0 ? (
                  <Button size="sm" onClick={handleOpenAdd}>
                    <Plus aria-hidden />
                    Add category
                  </Button>
                ) : (
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => {
                      setSearchTerm('');
                      setStatusFilter('all');
                    }}
                  >
                    Show every category
                  </Button>
                )
              }
              className="rounded-none border-0 bg-transparent py-16"
            />
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full border-collapse text-left">
                <thead className="border-b border-border bg-surface">
                  <tr>
                    <th scope="col" className="w-10 px-4 py-2.5">
                      <Checkbox
                        checked={isAllSelected}
                        onCheckedChange={(checked) => handleSelectAll(!!checked)}
                        aria-label="Select all categories"
                      />
                    </th>
                    <th scope="col" className="px-4 py-2.5 min-w-[12rem]">
                      <span className="eyebrow">Category</span>
                    </th>
                    <th scope="col" className="px-4 py-2.5 min-w-[18rem]">
                      <span className="eyebrow">Description</span>
                    </th>
                    <th scope="col" className="px-4 py-2.5 min-w-[8rem]">
                      <span className="eyebrow">Created</span>
                    </th>
                    <th scope="col" className="px-4 py-2.5 min-w-[6.5rem]">
                      <span className="eyebrow">Status</span>
                    </th>
                    <th scope="col" className="px-4 py-2.5 text-right min-w-[5.5rem]">
                      <span className="eyebrow">Actions</span>
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {filteredCategories.map((cat) => {
                    const isSelected = selectedIds.includes(cat.id);
                    return (
                      <tr
                        key={cat.id}
                        className={cn(
                          'transition-colors hover:bg-accent/25',
                          isSelected && 'bg-primary-subtle/40',
                        )}
                      >
                        <td className="px-4 py-3">
                          <Checkbox
                            checked={isSelected}
                            onCheckedChange={(checked) => handleSelectRow(cat.id, !!checked)}
                            aria-label={`Select ${cat.name}`}
                          />
                        </td>
                        <td className="px-4 py-3 text-sm font-medium">{cat.name}</td>
                        <td className="max-w-md truncate px-4 py-3 text-sm text-muted-foreground">
                          {cat.description || '—'}
                        </td>
                        <td className="px-4 py-3 text-sm whitespace-nowrap tabular-nums text-muted-foreground">
                          {cat.createdAt ? formatDate(cat.createdAt) : '—'}
                        </td>
                        <td className="px-4 py-3">
                          {cat.status === 'active' ? (
                            <Badge variant="success">
                              <CheckCircle2 aria-hidden />
                              Active
                            </Badge>
                          ) : (
                            <Badge variant="secondary">
                              <XCircle aria-hidden />
                              Inactive
                            </Badge>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <div className="flex items-center justify-end gap-1">
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  onClick={() => handleOpenEdit(cat)}
                                  aria-label={`Edit ${cat.name}`}
                                >
                                  <Pencil aria-hidden />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Edit</TooltipContent>
                            </Tooltip>
                            <Tooltip>
                              <TooltipTrigger asChild>
                                <Button
                                  variant="ghost"
                                  size="icon-sm"
                                  className="text-destructive hover:bg-destructive-subtle hover:text-destructive"
                                  onClick={() => setDeleteCategory(cat)}
                                  aria-label={`Delete ${cat.name}`}
                                >
                                  <Trash2 aria-hidden />
                                </Button>
                              </TooltipTrigger>
                              <TooltipContent>Delete</TooltipContent>
                            </Tooltip>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Add / Edit Category Dialog */}
        <Dialog open={isAddEditOpen} onOpenChange={setIsAddEditOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>{editingCategory ? 'Edit category' : 'New category'}</DialogTitle>
              <DialogDescription>
                {editingCategory
                  ? 'Update the details for this staff remark category.'
                  : 'Define a new category to file staff remarks under.'}
              </DialogDescription>
            </DialogHeader>

            <div className="space-y-4">
              {formError && (
                <p
                  role="alert"
                  className="flex items-start gap-2 rounded-md border border-destructive/25 bg-destructive-subtle px-3 py-2 text-sm text-destructive"
                >
                  <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span>{formError}</span>
                </p>
              )}

              <div className="space-y-1.5">
                <Label htmlFor="cat-name">Category name *</Label>
                <Input
                  id="cat-name"
                  placeholder="e.g. Academic, Punctuality, Leadership"
                  value={name}
                  onChange={(e) => {
                    setName(e.target.value);
                    if (formError) setFormError(null);
                  }}
                  maxLength={100}
                  autoFocus
                />
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label htmlFor="cat-desc">Description</Label>
                  <span className="text-xs tabular-nums text-muted-foreground">{description.length}/300</span>
                </div>
                <Textarea
                  id="cat-desc"
                  placeholder="Briefly describe what remarks belong in this category…"
                  value={description}
                  onChange={(e) => setDescription(e.target.value.slice(0, 300))}
                  rows={3}
                  className="resize-none"
                />
              </div>

              {editingCategory && (
                <div className="space-y-1.5">
                  <Label htmlFor="cat-status">Status</Label>
                  <Select value={status} onValueChange={(val: 'active' | 'inactive') => setStatus(val)}>
                    <SelectTrigger id="cat-status" className="w-full">
                      <SelectValue placeholder="Select status" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="active">Active</SelectItem>
                      <SelectItem value="inactive">Inactive</SelectItem>
                    </SelectContent>
                  </Select>
                  <p className="text-xs text-muted-foreground">
                    An inactive category stays on historic remarks but is no longer offered when logging a
                    new one.
                  </p>
                </div>
              )}
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => setIsAddEditOpen(false)} disabled={isPending}>
                Cancel
              </Button>
              <Button onClick={handleSave} disabled={isPending || !name.trim()}>
                {isPending && <Loader2 className="animate-spin" aria-hidden />}
                {editingCategory ? 'Save changes' : 'Add category'}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Single Delete Confirmation Dialog */}
        <Dialog open={!!deleteCategory} onOpenChange={(open) => !open && setDeleteCategory(null)}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader icon={AlertTriangle} tone="destructive">
              <DialogTitle>
                Delete this category?
              </DialogTitle>
              <DialogDescription>
                <span className="font-medium text-foreground">{deleteCategory?.name}</span> will be removed
                from the pickers on the staff remarks screen.
              </DialogDescription>
            </DialogHeader>

            <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm text-warning-foreground">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                If existing remarks already reference it, it is deactivated instead of deleted, so the
                historic record keeps its label.
              </span>
            </p>

            <DialogFooter>
              <Button variant="outline" onClick={() => setDeleteCategory(null)} disabled={isPending}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={handleConfirmDelete} disabled={isPending}>
                {isPending && <Loader2 className="animate-spin" aria-hidden />}
                Delete category
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>

        {/* Bulk Delete Confirmation Dialog */}
        <Dialog open={isBulkDeleteOpen} onOpenChange={setIsBulkDeleteOpen}>
          <DialogContent className="sm:max-w-md">
            <DialogHeader icon={AlertTriangle} tone="destructive">
              <DialogTitle>
                Delete {selectedIds.length} categories?
              </DialogTitle>
              <DialogDescription>
                The selected categories will be removed from the pickers on the staff remarks screen.
              </DialogDescription>
            </DialogHeader>

            <p className="flex items-start gap-2 rounded-md border border-warning/40 bg-warning-subtle px-3 py-2 text-sm text-warning-foreground">
              <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
              <span>
                Any that existing remarks reference are deactivated instead of deleted, so the historic
                record keeps its label.
              </span>
            </p>

            <DialogFooter>
              <Button variant="outline" onClick={() => setIsBulkDeleteOpen(false)} disabled={isPending}>
                Cancel
              </Button>
              <Button variant="destructive" onClick={handleConfirmBulkDelete} disabled={isPending}>
                {isPending && <Loader2 className="animate-spin" aria-hidden />}
                Delete selected
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </div>
    </TooltipProvider>
  );
}
