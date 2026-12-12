'use client';

import type { ColumnDef } from '@tanstack/react-table';
import { Plus, ShieldAlert, Loader2, Trash2 } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { DataTable } from '@/components/shared/data-table';
import { useTransition } from '@/hooks/use-transition';
import { formatDateTime } from '@/lib/format';
import { removeBlacklistEntry } from '@/features/front-office/actions';
import { toastResult } from '@/lib/forms';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog';
import { BlacklistForm } from '@/features/front-office/blacklist-form';

export interface BlacklistRow {
  id: string;
  name: string;
  idProofNo: string | null;
  reason: string;
  visitorId: string | null;
  addedAt: string;
}

export function BlacklistManager({
  entries,
  canEdit,
}: {
  entries: BlacklistRow[];
  canEdit: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [open, setOpen] = useState(false);

  const handleRemove = (id: string) => {
    if (!confirm('Remove this person from the blacklist?')) return;
    startTransition(async () => {
      const result = await removeBlacklistEntry({ id });
      // A row action, with no form to put field errors on — `toastResult` is
      // the helper for exactly that case.
      if (!toastResult(result, 'Removed from the blacklist.')) return;
      router.refresh();
    });
  };

  const columns = useMemo<ColumnDef<BlacklistRow, unknown>[]>(
    () => [
      {
        accessorKey: 'name',
        header: 'Name',
        meta: 'Name',
        cell: ({ row }) => (
          <div className="font-medium flex items-center gap-2">
            <ShieldAlert className="size-4 text-destructive" />
            {row.original.name}
          </div>
        ),
      },
      {
        accessorKey: 'idProofNo',
        header: 'ID Proof',
        meta: 'ID Proof Number',
        cell: ({ row }) => (
          <div className="text-sm">
            {row.original.idProofNo || '—'}
          </div>
        ),
      },
      {
        accessorKey: 'reason',
        header: 'Reason',
        meta: 'Reason',
        cell: ({ row }) => (
          <div className="text-sm max-w-[250px] truncate" title={row.original.reason}>
            {row.original.reason}
          </div>
        ),
      },
      {
        accessorKey: 'addedAt',
        header: 'Added',
        meta: 'Added On',
        cell: ({ row }) => (
          <div className="text-sm tabular-nums">
            {formatDateTime(row.original.addedAt)}
          </div>
        ),
      },
      {
        id: 'actions',
        cell: ({ row }) => {
          if (!canEdit) return null;
          return (
            <div className="flex justify-end">
              <Button 
                variant="ghost" 
                size="icon"
                className="text-muted-foreground hover:text-destructive"
                onClick={(e) => { e.stopPropagation(); handleRemove(row.original.id); }}
                disabled={pending}
              >
                {pending ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
              </Button>
            </div>
          );
        }
      }
    ],
    [canEdit, pending],
  );

  return (
    <div className="space-y-4 mt-6">
      <div className="flex items-center justify-between">
        <h2 className="text-lg font-semibold tracking-tight">Blacklisted Individuals</h2>
        {canEdit && (
          <Dialog open={open} onOpenChange={setOpen}>
            <DialogTrigger asChild>
              <Button size="sm" variant="destructive">
                <Plus className="mr-2 h-4 w-4" aria-hidden />
                Add to Blacklist
              </Button>
            </DialogTrigger>
            <DialogContent className="sm:max-w-[425px]">
              <DialogHeader>
                <DialogTitle>Add to Blacklist</DialogTitle>
                <DialogDescription>
                  Prevent this person from registering as a visitor.
                </DialogDescription>
              </DialogHeader>
              <BlacklistForm onSuccess={() => setOpen(false)} />
            </DialogContent>
          </Dialog>
        )}
      </div>

      <DataTable
        columns={columns}
        data={entries}
        searchPlaceholder="Search blacklist by name..."
      />
    </div>
  );
}
