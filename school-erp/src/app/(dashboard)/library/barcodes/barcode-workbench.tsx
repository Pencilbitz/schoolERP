'use client';

import type { ColumnDef, RowSelectionState } from '@tanstack/react-table';
import { Printer } from '@/components/icons';
import { useMemo, useState } from 'react';

import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { DataTable } from '@/components/shared/data-table';
import { BarcodePreview } from '@/features/inventory/barcode-preview';
import { BarcodePrintSheet, type LabelConfig, type PrintLabel } from '@/features/library/barcode-print-sheet';
import { QrPreview } from '@/features/library/qr-preview';

interface CopyOption {
  id: string;
  book_id: string;
  library_id: string;
  accession_number: string | null;
  barcode: string | null;
  qr_code: string | null;
  status: string;
}
interface BookOption {
  id: string;
  title: string;
  book_code: string | null;
}
interface LibraryOption {
  id: string;
  library_name: string;
}

const ALL = '__all__';

const LABEL_SIZES: { value: LabelConfig['labelSize']; label: string }[] = [
  { value: 'small', label: 'Small' },
  { value: 'medium', label: 'Medium' },
  { value: 'large', label: 'Large' },
];

/**
 * Select copies, configure a label, print. Every copy here already carries
 * both a barcode and a QR value (0207, extended by 0212) — unlike
 * inventory's own workbench, there is no generate/quick/custom/status
 * dimension to this at all.
 */
export function BarcodeWorkbench({
  copies,
  books,
  libraries,
}: {
  copies: CopyOption[];
  books: BookOption[];
  libraries: LibraryOption[];
}) {
  const [libraryFilter, setLibraryFilter] = useState(ALL);
  const [selection, setSelection] = useState<RowSelectionState>({});

  const [labelSize, setLabelSize] = useState<LabelConfig['labelSize']>('medium');
  const [copiesPerLabel, setCopiesPerLabel] = useState(1);
  const [showBookTitle, setShowBookTitle] = useState(true);
  const [showAccessionNumber, setShowAccessionNumber] = useState(true);
  const [showLibraryName, setShowLibraryName] = useState(false);
  const [showBarcode, setShowBarcode] = useState(true);
  const [showBarcodeValue, setShowBarcodeValue] = useState(true);
  const [showQr, setShowQr] = useState(true);

  const [printOpen, setPrintOpen] = useState(false);
  const [printLabels, setPrintLabels] = useState<PrintLabel[]>([]);

  const bookById = useMemo(() => new Map(books.map((b) => [b.id, b])), [books]);
  const libraryById = useMemo(() => new Map(libraries.map((l) => [l.id, l])), [libraries]);

  const filteredCopies = useMemo(
    () => (libraryFilter === ALL ? copies : copies.filter((c) => c.library_id === libraryFilter)),
    [copies, libraryFilter],
  );

  const selectedIds = Object.keys(selection).filter((id) => selection[id]);
  const selectedCopies = filteredCopies.filter((c) => selection[c.id]);

  const config: LabelConfig = {
    labelSize,
    copies: copiesPerLabel,
    showBookTitle,
    showAccessionNumber,
    showLibraryName,
    showBarcode,
    showBarcodeValue,
    showQr,
  };

  function toLabel(copy: CopyOption): PrintLabel {
    return {
      copyId: copy.id,
      bookTitle: bookById.get(copy.book_id)?.title ?? 'Unknown title',
      accessionNumber: copy.accession_number ?? '',
      barcode: copy.barcode ?? '',
      qrCode: copy.qr_code ?? copy.barcode ?? '',
      libraryName: libraryById.get(copy.library_id)?.library_name ?? null,
    };
  }

  function openPrint(printCopies: CopyOption[]) {
    setPrintLabels(printCopies.map(toLabel));
    setPrintOpen(true);
  }

  const columns = useMemo<ColumnDef<CopyOption, unknown>[]>(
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
            aria-label={`Select ${bookById.get(row.original.book_id)?.title ?? 'copy'}`}
          />
        ),
      },
      {
        id: 'book',
        header: 'Book',
        meta: 'Book',
        cell: ({ row }) => (
          <span className="truncate">{bookById.get(row.original.book_id)?.title ?? 'Unknown title'}</span>
        ),
      },
      {
        accessorKey: 'accession_number',
        header: 'Accession no.',
        meta: 'Accession no.',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.accession_number ?? '—'}</span>,
      },
      {
        accessorKey: 'barcode',
        header: 'Barcode',
        meta: 'Barcode',
        cell: ({ row }) => <span className="font-mono text-sm">{row.original.barcode ?? '—'}</span>,
      },
      {
        id: 'library',
        header: 'Library',
        meta: 'Library',
        cell: ({ row }) => (
          <span className="text-muted-foreground">
            {libraryById.get(row.original.library_id)?.library_name ?? '—'}
          </span>
        ),
      },
      {
        id: 'preview',
        header: 'Preview',
        enableSorting: false,
        cell: ({ row }) => (
          <div className="flex items-center gap-2">
            <BarcodePreview value={row.original.barcode ?? ''} height={28} displayValue={false} />
            <QrPreview value={row.original.qr_code ?? row.original.barcode ?? ''} size={28} />
          </div>
        ),
      },
      {
        id: 'actions',
        header: '',
        enableSorting: false,
        enableHiding: false,
        cell: ({ row }) => (
          <Button size="sm" variant="ghost" className="gap-1.5" onClick={() => openPrint([row.original])}>
            <Printer className="size-3.5" aria-hidden />
            Print
          </Button>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [bookById, libraryById],
  );

  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle>Copies</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          <div className="flex flex-wrap items-center gap-2">
            <Select value={libraryFilter} onValueChange={setLibraryFilter}>
              <SelectTrigger size="sm" className="w-48">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL}>Every library</SelectItem>
                {libraries.map((l) => (
                  <SelectItem key={l.id} value={l.id}>
                    {l.library_name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            <Button
              variant="outline"
              disabled={selectedIds.length === 0}
              onClick={() => openPrint(selectedCopies)}
              className="ml-auto gap-1.5"
            >
              <Printer className="size-4" aria-hidden />
              Print selected ({selectedIds.length})
            </Button>
          </div>

          <DataTable
            columns={columns}
            data={filteredCopies}
            getRowId={(row) => row.id}
            rowSelection={selection}
            onRowSelectionChange={setSelection}
            searchPlaceholder="Search by book, accession no. or barcode…"
            emptyTitle="No copies"
            emptyDescription="Add a book with copies first, under Books."
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Label</CardTitle>
        </CardHeader>
        <CardContent className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          <div className="space-y-1.5">
            <Label>Label size</Label>
            <Select value={labelSize} onValueChange={(v) => setLabelSize(v as LabelConfig['labelSize'])}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {LABEL_SIZES.map((s) => (
                  <SelectItem key={s.value} value={s.value}>
                    {s.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="copies-per-label">Copies per label</Label>
            <Input
              id="copies-per-label"
              type="number"
              min={1}
              max={20}
              value={copiesPerLabel}
              onChange={(e) => setCopiesPerLabel(Math.max(1, Number(e.target.value) || 1))}
            />
          </div>

          <div className="col-span-full grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <ToggleRow label="Book title" checked={showBookTitle} onCheckedChange={setShowBookTitle} />
            <ToggleRow label="Accession no." checked={showAccessionNumber} onCheckedChange={setShowAccessionNumber} />
            <ToggleRow label="Library name" checked={showLibraryName} onCheckedChange={setShowLibraryName} />
            <ToggleRow label="Barcode" checked={showBarcode} onCheckedChange={setShowBarcode} />
            <ToggleRow
              label="Barcode value (text)"
              checked={showBarcodeValue}
              onCheckedChange={setShowBarcodeValue}
            />
            <ToggleRow label="QR code" checked={showQr} onCheckedChange={setShowQr} />
          </div>
        </CardContent>
      </Card>

      <BarcodePrintSheet open={printOpen} onOpenChange={setPrintOpen} labels={printLabels} config={config} />
    </div>
  );
}

function ToggleRow({
  label,
  checked,
  onCheckedChange,
}: {
  label: string;
  checked: boolean;
  onCheckedChange: (value: boolean) => void;
}) {
  return (
    <div className="flex items-center justify-between gap-2 rounded-md border p-2.5 text-sm">
      <span>{label}</span>
      <Switch checked={checked} onCheckedChange={onCheckedChange} />
    </div>
  );
}
