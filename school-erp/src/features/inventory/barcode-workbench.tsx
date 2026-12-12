'use client';

import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import { CheckCircle2, Package, Printer, RefreshCw, Tag, XCircle } from '@/components/icons';
import { useRouter } from 'next/navigation';
import { useMemo, useState } from 'react';

import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { DataTable } from '@/components/shared/data-table';
import { StatCard } from '@/components/shared/stat-card';
import { EmptyState } from '@/components/shared/states';
import { generateItemBarcodes, setCustomItemBarcode, type BarcodeGenerationResult } from '@/features/inventory/barcode-actions';
import { BarcodePreview } from '@/features/inventory/barcode-preview';
import { BarcodePrintSheet, type LabelConfig, type PrintLabel } from '@/features/inventory/barcode-print-sheet';
import { BarcodeStatusBadge } from '@/features/inventory/barcode-status-badge';
import { useTransition } from '@/hooks/use-transition';
import { formatCurrency } from '@/lib/format';
import { toastResult } from '@/lib/forms';

interface ItemOption {
  id: string;
  code: string;
  name: string;
  category_id: string;
  barcode: string | null;
  purchase_rate: number | null;
}
interface CategoryOption {
  id: string;
  name: string;
}

const LABEL_SIZES: { value: LabelConfig['labelSize']; label: string }[] = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

export function BarcodeWorkbench({ items, categories }: { items: ItemOption[]; categories: CategoryOption[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  const [mode, setMode] = useState<'bulk' | 'quick'>('bulk');
  const [categoryFilter, setCategoryFilter] = useState('__all__');
  const [statusFilter, setStatusFilter] = useState<'all' | 'generated' | 'not_generated'>('all');
  const [selection, setSelection] = useState<RowSelectionState>({});

  const [quickItemId, setQuickItemId] = useState('');
  const [useCustom, setUseCustom] = useState(false);
  const [customValue, setCustomValue] = useState('');

  const [labelSize, setLabelSize] = useState<LabelConfig['labelSize']>('medium');
  const [copies, setCopies] = useState(1);
  const [showItemName, setShowItemName] = useState(true);
  const [showItemCode, setShowItemCode] = useState(true);
  const [showCategory, setShowCategory] = useState(false);
  const [showBarcodeValue, setShowBarcodeValue] = useState(true);
  const [showPrice, setShowPrice] = useState(false);

  const [confirmIds, setConfirmIds] = useState<string[] | null>(null);
  const [force, setForce] = useState(false);
  const [result, setResult] = useState<BarcodeGenerationResult | null>(null);
  const [printOpen, setPrintOpen] = useState(false);
  const [printLabels, setPrintLabels] = useState<PrintLabel[]>([]);

  /** Barcodes just generated, overlaid on the server-loaded rows so the table
   *  and print sheet reflect them immediately, without waiting on `router.refresh()`. */
  const [overrides, setOverrides] = useState<Map<string, string>>(new Map());

  const itemById = useMemo(() => new Map(items.map((item) => [item.id, item])), [items]);
  const categoryById = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const barcodeFor = (item: ItemOption) => overrides.get(item.id) ?? item.barcode;

  const totalActive = items.length;
  const barcoded = items.filter((item) => barcodeFor(item)).length;
  const notYetBarcoded = totalActive - barcoded;

  const filteredItems = useMemo(
    () => {
      let filtered = categoryFilter === '__all__' ? items : items.filter((item) => item.category_id === categoryFilter);
      if (statusFilter === 'generated') filtered = filtered.filter((item) => barcodeFor(item));
      if (statusFilter === 'not_generated') filtered = filtered.filter((item) => !barcodeFor(item));
      return filtered;
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [items, categoryFilter, statusFilter, overrides],
  );

  const selectedIds = Object.keys(selection).filter((id) => selection[id]);
  const selectedItems = selectedIds.map((id) => itemById.get(id)).filter((item): item is ItemOption => Boolean(item));

  function toLabel(item: ItemOption): PrintLabel {
    return {
      itemId: item.id,
      code: item.code,
      name: item.name,
      categoryName: categoryById.get(item.category_id) ?? null,
      barcode: barcodeFor(item) ?? '',
      price: item.purchase_rate,
    };
  }

  /** The one entry point every "Print" affordance goes through — each caller
   *  hands in the items it means, since selection/confirm state is cleared
   *  again by the time generation finishes. */
  function openPrint(printItems: ItemOption[]) {
    setPrintLabels(printItems.filter((item) => barcodeFor(item)).map(toLabel));
    setPrintOpen(true);
  }

  const config: LabelConfig = {
    labelSize,
    copies,
    showItemName,
    showItemCode,
    showCategory,
    showBarcodeValue,
    showPrice,
  };

  /* ---------------------------------------------------------------------- */
  /* Bulk table                                                             */
  /* ---------------------------------------------------------------------- */

  const columns = useMemo<ColumnDef<ItemOption, unknown>[]>(
    () => [
      {
        id: 'select',
        enableSorting: false,
        enableHiding: false,
        header: ({ table }) => (
          <Checkbox
            checked={table.getIsAllPageRowsSelected() || (table.getIsSomePageRowsSelected() && 'indeterminate')}
            onCheckedChange={(value) => table.toggleAllPageRowsSelected(Boolean(value))}
            aria-label="Select all"
          />
        ),
        cell: ({ row }) => (
          <Checkbox
            checked={row.getIsSelected()}
            onCheckedChange={(value) => row.toggleSelected(Boolean(value))}
            aria-label={`Select ${row.original.name}`}
          />
        ),
      },
      {
        accessorKey: 'code',
        header: 'Code',
        meta: 'Code',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.code}</span>,
      },
      { accessorKey: 'name', header: 'Item', meta: 'Item' },
      {
        id: 'category',
        header: 'Category',
        meta: 'Category',
        cell: ({ row }) => (
          <span className="text-muted-foreground">{categoryById.get(row.original.category_id) ?? '—'}</span>
        ),
      },
      {
        id: 'existing_barcode',
        header: 'Existing barcode',
        meta: 'Existing barcode',
        cell: ({ row }) => {
          const value = barcodeFor(row.original);
          return value ? <span className="font-mono text-sm">{value}</span> : <span className="text-muted-foreground">—</span>;
        },
      },
      {
        id: 'status',
        header: 'Status',
        meta: 'Status',
        cell: ({ row }) => <BarcodeStatusBadge generated={Boolean(barcodeFor(row.original))} />,
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) =>
          barcodeFor(row.original) ? (
            <Button
              size="sm"
              variant="ghost"
              className="gap-1.5"
              onClick={() => setConfirmIds([row.original.id])}
            >
              <RefreshCw className="size-3.5" aria-hidden />
              Regenerate
            </Button>
          ) : null,
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [categoryById, overrides],
  );

  /* ---------------------------------------------------------------------- */
  /* Generation                                                             */
  /* ---------------------------------------------------------------------- */

  /** Awaited directly by `ConfirmDialog` (which owns the pending state and,
   *  per its own doc comment, keeps the dialog open on a thrown error) — not
   *  routed through `startTransition`, which would let the dialog close before
   *  the server call actually finishes. */
  async function runGenerate() {
    if (!confirmIds || confirmIds.length === 0) return;

    const res = await generateItemBarcodes(confirmIds, force);
    const data = toastResult(res, force ? 'Barcodes regenerated successfully.' : 'Barcode generation complete.');
    if (!data) throw new Error('Barcode generation failed');

    setOverrides((prev) => {
      const next = new Map(prev);
      for (const row of data.generated) {
        if (row.item_id && row.barcode) next.set(row.item_id, row.barcode);
      }
      return next;
    });
    setResult(data);
    setConfirmIds(null);
    setForce(false);
    setSelection({});
    router.refresh();
  }

  function runQuickAuto() {
    if (!quickItemId) return;
    setConfirmIds([quickItemId]);
  }

  function runQuickCustom() {
    startTransition(async () => {
      const done = toastResult(
        await setCustomItemBarcode({ item_id: quickItemId, barcode_value: customValue }),
        'Barcode saved successfully.',
      );
      if (done !== undefined) {
        setOverrides((prev) => new Map(prev).set(quickItemId, customValue));
        setCustomValue('');
        router.refresh();
      }
    });
  }

  const confirmItems = (confirmIds ?? []).map((id) => itemById.get(id)).filter((item): item is ItemOption => Boolean(item));
  const confirmWithBarcode = confirmItems.filter((item) => barcodeFor(item));
  const confirmWithoutBarcode = confirmItems.filter((item) => !barcodeFor(item));

  if (items.length === 0) {
    return (
      <EmptyState
        icon={Package}
        title="Add items first"
        description="Generate Barcode needs at least one active item in the Item Master."
      />
    );
  }

  return (
    <div className="space-y-6">
      <section className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4 2xl:grid-fill-4">
        <StatCard index={0} label="Available items" value={totalActive} icon={Package} tone="primary" />
        <StatCard index={1} label="Already barcoded" value={barcoded} icon={CheckCircle2} tone="success" />
        <StatCard index={2} label="Pending barcode" value={notYetBarcoded} icon={Tag} tone="warning" />
        <StatCard index={3} label="Selected" value={selectedIds.length} icon={Tag} tone="info" />
      </section>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">1. Select items</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <Tabs value={mode} onValueChange={(value) => setMode(value as 'bulk' | 'quick')}>
            <TabsList>
              <TabsTrigger value="bulk">Bulk</TabsTrigger>
              <TabsTrigger value="quick">Quick / Custom</TabsTrigger>
            </TabsList>
          </Tabs>
          <p className="text-sm text-muted-foreground">
            {mode === 'bulk'
              ? 'Generate barcodes for multiple selected inventory items.'
              : 'Generate a barcode for a specific item, or set a custom value.'}
          </p>

          {mode === 'bulk' ? (
            <div className="flex flex-wrap gap-4">
              <div className="w-full max-w-[200px] space-y-1.5">
                <Label className="text-xs text-muted-foreground">Category</Label>
                <Select value={categoryFilter} onValueChange={setCategoryFilter}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="__all__">All categories</SelectItem>
                    {categories.map((category) => (
                      <SelectItem key={category.id} value={category.id}>
                        {category.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="w-full max-w-[200px] space-y-1.5">
                <Label className="text-xs text-muted-foreground">Barcode Status</Label>
                <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as 'all' | 'generated' | 'not_generated')}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="all">All statuses</SelectItem>
                    <SelectItem value="generated">Generated</SelectItem>
                    <SelectItem value="not_generated">Not Generated</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          ) : (
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Item</Label>
                <Select value={quickItemId} onValueChange={(value) => { setQuickItemId(value); setCustomValue(''); }}>
                  <SelectTrigger>
                    <SelectValue placeholder="Select item" />
                  </SelectTrigger>
                  <SelectContent>
                    {items.map((item) => (
                      <SelectItem key={item.id} value={item.id}>
                        {item.name} ({item.code})
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Copies</Label>
                <Input
                  type="number"
                  min={1}
                  value={copies}
                  onChange={(event) => setCopies(Math.max(1, Number(event.target.value) || 1))}
                />
              </div>
            </div>
          )}
        </CardContent>
      </Card>

      {mode === 'bulk' ? (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">2. Inventory items</CardTitle>
            <p className="text-sm text-muted-foreground">{selectedIds.length} selected</p>
          </CardHeader>
          <CardContent>
            <DataTable
              columns={columns}
              data={filteredItems}
              getRowId={(row) => row.id}
              rowSelection={selection}
              onRowSelectionChange={setSelection}
              searchPlaceholder="Search item name, code or barcode…"
              emptyTitle="No matching items"
              emptyDescription="Try another category or search term."
            />
          </CardContent>
        </Card>
      ) : (
        quickItemId && (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">2. Barcode value</CardTitle>
            </CardHeader>
            <CardContent className="space-y-4">
              {itemById.get(quickItemId)?.barcode && !useCustom && (
                <p className="rounded-md bg-warning-subtle px-3 py-2 text-sm text-warning-foreground">
                  This item already has barcode <strong>{itemById.get(quickItemId)?.barcode}</strong>. Generating will
                  ask you to confirm a regeneration.
                </p>
              )}
              <div className="flex items-center gap-3">
                <Switch checked={useCustom} onCheckedChange={setUseCustom} id="use-custom" />
                <Label htmlFor="use-custom">Use a custom barcode value</Label>
              </div>
              {useCustom ? (
                <div className="max-w-xs space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Barcode value</Label>
                  <Input
                    value={customValue}
                    onChange={(event) => setCustomValue(event.target.value.toUpperCase())}
                    placeholder="ITM-000124"
                  />
                  <p className="text-xs text-muted-foreground">Letters, numbers and hyphens only. Must be unique.</p>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  A unique value will be generated automatically when you click Generate.
                </p>
              )}
              <div className="flex gap-2">
                <Button
                  disabled={pending || (useCustom ? customValue.trim().length < 3 : false)}
                  onClick={useCustom ? runQuickCustom : runQuickAuto}
                >
                  {useCustom ? 'Save barcode' : 'Generate barcode'}
                </Button>
                {barcodeFor(itemById.get(quickItemId)!) && (
                  <Button variant="outline" onClick={() => openPrint([itemById.get(quickItemId)!])}>
                    <Printer className="size-4" aria-hidden />
                    Print
                  </Button>
                )}
              </div>
            </CardContent>
          </Card>
        )
      )}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">3. Barcode settings</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-4 lg:col-span-2">
            <div className="grid gap-4 sm:grid-cols-2">
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Barcode format</Label>
                <Input value="Code 128" disabled />
              </div>
              <div className="space-y-1.5">
                <Label className="text-xs text-muted-foreground">Label size</Label>
                <Select value={labelSize} onValueChange={(value) => setLabelSize(value as LabelConfig['labelSize'])}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {LABEL_SIZES.map((size) => (
                      <SelectItem key={size.value} value={size.value}>
                        {size.label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              {mode === 'bulk' && (
                <div className="space-y-1.5">
                  <Label className="text-xs text-muted-foreground">Copies per item</Label>
                  <Input
                    type="number"
                    min={1}
                    value={copies}
                    onChange={(event) => setCopies(Math.max(1, Number(event.target.value) || 1))}
                  />
                </div>
              )}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              {/* Switch and text are siblings paired by id, not a <label>
                  around the Switch: Radix renders it as a <button>, so the
                  label forwarded every activation back into the control it
                  wrapped and the two bounced until the tab stopped answering.
                  See `Tickable` in components/shared/board-atoms. */}
              {[
                { id: 'label-show-item-name', label: 'Show item name', checked: showItemName, set: setShowItemName },
                { id: 'label-show-item-code', label: 'Show item code', checked: showItemCode, set: setShowItemCode },
                { id: 'label-show-category', label: 'Show category', checked: showCategory, set: setShowCategory },
                { id: 'label-show-barcode-value', label: 'Show barcode value', checked: showBarcodeValue, set: setShowBarcodeValue },
                { id: 'label-show-price', label: 'Show price', checked: showPrice, set: setShowPrice },
              ].map((toggle) => (
                <div key={toggle.label} className="flex items-center gap-2 text-sm">
                  <Switch id={toggle.id} checked={toggle.checked} onCheckedChange={toggle.set} />
                  <label htmlFor={toggle.id} className="cursor-pointer">
                    {toggle.label}
                  </label>
                </div>
              ))}
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-medium text-muted-foreground">Preview</p>
            <PreviewPanel
              item={mode === 'bulk' ? selectedItems[0] : itemById.get(quickItemId)}
              customValue={mode === 'quick' && useCustom ? customValue : null}
              barcodeFor={barcodeFor}
              config={config}
              categoryById={categoryById}
            />
          </div>
        </CardContent>
      </Card>

      {mode === 'bulk' && (
        <div className="flex justify-end gap-2">
          <Button
            variant="outline"
            disabled={selectedItems.filter((item) => barcodeFor(item)).length === 0}
            onClick={() => openPrint(selectedItems)}
          >
            <Printer className="size-4" aria-hidden />
            Print selected
          </Button>
          <Button disabled={selectedIds.length === 0} onClick={() => setConfirmIds(selectedIds)}>
            Generate {selectedIds.length || ''} Barcode{selectedIds.length === 1 ? '' : 's'}
          </Button>
        </div>
      )}

      {result && (
        <Card>
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle className="text-base">Barcode generation complete</CardTitle>
            <Button
              size="sm"
              variant="outline"
              onClick={() =>
                openPrint(
                  result.generated
                    .map((row) => itemById.get(row.item_id))
                    .filter((item): item is ItemOption => Boolean(item)),
                )
              }
            >
              <Printer className="size-4" aria-hidden />
              Print labels
            </Button>
          </CardHeader>
          <CardContent className="space-y-3">
            <div className="flex flex-wrap gap-2 text-sm">
              <Badge variant="success">Generated: {result.generated.length}</Badge>
              <Badge variant="secondary">Skipped: {result.skipped.length}</Badge>
              <Badge variant="destructive">Failed: {result.failed.length}</Badge>
            </div>
            {result.failed.length > 0 && (
              <ul className="space-y-1 text-sm">
                {result.failed.map((row) => (
                  <li key={row.item_id} className="flex items-center gap-2 text-destructive">
                    <XCircle className="size-3.5 shrink-0" aria-hidden />
                    {row.code ?? row.item_id}: {row.error}
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      )}

      <ConfirmDialog
        open={Boolean(confirmIds)}
        onOpenChange={(next) => {
          if (!next) {
            setConfirmIds(null);
            setForce(false);
          }
        }}
        title={
          confirmIds && confirmIds.length === 1 && confirmWithBarcode.length === 1
            ? 'Regenerate barcode?'
            : `Generate ${confirmIds?.length ?? 0} barcode${(confirmIds?.length ?? 0) === 1 ? '' : 's'}?`
        }
        description={
          <div className="space-y-3 text-left">
            {confirmWithoutBarcode.length > 0 && (
              <p>
                {confirmWithoutBarcode.length} item{confirmWithoutBarcode.length === 1 ? '' : 's'} will receive a new
                barcode.
              </p>
            )}
            {confirmWithBarcode.length > 0 && (
              <>
                <p>
                  {confirmWithBarcode.length} selected item{confirmWithBarcode.length === 1 ? ' already has' : 's already have'}{' '}
                  a barcode. Existing barcodes will not be overwritten unless you choose to regenerate them.
                </p>
                <div className="flex items-center gap-2 text-sm font-medium text-foreground">
                  <Switch id="barcode-force-regenerate" checked={force} onCheckedChange={setForce} />
                  <label htmlFor="barcode-force-regenerate" className="cursor-pointer">
                    Also regenerate existing ({confirmWithBarcode.length})
                  </label>
                </div>
                {force && (
                  <p className="text-warning-foreground">
                    Regenerating changes the barcode value. The old value is kept in Barcode History.
                  </p>
                )}
              </>
            )}
          </div>
        }
        confirmLabel={force ? 'Regenerate barcodes' : 'Generate barcodes'}
        onConfirm={runGenerate}
      />

      <BarcodePrintSheet open={printOpen} onOpenChange={setPrintOpen} labels={printLabels} config={config} />
    </div>
  );
}

function PreviewPanel({
  item,
  customValue,
  barcodeFor,
  config,
  categoryById,
}: {
  item: ItemOption | undefined;
  customValue: string | null;
  barcodeFor: (item: ItemOption) => string | null;
  config: LabelConfig;
  categoryById: Map<string, string>;
}) {
  if (!item && !customValue) {
    return (
      <div className="flex h-40 items-center justify-center rounded-lg border border-dashed border-border text-center text-sm text-muted-foreground">
        Select an item to preview its label.
      </div>
    );
  }

  const existing = item ? barcodeFor(item) : null;
  const value = customValue || existing || 'SAMPLE-000000';
  const isSample = !customValue && !existing;

  return (
    <div className="space-y-2 rounded-lg border border-border p-4 text-center">
      {config.showItemName && item && <p className="text-sm font-semibold">{item.name}</p>}
      {config.showItemCode && item && <p className="text-xs text-muted-foreground">{item.code}</p>}
      {config.showCategory && item && (
        <p className="text-xs text-muted-foreground">{categoryById.get(item.category_id) ?? ''}</p>
      )}
      <div className="flex justify-center py-2">
        <BarcodePreview value={value} displayValue={config.showBarcodeValue} />
      </div>
      {config.showPrice && item?.purchase_rate != null && (
        <p className="text-xs font-medium">{formatCurrency(item.purchase_rate)}</p>
      )}
      {isSample && (
        <p className="text-xs text-muted-foreground italic">Sample only. The actual code is assigned when you generate it.</p>
      )}
    </div>
  );
}
