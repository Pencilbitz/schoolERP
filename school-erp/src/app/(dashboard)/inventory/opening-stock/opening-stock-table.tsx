'use client';

import { zodResolver } from '@hookform/resolvers/zod';
import type { ColumnDef } from '@tanstack/react-table';
import { Loader2, Pencil } from '@/components/icon-set';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';
import { useForm } from 'react-hook-form';

import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Form } from '@/components/ui/form';
import { DataTable } from '@/components/shared/data-table';
import { TextField } from '@/components/shared/form-fields';
import { updateOpeningStock } from '@/features/inventory/actions';
import { openingStockSchema, type OpeningStockInput } from '@/features/inventory/schema';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { handleActionResult } from '@/lib/forms';
import type { InventoryItemStoreRow } from '@/types/database';

interface ItemOption {
  id: string;
  code: string;
  name: string;
  is_perishable: boolean;
}
interface StoreOption {
  id: string;
  code: string;
  name: string;
}

export function OpeningStockTable({
  mappings,
  items,
  stores,
  canEdit,
}: {
  mappings: InventoryItemStoreRow[];
  items: ItemOption[];
  stores: StoreOption[];
  canEdit: boolean;
}) {
  const [dialogRecord, setDialogRecord] = useState<InventoryItemStoreRow | null>(null);
  const itemById = new Map(items.map((i) => [i.id, i]));
  const storeLabel = new Map(stores.map((s) => [s.id, `${s.name} (${s.code})`]));

  const columns = useMemo<ColumnDef<InventoryItemStoreRow, unknown>[]>(() => {
    const base: ColumnDef<InventoryItemStoreRow, unknown>[] = [
      {
        id: 'item',
        header: 'Item',
        meta: 'Item',
        cell: ({ row }) => {
          const item = itemById.get(row.original.item_id);
          return <span className="font-medium">{item ? `${item.name} (${item.code})` : 'Unknown item'}</span>;
        },
      },
      {
        id: 'store',
        header: 'Store',
        meta: 'Store',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {storeLabel.get(row.original.store_id) ?? 'Unknown store'}
          </span>
        ),
      },
      {
        accessorKey: 'opening_qty',
        header: 'Quantity',
        meta: 'Quantity',
        cell: ({ row }) => <span className="tabular-nums">{row.original.opening_qty}</span>,
      },
      {
        accessorKey: 'opening_rate',
        header: 'Rate',
        meta: 'Rate',
        cell: ({ row }) => (
          <span className="tabular-nums">{formatCurrency(Number(row.original.opening_rate))}</span>
        ),
      },
      {
        accessorKey: 'opening_value',
        header: 'Value',
        meta: 'Value',
        cell: ({ row }) => (
          <span className="font-medium tabular-nums">{formatCurrency(Number(row.original.opening_value))}</span>
        ),
      },
      {
        id: 'batch',
        header: 'Batch / Expiry',
        meta: 'Batch / Expiry',
        cell: ({ row }) => (
          <span className="text-sm text-muted-foreground">
            {[row.original.batch_no, row.original.expiry_date].filter(Boolean).join(' · ') || '—'}
          </span>
        ),
      },
    ];

    if (!canEdit) return base;

    return [
      ...base,
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <div className="flex justify-end">
            <Button
              size="icon"
              variant="ghost"
              className="size-8"
              onClick={() => setDialogRecord(row.original)}
              aria-label="Edit opening stock"
            >
              <Pencil className="size-3.5" aria-hidden />
            </Button>
          </div>
        ),
      },
    ];
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [canEdit, items, stores]);

  return (
    <>
      <DataTable
        columns={columns}
        data={mappings}
        getRowId={(row) => row.id}
        searchPlaceholder="Search opening stock…"
        emptyTitle="No opening stock yet"
        emptyDescription="Map items to stores first — opening quantity and rate are set there and can be adjusted here."
      />

      <OpeningStockDialog
        open={dialogRecord !== null}
        record={dialogRecord}
        item={dialogRecord ? (itemById.get(dialogRecord.item_id) ?? null) : null}
        storeLabel={dialogRecord ? (storeLabel.get(dialogRecord.store_id) ?? 'Unknown store') : ''}
        onClose={() => setDialogRecord(null)}
      />
    </>
  );
}

function OpeningStockDialog({
  open,
  record,
  item,
  storeLabel,
  onClose,
}: {
  open: boolean;
  record: InventoryItemStoreRow | null;
  item: ItemOption | null;
  storeLabel: string;
  onClose: () => void;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const form = useForm<OpeningStockInput>({
    resolver: zodResolver(openingStockSchema),
    values: {
      opening_qty: record?.opening_qty ?? 0,
      opening_rate: record?.opening_rate ?? 0,
      batch_no: record?.batch_no ?? '',
      expiry_date: record?.expiry_date ?? '',
    },
  });

  function onSubmit(values: OpeningStockInput) {
    if (!record) return;
    startTransition(async () => {
      const result = await updateOpeningStock(record.id, values);
      if (handleActionResult(form, result, { successMessage: 'Opening stock updated.' })) {
        onClose();
        router.refresh();
      }
    });
  }

  return (
    <Dialog open={open} onOpenChange={(next) => !next && !pending && onClose()}>
      <DialogContent className="sm:max-w-sm">
        <DialogHeader>
          <DialogTitle>Edit opening stock</DialogTitle>
          {item && (
            <DialogDescription>
              {item.name} ({item.code}) at {storeLabel}
            </DialogDescription>
          )}
        </DialogHeader>
        <Form {...form}>
          <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4" noValidate>
            <div className="grid gap-4 sm:grid-cols-2">
              <TextField control={form.control} name="opening_qty" label="Quantity" type="number" min={0} step="0.01" required />
              <TextField control={form.control} name="opening_rate" label="Rate" type="number" min={0} step="0.01" required />
            </div>
            {item?.is_perishable && (
              <div className="grid gap-4 sm:grid-cols-2">
                <TextField control={form.control} name="batch_no" label="Batch no." />
                <TextField control={form.control} name="expiry_date" label="Expiry date" type="date" />
              </div>
            )}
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
